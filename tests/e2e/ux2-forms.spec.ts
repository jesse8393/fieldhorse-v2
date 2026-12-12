// Wave 2 of the forms lane: the edit forms on the one Field. Editing a job
// or a customer used to be a different form from making one, with other
// labels, grey fields, a number spinner for money and a Save at the far
// end of the page. These check that the edit forms now match the create
// forms, and that Settings follows the same rules.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { isReadOnlyRpc } from './helpers/readRpc.ts'
import { contrastOf } from './helpers/contrast.ts'

/** Every write the page sends to the mock, as "METHOD table body". */
function writes(page: Page) {
  const sent: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/rest/v1/') || ['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return
    if (isReadOnlyRpc(request.url())) return
    sent.push(`${request.method()} ${url.pathname.replace('/rest/v1/', '')} ${request.postData() ?? ''}`)
  })
  return sent
}

async function editJob(page: Page) {
  await page.goto('/jobs/c-job1?edit=1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const form = page.getByRole('form', { name: 'Edit job details', exact: true })
  await expect(form).toBeVisible({ timeout: 30_000 })
  return form
}

async function editCustomer(page: Page) {
  await page.goto('/clients/cl-1?edit=contact', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const main = page.locator('main')
  await expect(main.getByRole('textbox', { name: 'Name', exact: true })).toBeVisible({ timeout: 30_000 })
  return main
}

/** Each control in a form: its tag, type, class and outline colour. */
function controls(form: Locator) {
  return form.locator('input:not([type=hidden]), textarea, select').evaluateAll((els) => els.map((el) => {
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return {
      label: el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim() ?? '' : '',
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type'),
      designSystem: el.classList.contains('fhc-field__control'),
      edge: cs.borderTopColor,
      fill: cs.backgroundColor,
      width: Math.round(r.width)
    }
  }))
}

/** The labels in a form that carry the Required mark. */
function requiredLabels(form: Locator) {
  return form.locator('.fhc-field__head').evaluateAll((heads) => heads
    .filter((head) => head.querySelector('.fhc-field__required'))
    .map((head) => head.querySelector('label')?.textContent?.trim() ?? ''))
}

// A phone keyboard, as iOS Safari and Chrome on Android draw it: the page
// keeps its height and only the visual viewport shrinks (the same way
// tests/e2e/ux-forms.spec.ts does).
async function keyboardUp(page: Page) {
  const height = page.viewportSize()!.height
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: height / Math.round(height * 0.55) })
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const vv = window.visualViewport!
    const r = el.getBoundingClientRect()
    if (r.top < vv.offsetTop || r.bottom > vv.offsetTop + vv.height) el.scrollIntoView({ block: 'center', inline: 'nearest' })
  })
  await page.waitForTimeout(400)
}

async function keyboardDown(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
  await page.waitForTimeout(200)
}

/** Where a button is, and whether a press at its top, middle and bottom lands on it. */
function buttonInView(button: Locator) {
  return button.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2
    const hit = (y: number) => y >= 0 && y < window.innerHeight && el.contains(document.elementFromPoint(x, y))
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), screen: window.innerHeight, clear: hit(r.top + 2) && hit(r.top + r.height / 2) && hit(r.bottom - 2) }
  })
}

/**
 * Opens Link to on Add visit and says, for each choice, how much of it shows
 * inside the list and whether a press at its top, middle and bottom lands on
 * it (forms-5).
 */
