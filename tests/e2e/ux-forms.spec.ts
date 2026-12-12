// The create screens, as one careful form (the forms lane of the UI and UX
// audit). Every screen here is built on CreateShell and Field, so each rule
// is checked on several screens to show it comes from the shared pieces.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { isReadOnlyRpc } from './helpers/readRpc.ts'
import { contrastOf } from './helpers/contrast.ts'

async function open(page: Page, path: string, heading: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30_000 })
}

/** Every write the page sends to the mock, as "METHOD table". */
function writes(page: Page) {
  const sent: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/rest/v1/') || ['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return
    if (isReadOnlyRpc(request.url())) return
    sent.push(`${request.method()} ${url.pathname.replace('/rest/v1/', '')}`)
  })
  return sent
}

function focusedLabel(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || !el.id) return el?.tagName ?? ''
    return document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim() ?? el.tagName
  })
}

// forms-1 and flows-sales-9: on a phone the keyboard's Return key saved the
// whole record from the first field, so a half typed name became a client
// and an empty quote. Return now moves to the next field, and only the last
// field saves.
test.describe('Return on a phone keyboard', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone keyboard')

  test('Return in the client field of New quote picks the one match and moves on, saving nothing', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await open(page, '/quotes/new', 'New quote')
    const client = page.getByRole('combobox', { name: /^Customer/ })
    await client.fill('Je')
    await expect(page.getByRole('option', { name: /Jeff Roy/ })).toBeVisible()
    await expect(client).toHaveAttribute('enterkeyhint', 'next')
    await client.press('Enter')
    await expect(page.getByLabel('Title')).toBeFocused()
    await expect(page.getByText('Saves to Jeff Roy.')).toBeVisible()
    await page.waitForTimeout(400)
    await expect(page).toHaveURL(/\/quotes\/new$/)
    expect(sent).toEqual([])
  })

  test('Return with several matches marks the first, and the next Return picks it', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [
      { id: 'cl-1', name: 'Jordan Taylor', phone: '555-0101', address: '10 North Street', user_id: 'qa-user-1', org_id: 'org-1' },
      { id: 'cl-2', name: 'Jordan Reed', phone: '555-0102', address: '20 South Street', user_id: 'qa-user-1', org_id: 'org-1' }
    ] } })
    const sent = writes(page)
    await open(page, '/quotes/new', 'New quote')
    const client = page.getByRole('combobox', { name: /^Customer/ })
    await client.fill('Jordan')
    const matches = page.getByRole('listbox', { name: 'Matching customers' }).getByRole('option')
    await expect(matches).toHaveCount(2)
    await client.press('Enter')
    await expect(matches.first()).toHaveAttribute('aria-selected', 'true')
    await expect(client).toBeFocused()
    await client.press('Enter')
    await expect(page.getByText('Saves to Jordan Taylor.')).toBeVisible()
    await expect(page.getByLabel('Title')).toBeFocused()
    await expect(page).toHaveURL(/\/quotes\/new$/)
    expect(sent).toEqual([])
  })

  test('Return after a name on New lead moves to Phone and saves nothing', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await open(page, '/leads/new', 'New lead')
    const name = page.getByRole('combobox', { name: /^Name/ })
    await name.fill('Pat Lindqvist')
    await name.press('Enter')
    await expect(page.getByLabel('Phone')).toBeFocused()
    await page.waitForTimeout(400)
    await expect(page).toHaveURL(/\/leads\/new$/)
    expect(sent).toEqual([])
  })

  test('Return after a name on New client moves to Company and saves nothing', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await open(page, '/clients/new', 'New customer')
    await page.getByLabel('Name').fill('Maria Lopez')
    await page.getByLabel('Name').press('Enter')
    await expect(page.getByLabel('Company')).toBeFocused()
    await page.waitForTimeout(400)
    await expect(page).toHaveURL(/\/clients\/new$/)
    expect(sent).toEqual([])
  })

  test('Return after a title on Add event moves on and schedules nothing', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await open(page, '/schedule/new', 'Add visit')
    const title = page.getByLabel('Title')
    await title.fill('Pour footings')
    await title.press('Enter')
    await expect(title).not.toBeFocused()
    expect(await page.evaluate(() => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName ?? ''))).toBe(true)
    await page.waitForTimeout(400)
    await expect(page).toHaveURL(/\/schedule\/new$/)
    expect(sent).toEqual([])
  })

  test('the key reads next on every field but the last, which reads done and saves', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await open(page, '/subs/new', 'New sub')
    const name = page.getByLabel('Name')
    await name.click()
    await name.fill('Ace Pumping')
    await expect(name).toHaveAttribute('enterkeyhint', 'next')
    await name.press('Enter')
    await expect(page.getByLabel('Trade')).toBeFocused()
    await expect(page.getByLabel('Trade')).toHaveAttribute('enterkeyhint', 'next')
    await page.getByLabel('Trade').press('Enter')
    const phone = page.getByLabel('Phone')
    await expect(phone).toBeFocused()
    await expect(phone).toHaveAttribute('enterkeyhint', 'done')
    expect(sent).toEqual([])
    await phone.press('Enter')
    await expect.poll(() => sent).toEqual(['POST fh_subs'])
  })

  test('Return in a notes box is a new line, not a save', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await open(page, '/clients/new', 'New customer')
    await page.getByLabel('Name').fill('Maria Lopez')
    const notes = page.getByLabel('Notes')
    await notes.click()
    await page.keyboard.type('Gate code 4411')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Dog in yard')
    await expect(notes).toHaveValue('Gate code 4411\nDog in yard')
    expect(sent).toEqual([])
  })
})

test('Enter on a desktop keyboard still saves the form', async ({ context, page, isMobile }) => {
  test.skip(isMobile, 'Desktop keyboard')
  await signIn(context)
  const sent = writes(page)
  await open(page, '/subs/new', 'New sub')
  await page.getByLabel('Name').fill('Ace Pumping')
  await page.getByLabel('Name').press('Enter')
  await expect.poll(() => sent).toEqual(['POST fh_subs'])
})

// Review of forms-1: on a desk keyboard Enter in the client field still
// saved a half typed name as a new client, and a draft quote or a lead,
// while a match was showing under it. Enter there picks the one match, or
// marks the first of several, as it does on a phone; only a form with no
// match showing saves from Enter.
test('Enter on a desktop keyboard in the client field picks the match showing instead of saving the typed name', async ({ context, page, isMobile }) => {
  test.skip(isMobile, 'Desktop keyboard')
  await signIn(context)
  const sent = writes(page)
  await open(page, '/quotes/new', 'New quote')
  const client = page.getByRole('combobox', { name: 'Customer', exact: true })
  await client.fill('Je')
  await expect(page.getByRole('option', { name: /Jeff Roy/ })).toBeVisible()
  await client.press('Enter')
  await expect(page.getByText('Saves to Jeff Roy.')).toBeVisible()
  await expect(page.getByLabel('Title', { exact: true })).toBeFocused()
  await page.waitForTimeout(400)
  await expect(page).toHaveURL(/\/quotes\/new$/)
  expect(sent).toEqual([])

  await open(page, '/leads/new', 'New lead')
  const name = page.getByRole('combobox', { name: 'Name', exact: true })
  await name.fill('Je')
  await expect(page.getByRole('option', { name: /Jeff Roy/ })).toBeVisible()
  await name.press('Enter')
  await expect(name).toHaveValue('Jeff Roy')
  await page.waitForTimeout(400)
  await expect(page).toHaveURL(/\/leads\/new$/)
  expect(sent).toEqual([])
})

test('Enter on a desktop keyboard with several matches marks the first, and the next Enter picks it', async ({ context, page, isMobile }) => {
  test.skip(isMobile, 'Desktop keyboard')
  await signIn(context, { tables: { fh_clients: [
    { id: 'cl-1', name: 'Jordan Taylor', phone: '555-0101', address: '10 North Street', user_id: 'qa-user-1', org_id: 'org-1' },
    { id: 'cl-2', name: 'Jordan Reed', phone: '555-0102', address: '20 South Street', user_id: 'qa-user-1', org_id: 'org-1' }
  ] } })
  const sent = writes(page)
  await open(page, '/jobs/new', 'New job')
  const client = page.getByRole('combobox', { name: 'Customer', exact: true })
  await client.fill('Jordan')
  const matches = page.getByRole('listbox', { name: 'Matching customers' }).getByRole('option')
  await expect(matches).toHaveCount(2)
  await client.press('Enter')
  await expect(matches.first()).toHaveAttribute('aria-selected', 'true')
  await expect(client).toBeFocused()
  await client.press('Enter')
  await expect(page.getByText('Saves to Jordan Taylor.')).toBeVisible()
  await expect(page.getByLabel('Address', { exact: true })).toHaveValue('10 North Street')
  await page.waitForTimeout(400)
  await expect(page).toHaveURL(/\/jobs\/new$/)
  expect(sent).toEqual([])
})

