// UI and UX re-audit, the Settings lane: craft-phone-22, forms-13, a11y-m4,
// forms-14, forms-m4, a11y-3, a11y-13 (the switch) and a11y-20.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn'
import { contrastOf } from './helpers/contrast'
import { USER } from '../../scripts/qa-mock.mjs'

const isPhone = (project: string) => project.startsWith('mobile')
// The sections of the open Settings tab (Preferences shows three).
const VISIBLE = '.fh-settings-section:not([hidden])'

/** Every profile write the page sends. */
function profileWrites(page: Page) {
  const writes: Record<string, unknown>[] = []
  page.on('request', (request) => {
    if (/\/rest\/v1\/profiles/.test(request.url()) && ['POST', 'PATCH'].includes(request.method())) writes.push(request.postDataJSON())
  })
  return writes
}

/** The text an element's aria-describedby points at. */
async function description(field: Locator) {
  const ids = (await field.getAttribute('aria-describedby')) || ''
  if (!ids) return ''
  return field.page().evaluate((list) => list.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim(), ids)
}

async function openSection(page: Page, section: string) {
  await page.goto(`/settings?section=${section}`)
  await expect(page.locator(VISIBLE).first()).toBeVisible({ timeout: 30_000 })
  if (section === 'rates') await expect(page.getByRole('group', { name: 'Concrete rates', exact: true })).toBeVisible({ timeout: 30_000 })
}

// craft-phone-22: six section tabs wrapped onto two lines, Settings had no
// Back although Workspace, which leads here, has one, and the fields were
// grey fills no other screen uses.
for (const mode of ['day', 'night'] as const) {
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test(`craft-phone-22: the sections sit on one line, the current one in view, at ${size.width} in ${mode}`, async ({ page, context }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'Phone layout')
      await signIn(context, { mode })
      await page.setViewportSize(size)
      await openSection(page, 'account')
      const nav = page.getByRole('navigation', { name: 'Settings sections' })
      const tabs = nav.getByRole('link')
      await expect(tabs).toHaveCount(6)
      const tops = await tabs.evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)))
      expect(new Set(tops).size, `tab tops ${tops.join(', ')}`).toBe(1)
      const current = nav.locator('[aria-current="page"]')
      await expect(current).toHaveText('Account')
      await expect.poll(() => current.evaluate((link) => {
        const tab = link.getBoundingClientRect()
        const row = link.parentElement!.getBoundingClientRect()
        return tab.left >= row.left - 1 && tab.right <= row.right + 1
      })).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
      // Opening a section keeps the row of tabs on screen, ready for the next.
      await page.waitForTimeout(600)
      await expect(nav).toBeInViewport({ ratio: 1 })

      await nav.getByRole('link', { name: 'Business', exact: true }).click()
      await expect(page).toHaveURL(/section=business/)
      await page.waitForTimeout(600)
      await expect(nav).toBeInViewport({ ratio: 1 })
      const company = page.getByRole('textbox', { name: 'Company name', exact: true })
      const look = await company.evaluate((field) => {
        const probe = document.createElement('div')
        probe.style.backgroundColor = 'var(--fh-paper)'
        probe.style.border = '1px solid var(--fh-edge-strong)'
        field.parentElement!.appendChild(probe)
        const want = getComputedStyle(probe)
        const got = getComputedStyle(field)
        const result = { background: got.backgroundColor, paper: want.backgroundColor, edge: got.borderTopColor, strong: want.borderTopColor, radius: got.borderTopLeftRadius }
        probe.remove()
        return result
      })
      expect(look.background).toBe(look.paper)
      expect(look.edge).toBe(look.strong)
      expect(look.radius).toBe('12px')
    })
  }
}

// The keyboard focus ring on a section tab keeps clear of its words and is
// not cut by the edge of the scrolling row.
test('craft-phone-22: a focused section tab has room around its words at 320 in night', async ({ page, context }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'Phone layout')
  await signIn(context, { mode: 'night' })
  await page.setViewportSize({ width: 320, height: 568 })
  await openSection(page, 'account')
  const nav = page.getByRole('navigation', { name: 'Settings sections' })
  for (const name of ['Business', 'Account']) {
    const tab = nav.getByRole('link', { name, exact: true })
    await tab.focus()
    await page.waitForTimeout(200)
    const ring = await tab.evaluate((link) => {
      const style = getComputedStyle(link)
      const offset = parseFloat(style.outlineOffset) || 0
      const width = parseFloat(style.outlineWidth) || 0
      const box = link.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(link.firstChild!)
      const words = range.getBoundingClientRect()
      const row = link.parentElement!.getBoundingClientRect()
      return {
        visible: link.matches(':focus-visible') && style.outlineStyle !== 'none' && width > 0,
        // The ring's inner edge to the words, each side.
        left: words.left - (box.left - offset),
        right: (box.right + offset) - words.right,
        // The ring's outer edge inside the row that clips it.
        clipped: box.left - offset - width < row.left - 0.5 || box.right + offset + width > row.right + 0.5
          || box.top - offset - width < row.top - 0.5 || box.bottom + offset + width > row.bottom + 0.5,
      }
    })
    expect(ring.visible, name).toBe(true)
    expect(ring.left, `${name} ring to words, left`).toBeGreaterThanOrEqual(4)
    expect(ring.right, `${name} ring to words, right`).toBeGreaterThanOrEqual(4)
    expect(ring.clipped, `${name} ring cut by the row`).toBe(false)
  }
})