async function linkToChoices(page: Page, keyboard: boolean) {
  await page.goto('/schedule/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const link = page.getByRole('combobox', { name: 'Link to', exact: true })
  await expect(link).toBeVisible({ timeout: 30_000 })
  await link.click()
  if (keyboard) await page.evaluate(() => (window as unknown as { __kb: (h: number) => void }).__kb(336))
  await expect(page.getByRole('listbox', { name: 'Link to' }).getByRole('option').first()).toBeAttached()
  await page.waitForTimeout(600)
  return page.evaluate(() => {
    const box = document.querySelector('.fh-record-picker__list')!
    const list = box.getBoundingClientRect()
    const inner = { top: list.top + box.clientTop, bottom: list.top + box.clientTop + box.clientHeight }
    const band = document.querySelector('form.fhnew .fhnew-save')!
    const rows = [...box.querySelectorAll('[role=option]')].map((row) => {
      const r = row.getBoundingClientRect()
      const top = Math.max(r.top, inner.top)
      const bottom = Math.min(r.bottom, inner.bottom)
      const x = r.left + 40
      const lands = (y: number) => { const hit = document.elementFromPoint(x, y); return !!hit && row.contains(hit) }
      return { name: row.textContent?.trim().slice(0, 24), shown: Math.max(0, Math.round(bottom - top)), onRow: bottom - top < 8 || (lands(top + 2) && lands((top + bottom) / 2) && lands(bottom - 2)) }
    })
    return { bandTop: Math.round(band.getBoundingClientRect().top), bandShown: getComputedStyle(band).visibility !== 'hidden', list: [Math.round(list.top), Math.round(list.bottom)], rows }
  })
}

// forms-11: Edit job details was its own form: Linked customer, Name, Job
// title, Scope notes, a free text Job type, Amount as a number spinner and
// Referred by, in grey fields with no outline, two columns 1310 px wide on
// a desktop. It now has New job's labels and controls in the same column.
test.describe('Edit job details is the New job form', () => {
  test('the same labels and controls as New job, on the design system field', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    const form = await editJob(page)
    await expect(form.getByRole('combobox', { name: 'Customer', exact: true })).toBeVisible()
    await expect(form.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Slab + trench')
    await expect(form.getByRole('textbox', { name: 'Address', exact: true })).toBeVisible()
    const jobType = form.getByRole('combobox', { name: 'Job type', exact: true })
    await expect(jobType.locator('option')).toHaveText(['Not selected', 'New build', 'Renovation', 'Addition', 'Kitchen', 'Bath', 'Concrete', 'Outdoor living', 'Insurance', 'Roofing'])
    await expect(form.getByRole('textbox', { name: 'Price', exact: true })).toBeVisible()
    await expect(form.getByRole('textbox', { name: 'Scope', exact: true })).toBeVisible()
    await expect(form.getByRole('combobox', { name: 'Source', exact: true }).locator('option')).toHaveText(['Not selected', 'Referral', 'Google', 'Website', 'Repeat customer', 'Drive by', 'Other'])
    for (const old of ['Linked customer', 'Name', 'Job title', 'Scope notes', 'Amount', 'Referred by']) {
      await expect(form.getByLabel(old, { exact: true }), old).toHaveCount(0)
    }
    for (const control of await controls(form)) {
      expect(control.designSystem, `${control.label} is a design system field`).toBe(true)
      // The strong edge, never the grey fill with a hairline.
      expect(control.edge, `${control.label} edge`).toBe('rgb(133, 133, 133)')
      expect(control.fill, `${control.label} fill`).not.toBe('rgb(245, 245, 245)')
    }
  })

  test('on a desktop the form is one 640 px column', async ({ context, page, isMobile }) => {
    test.skip(isMobile, 'Desktop width')
    await signIn(context)
    await page.setViewportSize({ width: 1440, height: 900 })
    const form = await editJob(page)
    expect((await form.boundingBox())!.width).toBeLessThanOrEqual(640)
    for (const control of await controls(form)) expect(control.width, control.label).toBeLessThanOrEqual(640)
  })

  // forms-4 and forms-6: the price was a number spinner that read 33100.
  test('Price is a money field: a $ in the field, 33,100.00 at rest, the plain figure while typing', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    const form = await editJob(page)
    const price = form.getByRole('textbox', { name: 'Price', exact: true })
    await expect(price).toHaveAttribute('type', 'text')
    await expect(price).toHaveAttribute('inputmode', 'decimal')
    await expect(price).toHaveValue('33,100.00')
    await expect(form.locator('.fhc-field__prefix')).toHaveText('$')
    await price.fill('35250.5')
    await price.blur()
    await expect(price).toHaveValue('35,250.50')
    await form.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(form).toHaveCount(0)
    expect(sent.filter((w) => w.startsWith('PATCH fh_contacts'))).toEqual([expect.stringContaining('"amount":35250.5')])
  })

  // forms-16 and forms-21: Customer and Title are what a job cannot be
  // saved without, marked Required at the right as on New job; nothing
  // else is marked. Names and addresses capitalise each word.
  test('Required on Customer and Title only, and word capitals on the customer and the address', async ({ context, page }) => {
    await signIn(context)
    const form = await editJob(page)
    expect(await requiredLabels(form)).toEqual(['Customer', 'Title'])
    await expect(form.getByText('Optional', { exact: true })).toHaveCount(0)
    await expect(form.getByRole('combobox', { name: 'Customer', exact: true })).toHaveAttribute('autocapitalize', 'words')
    await expect(form.getByRole('textbox', { name: 'Address', exact: true })).toHaveAttribute('autocapitalize', 'words')
    await form.getByRole('textbox', { name: 'Title', exact: true }).fill('')
    await form.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(form.getByText('Enter a title, such as Driveway replacement.')).toBeVisible()
  })

  // forms-11, from the review: a new customer typed on Edit job details was
  // thrown away when the job's phone was its customer's, which it usually
  // is. Save kept the old customer, renamed the job to that customer and
  // said Saved. A typed customer is checked against the book by name, as
  // on New job, so the name typed is the name saved.
  test('a customer typed in is the customer saved, when the job has its old customer\'s phone', async ({ context, page }) => {
    // The default job has Jeff Roy's phone, 555-0101, and is linked to him.
    await signIn(context)
    const sent = writes(page)
    const created = { id: 'cl-maria', user_id: 'qa-user-1', org_id: 'org-1', name: 'Maria Lopez', company_name: null, phone: null, email: null, address: '412 Burkitt Station Rd' }
    // The mock keeps no rows it is sent: the new customer is answered here.
    await context.route(/\/rest\/v1\/fh_clients(?:\?|$)/, (route) => {
      const request = route.request()
      const object = request.headers()['accept']?.includes('vnd.pgrst.object')
      if (request.method() === 'POST') return route.fulfill({ json: object ? { id: created.id } : [{ id: created.id }] })
      if (request.method() === 'GET' && new URL(request.url()).searchParams.get('id') === `eq.${created.id}`) return route.fulfill({ json: object ? created : [created] })
      return route.fallback()
    })
    const form = await editJob(page)
    await expect(form.getByText('Saves to Jeff Roy.')).toBeVisible()
    await expect(form.getByRole('textbox', { name: 'Phone', exact: true })).toHaveValue('555-0101')
    await form.getByRole('combobox', { name: 'Customer', exact: true }).fill('Maria Lopez')
    await form.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(form).toHaveCount(0)
    const made = sent.filter((w) => w.startsWith('POST fh_clients'))
    expect(made, sent.join('\n')).toEqual([expect.stringContaining('"name":"Maria Lopez"')])
    const patches = sent.filter((w) => w.startsWith('PATCH fh_contacts'))
    expect(patches, sent.join('\n')).toHaveLength(1)
    expect(JSON.parse(patches[0].slice('PATCH fh_contacts '.length))).toMatchObject({ name: 'Maria Lopez', client_id: 'cl-maria' })
    expect(patches[0]).not.toContain('Jeff Roy')
  })

  // forms-15: the job's phone took "call after 5" and never formatted.
  test('Phone reads (615) 555-0142 once left, and words are refused without a save', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    const form = await editJob(page)
    const phone = form.getByRole('textbox', { name: 'Phone', exact: true })
    await phone.fill('6155550142')
    await phone.blur()
    await expect(phone).toHaveValue('(615) 555-0142')
    await phone.fill('call after 5')
    await form.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(form.getByText(/^Enter a phone number, such as 615 555 0142\./)).toBeVisible()
    await expect(phone).toBeFocused()
    await page.waitForTimeout(400)
    expect(sent.filter((w) => w.startsWith('PATCH'))).toEqual([])
  })
})