// forms-2 and craft-wide-1: on a desktop and an iPad the create forms shrank
// to the width of their longest word (230 px fields on New lead) and every
// form had its own width. They are one 640 px column now, on every screen.
const CREATE_SCREENS = [
  ['/leads/new', 'New lead'],
  ['/clients/new', 'New customer'],
  ['/quotes/new', 'New quote'],
  ['/jobs/new', 'New job'],
  ['/invoices/new', 'New invoice'],
  ['/miles/new', 'Log miles'],
  ['/subs/new', 'New sub'],
  ['/schedule/new', 'Add visit']
] as const

test.describe('create forms on a wide screen', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop and iPad widths')

  function measure(page: Page) {
    return page.evaluate(() => {
      const form = document.querySelector('form.fhnew')!.getBoundingClientRect()
      const main = document.querySelector('#fh-main')!.getBoundingClientRect()
      const field = document.querySelector('form.fhnew .fhc-field__control')!.getBoundingClientRect()
      const save = document.querySelector('form.fhnew button[type=submit]')!.getBoundingClientRect()
      return {
        form: Math.round(form.width),
        field: Math.round(field.width),
        save: Math.round(save.width),
        offCentre: Math.abs(Math.round(form.left + form.width / 2 - (main.left + main.width / 2)))
      }
    })
  }

  for (const [width, height] of [[1440, 900], [1180, 820], [1024, 1366], [900, 800]] as const) {
    test(`every create form is the same 640 px column at ${width}x${height}`, async ({ context, page }) => {
      await signIn(context)
      await page.setViewportSize({ width, height })
      for (const [path, heading] of CREATE_SCREENS) {
        await open(page, path, heading)
        const m = await measure(page)
        expect(m, path).toEqual({ form: 640, field: 584, save: 584, offCentre: expect.any(Number) })
        expect(m.offCentre, `${path} is centred`).toBeLessThanOrEqual(2)
      }
    })
  }

  test('on an iPad held upright the column stops at 640 px instead of running edge to edge', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 820, height: 1180 })
    for (const [path, heading] of CREATE_SCREENS) {
      await open(page, path, heading)
      const m = await measure(page)
      expect(m.form, path).toBe(640)
      expect(m.offCentre, `${path} is centred`).toBeLessThanOrEqual(2)
    }
  })

  test('a full address and a full sentence fit in their fields on New lead', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, '/leads/new', 'New lead')
    const address = page.getByLabel('Address')
    await address.fill('1408 Willow Bend Dr, Broken Arrow, OK 74012')
    const need = page.getByLabel('What they need')
    await need.fill('Tear out the cracked driveway and repour with rebar')
    for (const field of [address, need]) {
      const { clientWidth, scrollWidth } = await field.evaluate((el) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }))
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
    }
  })
})

// forms-5 and flows-sales-20: Save was at the end of the form, under the
// dock when New lead opened and under the keyboard while typing. It is a
// bar now that stays above the dock and rides above the keyboard.

/** Where Save sits against the screen, the dock and whatever is painted over it. */
function saveInView(page: Page) {
  return page.evaluate(() => {
    const save = document.querySelector<HTMLElement>('form.fhnew button[type=submit]')!
    const r = save.getBoundingClientRect()
    const dock = document.querySelector('.fhs-dock:not(.is-hidden)')?.getBoundingClientRect()
    // The plaster fade the shell paints over the page above the dock.
    const fade = parseFloat(getComputedStyle(document.body, '::after').height) || 0
    const x = r.left + r.width / 2
    const hit = (y: number) => y >= 0 && y < window.innerHeight && save.contains(document.elementFromPoint(x, y))
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      height: Math.round(r.height),
      dockTop: dock ? Math.round(dock.top) : null,
      fadeTop: Math.round(window.innerHeight - fade),
      screen: window.innerHeight,
      clear: hit(r.top + 2) && hit(r.top + r.height / 2) && hit(r.bottom - 2)
    }
  })
}

// A phone keyboard, as iOS Safari and Chrome on Android draw it: the page
// keeps its height and only the visual viewport shrinks, to about 55
// percent of the screen (the same way tests/e2e/mobile-ui-ux.spec.ts does).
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

test.describe('Save stays in view on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone layout')

  for (const [width, height] of [[390, 844], [375, 667]] as const) {
    test(`Save is on screen above the dock when a create form opens at ${width}x${height}`, async ({ context, page }) => {
      await signIn(context)
      await page.setViewportSize({ width, height })
      for (const [path, heading] of CREATE_SCREENS) {
        await open(page, path, heading)
        await page.waitForTimeout(300)
        const at = await saveInView(page)
        expect(at.dockTop, `${path}: the dock is showing`).not.toBeNull()
        expect(at.bottom, `${path}: ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.dockTop!)
        expect(at.bottom, `${path}: Save is not washed out by the dock's fade, ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.fadeTop)
        expect(at.top, path).toBeGreaterThan(0)
        expect(at.height, path).toBe(52)
        expect(at.clear, `${path}: nothing is painted over Save, ${JSON.stringify(at)}`).toBe(true)
      }
    })
  }

  test('Save stays put as a long form scrolls, and rests at the end of the form', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 375, height: 667 })
    await open(page, '/leads/new', 'New lead')
    const first = await saveInView(page)
    await page.evaluate(() => window.scrollBy(0, 120))
    await page.waitForTimeout(200)
    const scrolled = await saveInView(page)
    expect(scrolled.clear).toBe(true)
    expect(scrolled.top).toBe(first.top)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(200)
    const end = await saveInView(page)
    expect(end.clear).toBe(true)
    expect(end.bottom).toBeLessThanOrEqual(end.dockTop!)
    // The last field is not left under the bar.
    const source = await page.getByLabel(/^Source/).evaluate((el) => Math.round(el.getBoundingClientRect().bottom))
    expect(source).toBeLessThanOrEqual(end.top)
  })

  test('Save rides above the keyboard, clear of the field being typed in', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/leads/new', 'New lead')
    await page.waitForTimeout(300)
    for (const label of [/^Name/, 'Phone', 'Email', 'Address', 'What they need', 'Notes']) {
      const field = typeof label === 'string' ? page.getByLabel(label) : page.getByRole('combobox', { name: label })
      await field.click()
      await keyboardUp(page)
      const at = await page.evaluate(() => {
        const vv = window.visualViewport!
        const save = document.querySelector('form.fhnew button[type=submit]')!.getBoundingClientRect()
        const field = document.activeElement!.getBoundingClientRect()
        return {
          visibleTop: Math.round(vv.offsetTop), visibleBottom: Math.round(vv.offsetTop + vv.height),
          saveTop: Math.round(save.top), saveBottom: Math.round(save.bottom),
          fieldTop: Math.round(field.top), fieldBottom: Math.round(field.bottom)
        }
      })
      const name = String(label)
      expect(at.saveBottom, `${name}: Save above the keyboard, ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.visibleBottom)
      expect(at.saveTop, `${name}: Save on screen, ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(at.visibleTop)
      expect(at.fieldBottom, `${name}: the field is above Save, ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.saveTop)
      expect(at.fieldTop, `${name}: the field is on screen, ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(at.visibleTop)
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
      await page.waitForTimeout(200)
    }
  })

  test('the install banner on the mobile site never covers Save', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/leads/new', 'New lead')
    await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt')))
    await page.waitForTimeout(400)
    expect((await saveInView(page)).clear).toBe(true)
    // The install offer is a row at the end of Today only (first-impression-18),
    // so a form never shows it.
    await expect(page.getByRole('region', { name: 'Install Fieldhorse' })).toHaveCount(0)
  })

  test('Save in the bar saves the lead', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 375, height: 667 })
    await open(page, '/leads/new', 'New lead')
    await page.getByRole('combobox', { name: /^Name/ }).fill('Mike Salas')
    await page.getByRole('button', { name: 'Save lead' }).tap()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/, { timeout: 30_000 })
  })
})