test('craft-phone-22: Back leaves Settings for the screen the menu was opened on, after any section', async ({ page, context }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'Phone layout')
  await signIn(context)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/jobs')
  await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Open workspace menu' }).click()
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)
  const nav = page.getByRole('navigation', { name: 'Settings sections' })
  await nav.getByRole('link', { name: 'Documents', exact: true }).click()
  await expect(page).toHaveURL(/section=documents/)
  await nav.getByRole('link', { name: 'Payments', exact: true }).click()
  await expect(page).toHaveURL(/section=payments/)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page).toHaveURL(/\/jobs$/)
})

// forms-13 and forms-m4: a refused save was one toast over the form, the
// field was never marked, and the phone and website were never checked.
test('forms-13: every wrong value is marked at its own field at once, and focus goes to the first', async ({ page, context }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'Phone layout')
  await signIn(context)
  await page.setViewportSize({ width: 390, height: 844 })
  const writes = profileWrites(page)
  await openSection(page, 'documents')
  const phone = page.getByRole('textbox', { name: /^Company phone/ })
  const email = page.getByRole('textbox', { name: /^Company email/ })
  const website = page.getByRole('textbox', { name: /^Company website/ })
  await phone.fill('abc')
  await email.fill('not an email')
  await website.fill('my site')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()

  await expect(phone).toBeFocused()
  await expect(phone).toBeInViewport()
  for (const [field, message] of [
    [phone, 'Enter a phone number with at least seven digits, such as (555) 555-0100, or leave it blank.'],
    [email, 'Enter a company email such as office@yourcompany.com, or leave it blank.'],
    [website, 'Enter a website such as yourcompany.com, or leave it blank.'],
  ] as const) {
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(await description(field)).toBe(message)
  }
  await expect(page.getByText(/Couldn.t save/)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Your changes are saved' })).toHaveCount(0)
  expect(writes).toEqual([])
  // All three messages show at once: none sits under the floating Save.
  const save = (await page.getByRole('button', { name: 'Save changes', exact: true }).boundingBox())!
  const messages = await page.locator(`${VISIBLE} .fhc-field__error`).evaluateAll((nodes) => nodes.map((node) => {
    const box = node.getBoundingClientRect()
    return { text: node.textContent || '', top: box.top, bottom: box.bottom, left: box.left, right: box.right }
  }))
  expect(messages).toHaveLength(3)
  for (const message of messages) {
    const covered = message.bottom > save.y && message.top < save.y + save.height && message.right > save.x && message.left < save.x + save.width
    expect(covered, `${message.text} at ${Math.round(message.top)} to ${Math.round(message.bottom)}, Save at ${Math.round(save.y)}`).toBe(false)
    expect(message.bottom, message.text).toBeLessThanOrEqual(844)
  }

  // Each mark goes as soon as its value is right, and then the save goes through.
  await phone.fill('(615) 555-0100')
  await expect(phone).not.toHaveAttribute('aria-invalid', 'true')
  await expect(email).toHaveAttribute('aria-invalid', 'true')
  await email.fill('office@redclay.example')
  await website.fill('www.redclay.example')
  await expect(page.locator('[aria-invalid="true"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ company_phone: '(615) 555-0100', company_email: 'office@redclay.example', company_website: 'www.redclay.example' })
  await expect(page.getByRole('status').filter({ hasText: 'Your changes are saved' })).toBeVisible()
})

test('forms-m4: a phone and a website that are not one are not saved and not called saved', async ({ page, context }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'Phone layout')
  await signIn(context)
  await page.setViewportSize({ width: 390, height: 844 })
  const writes = profileWrites(page)
  await openSection(page, 'documents')
  const phone = page.getByRole('textbox', { name: /^Company phone/ })
  const website = page.getByRole('textbox', { name: /^Company website/ })
  await expect(page.getByRole('textbox', { name: /^Company email/ })).toHaveValue('office@parker.co')
  await phone.fill('abc')
  await website.fill('my site')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(phone).toHaveAttribute('aria-invalid', 'true')
  await expect(website).toHaveAttribute('aria-invalid', 'true')
  await expect(phone).toBeFocused()
  await page.waitForTimeout(500)
  expect(writes).toEqual([])
  await expect(page.getByText('Your changes are saved')).toHaveCount(0)
})

// a11y-m4: a refused Business save said why only in a toast.
test('a11y-m4: an empty company name is marked at the field, described, and focused', async ({ page, context }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'Phone layout')
  await signIn(context)
  await page.setViewportSize({ width: 390, height: 844 })
  const writes = profileWrites(page)
  await openSection(page, 'business')
  const company = page.getByRole('textbox', { name: 'Company name', exact: true })
  await company.fill('')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(company).toBeFocused()
  await expect(company).toHaveAttribute('aria-invalid', 'true')
  expect(await description(company)).toBe('Enter your company name. It shows on quotes and invoices.')
  await expect(page.getByText(/Couldn.t save/)).toHaveCount(0)
  expect(writes).toEqual([])
})