// forms-5: Save changes sat at the end of the page, 1276 px down on a
// phone, under the job's action bar. It is now in a band that stays in
// view while the form is on screen and rides above the keyboard.
test.describe('Save changes stays in view on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone layout')

  test('on Edit job details, on open and above the keyboard for every field', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    const form = await editJob(page)
    await page.waitForTimeout(400)
    const save = form.getByRole('button', { name: 'Save changes', exact: true })
    const opened = await buttonInView(save)
    expect(opened.bottom, JSON.stringify(opened)).toBeLessThanOrEqual(opened.screen)
    expect(opened.top, JSON.stringify(opened)).toBeGreaterThan(0)
    expect(opened.clear, `nothing is painted over Save, ${JSON.stringify(opened)}`).toBe(true)
    for (const label of ['Title', 'Address', 'Price', 'Scope', 'Phone', 'Email', 'Notes']) {
      await form.getByLabel(label, { exact: true }).click()
      await keyboardUp(page)
      const at = await page.evaluate(() => {
        const vv = window.visualViewport!
        const save = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save changes')!.getBoundingClientRect()
        const field = document.activeElement!.getBoundingClientRect()
        return {
          visibleTop: Math.round(vv.offsetTop), visibleBottom: Math.round(vv.offsetTop + vv.height),
          saveTop: Math.round(save.top), saveBottom: Math.round(save.bottom),
          fieldTop: Math.round(field.top), fieldBottom: Math.round(field.bottom)
        }
      })
      expect(at.saveBottom, `${label}: Save above the keyboard, ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.visibleBottom)
      expect(at.saveTop, `${label}: Save on screen, ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(at.visibleTop)
      expect(at.fieldBottom, `${label}: the field is above Save, ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.saveTop)
      expect(at.fieldTop, `${label}: the field is on screen, ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(at.visibleTop)
      await keyboardDown(page)
    }
  })

  // The rescore's one miss on a create form: the Link to picker on Add
  // visit opened its list as a layer over the page, on top of Save.
  test('on Add visit, with Link to open above the keyboard', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/schedule/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const link = page.getByRole('combobox', { name: 'Link to', exact: true })
    await link.click({ timeout: 30_000 })
    await keyboardUp(page)
    await expect(page.getByRole('option').first()).toBeVisible()
    const at = await page.evaluate(() => {
      const vv = window.visualViewport!
      const save = document.querySelector('form.fhnew button[type=submit]')!
      const r = save.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { saveTop: Math.round(r.top), saveBottom: Math.round(r.bottom), visibleTop: Math.round(vv.offsetTop), visibleBottom: Math.round(vv.offsetTop + vv.height), onSave: !!hit && save.contains(hit) }
    })
    expect(at.saveBottom, JSON.stringify(at)).toBeLessThanOrEqual(at.visibleBottom)
    expect(at.saveTop, JSON.stringify(at)).toBeGreaterThanOrEqual(at.visibleTop)
    expect(at.onSave, `nothing is painted over Save, ${JSON.stringify(at)}`).toBe(true)
    await keyboardDown(page)
  })

  // From the review: with the Link to results in the form, Save was clear,
  // but the results sat behind the band, so 0 to 2 of 8 choices could be
  // pressed. Every choice shown now takes its own press.
  for (const keyboard of [false, true]) {
    test(`Link to on Add visit${keyboard ? ' with the keyboard up' : ''}: every choice shown takes its own press`, async ({ context, page }) => {
      if (keyboard) await context.addInitScript(fakeKeyboard)
      await signIn(context)
      await page.setViewportSize({ width: 390, height: 844 })
      const at = await linkToChoices(page, keyboard)
      for (const row of at.rows) expect(row.onRow, `${row.name} takes its own press, ${JSON.stringify(at)}`).toBe(true)
      expect(at.rows.filter((row) => row.shown >= 44).length, `whole choices shown, ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(keyboard ? 2 : 3)
    })
  }

  test('on the customer edit, on open', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    const form = await editCustomer(page)
    await page.waitForTimeout(400)
    const at = await buttonInView(form.getByRole('button', { name: 'Save changes', exact: true }))
    expect(at.bottom, JSON.stringify(at)).toBeLessThanOrEqual(at.screen)
    expect(at.clear, `nothing is painted over Save, ${JSON.stringify(at)}`).toBe(true)
  })
})

// forms-11, from the review: on a 320 px phone the editors' band cut
// Cancel to "Can…" and broke Save changes over two lines. Every label in
// the band is whole, on one line.
test('at 320 px the editor band says Cancel and Save changes in full, each on one line', async ({ context, page }) => {
  await signIn(context)
  await page.setViewportSize({ width: 320, height: 640 })
  for (const open of [editJob, editCustomer]) {
    const form = await open(page)
    const band = form.locator('.fhedit-save')
    await expect(band.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
    const labels = await band.locator('.fhc-btn').evaluateAll((buttons) => buttons.map((button) => {
      const text = button.querySelector<HTMLElement>('.fhc-btn__text') || button
      const lines = Math.round(text.getBoundingClientRect().height / parseFloat(getComputedStyle(text).lineHeight))
      return { label: text.textContent?.trim(), whole: text.scrollWidth <= text.clientWidth, lines }
    }))
    for (const label of labels) {
      expect(label.whole, JSON.stringify(labels)).toBe(true)
      expect(label.lines, JSON.stringify(labels)).toBe(1)
    }
  }
})

// forms-11, forms-15, forms-16 and forms-21 on the customer edit: grey
// fields, Address as a box of several lines where New customer has one,
// a phone that took words, and no marks.
test.describe('the customer edit is the New customer form', () => {
  test('design system fields with New customer labels, Address on one line', async ({ context, page }) => {
    await signIn(context)
    const form = await editCustomer(page)
    for (const label of ['Name', 'Company', 'Phone', 'Email', 'Address']) {
      await expect(form.getByRole('textbox', { name: label, exact: true }), label).toBeVisible()
    }
    expect(await form.getByRole('textbox', { name: 'Address', exact: true }).evaluate((el) => el.tagName)).toBe('INPUT')
    for (const control of await controls(form)) {
      expect(control.designSystem, `${control.label} is a design system field`).toBe(true)
      expect(control.edge, `${control.label} edge`).toBe('rgb(133, 133, 133)')
    }
    expect(await requiredLabels(form)).toEqual(['Name'])
    await expect(form.getByRole('form', { name: 'Edit customer details', exact: true })).toBeVisible()
    await expect(form.getByRole('textbox', { name: 'Company', exact: true })).toHaveAttribute('autocapitalize', 'words')
    await expect(form.getByRole('textbox', { name: 'Address', exact: true })).toHaveAttribute('autocapitalize', 'words')
  })

  test('Phone reads (615) 555-0142 once left, and words are refused without a save', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    const form = await editCustomer(page)
    const phone = form.getByRole('textbox', { name: 'Phone', exact: true })
    await phone.fill('6155550142')
    await phone.blur()
    await expect(phone).toHaveValue('(615) 555-0142')
    await phone.fill('call after 5')
    await form.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(form.getByText(/^Enter a phone number, such as 615 555 0142\./)).toBeVisible()
    await page.waitForTimeout(400)
    expect(sent.filter((w) => w.startsWith('PATCH'))).toEqual([])
  })

  test('a cleared name says so under the field, not in a toast', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    const form = await editCustomer(page)
    await form.getByRole('textbox', { name: 'Name', exact: true }).fill('')
    await form.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(form.getByText('Enter a name.')).toBeVisible()
    await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    expect(sent.filter((w) => w.startsWith('PATCH'))).toEqual([])
  })
})

// forms-4, forms-6, forms-15, forms-16 and forms-21 in Settings.
test.describe('Settings fields follow the form rules', () => {
  test('rates are money fields: a $ in the field and 8.00 at rest, never a number spinner', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/settings?section=rates', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const concrete = page.getByRole('group', { name: 'Concrete rates', exact: true })
    const low = concrete.getByRole('textbox', { name: 'Concrete low price', exact: true })
    await expect(low).toBeVisible({ timeout: 30_000 })
    await expect(low).toHaveAttribute('inputmode', 'decimal')
    await expect(low).toHaveValue('8.00')
    await expect(concrete.getByRole('textbox', { name: 'Concrete high price', exact: true })).toHaveValue('12.00')
    await expect(concrete.locator('.fhc-field__prefix')).toHaveCount(2)
    await expect(page.getByRole('spinbutton')).toHaveCount(0)
  })

  test('Required on the company name, nothing on optional fields', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/settings?section=business', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const name = page.getByRole('textbox', { name: 'Company name', exact: true })
    await expect(name).toBeVisible({ timeout: 30_000 })
    await expect(name).toHaveAttribute('aria-required', 'true')
    await expect(page.locator('.fhc-field__required')).toHaveText(['Required'])
    await page.goto('/settings?section=documents', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('textbox', { name: 'Company phone', exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('main').getByText('Optional', { exact: true })).toHaveCount(0)
  })

  test('Display name and Company name capitalise each word', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/settings?section=business', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('textbox', { name: 'Display name', exact: true })).toHaveAttribute('autocapitalize', 'words', { timeout: 30_000 })
    await expect(page.getByRole('textbox', { name: 'Company name', exact: true })).toHaveAttribute('autocapitalize', 'words')
  })

  test('Company phone reads (615) 555-0100 once left', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/settings?section=documents', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    // By the start of its label, so the code before this lane, where the
    // label also said Optional, fails on the number and not on the name.
    const phone = page.getByLabel(/^Company phone/)
    await phone.fill('6155550100')
    await phone.blur()
    await expect(phone).toHaveValue('(615) 555-0100')
    await phone.focus()
    await expect(phone).toHaveValue('6155550100')
  })
})

// forms-4, what the rescore left: the daily log's crew count was a number
// field with no keyboard hint, so an iPhone opened the full number and
// punctuation keyboard for a count of people.
test('the daily log asks for the number pad for Crew on site', async ({ context, page }) => {
  await signIn(context)
  await page.goto('/jobs/c-job1?tab=logs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.locator('main').getByRole('button', { name: /New log/ }).first().click({ timeout: 30_000 })
  const crew = page.getByLabel('Crew on site', { exact: true })
  await expect(crew).toBeVisible()
  await expect(crew).toHaveAttribute('inputmode', 'numeric')
})

// forms-16, what the rescore left in this lane: the change order form wrote
// "Description (optional)" in its label and did not mark the title and
// amount it cannot be saved without.
test('the change order form marks Title and Amount Required and nothing optional', async ({ context, page }) => {
  await signIn(context)
  await page.goto('/jobs/c-job1?tab=change_orders', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.locator('main').getByRole('button', { name: 'Add', exact: true }).first().click({ timeout: 30_000 })
  const title = page.getByRole('textbox', { name: 'Title', exact: true })
  await expect(title).toBeVisible()
  await expect(title).toHaveAttribute('aria-required', 'true')
  await expect(page.getByRole('textbox', { name: 'Amount', exact: true })).toHaveAttribute('aria-required', 'true')
  await expect(page.getByRole('textbox', { name: 'Description', exact: true })).toBeVisible()
  await expect(page.locator('main').getByText(/\(optional\)/i)).toHaveCount(0)
  await expect(page.locator('main .fhc-field__required')).toHaveText(['Required', 'Required'])
})

// a11y-3, what the rescore left on a core screen: the Notes history filters
// had the faint 1.48 to 1 edge of the older field style, where a field's
// edge needs 3 to 1 in Day and Night. The review found the Note box itself,
// the main field on the screen, still on the same faint edge.
for (const mode of ['day', 'night'] as const) {
  test(`the Note box and the Notes history filters have field edges you can see, ${mode}`, async ({ context, page }) => {
    await signIn(context, { mode })
    await page.goto('/notes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const search = page.getByRole('searchbox', { name: 'Search notes', exact: true })
    await expect(search).toBeVisible({ timeout: 30_000 })
    const filters = [page.getByRole('textbox', { name: 'Note', exact: true }), search, page.getByRole('combobox', { name: 'Job link', exact: true }), page.getByLabel('From date', { exact: true }), page.getByLabel('Through date', { exact: true })]
    // Polled: the screen fades in as it opens.
    for (const filter of filters) await expect.poll(() => contrastOf(filter, 'border'), { message: String(filter) }).toBeGreaterThanOrEqual(3)
  })
}


// Part 2 of the forms lane: the create forms, the job section forms and
// visits.

/** Seven customers on file, the most recent first (forms-r1). */
const SEVEN = ['Jeff Rowan', 'Harold Wickham', 'Marco Castellan', 'Dana Pruett', 'Ruth Okoro', 'Ben Alvaro', 'Lena Sato'].map((name, i) => ({
  id: `cl-s${i}`, name, phone: `61555501${10 + i}`, email: null, address: `${100 + i} Main St`, company_name: null,
  user_id: 'qa-user-1', org_id: 'org-1',
  last_activity_at: new Date(Date.UTC(2026, 10, 30 - i)).toISOString(), created_at: new Date(Date.UTC(2026, 5, 1)).toISOString()
}))

// A phone keyboard as the rescore faked it: the visual viewport loses its
// height and says so, so the Save band rides up onto it.
function fakeKeyboard() {
  const fake = new EventTarget()
  let kb = 0
  Object.defineProperties(fake, {
    height: { get: () => window.innerHeight - kb }, width: { get: () => window.innerWidth },
    offsetTop: { get: () => 0 }, offsetLeft: { get: () => 0 }, pageTop: { get: () => window.scrollY }, pageLeft: { get: () => 0 }, scale: { get: () => 1 }
  })
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake })
  ;(window as unknown as { __kb: (h: number) => void }).__kb = (h: number) => { kb = h; fake.dispatchEvent(new Event('resize')) }
}

/** The listed customers: where each row is and whether a press at its middle lands on it, and the Save band's top. */
function listedRows(page: Page) {
  return page.evaluate(() => {
    const band = document.querySelector('form.fhnew .fhnew-save')!.getBoundingClientRect()
    const list = document.querySelector('[role=listbox]')?.getBoundingClientRect()
    const rows = [...document.querySelectorAll('[role=listbox] [role=option]')].map((row) => {
      const r = row.getBoundingClientRect()
      const y = r.top + r.height / 2
      // Only what shows inside the list counts: a row scrolled out of it is reached by scrolling the list.
      const shown = !list || (y > list.top && y < list.bottom)
      const hit = document.elementFromPoint(r.left + 40, y)
      return { name: row.querySelector('.fhnew-client__name')?.textContent, top: Math.round(r.top), bottom: Math.round(r.bottom), shown, onRow: !!hit && row.contains(hit) }
    })
    return { bandTop: Math.round(band.top), listBottom: list ? Math.round(list.bottom) : null, rows }
  })
}

// forms-r1: five recent customers opened under the first field at once,
// from y 211 to 556 on a phone, so only two fields showed above Save, and
// with the keyboard up two rows sat behind the Save band, where a press on
// one landed on Save.
test.describe('the recent customers never crowd the form', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone layout')

  for (const [path, label, heading] of [['/jobs/new', 'Customer', 'New job'], ['/quotes/new', 'Customer', 'New quote']] as const) {
    test(`on ${heading}, three at most, all above Save, with and without the keyboard`, async ({ context, page }) => {
      await context.addInitScript(fakeKeyboard)
      await signIn(context, { tables: { fh_clients: SEVEN } })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30_000 })
      await page.getByRole('combobox', { name: label, exact: true }).tap()
      const options = page.getByRole('listbox', { name: 'Recent customers' }).getByRole('option')
      await expect(options.first()).toBeVisible()
      expect(await options.count()).toBeLessThanOrEqual(3)
      const open = await listedRows(page)
      expect(open.listBottom!, JSON.stringify(open)).toBeLessThanOrEqual(open.bandTop)
      // The second field shows above Save too.
      const second = await page.getByLabel('Title', { exact: true }).boundingBox()
      expect(second!.y + second!.height, JSON.stringify(open)).toBeLessThanOrEqual(open.bandTop)
      await page.evaluate(() => { scrollTo(0, 0); (window as unknown as { __kb: (h: number) => void }).__kb(336) })
      await page.waitForTimeout(400)
      const up = await listedRows(page)
      expect(up.listBottom!, JSON.stringify(up)).toBeLessThanOrEqual(up.bandTop)
      for (const row of up.rows.filter((r) => r.shown)) expect(row.onRow, `${row.name} takes its own press, ${JSON.stringify(up)}`).toBe(true)
      expect(up.rows.filter((r) => r.shown).length, JSON.stringify(up)).toBeGreaterThanOrEqual(1)
    })
  }

  // From the review: once a letter was typed, the line under the field
  // pushed the list down, nothing measured it again, and its last rows ran
  // under the Save band, where a press landed on Save. On a 320 px phone
  // with the keyboard up the list was a 19 px sliver no row could be read in.
  for (const size of [{ width: 390, height: 844, rows: 2 }, { width: 320, height: 568, rows: 1 }]) {
    for (const [path, label, heading] of [['/jobs/new', 'Customer', 'New job'], ['/leads/new', 'Name', 'New lead']] as const) {
      test(`typed matches on ${heading} at ${size.width}x${size.height} with the keyboard up: every row shown takes its own press`, async ({ context, page }) => {
        await context.addInitScript(fakeKeyboard)
        await signIn(context, { tables: { fh_clients: SEVEN } })
        await page.setViewportSize({ width: size.width, height: size.height })
        await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30_000 })
        const field = page.getByRole('combobox', { name: label, exact: true })
        await field.tap()
        await page.evaluate(() => (window as unknown as { __kb: (h: number) => void }).__kb(336))
        await page.waitForTimeout(400)
        await field.pressSequentially('a')
        await expect(page.getByRole('listbox', { name: 'Matching customers' }).getByRole('option').first()).toBeAttached()
        await page.waitForTimeout(600)
        const at = await page.evaluate(() => {
          const band = document.querySelector('form.fhnew .fhnew-save')!
          const bandShown = getComputedStyle(band).visibility !== 'hidden'
          const vv = window.visualViewport!
          const box = document.querySelector('[role=listbox]')!
          const list = box.getBoundingClientRect()
          // Inside the list's edge: what scrolls out of it is reached by scrolling the list.
          const inner = { top: list.top + box.clientTop, bottom: list.top + box.clientTop + box.clientHeight }
          const rows = [...document.querySelectorAll('[role=listbox] [role=option]')].map((row) => {
            const r = row.getBoundingClientRect()
            const top = Math.max(r.top, inner.top)
            const bottom = Math.min(r.bottom, inner.bottom)
            const x = r.left + 40
            const lands = (y: number) => { const hit = document.elementFromPoint(x, y); return !!hit && row.contains(hit) }
            // A row with a few px showing at the list's edge is a sign of more, not a target.
            return { name: row.querySelector('.fhnew-client__name')?.textContent, shown: Math.max(0, Math.round(bottom - top)), onRow: bottom - top < 8 || (lands(top + 2) && lands((top + bottom) / 2) && lands(bottom - 2)) }
          })
          return { bandShown, bandTop: Math.round(band.getBoundingClientRect().top), visibleBottom: Math.round(vv.offsetTop + vv.height), list: [Math.round(list.top), Math.round(list.bottom)], rows }
        })
        // The list ends above Save, or above the keyboard while Save has stepped aside for it.
        expect(at.list[1], JSON.stringify(at)).toBeLessThanOrEqual(at.bandShown ? at.bandTop : at.visibleBottom)
        for (const row of at.rows) expect(row.onRow, `${row.name} takes its own press, ${JSON.stringify(at)}`).toBe(true)
        expect(at.rows.filter((row) => row.shown >= 44).length, `whole rows shown, ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(size.rows)
      })
    }
  }

  // Most callers on New lead are new, so the list waits for a first letter.
  test('on New lead the list waits for the first letter', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: SEVEN } })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/leads/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const name = page.getByRole('combobox', { name: 'Name', exact: true })
    await expect(name).toBeFocused({ timeout: 30_000 })
    await name.tap()
    await page.waitForTimeout(400)
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await name.pressSequentially('Da')
    await expect(page.getByRole('listbox', { name: 'Matching customers' }).getByRole('option', { name: /Dana Pruett/ })).toBeVisible()
  })
})