test('on a short laptop window Save is on screen when a create form opens, and does not move at the end', async ({ context, page, isMobile }) => {
  test.skip(isMobile, 'Desktop width')
  await signIn(context)
  await page.setViewportSize({ width: 1366, height: 768 })
  for (const [path, heading] of [['/leads/new', 'New lead'], ['/schedule/new', 'Add visit']] as const) {
    await open(page, path, heading)
    const first = await saveInView(page)
    expect(first.bottom, `${path}: ${JSON.stringify(first)}`).toBeLessThanOrEqual(first.screen)
    expect(first.clear, path).toBe(true)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(200)
    expect((await saveInView(page)).top, path).toBe(first.top)
  }
})

// The Save bar sits where a toast used to float, and an error toast stays
// until it is closed. After a failed save the next thing to do is tap Save
// again, so the toast sits above the bar instead of on it.
test('the error toast after a failed save sits above Save, not on it', async ({ context, page, isMobile }) => {
  await signIn(context, { tables: { fh_schedule: [] } })
  await context.route('**/rest/v1/fh_schedule*', (route) => route.request().method() === 'POST' ? route.abort('connectionreset') : route.fallback())
  const sizes = isMobile ? [[390, 844], [375, 667]] : [[900, 800], [1366, 768]]
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await open(page, '/schedule/new', 'Add visit')
    await page.getByLabel('Title', { exact: true }).fill('Site work')
    await page.locator('form.fhnew button[type=submit]').click()
    const toast = page.locator('[data-sonner-toast][data-type="error"]')
    await expect(toast).toBeVisible()
    await page.waitForTimeout(600)
    const at = await saveInView(page)
    const toastBox = await toast.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { top: Math.round(r.top), bottom: Math.round(r.bottom) }
    })
    const size = `${width}x${height}: ${JSON.stringify({ at, toastBox })}`
    expect(at.bottom, `${size}: Save is held in its bar`).toBeLessThan(at.screen)
    expect(at.clear, `${size}: nothing is painted over Save`).toBe(true)
    expect(toastBox.bottom <= at.top || toastBox.top >= at.bottom, `${size}: the toast and Save do not overlap`).toBe(true)
    expect(toastBox.top, `${size}: the toast is on screen`).toBeGreaterThan(0)
  }
})

// forms-7: a create form brought back yesterday's half typed work with no
// notice and no way to clear it. It says so now, with a Discard that asks
// for a second tap.
test.describe('a create form that brings back earlier work', () => {
  /** Leaves by the form's own Back, then opens the form again as a fresh page would. */
  async function leaveAndReopen(page: Page, path: string, heading: string) {
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('heading', { level: 1, name: heading })).toHaveCount(0)
    await open(page, path, heading)
  }

  async function discard(page: Page) {
    const notice = page.locator('.fh-draft-restored')
    await notice.getByRole('button', { name: 'Discard' }).click()
    const again = notice.getByRole('button', { name: 'Tap again to discard' })
    await expect(again).toBeVisible()
    // The second tap counts once it is clearly a decision, not a bounce.
    await page.waitForTimeout(600)
    await again.click()
    await expect(notice).toHaveCount(0)
  }

  const draftStored = (page: Page, kind: string) => page.evaluate((key) => localStorage.getItem(key) !== null, `fh:draft:${kind}`)

  test('New job says it restored unsaved changes, and Discard clears them', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/jobs/new', 'New job')
    await page.getByLabel('Title').fill('Shed slab')
    await page.getByLabel('Price').fill('4200')
    await leaveAndReopen(page, '/jobs/new', 'New job')
    await expect(page.getByLabel('Title')).toHaveValue('Shed slab')
    const notice = page.locator('.fh-draft-restored')
    await expect(notice).toContainText('Unsaved changes restored')
    await expect(notice).toHaveAttribute('role', 'status')
    // It sits under the title, above the first field.
    const order = await page.evaluate(() => {
      const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().top
      return top('.fhnew-title') < top('.fh-draft-restored') && top('.fh-draft-restored') < top('.fhnew-body .fhc-field__control')
    })
    expect(order).toBe(true)
    await discard(page)
    await expect(page.getByLabel('Title')).toHaveValue('')
    await expect(page.getByLabel('Price')).toHaveValue('')
    // Typing starts again in the first field, as on a fresh form.
    await expect(page.getByRole('combobox', { name: /^Customer/ })).toBeFocused()
    await page.waitForTimeout(700)
    expect(await draftStored(page, 'job')).toBe(false)
    // Nothing comes back the next time either.
    await leaveAndReopen(page, '/jobs/new', 'New job')
    await expect(page.getByLabel('Title')).toHaveValue('')
    await expect(notice).toHaveCount(0)
  })

  for (const [path, heading, field, kind] of [
    ['/leads/new', 'New lead', 'What they need', 'lead'],
    ['/clients/new', 'New customer', 'Company', 'client'],
    ['/quotes/new', 'New quote', 'Title', 'quote'],
    ['/invoices/new', 'New invoice', 'Description', 'invoice'],
    ['/miles/new', 'Log miles', 'Purpose', 'miles'],
    ['/subs/new', 'New sub', 'Trade', 'sub']
  ] as const) {
    test(`${heading} says so when it brings back what was typed`, async ({ context, page }) => {
      await signIn(context)
      await open(page, path, heading)
      await page.getByLabel(field).fill('Typed and left')
      await leaveAndReopen(page, path, heading)
      await expect(page.getByLabel(field)).toHaveValue('Typed and left')
      await expect(page.locator('.fh-draft-restored')).toContainText('Unsaved changes restored')
      await discard(page)
      await expect(page.getByLabel(field)).toHaveValue('')
      await page.waitForTimeout(700)
      expect(await draftStored(page, kind)).toBe(false)
    })
  }

  test('Discard also clears a client that was picked', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/quotes/new', 'New quote')
    const client = page.getByRole('combobox', { name: /^Customer/ })
    await client.fill('Je')
    await page.getByRole('option', { name: /Jeff Roy/ }).click()
    await expect(page.getByText('Saves to Jeff Roy.')).toBeVisible()
    await leaveAndReopen(page, '/quotes/new', 'New quote')
    await expect(client).toHaveValue('Jeff Roy')
    await expect(page.getByText('Saves to Jeff Roy.')).toBeVisible()
    await discard(page)
    await expect(client).toHaveValue('')
    await expect(page.getByText('Saves to Jeff Roy.')).toHaveCount(0)
  })

  test('a form that was only opened and left has nothing to restore', async ({ context, page }) => {
    await signIn(context)
    for (const [path, heading, kind] of [['/jobs/new', 'New job', 'job'], ['/leads/new', 'New lead', 'lead']] as const) {
      await open(page, path, heading)
      await page.waitForTimeout(700)
      await leaveAndReopen(page, path, heading)
      await page.waitForTimeout(300)
      await expect(page.locator('.fh-draft-restored')).toHaveCount(0)
      expect(await draftStored(page, kind)).toBe(false)
    }
  })

  test('a quote opened for a client keeps that client: it is not a draft, and Discard leaves it', async ({ context, page }) => {
    await signIn(context)
    const client = page.getByRole('combobox', { name: /^Customer/ })
    await open(page, '/quotes/new?client=cl-1', 'New quote')
    await expect(client).toHaveValue('Jeff Roy')
    await page.waitForTimeout(700)
    // Opened and left: the client the screen filled in is not unsaved work.
    await leaveAndReopen(page, '/quotes/new?client=cl-1', 'New quote')
    await expect(client).toHaveValue('Jeff Roy')
    await page.waitForTimeout(300)
    await expect(page.locator('.fh-draft-restored')).toHaveCount(0)
    // Typed and left: the title comes back with the notice, and Discard
    // goes back to the form as it opened, with the client still there.
    await page.getByLabel('Title').fill('Driveway replacement')
    await leaveAndReopen(page, '/quotes/new?client=cl-1', 'New quote')
    await expect(page.getByLabel('Title')).toHaveValue('Driveway replacement')
    await expect(page.locator('.fh-draft-restored')).toBeVisible()
    await expect(client).toHaveValue('Jeff Roy')
    await page.waitForTimeout(300)
    await discard(page)
    await expect(page.getByLabel('Title')).toHaveValue('')
    await expect(client).toHaveValue('Jeff Roy')
    await expect(page.getByText('Saves to Jeff Roy.')).toBeVisible()
  })
})