// The same save path: a write the server refuses is said in the page, and
// the toast is kept for a save that worked.
test('forms-13: a save the server refuses says so in the page, not in a toast', async ({ page, context }) => {
  await signIn(context)
  await context.route('**/rest/v1/profiles?*', (route) => route.request().method() === 'GET'
    ? route.fallback()
    : route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) }))
  await openSection(page, 'business')
  await page.getByRole('textbox', { name: 'Company name', exact: true }).fill('Red Clay Concrete')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't save business." })).toBeVisible()
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Unsaved business changes' })).toBeVisible()
  // With the name put back there is nothing to save, so no stale message.
  await page.getByRole('textbox', { name: 'Company name', exact: true }).fill('Parker Construction Company')
  await expect(page.getByRole('status').filter({ hasText: 'No unsaved changes in this section' })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't save business." })).toHaveCount(0)
})

// On a phone the status line scrolls away with the top of the page, and
// most fields sit below it: the refusal is said where the thumb is, by Save,
// and only there, so it is read out once.
test('forms-13: a refused save after scrolling down is said on screen, by Save', async ({ page, context }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'Phone layout')
  await signIn(context)
  await page.setViewportSize({ width: 390, height: 844 })
  await context.route('**/rest/v1/profiles?*', (route) => route.request().method() === 'GET'
    ? route.fallback()
    : route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) }))
  await openSection(page, 'documents')
  const license = page.getByRole('textbox', { name: /^License number/ })
  await license.evaluate((field) => field.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await license.fill('GC-99999')
  const save = page.getByRole('button', { name: 'Save changes', exact: true })
  await save.click()
  const alert = page.getByRole('alert').filter({ hasText: "Couldn't save documents." })
  await expect(alert).toHaveCount(1)
  await expect(alert).toBeInViewport({ ratio: 1 })
  const said = (await alert.boundingBox())!
  const button = (await save.boundingBox())!
  expect(said.y + said.height, 'the message sits above Save').toBeLessThanOrEqual(button.y)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  await expect(license).toHaveValue('GC-99999')
  // Put back as it was, nothing is left to save, and the message goes.
  await license.fill('')
  await expect(alert).toHaveCount(0)
  await expect(save).toHaveCount(0)
})

// forms-14: example text named another company, its town and its Zelle
// address, and used a middle dot as punctuation.
test('forms-14: no example text shows another company, town or payment address', async ({ page, context }) => {
  await signIn(context)
  const placeholders: string[] = []
  for (const section of ['business', 'documents', 'payments', 'rates', 'preferences']) {
    await openSection(page, section)
    await page.waitForTimeout(300)
    placeholders.push(...await page.locator(`${VISIBLE} :is(input, textarea)[placeholder]`).evaluateAll((fields) => fields.map((field) => field.getAttribute('placeholder') || '')))
  }
  expect(placeholders.length).toBeGreaterThan(8)
  for (const text of placeholders) {
    expect(text, text).not.toMatch(/Parker|Murfreesboro|parkerconstruction|·/i)
  }
})