// states-x3: with no signal the server search for older customers fails,
// and New job said customer suggestions could not load right above the
// suggestion that did load, from the customers already on the device.
test('a failed search for older customers says nothing over the customers it did list', async ({ context, page }) => {
  await signIn(context, { tables: { fh_clients: SEVEN } })
  // The recent customers are read; the search that follows typing fails.
  const recentRead = page.waitForResponse((response) => /\/rest\/v1\/fh_clients\?/.test(response.url()) && /limit=200/.test(response.url()), { timeout: 60_000 })
  await page.goto('/jobs/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const customer = page.getByRole('combobox', { name: 'Customer', exact: true })
  await expect(customer).toBeVisible({ timeout: 30_000 })
  await recentRead
  let lastAbort = 0
  await context.route(/\/rest\/v1\/fh_clients\?.*(or=|ilike)/, (route) => { lastAbort = Date.now(); return route.abort('internetdisconnected') })
  await customer.fill('Dana')
  await expect(page.getByRole('option', { name: /Dana Pruett/ })).toBeVisible()
  // The search is tried again a few times before it gives up.
  await expect.poll(() => lastAbort > 0 && Date.now() - lastAbort > 3000, { timeout: 30_000 }).toBe(true)
  await page.waitForTimeout(500)
  const form = page.locator('form.fhnew')
  await expect(form.getByText(/could not load|couldn.t load/i)).toHaveCount(0)
  await expect(form.getByRole('button', { name: /Retry customer suggestions|Try again/ })).toHaveCount(0)
  await expect(page.getByRole('option', { name: /Dana Pruett/ })).toBeVisible()
})

// forms-x1: All day on Add visit meant eight hours from whatever time was
// set, so a visit at 3 pm marked All day said "Ends 11:00 pm" and saved
// 3 pm to 11 pm. It is the working day now, from its start.
test('All day books the working day from its start, whatever time was set', async ({ context, page }) => {
  await signIn(context, { tables: { fh_schedule: [] } })
  const sent: { start_at: string; end_at: string }[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/rest\/v1\/fh_schedule/.test(request.url())) sent.push(...(request.postDataJSON() as { start_at: string; end_at: string }[]))
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/schedule/new?date=2026-12-10', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const form = page.locator('form.fhnew')
  await form.getByLabel('Title', { exact: true }).fill('Pour footings', { timeout: 30_000 })
  await form.getByLabel('Time', { exact: true }).fill('15:00')
  const length = form.getByRole('group', { name: 'Length' })
  await length.getByRole('button', { name: 'All day', exact: true }).click()
  await expect(length.getByRole('button', { name: 'All day', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(form.getByLabel('Time', { exact: true })).toHaveValue('07:00')
  await expect(length.getByText('Starts 7:00 am, ends 3:00 pm', { exact: true })).toBeVisible()
  await expect(length.getByText(/11:00 pm/)).toHaveCount(0)
  // Another time after All day is no longer the working day: Other says when it ends.
  await form.getByLabel('Time', { exact: true }).fill('09:00')
  await expect(length.getByRole('button', { name: 'All day', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(length.getByRole('button', { name: 'Other', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await length.getByRole('button', { name: 'All day', exact: true }).click()
  await form.getByRole('button', { name: 'Save visit', exact: true }).click()
  await expect.poll(() => sent.length).toBe(1)
  // The browser keeps Central time (playwright.config.ts).
  const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })
  expect([clock(sent[0].start_at), clock(sent[0].end_at)]).toEqual(['7:00 AM', '3:00 PM'])
})

// a11y-r1: on a desktop the crew section's Try again sat behind the sticky
// Save visit bar and the cover under it when it took the keyboard focus,
// and the page did not move to show it. Every stop now comes clear of the
// bar.
test.describe('keyboard focus is never hidden under the Save band', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop keyboard')

  for (const size of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }]) {
    for (const mode of ['day', 'night'] as const) {
      test(`on Add visit at ${size.width}x${size.height}, ${mode}`, async ({ context, page }) => {
        await signIn(context, { mode, tables: { fh_schedule: [] } })
        await context.route('**/api/org-members-list', (route) => route.fulfill({ status: 500, json: { ok: false } }))
        await page.setViewportSize(size)
        await page.goto('/schedule/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
        const retry = page.locator('.fhev-crew').getByRole('button', { name: 'Try again', exact: true })
        await expect(retry).toBeVisible({ timeout: 30_000 })
        await page.getByRole('heading', { level: 1, name: 'Add visit' }).focus()
        const stops: string[] = []
        let reachedRetry = false
        for (let i = 0; i < 80 && !reachedRetry; i += 1) {
          await page.keyboard.press('Tab')
          const at = await page.evaluate(() => {
            const el = document.activeElement as HTMLElement
            const form = document.querySelector('form.fhnew')!
            const band = form.querySelector('.fhnew-save')!
            if (!form.contains(el) || band.contains(el)) return null
            const r = el.getBoundingClientRect()
            const bar = band.getBoundingClientRect()
            return { name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30), top: Math.round(r.top), bottom: Math.round(r.bottom), barTop: Math.round(bar.top), retry: el.closest('.fhev-crew') !== null && el.textContent?.trim() === 'Try again' }
          })
          if (!at) continue
          stops.push(`${at.name} ${at.top}-${at.bottom} bar ${at.barTop}`)
          expect(at.bottom, `${at.name} is clear of the Save band: ${stops.join(' | ')}`).toBeLessThanOrEqual(at.barTop)
          reachedRetry = at.retry
        }
        expect(reachedRetry, stops.join(' | ')).toBe(true)
      })
    }
  }
})

// forms-5, from the review, on a desktop: Link to showed only None above
// the Save bar at 1366x768, with the other seven choices behind it.
test.describe('Link to on a desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop layout')
  for (const size of [{ width: 1366, height: 768 }, { width: 1440, height: 900 }]) {
    test(`at ${size.width}x${size.height} every choice shown takes its own press`, async ({ context, page }) => {
      await signIn(context)
      await page.setViewportSize(size)
      const at = await linkToChoices(page, false)
      for (const row of at.rows) expect(row.onRow, `${row.name} takes its own press, ${JSON.stringify(at)}`).toBe(true)
      expect(at.rows.filter((row) => row.shown >= 44).length, `whole choices shown, ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(3)
    })
  }
})

/** What a field says under it: the text its aria-describedby names. */
function messageOf(field: Locator) {
  return field.evaluate((el) => (el.getAttribute('aria-describedby') || '').split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' ').trim())
}

// forms-r2: the job section forms kept the older patterns. An empty change
// order got a dark toast over the bottom of the screen and no field error,
// with focus left on the button; Materials' + Add and Save expense went
// grey with nothing saying why. Each now stays live and says what is
// missing under the field, with focus moved there, as the create forms do.
test.describe('the job section forms say what is missing under the field', () => {
  test('an empty change order marks Title, then Amount, with no toast and no write', async ({ context, page }) => {
    await signIn(context, { tables: { fh_change_orders: [] } })
    const sent = writes(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/jobs/c-job1?tab=change_orders', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const region = page.getByRole('region', { name: 'Change orders workspace' })
    await region.getByRole('button', { name: 'Add', exact: true }).click({ timeout: 30_000 })
    const title = region.getByRole('textbox', { name: 'Title', exact: true })
    const amount = region.getByRole('textbox', { name: 'Amount', exact: true })
    const add = region.getByRole('button', { name: 'Add change order', exact: true })
    await add.click()
    await expect(title).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(() => messageOf(title)).toBe('Enter a title, such as Rot at SW corner.')
    await expect(title).toBeFocused()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    await title.fill('Extra footing')
    await expect(title).not.toHaveAttribute('aria-invalid', 'true')
    await add.click()
    await expect(amount).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(() => messageOf(amount)).toBe('Enter the amount, such as 1250.00. Use a minus sign for a credit.')
    await expect(amount).toBeFocused()
    // The $ sits inside the Amount field.
    await expect(page.locator('.fhc-field', { has: page.getByRole('textbox', { name: 'Amount', exact: true }) }).locator('.fhc-field__prefix')).toHaveText('$')
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    await page.waitForTimeout(300)
    expect(sent.filter((w) => w.includes('fh_change_orders'))).toEqual([])
  })

  test('Add on Materials stays live and asks for the material', async ({ context, page }) => {
    await signIn(context, { tables: { fh_materials: [] } })
    const sent = writes(page)
    await page.goto('/jobs/c-job1?tab=materials', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const name = page.getByRole('textbox', { name: 'Material', exact: true })
    await expect(name).toBeVisible({ timeout: 30_000 })
    const add = page.getByRole('button', { name: 'Add material', exact: true })
    await expect(add).toBeEnabled()
    expect(Number(await add.evaluate((el) => getComputedStyle(el).opacity))).toBe(1)
    await add.click()
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(() => messageOf(name)).toBe('Enter a material, such as 2x4 studs.')
    await expect(name).toBeFocused()
    await expect(name).toHaveAttribute('aria-required', 'true')
    // The unit cost is a money field, and Supplier carries no mark.
    await expect(page.locator('.fhc-field', { has: page.getByRole('textbox', { name: 'Unit cost', exact: true }) }).locator('.fhc-field__prefix')).toHaveText('$')
    await expect(page.getByRole('textbox', { name: 'Supplier', exact: true })).not.toHaveAttribute('placeholder', 'Optional')
    await page.waitForTimeout(300)
    expect(sent.filter((w) => w.includes('fh_materials'))).toEqual([])
  })

  test('Save expense stays live and asks what it was for', async ({ context, page }) => {
    await signIn(context, { tables: { fh_expenses: [] } })
    const sent = writes(page)
    await page.goto('/jobs/c-job1?tab=expenses', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'Add expense', exact: true }).click({ timeout: 30_000 })
    const form = page.getByRole('form', { name: 'New expense' })
    const save = form.getByRole('button', { name: 'Save expense', exact: true })
    await expect(save).toBeEnabled()
    await save.click()
    const description = form.getByRole('textbox', { name: 'Description', exact: true })
    await expect(description).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(() => messageOf(description)).toBe('Enter what it was for, such as Rebar and ties.')
    await expect(description).toBeFocused()
    // Both fields it cannot be saved without say Required at the right.
    await expect(form.locator('.fhc-field__required')).toHaveText(['Required', 'Required'])
    await expect(form.getByRole('textbox', { name: 'Amount', exact: true })).toHaveAttribute('aria-required', 'true')
    await page.waitForTimeout(300)
    expect(sent.filter((w) => w.includes('fh_expenses'))).toEqual([])
  })
})

/** A day from today in the browser's own zone, as a date field holds it. */
function dayFromToday(page: Page, days: number) {
  return page.evaluate((n) => {
    const d = new Date()
    d.setDate(d.getDate() + n)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }, days)
}

// forms-12, what the rescore left: Add visit and Set follow up have one tap
// dates, but a lead's Follow up on and New task's Due date were bare date
// fields, a picker to open for tomorrow.
test.describe('one tap dates on a lead follow up and a new task', () => {
  test('a lead follows up tomorrow with one tap', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/leads/l-lead1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const field = page.getByLabel('Follow up on', { exact: true })
    await expect(field).toBeVisible({ timeout: 30_000 })
    const picks = page.getByRole('group', { name: 'Quick dates' })
    await expect(picks.getByRole('button')).toHaveText(['Tomorrow', 'In 3 days', 'Next week'])
    for (const chip of await picks.getByRole('button').all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const tomorrow = await dayFromToday(page, 1)
    await picks.getByRole('button', { name: 'Tomorrow', exact: true }).click()
    // The tap saves the day, as picking it in the field does. (The mock
    // keeps no write, so the lead read again shows the day it had.)
    await expect.poll(() => sent.filter((w) => w.startsWith('PATCH fh_leads') && w.includes(`"follow_up_on":"${tomorrow}"`)).length).toBe(1)
  })

  test('a new task is due tomorrow with one tap', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/tasks', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'New task', exact: true }).click({ timeout: 30_000 })
    const form = page.getByRole('form', { name: 'New task' })
    const picks = form.getByRole('group', { name: 'Quick dates' })
    await expect(picks.getByRole('button')).toHaveText(['Today', 'Tomorrow', 'Next week'])
    for (const chip of await picks.getByRole('button').all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await picks.getByRole('button', { name: 'Tomorrow', exact: true }).click()
    await expect(form.getByLabel('Due date', { exact: true })).toHaveValue(await dayFromToday(page, 1))
    await expect(picks.getByRole('button', { name: 'Tomorrow', exact: true })).toHaveAttribute('aria-pressed', 'true')
  })

  // From the review: wrapped with its chips, the Due date label lost the
  // composer's label style, and read 16 px in the brighter ink beside
  // Task, Job and Assigned to at 14 px in the softer one.
  test('the Due date label looks like the other labels on New task, in Night', async ({ context, page }) => {
    await signIn(context, { mode: 'night' })
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/tasks', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'New task', exact: true }).click({ timeout: 30_000 })
    const form = page.getByRole('form', { name: 'New task' })
    const look = (text: string) => form.locator('label').filter({ hasText: text }).first().evaluate((el) => {
      const cs = getComputedStyle(el)
      return `${cs.fontSize} ${cs.color}`
    })
    await expect.poll(() => look('Due date')).toBe(await look('Assigned to'))
    expect(await look('Task')).toBe(await look('Assigned to'))
  })
})

// The three checks below book a visit on Dec 10, 2026. A later day starts
// at 8:00 (eventForm.ts), but once Dec 10 has passed the form starts at the
// next whole hour instead, so the visit no longer meets the one in its way.
// The clock is pinned to the morning of Dec 8, Central time, when that day
// was still ahead.
const BEFORE_THE_POUR = new Date('2026-12-08T15:00:00.000Z')

// flows-ops-19, what the rescore left: the visit in the way was named, but
// someone already on a visit at that time could not be ticked, so an owner
// on every job, or a small crew doing two short visits at one site, could
// not be put on the schedule truthfully. The box ticks now, the clash stays
// named with a link, and Save books them on both.
test('someone on another visit at that time can be ticked, and Save books them on both', async ({ context, page }) => {
  const pour = {
    id: 'v-pour', user_id: 'qa-user-1', org_id: 'org-1', contact_id: null, lead_id: null, quote_id: null, title: 'Pour driveway, crew A',
    description: null, recurring: null, status: 'scheduled', assigned_to: 'u-luis', assigned_user_ids: ['u-luis'],
    // 7:00 to 11:30 am in Central time.
    start_at: '2026-12-10T13:00:00.000Z', end_at: '2026-12-10T17:30:00.000Z', created_at: '2026-12-01T12:00:00.000Z'
  }
  await signIn(context, { tables: { fh_schedule: [pour] } })
  await context.route('**/api/org-members-list', (route) => route.fulfill({ json: { ok: true, org_id: 'org-1', caller_role: 'owner', invites: [], members: [
    { id: 'm1', user_id: 'qa-user-1', name: 'Dana Whitfield', email: 'dana@example.test', role: 'owner' },
    { id: 'm2', user_id: 'u-luis', name: 'Luis Ortega', email: 'luis@example.test', role: 'foreman' }
  ] } }))
  const posted: { assigned_user_ids?: string[] }[] = []
  await context.route('**/rest/v1/fh_schedule*', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const rows = route.request().postDataJSON() as { id: string; assigned_user_ids?: string[] }[]
    posted.push(...rows)
    return route.fulfill({ status: 201, json: rows.map((row) => ({ id: row.id })) })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(BEFORE_THE_POUR)
  await page.goto('/schedule/new?date=2026-12-10', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const form = page.locator('form.fhnew')
  await form.getByLabel('Title', { exact: true }).fill('Set forms', { timeout: 30_000 })
  await expect(form.getByLabel('Time', { exact: true })).toHaveValue('08:00')
  const crew = form.getByRole('region', { name: 'Crew allocation' })
  const luis = crew.locator('.fhev-crew__member').filter({ hasText: 'Luis Ortega' })
  await expect(luis).toContainText('Booked 7 to 11:30 am on Pour driveway, crew A')
  await expect(luis.getByRole('link', { name: 'Pour driveway, crew A' })).toHaveAttribute('href', '/schedule/v-pour/edit')
  const box = luis.getByRole('checkbox')
  await expect(box).toBeEnabled()
  await box.check()
  await expect(box).toBeChecked()
  await expect(crew).toContainText('1 assigned')
  await expect(crew.getByRole('status').filter({ hasText: 'Luis Ortega is on another visit at this time. Save books them on both.' })).toBeVisible()
  await form.getByRole('button', { name: 'Save visit', exact: true }).click()
  await expect.poll(() => posted.length).toBe(1)
  expect(posted[0].assigned_user_ids).toEqual(['u-luis'])
  await expect(page).toHaveURL(/\/schedule(\?|$)/)
})

// flows-ops-19, from the review: someone ticked on several visits at that
// time had only the first named in their row, then "and 1 more". The
// alert this replaced listed every visit in the way, each with its link,
// day and time. The list under the warning does that again.
test('every visit in the way of someone ticked is named, with its link, day and time', async ({ context, page }) => {
  const visit = (id: string, title: string, start_at: string, end_at: string) => ({
    id, user_id: 'qa-user-1', org_id: 'org-1', contact_id: null, lead_id: null, quote_id: null, title,
    description: null, recurring: null, status: 'scheduled', assigned_to: 'u-luis', assigned_user_ids: ['u-luis'],
    start_at, end_at, created_at: '2026-12-01T12:00:00.000Z'
  })
  // 7:00 to 11:30 am and 8:00 to 9:00 am in Central time.
  const pour = visit('v-pour', 'Pour driveway, crew A', '2026-12-10T13:00:00.000Z', '2026-12-10T17:30:00.000Z')
  const strip = visit('v-strip', 'Strip forms, crew B', '2026-12-10T14:00:00.000Z', '2026-12-10T15:00:00.000Z')
  await signIn(context, { tables: { fh_schedule: [pour, strip] } })
  await context.route('**/api/org-members-list', (route) => route.fulfill({ json: { ok: true, org_id: 'org-1', caller_role: 'owner', invites: [], members: [
    { id: 'm1', user_id: 'qa-user-1', name: 'Dana Whitfield', email: 'dana@example.test', role: 'owner' },
    { id: 'm2', user_id: 'u-luis', name: 'Luis Ortega', email: 'luis@example.test', role: 'foreman' }
  ] } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(BEFORE_THE_POUR)
  await page.goto('/schedule/new?date=2026-12-10', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const form = page.locator('form.fhnew')
  await form.getByLabel('Title', { exact: true }).fill('Set forms', { timeout: 30_000 })
  const crew = form.getByRole('region', { name: 'Crew allocation' })
  const luis = crew.locator('.fhev-crew__member').filter({ hasText: 'Luis Ortega' })
  await luis.getByRole('checkbox').check()
  await expect(crew.getByRole('status').filter({ hasText: 'Luis Ortega is on another visit at this time.' })).toBeVisible()
  const clashes = crew.getByRole('list', { name: 'Visits in the way' }).getByRole('listitem')
  await expect(clashes).toHaveCount(2)
  await expect(clashes.nth(0)).toContainText('Luis Ortega')
  await expect(clashes.nth(0).getByRole('link', { name: 'Pour driveway, crew A' })).toHaveAttribute('href', '/schedule/v-pour/edit')
  await expect(clashes.nth(0)).toContainText('Dec 10')
  await expect(clashes.nth(0)).toContainText('7 to 11:30 am')
  await expect(clashes.nth(1).getByRole('link', { name: 'Strip forms, crew B' })).toHaveAttribute('href', '/schedule/v-strip/edit')
  await expect(clashes.nth(1)).toContainText('Dec 10')
  // A warning, not an alert: Save still books them on both.
  await expect(crew.getByRole('alert')).toHaveCount(0)
})

// flows-ops-19, from the review: until the owner applies the migration
// that lets one person be on two visits at once, the database still
// refuses it. The form said "Save books them on both", and the refusal
// then said to refresh availability, which contradicted it. The refusal
// now says what is true and what to do.
test('a database that still refuses double booking says so, naming who to take off', async ({ context, page }) => {
  const pour = {
    id: 'v-pour', user_id: 'qa-user-1', org_id: 'org-1', contact_id: null, lead_id: null, quote_id: null, title: 'Pour driveway, crew A',
    description: null, recurring: null, status: 'scheduled', assigned_to: 'u-luis', assigned_user_ids: ['u-luis'],
    start_at: '2026-12-10T13:00:00.000Z', end_at: '2026-12-10T17:30:00.000Z', created_at: '2026-12-01T12:00:00.000Z'
  }
  await signIn(context, { tables: { fh_schedule: [pour] } })
  await context.route('**/api/org-members-list', (route) => route.fulfill({ json: { ok: true, org_id: 'org-1', caller_role: 'owner', invites: [], members: [
    { id: 'm1', user_id: 'qa-user-1', name: 'Dana Whitfield', email: 'dana@example.test', role: 'owner' },
    { id: 'm2', user_id: 'u-luis', name: 'Luis Ortega', email: 'luis@example.test', role: 'foreman' }
  ] } }))
  await context.route('**/rest/v1/fh_schedule*', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, json: { code: '23P01', message: 'conflicting key value violates exclusion constraint "fh_schedule_allocations_scope_id_member_id_during_excl"', details: null, hint: null } })
    : route.fallback())
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(BEFORE_THE_POUR)
  await page.goto('/schedule/new?date=2026-12-10', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const form = page.locator('form.fhnew')
  await form.getByLabel('Title', { exact: true }).fill('Set forms', { timeout: 30_000 })
  const crew = form.getByRole('region', { name: 'Crew allocation' })
  await crew.locator('.fhev-crew__member').filter({ hasText: 'Luis Ortega' }).getByRole('checkbox').check()
  await expect(crew.getByRole('status').filter({ hasText: 'Save books them on both.' })).toBeVisible()
  await form.getByRole('button', { name: 'Save visit', exact: true }).click()
  await expect(form.getByText('This company still refuses double booking. Take Luis Ortega off this visit or change the time.')).toBeVisible()
  await expect(page.getByText(/Refresh availability/)).toHaveCount(0)
})