// nav-copy-10: opened as the first screen (a link, a notification tapped
// on a closed app), a create screen's Back pushed its parent onto the
// history, and the parent's Back came straight back to the form, for ever.
// Back now replaces the form with its parent, so the way out is one tap.
test.describe('Back on a create screen that was opened first', () => {
  const idx = (page: Page) => page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx ?? 0)

  for (const [path, heading] of [['/leads/new', 'New lead'], ['/quotes/new', 'New quote'], ['/jobs/new', 'New job']] as const) {
    test(`Back from ${path} goes to New once and never returns to the form`, async ({ context, page }) => {
      await signIn(context)
      await open(page, path, heading)
      const entries = await page.evaluate(() => window.history.length)
      await page.getByRole('button', { name: 'Back' }).click()
      await expect(page).toHaveURL(/\/new$/)
      await expect(page.getByRole('heading', { level: 1, name: 'New', exact: true })).toBeVisible()
      // The form was replaced, not stacked under New.
      expect(await idx(page)).toBe(0)
      expect(await page.evaluate(() => window.history.length)).toBe(entries)
      for (let tap = 0; tap < 3; tap += 1) {
        const back = page.getByRole('button', { name: 'Back' })
        if (await back.count() === 0) break
        await back.first().click()
        await page.waitForTimeout(300)
        expect(new URL(page.url()).pathname, `tap ${tap + 2}`).not.toBe(path)
      }
    })
  }

  test('Back from New sub opened first goes to the sub list and stays there', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/subs/new', 'New sub')
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/subs$/)
    expect(await idx(page)).toBe(0)
  })

  // The New chooser hands its place in history to the form it opens
  // (nav-copy-20, tests/e2e/ux-nav.spec.ts), so this one starts from the
  // Leads list's own New lead button.
  test('Back from a form reached inside the app still goes back one screen', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/leads', 'Leads')
    await page.getByRole('link', { name: 'New lead' }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: 'New lead' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/leads$/)
    expect(await idx(page)).toBe(0)
    // Forward still leads to the form: nothing was thrown away.
    await page.goForward()
    await expect(page).toHaveURL(/\/leads\/new$/)
  })
})

// forms-4: on a desktop, rolling the mouse wheel over a number field that
// had focus changed the number instead of scrolling the page: a job's
// Amount went from 33100 to 33097 and a rate's low price from 8 to 7.5.
// One handler for the whole app now lets the wheel scroll the page.
test.describe('the mouse wheel over a number field', () => {
  test.skip(({ isMobile }) => isMobile, 'A mouse wheel')

  async function rollOver(page: Page, field: ReturnType<Page['locator']>, notches: number) {
    const box = (await field.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let notch = 0; notch < notches; notch += 1) {
      await page.mouse.wheel(0, 100)
      await page.waitForTimeout(120)
    }
  }

  test('scrolls the job edit form and leaves Price as it was', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/jobs/c-job1?edit=1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const amount = page.getByRole('form', { name: 'Edit job details' }).getByLabel('Price', { exact: true })
    await expect(amount).toBeVisible({ timeout: 30_000 })
    await amount.click()
    await expect(amount).toBeFocused()
    const before = await amount.inputValue()
    const scrolled = await page.evaluate(() => window.scrollY)
    await rollOver(page, amount, 3)
    expect(await amount.inputValue()).toBe(before)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrolled)
  })

  test('leaves a rate in Settings at the price that was typed', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/settings#rates', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const low = page.getByRole('region', { name: 'Your rates.' }).getByRole('textbox', { name: 'Concrete low price', exact: true })
    await expect(low).toBeVisible({ timeout: 30_000 })
    await low.click()
    // Blurring formats whole dollars to cents. Check the actual price,
    // including fractional amounts, after the wheel scrolls the page.
    await low.fill('8.25')
    await expect(low).toBeFocused()
    await rollOver(page, low, 1)
    expect(Number(await low.inputValue())).toBe(8.25)
  })

  // A visit's length is picked from chips now (forms-12), so the visit
  // form's number field is the count of visits in a series.
  test('leaves the number of visits in a series as it was', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, '/schedule/new', 'Add visit')
    await page.getByRole('button', { name: 'Recurring series', exact: true }).click()
    const visits = page.getByLabel('Total visits', { exact: true })
    await visits.click()
    const before = await visits.inputValue()
    await rollOver(page, visits, 2)
    expect(await visits.inputValue()).toBe(before)
  })
})