// a11y-3: field edges of 1.35 to 1 and placeholders of 3.17 to 1. Account
// has the Workspace picker (shown with two workspaces) and, after "Delete my
// account", the field that takes DELETE.
const TWO_WORKSPACES = {
  org_members: [
    { id: 'm1', org_id: 'org-1', user_id: USER.id, role: 'owner', revoked_at: null, joined_at: '2026-09-01T00:00:00Z', default_hourly_rate: null, status: 'active' },
    { id: 'm9', org_id: 'org-9', user_id: USER.id, role: 'crew', revoked_at: null, joined_at: '2026-03-01T00:00:00Z', default_hourly_rate: null, status: 'active' },
  ],
  organizations: [
    { id: 'org-1', name: 'Parker Construction', slug: null },
    { id: 'org-9', name: 'Ridgeback Paving', slug: null },
  ],
}
for (const mode of ['day', 'night'] as const) {
  test(`a11y-3: every Settings field edge reads at 3 to 1 and its example text at 4.5 to 1 in ${mode}`, async ({ page, context }, testInfo) => {
    test.setTimeout(120_000)
    await signIn(context, { mode, tables: TWO_WORKSPACES })
    await page.setViewportSize(isPhone(testInfo.project.name) ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    const failures: string[] = []
    const seen: string[] = []
    let measured = 0
    for (const section of ['business', 'documents', 'payments', 'rates', 'preferences', 'account']) {
      await openSection(page, section)
      await page.waitForTimeout(300)
      if (section === 'account') {
        await expect(page.getByRole('combobox', { name: 'Workspace' })).toBeVisible()
        await page.getByRole('button', { name: 'Delete my account', exact: true }).click()
        await expect(page.getByRole('textbox', { name: 'Type DELETE to confirm account deletion' })).toBeVisible()
      }
      const fields = page.locator(`${VISIBLE} :is(input:not([type="color"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select, textarea)`)
      // Measure once the entrance fade has finished.
      await expect.poll(() => fields.last().evaluate((el) => {
        let opacity = 1
        for (let node: Element | null = el; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity)
        return opacity
      })).toBe(1)
      for (const field of await fields.all()) {
        if (!await field.isVisible()) continue
        measured += 1
        const name = `${section} ${await field.getAttribute('aria-label') || await field.getAttribute('placeholder') || await field.evaluate((el) => (el as HTMLInputElement).labels?.[0]?.textContent || el.tagName)}`
        seen.push(name)
        const edge = await contrastOf(field, 'border')
        if (edge < 3) failures.push(`${name} edge ${edge.toFixed(2)}`)
        if (await field.getAttribute('placeholder')) {
          const hint = await contrastOf(field, 'placeholder')
          if (hint < 4.5) failures.push(`${name} placeholder ${hint.toFixed(2)}`)
        }
      }
    }
    expect(measured).toBeGreaterThan(40)
    expect(seen.filter((name) => name.startsWith('account Workspace'))).toHaveLength(1)
    expect(seen).toContain('account Type DELETE to confirm account deletion')
    expect(failures).toEqual([])
  })
}

// a11y-13, the switch part: the reminder switch answered only on 32 by 20,
// and a tap on its words did nothing.
test('a11y-13: the reminder switch answers on 44 px and on its words', async ({ page, context }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'Phone layout')
  await signIn(context)
  await page.setViewportSize({ width: 390, height: 844 })
  await openSection(page, 'preferences')
  const toggle = page.getByRole('switch', { name: 'Set a reminder when a quote is sent' })
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  const box = (await toggle.boundingBox())!
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const hits = await page.evaluate(({ centre }) => {
    const control = document.querySelector('[role="switch"][aria-label="Set a reminder when a quote is sent"]')!
    return [[-21.8, 0], [21.8, 0], [0, -21.8], [0, 21.8]].map(([dx, dy]) => {
      const hit = document.elementFromPoint(centre.x + dx, centre.y + dy)
      return Boolean(hit && control.contains(hit))
    })
  }, { centre })
  expect(hits).toEqual([true, true, true, true])
  await page.getByText('Set reminder when quote is sent', { exact: true }).click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await page.getByText('Off', { exact: true }).click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
})

// a11y-20: the owner's own name, company and address had no autocomplete.
test("a11y-20: the owner's own details carry their autocomplete purpose", async ({ page, context }) => {
  await signIn(context)
  await openSection(page, 'business')
  await expect(page.getByRole('textbox', { name: /^Display name/ })).toHaveAttribute('autocomplete', 'name')
  await expect(page.getByRole('textbox', { name: 'Company name', exact: true })).toHaveAttribute('autocomplete', 'organization')
  await openSection(page, 'documents')
  await expect(page.getByRole('textbox', { name: /^Company address/ })).toHaveAttribute('autocomplete', 'street-address')
  await expect(page.getByRole('textbox', { name: /^Company phone/ })).toHaveAttribute('autocomplete', 'tel')
  await expect(page.getByRole('textbox', { name: /^Company email/ })).toHaveAttribute('autocomplete', 'email')
  await expect(page.getByRole('textbox', { name: /^Company website/ })).toHaveAttribute('autocomplete', 'url')
})