// forms-m1: a number already in a field was not selected when the field
// took focus, so typing added to it. A deposit of 5000 typed into a payment
// prefilled with the 33100 balance read 331005000, and a four hour visit
// typed over the 60 minute default read 60240 and saved six weeks long.
test.describe('typing over a number that is already there', () => {
  async function typeOver(page: Page, field: ReturnType<Page['locator']>, typed: string, isMobile: boolean) {
    await expect(field).not.toHaveValue('')
    if (isMobile) await field.tap()
    else await field.click()
    await page.keyboard.type(typed)
  }

  test('a deposit typed into Log payment replaces the balance', async ({ context, page, isMobile }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    // The job's payment screen is the one payment form, titled Collect
    // payment from every door (forms-20).
    await open(page, '/jobs/c-job1/payment', 'Collect payment')
    const amount = page.getByLabel('Amount', { exact: true })
    await typeOver(page, amount, '5000', isMobile)
    await expect(amount).toHaveValue('5000')
    await expect(page.getByRole('button', { name: 'Record $5,000.00' })).toBeVisible()
    // A second press in the field that already has focus places the caret.
    if (isMobile) await amount.tap()
    else await amount.click()
    await page.waitForTimeout(100)
    expect(await amount.evaluate((el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!)).toBe(0)
  })

  test('a part payment typed into an invoice payment replaces what is owed', async ({ context, page, isMobile }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/invoices/inv1/payment', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const amount = page.locator('#fhinv-pay-amount')
    await expect(amount).toBeVisible({ timeout: 30_000 })
    await typeOver(page, amount, '2000', isMobile)
    await expect(amount).toHaveValue('2000')
    await expect(page.getByRole('button', { name: 'Record $2,000.00' })).toBeVisible()
  })

  // The minutes box that read 60240 is gone: a length is a chip, or an
  // end time under Other (forms-12). The visit form's number fields still
  // take a typed number in place of the default.
  test('a visit count typed over the default replaces it', async ({ context, page, isMobile }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/schedule/new', 'Add visit')
    await expect(page.getByLabel('Duration in minutes')).toHaveCount(0)
    await page.getByRole('button', { name: 'Recurring series', exact: true }).click()
    const visits = page.getByLabel('Total visits', { exact: true })
    await typeOver(page, visits, '12', isMobile)
    await expect(visits).toHaveValue('12')
  })

  // A new visit cannot run past a day now (its end is a time of day), but
  // one already saved that long, from an import or an older build, still
  // opens. It is questioned before it saves again.
  test('a visit longer than a day is questioned before it saves', async ({ context, page }) => {
    const start = new Date()
    start.setDate(start.getDate() + 1)
    start.setHours(8, 0, 0, 0)
    await signIn(context, { tables: { fh_schedule: [{
      id: 's-long', user_id: 'qa-user-1', org_id: 'org-1', contact_id: null, title: 'Pour footings', description: null,
      start_at: start.toISOString(), end_at: new Date(start.getTime() + 2 * 86_400_000).toISOString(), created_at: start.toISOString()
    }] } })
    const sent = writes(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/schedule/s-long/edit', 'Edit visit')
    const ends = page.getByLabel('Ends', { exact: true })
    await page.locator('form.fhnew button[type=submit]').click()
    await expect(ends).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('.fhc-field', { has: ends }).locator('.fhc-field__error')).toHaveText('A visit can be up to one full day.')
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    // A day or less is fine.
    await page.getByRole('button', { name: 'All day', exact: true }).click()
    await page.locator('form.fhnew button[type=submit]').click()
    await expect.poll(() => sent).toContain('PATCH fh_schedule')
  })
})

// forms-6: money fields showed bare digits, 33100 beside a helper and a
// button that read $33,100.00, and a six figure price was hard to check by
// eye. A dollar sign sits inside every money field now, and the figure is
// grouped once the field is left; while typing it is digits and one point.
test.describe('money fields', () => {
  /** The dollar sign drawn inside the field, and where it sits against the input. */
  function dollar(page: Page, field: ReturnType<Page['locator']>) {
    return page.locator('.fhc-field', { has: field }).locator('.fhc-field__prefix')
  }

  async function dollarInside(page: Page, field: ReturnType<Page['locator']>) {
    const sign = await dollar(page, field).boundingBox()
    const box = (await field.boundingBox())!
    expect(sign, 'a dollar sign is drawn').not.toBeNull()
    expect(sign!.x).toBeGreaterThanOrEqual(box.x)
    expect(sign!.x + sign!.width).toBeLessThan(box.x + 40)
    expect(sign!.y).toBeGreaterThanOrEqual(box.y)
    expect(sign!.y + sign!.height).toBeLessThanOrEqual(box.y + box.height)
  }

  test('a price on New job shows a dollar sign and groups its thousands once typed', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    const posted: Record<string, unknown>[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/rest/v1/fh_contacts') posted.push(request.postDataJSON())
    })
    await open(page, '/jobs/new', 'New job')
    const client = page.getByRole('combobox', { name: /^Customer/ })
    await client.fill('Je')
    await page.getByRole('option', { name: /Jeff Roy/ }).click()
    await page.getByLabel('Title', { exact: true }).fill('Shed slab')
    const price = page.getByLabel('Price', { exact: true })
    await price.fill('125000')
    await expect(price).toHaveValue('125000')
    await price.blur()
    await expect(price).toHaveValue('125,000.00')
    await dollarInside(page, price)
    await expect(dollar(page, price)).toHaveText('$')
    // Back in the field it is the plain figure, ready to be typed over.
    await price.focus()
    await expect(price).toHaveValue('125000')
    expect(await price.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 6])
    await price.blur()
    await page.locator('form.fhnew button[type=submit]').click()
    await expect.poll(() => posted.length).toBeGreaterThan(0)
    const row = (Array.isArray(posted[0]) ? posted[0][0] : posted[0]) as { amount?: number }
    expect(row.amount).toBe(125000)
  })

  for (const mode of ['day', 'night'] as const) {
    test(`the payment amount reads as money, ${mode}`, async ({ context, page }) => {
      await signIn(context, { mode })
      await page.setViewportSize({ width: 390, height: 844 })
      await open(page, '/jobs/c-job1/payment', 'Collect payment')
      const amount = page.getByLabel('Amount', { exact: true })
      await expect(amount).toHaveValue('33,100.00')
      await dollarInside(page, amount)
      expect(await contrastOf(dollar(page, amount)), 'the dollar sign is readable').toBeGreaterThanOrEqual(4.5)
    })
  }

  test('the invoice payment and New invoice amounts read as money', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/invoices/inv1/payment', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const owed = page.locator('#fhinv-pay-amount')
    await expect(owed).toHaveValue('6,400.00', { timeout: 30_000 })
    await dollarInside(page, owed)
    await open(page, '/invoices/new', 'New invoice')
    const amount = page.getByLabel('Amount', { exact: true })
    await amount.fill('1240.5')
    await amount.blur()
    await expect(amount).toHaveValue('1,240.50')
    await dollarInside(page, amount)
  })

  // Review of forms-6: the money look stopped at the create forms. A quote
  // line's Rate and Amount, an amount in Capture, a sub's rate and a
  // selection's price showed bare digits; and a money field given a type of
  // number could never read 1,240.50.
  test('a quote line\'s Rate and Amount read as money, and a letter never lands in them', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/quotes/q-quote', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'Add a line' }).click({ timeout: 30_000 })
    const editor = page.getByRole('form', { name: 'Add a line' })
    await editor.getByLabel('Description', { exact: true }).fill('Haul off spoils')
    await editor.getByLabel('Quantity', { exact: true }).fill('2')
    // Page wide, so the dollar sign is found beside each.
    const rate = page.getByLabel('Rate', { exact: true })
    const amount = page.getByLabel('Amount', { exact: true })
    await rate.fill('1240.5')
    await rate.blur()
    await expect(rate).toHaveValue('1,240.50')
    await expect(amount).toHaveValue('2,481.00')
    await dollarInside(page, rate)
    await dollarInside(page, amount)
    await rate.fill('12a')
    await expect(rate).toHaveValue('12')
    await rate.fill('1240.5')
    const saved = page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/rest/v1/fh_quote_items'))
    await editor.getByRole('button', { name: 'Add line', exact: true }).click()
    expect((await saved).postDataJSON()).toMatchObject({ rate: 1240.5, amount: 2481 })
  })

  test('a sub\'s rate on the job reads as money', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/jobs/c-job1?tab=subs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'Add sub' }).filter({ visible: true }).first().click({ timeout: 30_000 })
    await expect(page.getByRole('form', { name: 'New sub' })).toBeVisible()
    const rate = page.getByLabel('Rate', { exact: true })
    await rate.fill('1240.5')
    await rate.blur()
    await expect(rate).toHaveValue('1,240.50')
    await dollarInside(page, rate)
  })

  test('an amount in Capture reads as money', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/api/claude', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ kind: 'expense', summary: 'Lumber', job_id: 'c-job1', confidence: 0.9, amount: 1240.5, text: 'Lumber' }) }] })
    }))
    await page.goto('/capture', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('textbox', { name: 'Or type it' }).fill('Lumber 1240.50 for the Roy job')
    await page.getByRole('button', { name: 'File it', exact: true }).click()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const amount = page.getByLabel('Amount', { exact: true })
    await expect(amount).toHaveValue('1,240.50')
    await dollarInside(page, amount)
  })

  test('a selection\'s price reads as money, and keeps its point while typed', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/jobs/c-job1?tab=selections', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: '+ New selection', exact: true }).click({ timeout: 30_000 })
    await expect(page.getByRole('group', { name: 'Option 1', exact: true })).toBeVisible()
    const price = page.getByLabel('Price', { exact: true })
    await price.fill('12.')
    await expect(price).toHaveValue('12.')
    await price.fill('1240.5')
    await price.blur()
    await expect(price).toHaveValue('1,240.50')
    await dollarInside(page, price)
  })
})

// forms-15: phone fields took anything and never formatted. "call after 5"
// saved as the phone number, and the Call and Message links are built from
// it; 6155550142 stayed a run of ten digits. A phone number now reads the
// usual way once typed, and words are refused at the field.
test.describe('phone fields', () => {
  const PHONE_ERROR = 'Enter a phone number, such as 615 555 0142.'

  test('a ten digit number reads (615) 555-0142 once typed, and the plain digits come back to edit', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/clients/new', 'New customer')
    const phone = page.getByLabel('Phone', { exact: true })
    await phone.fill('6155550142')
    await phone.blur()
    await expect(phone).toHaveValue('(615) 555-0142')
    await phone.focus()
    await expect(phone).toHaveValue('6155550142')
    // A number from abroad, or one with an extension, stays as typed.
    await phone.fill('+44 20 7946 0958')
    await phone.blur()
    await expect(phone).toHaveValue('+44 20 7946 0958')
    await phone.fill('615 555 0142 x12')
    await phone.blur()
    await expect(phone).toHaveValue('615 555 0142 x12')
    await expect(phone).not.toHaveAttribute('aria-invalid', 'true')
  })

  // Review of forms-15: putting the plain digits back on focus dropped the
  // selection a Tab gives, so a new number typed over an old one was added
  // to its end (61555501426155550199) and saved that way outside a create
  // form.
  test('a filled phone field reached with Tab is all selected, so a new number replaces the old one', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/clients/new', 'New customer')
    const phone = page.getByLabel('Phone', { exact: true })
    await phone.click()
    await page.keyboard.type('6155550142')
    await page.keyboard.press('Tab')
    await expect(phone).toHaveValue('(615) 555-0142')
    await page.keyboard.press('Shift+Tab')
    await expect(phone).toBeFocused()
    await expect(phone).toHaveValue('6155550142')
    expect(await phone.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 10])
    await page.keyboard.type('6155550199')
    await expect(phone).toHaveValue('6155550199')
  })

  // The same, when the screen moves to the field rather than Tab, and when
  // a saved number is selected and typed over: the old number went to the
  // end of the new one (61555501826155550199).
  test('a filled phone field the screen moves to, or one selected whole, takes a new number in place of the old', async ({ context, page }) => {
    await signIn(context)
    await context.route('**/api/sub-portal-context', (route) => route.fulfill({ json: { matched_profiles: [{ id: 'sub-profile', name: 'Test subcontractor', phone: '6155550182' }] } }))
    await open(page, '/sub-portal/profile', 'Edit profile')
    const phone = page.getByLabel('Phone', { exact: true })
    await expect(phone).toHaveValue('(615) 555-0182')
    await phone.focus()
    await expect(phone).toHaveValue('6155550182')
    expect(await phone.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 10])
    await page.keyboard.type('6155550199')
    await expect(phone).toHaveValue('6155550199')
    await phone.blur()
    await expect(phone).toHaveValue('(615) 555-0199')
    await phone.fill('6155550142')
    await expect(phone).toHaveValue('6155550142')
  })

  test('words in Phone are refused with a plain sentence, and nothing saves', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    const posted: Record<string, unknown>[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/rest/v1/fh_clients') posted.push(request.postDataJSON())
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/clients/new', 'New customer')
    await page.getByLabel('Name', { exact: true }).fill('Avery Lane')
    const phone = page.getByLabel('Phone', { exact: true })
    await phone.fill('call after 5')
    await page.getByRole('button', { name: 'Save customer' }).click()
    await expect(phone).toHaveAttribute('aria-invalid', 'true')
    await expect(phone).toBeFocused()
    await expect(page.locator('.fhc-field', { has: phone }).locator('.fhc-field__error')).toHaveText(`${PHONE_ERROR} Put notes in Notes.`)
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    // Fixed, it saves the digits as typed.
    await phone.fill('6155550142')
    await expect(phone).not.toHaveAttribute('aria-invalid', 'true')
    await page.getByRole('button', { name: 'Save customer' }).click()
    await expect.poll(() => posted.length).toBeGreaterThan(0)
    const row = (Array.isArray(posted[0]) ? posted[0][0] : posted[0]) as { phone?: string }
    expect(row.phone).toBe('6155550142')
  })

  test('too few digits are refused on leaving the field, on New lead and New sub', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/leads/new', 'New lead')
    const leadPhone = page.getByLabel('Phone', { exact: true })
    await leadPhone.fill('555')
    await leadPhone.blur()
    await expect(page.locator('.fhc-field', { has: leadPhone }).locator('.fhc-field__error')).toHaveText(`${PHONE_ERROR} Put notes in Notes.`)
    await open(page, '/subs/new', 'New sub')
    await page.getByLabel('Name', { exact: true }).fill('Ace Pumping')
    const subPhone = page.getByLabel('Phone', { exact: true })
    await subPhone.fill('ask Dave')
    await page.getByRole('button', { name: 'Add sub' }).click()
    // New sub has no Notes, so the sentence does not point to one.
    await expect(page.locator('.fhc-field', { has: subPhone }).locator('.fhc-field__error')).toHaveText(PHONE_ERROR)
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
  })

  // Review of forms-15: outside a create form a phone field said the words
  // in it were wrong, and the form saved them anyway. Each form with a
  // phone field now refuses to save past one, says so at the field even
  // when it was never left, and moves there.
  // Review of forms-15: a wrong phone stopped the save before the form's
  // own checks ran, so an empty Name said so only on a second Save.
  for (const [path, heading, nameError] of [
    ['/clients/new', 'New customer', 'Enter a name.'],
    ['/leads/new', 'New lead', 'Enter a name.'],
    ['/subs/new', 'New sub', 'Enter the sub or company name.']
  ] as const) {
    test(`one Save on ${heading} shows a wrong phone and an empty name together`, async ({ context, page }) => {
      await signIn(context)
      await page.setViewportSize({ width: 390, height: 844 })
      const sent = writes(page)
      await open(page, path, heading)
      const phone = page.getByLabel('Phone', { exact: true })
      await phone.fill('call after 5')
      await page.locator('form.fhnew button[type=submit]').click()
      await expect(page.getByText(nameError, { exact: true })).toBeVisible()
      await expect(page.locator('.fhc-field', { has: page.getByLabel('Phone', { exact: true }) }).locator('.fhc-field__error')).toContainText(PHONE_ERROR)
      await page.waitForTimeout(500)
      expect(sent).toEqual([])
    })
  }

  test('the job Subs section refuses words in Phone and saves nothing', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await page.goto('/jobs/c-job1?tab=subs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'Add sub' }).filter({ visible: true }).first().click({ timeout: 30_000 })
    const form = page.getByRole('form', { name: 'New sub' })
    await form.getByLabel('Name', { exact: true }).fill('Ace Pumping')
    const phone = form.getByLabel('Phone', { exact: true })
    await phone.fill('ask Dave')
    // Enter in the field saves without leaving it first.
    await phone.press('Enter')
    await expect(phone).toHaveAttribute('aria-invalid', 'true')
    await expect(phone).toBeFocused()
    await expect(form.getByText(PHONE_ERROR, { exact: true })).toBeVisible()
    // The message makes Phone taller, and Rate beside it stays level with it.
    const top = (label: string) => form.getByLabel(label, { exact: true }).evaluate((el) => Math.round(el.getBoundingClientRect().top))
    expect(await top('Rate')).toBe(await top('Phone'))
    await page.waitForTimeout(500)
    expect(sent.filter((write) => write.includes('fh_subs'))).toEqual([])
    await phone.fill('6155550142')
    await form.getByRole('button', { name: 'Save sub' }).click()
    await expect.poll(() => sent).toContain('POST fh_subs')
  })

  test('a press on Save straight from a wrong phone lands on Save, which says why it will not save', async ({ context, page }) => {
    await signIn(context)
    const sent = writes(page)
    await page.goto('/jobs/c-job1?tab=subs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'Add sub' }).filter({ visible: true }).first().click({ timeout: 30_000 })
    const form = page.getByRole('form', { name: 'New sub' })
    await form.getByLabel('Name', { exact: true }).fill('Ace Pumping')
    const phone = form.getByLabel('Phone', { exact: true })
    await phone.fill('ask Dave')
    // Leaving Phone shows its message, which makes the form taller. The
    // message waits for the press to land, so Save does not move from under
    // it, and Save itself refuses and goes back to Phone.
    await form.getByRole('button', { name: 'Save sub' }).click()
    await expect(phone).toBeFocused()
    await expect(form.getByText(PHONE_ERROR, { exact: true })).toBeVisible()
    await page.waitForTimeout(500)
    expect(sent.filter((write) => write.includes('fh_subs'))).toEqual([])
  })

  test('Capture refuses words in a lead\'s Phone and saves nothing', async ({ context, page }) => {
    await signIn(context)
    await page.route('**/api/claude', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ kind: 'lead', summary: 'New lead', job_id: null, confidence: 0.9, name: 'Dana Whit', title: 'Patio' }) }] })
    }))
    const sent = writes(page)
    await page.goto('/capture', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('textbox', { name: 'Or type it' }).fill('Dana Whit wants a patio')
    await page.getByRole('button', { name: 'File it', exact: true }).click()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const phone = page.getByLabel('Phone', { exact: true })
    await phone.fill('call after 5')
    await phone.press('Enter')
    await expect(phone).toHaveAttribute('aria-invalid', 'true')
    await expect(phone).toBeFocused()
    await expect(page.locator('.fhc-field', { has: phone }).locator('.fhc-field__error')).toHaveText(PHONE_ERROR)
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    await phone.fill('6155550142')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => sent).toContain('POST fh_leads')
  })

  test('Capture opens a lead\'s fields when its Phone came back as words, and saves nothing', async ({ context, page }) => {
    await signIn(context)
    await page.route('**/api/claude', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ kind: 'lead', summary: 'New lead', job_id: null, confidence: 0.9, name: 'Dana Whit', phone: 'after 5', title: 'Patio' }) }] })
    }))
    const sent = writes(page)
    await page.goto('/capture', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('textbox', { name: 'Or type it' }).fill('Dana Whit wants a patio, call after 5')
    await page.getByRole('button', { name: 'File it', exact: true }).click()
    // Save straight away, without Edit.
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const phone = page.getByLabel('Phone', { exact: true })
    await expect(phone).toBeFocused()
    await expect(phone).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('.fhc-field', { has: phone }).locator('.fhc-field__error')).toHaveText(PHONE_ERROR)
    await page.waitForTimeout(500)
    expect(sent.filter((write) => write.includes('fh_leads'))).toEqual([])
  })

  test('the sub portal profile refuses words in Phone and saves nothing', async ({ context, page }) => {
    await signIn(context)
    await context.route('**/api/sub-portal-context', (route) => route.fulfill({ json: { matched_profiles: [{ id: 'sub-profile', name: 'Test subcontractor', phone: '6155550182' }] } }))
    const updates: string[] = []
    await context.route('**/api/sub-profile-update', (route) => { updates.push(route.request().url()); return route.fulfill({ json: { ok: true } }) })
    await open(page, '/sub-portal/profile', 'Edit profile')
    const phone = page.getByLabel('Phone', { exact: true })
    await phone.fill('ask Dave')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(phone).toHaveAttribute('aria-invalid', 'true')
    await expect(phone).toBeFocused()
    await page.waitForTimeout(500)
    expect(updates).toEqual([])
  })
})

// forms-19: on Invite teammate a mistyped email got "Enter the teammate's
// email." on a line under Role, away from the field, with the field not
// marked; with the keyboard that line took focus inside a 2 px box; and
// "zed@" went through. The field says what is wrong now, and keeps focus.
test.describe('Invite teammate', () => {
  test('a mistyped or missing email is marked at the field and says how to fix it', async ({ context, page }) => {
    await signIn(context)
    const sent: string[] = []
    page.on('request', (request) => { if (request.url().includes('/api/org-invite-create')) sent.push(request.url()) })
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/team/invite', 'Invite teammate')
    const email = page.getByLabel('Email', { exact: true })
    const message = page.locator('.fhc-field', { has: email }).locator('.fhc-field__error')
    for (const [typed, says] of [
      ['Zed Test', 'Enter an email like name@example.com.'],
      ['zed@', 'Enter an email like name@example.com.'],
      ['', 'Enter the teammate’s email.']
    ] as const) {
      await email.fill(typed)
      await email.press('Enter')
      await expect(email, typed).toHaveAttribute('aria-invalid', 'true')
      await expect(email, typed).toBeFocused()
      await expect(message, typed).toHaveText(says)
      expect(await email.getAttribute('aria-describedby'), typed).toContain(await message.getAttribute('id'))
      await expect(page.locator('.fhnew-error'), typed).toHaveCount(0)
    }
    // Typing again clears the mark.
    await email.fill('zed@example.com')
    await expect(email).not.toHaveAttribute('aria-invalid', 'true')
    expect(sent).toEqual([])
  })

  test('the lede lines up with the fields, and a failed invite line takes focus without a box', async ({ context, page }) => {
    await signIn(context)
    await context.route('**/api/org-invite-create', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong' }) }))
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/team/invite', 'Invite teammate')
    const lede = await page.locator('.fhnew-lede').evaluate((el) => Math.round(el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft)))
    const field = await page.getByLabel('Email', { exact: true }).evaluate((el) => Math.round(el.getBoundingClientRect().left))
    expect(lede).toBe(field)
    await page.getByLabel('Email', { exact: true }).fill('zed@example.com')
    await page.getByLabel('Email', { exact: true }).press('Enter')
    const line = page.locator('.fhnew-error')
    await expect(line).toBeVisible()
    await expect(line).toBeFocused()
    expect(await line.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none')
  })
})

// forms-16 and a11y-7: required and optional were marked four ways, and
// New job, quote, invoice, customer and event marked none of the fields
// they cannot save without, while New lead did. One rule now, from Field:
// a required field says Required beside its label and is aria-required,
// and an optional field carries no mark.
test.describe('required fields', () => {
  const NEEDS = [
    ['/jobs/new', 'New job', ['Customer', 'Title']],
    ['/quotes/new', 'New quote', ['Customer']],
    ['/invoices/new', 'New invoice', ['Amount', 'Customer']],
    ['/clients/new', 'New customer', ['Name']],
    ['/schedule/new', 'Add visit', ['Title']],
    ['/leads/new', 'New lead', ['Name']],
    ['/subs/new', 'New sub', ['Name']],
    ['/miles/new', 'Log miles', ['Miles']],
    ['/team/invite', 'Invite teammate', ['Email']]
  ] as const

  /** Every field on the form: its label without the mark, and how it is marked. */
  function fields(page: Page) {
    return page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('form.fhnew .fhnew-body :is(input, textarea, select)'))
      .filter((el) => el.getClientRects().length > 0 && el.id)
      .map((el) => {
        const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
        const mark = label?.closest('.fhc-field')?.querySelector('.fhc-field__required')
        return {
          name: label?.textContent?.trim() ?? '',
          label: label?.textContent?.trim() ?? '',
          marked: !!mark && mark.textContent === 'Required' && mark.getClientRects().length > 0,
          ariaRequired: el.getAttribute('aria-required') === 'true',
          invalid: el.getAttribute('aria-invalid') === 'true'
        }
      }))
  }

  for (const [path, heading, needed] of NEEDS) {
    test(`${heading} marks exactly the fields its save refuses`, async ({ context, page }) => {
      await signIn(context)
      await page.setViewportSize({ width: 390, height: 844 })
      await open(page, path, heading)
      const before = await fields(page)
      expect(before.filter((f) => f.marked).map((f) => f.name).sort(), 'marked Required').toEqual([...needed])
      expect(before.filter((f) => f.ariaRequired).map((f) => f.name).sort(), 'aria-required').toEqual([...needed])
      expect(before.filter((f) => /optional/i.test(f.label)).map((f) => f.label), 'no Optional marks').toEqual([])
      // The save, with nothing typed, refuses exactly those fields.
      await page.locator('form.fhnew button[type=submit]').click()
      await expect.poll(async () => (await fields(page)).filter((f) => f.invalid).map((f) => f.name).sort()).toEqual([...needed])
    })
  }

  // Review of forms-16: the job's selection and daily log forms still said
  // (optional) on most fields and marked none as needed.
  test('the job\'s selection and daily log forms mark what they need and nothing else', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    /** Labels and placeholders that say optional, anywhere in the open form. */
    const optional = () => page.evaluate(() => Array.from(document.querySelectorAll('label, input, textarea'))
      .map((el) => el instanceof HTMLLabelElement ? el.textContent ?? '' : (el as HTMLInputElement).placeholder)
      .filter((text) => /optional/i.test(text)))

    await page.goto('/jobs/c-job1?tab=selections', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: '+ New selection', exact: true }).click({ timeout: 30_000 })
    await expect(page.getByLabel('Selection title', { exact: true })).toHaveAttribute('aria-required', 'true')
    expect(await optional()).toEqual([])

    await page.goto('/jobs/c-job1?tab=logs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: '+ New log', exact: true }).click({ timeout: 30_000 })
    await expect(page.getByLabel('Site summary', { exact: true })).toHaveAttribute('aria-required', 'true')
    await expect(page.getByLabel('Hours worked', { exact: true })).toBeVisible()
    expect(await optional()).toEqual([])
  })

  for (const mode of ['day', 'night'] as const) {
    test(`the Required mark is readable, ${mode}`, async ({ context, page }) => {
      await signIn(context, { mode })
      await page.setViewportSize({ width: 390, height: 844 })
      await open(page, '/jobs/new', 'New job')
      const mark = page.locator('.fhc-field__required').first()
      await expect(mark).toBeVisible()
      expect(await contrastOf(mark)).toBeGreaterThanOrEqual(4.5)
      // The label and the accessible name stay the field's name; aria-required says the rest.
      await expect(page.getByRole('combobox', { name: 'Customer', exact: true })).toHaveAttribute('aria-required', 'true')
      await expect(page.getByLabel('Title', { exact: true })).toHaveAttribute('aria-required', 'true')
    })
  }
})

// Review of the forms lane: a line under a field (Saves to Jeff Roy., or an
// error) sat 4 px above the next label, against 12 px under a field with no
// line, so it read as the next field's.
test('a line under a field leaves the same room before the next label as a field without one', async ({ context, page }) => {
  await signIn(context)
  await page.setViewportSize({ width: 390, height: 844 })
  /** Room between the bottom of one element and the top of another. */
  const room = (above: ReturnType<Page['locator']>, below: ReturnType<Page['locator']>) => Promise.all([above.boundingBox(), below.boundingBox()])
    .then(([a, b]) => Math.round(b!.y - (a!.y + a!.height)))
  const label = (name: string) => page.locator('label.fhc-field__label', { hasText: new RegExp(`^${name}$`) })

  await open(page, '/clients/new', 'New customer')
  await page.getByLabel('Phone', { exact: true }).fill('call after 5')
  await page.locator('form.fhnew button[type=submit]').click()
  const nameError = page.locator('.fhc-field__error', { hasText: 'Enter a name.' })
  await expect(nameError).toBeVisible()
  const plain = await room(page.getByLabel('Company', { exact: true }), label('Phone'))
  expect(plain).toBeGreaterThanOrEqual(12)
  expect(await room(nameError, label('Company'))).toBe(plain)

  await open(page, '/quotes/new', 'New quote')
  await page.getByRole('combobox', { name: /^Customer/ }).fill('Je')
  await page.getByRole('option', { name: /Jeff Roy/ }).click()
  const saves = page.locator('.fhc-field__helper', { hasText: 'Saves to Jeff Roy.' })
  await expect(saves).toBeVisible()
  // The next block down the form, whatever it is. Jeff Roy has been quoted
  // before, so the Start from the last quote row now follows the customer
  // line (flows-sales-14); with no earlier quote it is the next label. The
  // row keeps the same room before the label under it.
  await expect(page.locator('form.fhnew ul.fhqt-from-last')).toBeVisible()
  const next = (from: ReturnType<Page['locator']>) => from.evaluate((el) => {
    const bottom = el.getBoundingClientRect().bottom
    const block = Array.from(document.querySelectorAll('form.fhnew label, form.fhnew ul.fhqt-from-last')).find((l) => l.getBoundingClientRect().top > bottom)
    return block ? Math.round(block.getBoundingClientRect().top - bottom) : null
  })
  expect(await next(saves)).toBe(plain)
  expect(await next(page.locator('form.fhnew ul.fhqt-from-last'))).toBe(plain)
})

// forms-18: the Client field showed nobody until a name was typed, and a
// tap on a match dropped the focus, so on a phone the keyboard closed and
// Title needed another tap. It lists the most recent clients the moment it
// has focus, and a pick moves straight on to the next field.
test.describe('the client field', () => {
  const PEOPLE = ['Avery Lane', 'Brooke Hale', 'Carmen Diaz', 'Dmitri Volk', 'Elena Park', 'Farid Nasser', 'Gwen Ito']
  const recentTables = { fh_clients: PEOPLE.map((name, i) => ({
    id: `cl-r${i}`, name, phone: `61555501${10 + i}`, address: `${100 + i} Main St`, user_id: 'qa-user-1', org_id: 'org-1',
    last_activity_at: new Date(Date.UTC(2026, 10, 30 - i)).toISOString(), created_at: new Date(Date.UTC(2026, 5, 1)).toISOString()
  })) }

  async function press(field: ReturnType<Page['locator']>, isMobile: boolean) {
    if (isMobile) await field.tap()
    else await field.click()
  }

  // Review of forms-18: at 320 px a row's phone number broke across two
  // lines, (615) on one and 555-0110 on the next.
  test('a phone number in the list stays on one line at 320 px', async ({ context, page, isMobile }) => {
    const long = { fh_clients: recentTables.fh_clients.map((row) => ({ ...row, company_name: 'Cumberland Valley Paving', address: `${row.address}, Franklin` })) }
    await signIn(context, { tables: long })
    await page.setViewportSize({ width: 320, height: 700 })
    await open(page, '/jobs/new', 'New job')
    await press(page.getByRole('combobox', { name: 'Customer', exact: true }), isMobile)
    const recent = page.getByRole('listbox', { name: 'Recent customers' }).getByRole('option')
    // Three at most, so the list never crowds the form (forms-r1).
    await expect(recent).toHaveCount(3)
    for (let i = 0; i < 3; i += 1) {
      const number = `(615) 555-01${10 + i}`
      await expect(recent.nth(i)).toContainText(number)
      const lines = await recent.nth(i).evaluate((row, text) => {
        const sub = row.querySelector('.fhnew-client__sub')!
        const walker = document.createTreeWalker(sub, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent!.indexOf(text)
          if (at < 0) continue
          const range = document.createRange()
          range.setStart(node, at)
          range.setEnd(node, at + text.length)
          return new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size
        }
        return -1
      }, number)
      expect(lines, number).toBe(1)
    }
  })

  test('lists the three most recent clients before anything is typed, and a pick moves on to Title', async ({ context, page, isMobile }) => {
    await signIn(context, { tables: recentTables })
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/jobs/new', 'New job')
    const client = page.getByRole('combobox', { name: 'Customer', exact: true })
    await press(client, isMobile)
    const recent = page.getByRole('listbox', { name: 'Recent customers' }).getByRole('option')
    // Three at most, so the list never crowds the form (forms-r1).
    await expect(recent).toHaveCount(3)
    await expect(recent.first()).toContainText('Avery Lane')
    await expect(recent.first()).toContainText('(615) 555-0110')
    await expect(client).toHaveAttribute('aria-expanded', 'true')
    await press(recent.nth(1), isMobile)
    await expect(client).toHaveValue('Brooke Hale')
    await expect(page.getByText('Saves to Brooke Hale.')).toBeVisible()
    await expect(page.getByLabel('Title', { exact: true })).toBeFocused()
    await expect(page.getByLabel('Address', { exact: true })).toHaveValue('101 Main St')
    await expect(page.getByRole('listbox')).toHaveCount(0)
  })

  test('a match picked after typing also moves on, on New quote', async ({ context, page, isMobile }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/quotes/new', 'New quote')
    const client = page.getByRole('combobox', { name: 'Customer', exact: true })
    await client.fill('Je')
    await press(page.getByRole('listbox', { name: 'Matching customers' }).getByRole('option', { name: /Jeff Roy/ }), isMobile)
    await expect(page.getByText('Saves to Jeff Roy.')).toBeVisible()
    await expect(page.getByLabel('Title', { exact: true })).toBeFocused()
  })

  test('typing a new name puts the recent list away, and moving on to another field does too', async ({ context, page, isMobile }) => {
    await signIn(context, { tables: recentTables })
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/invoices/new', 'New invoice')
    const client = page.getByRole('combobox', { name: 'Customer', exact: true })
    await press(client, isMobile)
    await expect(page.getByRole('listbox', { name: 'Recent customers' })).toBeVisible()
    await client.fill('Zora Quill')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await client.fill('')
    await expect(page.getByRole('listbox', { name: 'Recent customers' })).toBeVisible()
    await press(page.getByLabel('Description', { exact: true }), isMobile)
    await expect(page.getByRole('listbox')).toHaveCount(0)
  })

  test('Save pressed while the recent list is open lands on Save, on a short form', async ({ context, page, isMobile }) => {
    await signIn(context, { tables: recentTables })
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/quotes/new', 'New quote')
    const client = page.getByRole('combobox', { name: 'Customer', exact: true })
    await press(client, isMobile)
    await expect(page.getByRole('listbox', { name: 'Recent customers' })).toBeVisible()
    await press(page.locator('form.fhnew button[type=submit]'), isMobile)
    await expect(client).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByText('Enter a customer.', { exact: true })).toBeVisible()
  })

  test('Return in an empty client field moves on without picking anyone', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'Phone keyboard')
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, '/quotes/new', 'New quote')
    const client = page.getByRole('combobox', { name: 'Customer', exact: true })
    await client.tap()
    await expect(page.getByRole('listbox', { name: 'Recent customers' }).getByRole('option')).toHaveCount(1)
    await client.press('Enter')
    await expect(page.getByLabel('Title', { exact: true })).toBeFocused()
    await expect(client).toHaveValue('')
  })
})

// forms-21: company, address and several name fields did not ask the
// keyboard for capitals, so "Parker construction" and "412 burkitt station
// rd" each needed a Shift tap per word. Field asks for capitals on name,
// company and address fields, and for the right keyboard on email and
// phone fields, on every screen built from it.
test('name, company and address fields ask for capitals, and email and phone fields ask for their own keyboards', async ({ context, page }) => {
  await signIn(context)
  await page.setViewportSize({ width: 390, height: 844 })
  const attrs = (field: ReturnType<Page['locator']>) => field.evaluate((el) => ({
    cap: el.getAttribute('autocapitalize'), mode: el.getAttribute('inputmode'), spell: el.getAttribute('spellcheck'), correct: el.getAttribute('autocorrect')
  }))
  const WORDS = [
    ['/clients/new', ['Name', 'Company', 'Address']],
    ['/leads/new', ['Address']],
    ['/jobs/new', ['Address']],
    ['/subs/new', ['Name']],
    ['/quotes/q-quote/approve', ['Approved by']],
    ['/jobs/c-job1/complete', ['Approved by']]
  ] as const
  for (const [path, labels] of WORDS) {
    await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    // Mark complete asks who approved once a way of approving is picked
    // (flows-ops-24): none is pressed when it opens.
    if (path.endsWith('/complete')) {
      await page.getByRole('group', { name: 'Customer approval' }).getByRole('button', { name: 'Verbal', exact: true }).click({ timeout: 30_000 })
    }
    for (const label of labels) {
      const field = page.getByLabel(label, { exact: true })
      await expect(field, `${path} ${label}`).toBeVisible({ timeout: 30_000 })
      expect((await attrs(field)).cap, `${path} ${label}`).toBe('words')
    }
  }
  // A title stays a sentence.
  await open(page, '/jobs/new', 'New job')
  expect((await attrs(page.getByLabel('Title', { exact: true }))).cap).not.toBe('words')
  for (const [path, heading] of [['/clients/new', 'New customer'], ['/leads/new', 'New lead'], ['/team/invite', 'Invite teammate']] as const) {
    await open(page, path, heading)
    const email = await attrs(page.getByLabel('Email', { exact: true }))
    expect(email, `${path} Email`).toEqual({ cap: 'none', mode: 'email', spell: 'false', correct: 'off' })
  }
  for (const [path, heading] of [['/clients/new', 'New customer'], ['/subs/new', 'New sub']] as const) {
    await open(page, path, heading)
    expect((await attrs(page.getByLabel('Phone', { exact: true }))).mode, `${path} Phone`).toBe('tel')
  }
})
