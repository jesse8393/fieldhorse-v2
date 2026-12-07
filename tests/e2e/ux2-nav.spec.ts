// Wave 2 of the UI and UX fixes, lane nav: search, the menu and roles.
// Each block names the finding it holds to.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }
const isPhone = (name: string) => name.startsWith('mobile')

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

/** The rows of the phone search's Go to group before anything is typed. */
async function goToRows(page: Page) {
  const group = page.getByRole('region', { name: 'Go to' })
  await expect(group).toBeVisible({ timeout: 30_000 })
  return group.locator('.fhsr-row__title').allInnerTexts()
}

async function openPalette(page: Page) {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await expect(palette).toBeVisible()
  return palette
}

// nav-copy-r1 (and the first leak nav-copy-8 still named): search and the
// palette offered Activity to crew and foremen, and Waits for you to a
// company without agents, though the menu hides both.
test.describe('search offers only what the menu offers (nav-copy-r1)', () => {
  for (const role of ['crew', 'foreman']) {
    test(`a ${role}'s phone search lists no Activity`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'The phone search')
      await page.setViewportSize(PHONE)
      await signIn(context, { role })
      await open(page, '/search')
      const rows = await goToRows(page)
      expect(rows).toContain('Schedule')
      expect(rows).not.toContain('Activity')
      await page.getByRole('searchbox', { name: 'Search' }).fill('activity')
      // The search has answered: a count or Nothing matched, not Searching.
      await expect(page.locator('.fhsr-body > [role="status"]')).toHaveText(/results?$|^Nothing matched/, { timeout: 15_000 })
      await expect(page.getByRole('region', { name: 'Go to' })).toHaveCount(0)
    })
  }

  test('a crew member\'s desktop palette lists no Activity', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The desktop palette')
    await page.setViewportSize(DESKTOP)
    await signIn(context, { role: 'crew' })
    await open(page, '/schedule')
    const palette = await openPalette(page)
    await expect(palette.getByRole('option', { name: /^Schedule/ })).toBeVisible()
    await expect(palette.getByRole('option', { name: /^Activity/ })).toHaveCount(0)
  })

  test('an owner without agents finds no Waits for you', async ({ context, page }, testInfo) => {
    await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await signIn(context)
    if (isPhone(testInfo.project.name)) {
      await open(page, '/search')
      const rows = await goToRows(page)
      expect(rows).toContain('Activity')
      expect(rows).not.toContain('Waits for you')
    } else {
      await open(page, '/schedule')
      const palette = await openPalette(page)
      await expect(palette.getByRole('option', { name: /^Activity/ })).toBeVisible()
      await expect(palette.getByRole('option', { name: /^Waits for you/ })).toHaveCount(0)
    }
  })

  test('with agents on, Waits for you is offered with a line that says what it is', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'The phone search')
    await page.setViewportSize(PHONE)
    await signIn(context, { tables: { fh_org_settings: [{ engine_enabled: true, owner_alert_phone: '+16155550142' }] } })
    await open(page, '/search')
    const row = page.getByRole('region', { name: 'Go to' }).getByRole('button', { name: /^Waits for you/ })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await expect(row.locator('.fhsr-row__sub')).not.toHaveText('')
  })
})

// nav-copy-r2: the phone search's Go to list showed the palette's pitch
// and database words, with names the rename pass retired: Every deal,
// lead to done; Pour window and capacity; Notes and field intelligence;
// Owner queue; Roles and operators; Vendors and trades; CSV and webhooks.
// The palette reads the same table.
const PITCH = /\b(deals?|vendors?|pour window|capacity|intelligence|operators?|queue|reconcile|csv|webhooks?|ai|pipeline|scope to number)\b/i

test.describe('one plain line under each place (nav-copy-r2)', () => {
  for (const role of ['owner', 'crew']) {
    test(`the ${role}'s search and palette lines use plain words`, async ({ context, page }, testInfo) => {
      await signIn(context, { role })
      let lines: string[]
      if (isPhone(testInfo.project.name)) {
        await page.setViewportSize(PHONE)
        await open(page, '/search')
        await goToRows(page)
        lines = await page.getByRole('region', { name: 'Go to' }).locator('.fhsr-row__sub').allInnerTexts()
      } else {
        await page.setViewportSize(DESKTOP)
        await open(page, '/schedule')
        const palette = await openPalette(page)
        await expect(palette.getByRole('option', { name: /^Schedule/ })).toBeVisible()
        lines = await palette.locator('.fhp-item__sub').allInnerTexts()
      }
      expect(lines.length).toBeGreaterThan(4)
      expect(lines.filter((line) => PITCH.test(line))).toEqual([])
    })
  }
})

// nav-copy-x1: on a phone, typing help found only Keyboard shortcuts, a
// screen of keys a phone does not have, and typing support found nothing.
test.describe('help in search (nav-copy-x1)', () => {
  test('a phone finds Support and the quick guides, and no keyboard shortcuts', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'The phone search')
    await page.setViewportSize(PHONE)
    await signIn(context)
    await open(page, '/search?q=help')
    const goTo = page.getByRole('region', { name: 'Go to' })
    await expect(goTo).toBeVisible({ timeout: 30_000 })
    await expect(goTo.locator('.fhsr-row__title')).toHaveText(['Support', 'Quick guides'])
    await expect(page.getByText('Keyboard shortcuts')).toHaveCount(0)

    await page.getByRole('searchbox', { name: 'Search' }).fill('support')
    await expect(goTo.locator('.fhsr-row__title')).toHaveText(['Support'])
    await expect(page.getByText(/^Nothing matched/)).toHaveCount(0)
    await goTo.getByRole('button', { name: /^Support/ }).click()
    await expect(page).toHaveURL(/\/support$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Support' })).toBeVisible()
  })

  test('the desktop palette finds the shortcuts and Support by help', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The desktop palette')
    await page.setViewportSize(DESKTOP)
    await signIn(context, { role: 'crew' })
    await open(page, '/schedule')
    const palette = await openPalette(page)
    await palette.getByRole('combobox').fill('help')
    for (const name of [/^Keyboard shortcuts/, /^Support/, /^Quick guides/]) {
      await expect(palette.getByRole('option', { name })).toBeVisible()
    }
  })
})

// A touch iPad has the palette but no keys: no Keyboard shortcuts there,
// as its key hints are hidden there too (craft-wide-15).
test.describe('help on a touch iPad (nav-copy-x1)', () => {
  test.use({ hasTouch: true })
  test('the palette finds Support by help, and no keyboard shortcuts', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The palette opens from 900 px')
    await page.setViewportSize({ width: 1180, height: 820 })
    await signIn(context)
    await open(page, '/schedule')
    await page.getByRole('button', { name: 'Search everything', exact: true }).tap()
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    await palette.getByRole('combobox').fill('help')
    await expect(palette.getByRole('option', { name: /^Support/ })).toBeVisible()
    await expect(palette.getByRole('option', { name: /^Keyboard shortcuts/ })).toHaveCount(0)
  })
})

// nav-copy-17: Today says how many shifts wait for approval, but the
// Timesheets row in the menu said nothing until you opened it. It now
// ends with the count, from the same read Today uses.
const H = 3600e3
function shift(id: string, name: string, hoursAgo: number, hours: number) {
  const inAt = new Date(Date.now() - hoursAgo * H).toISOString()
  const outAt = new Date(Date.now() - (hoursAgo - hours) * H).toISOString()
  return {
    id, user_id: `crew-${id}`, user_name: name, user_email: `${name.split(' ')[0].toLowerCase()}@redclayexample.com`,
    contact_id: 'c-job1', contact_name: 'Plumbing Bellevue', punch_in_at: inAt, punch_out_at: outAt,
    minutes: hours * 60, hourly_rate: 28, cost: hours * 28, break_minutes: 0, notes: null, flagged: false, flag_reason: null,
  }
}
async function serveShifts(context: BrowserContext, count: number) {
  const punches = [shift('a', 'Luis Ortega', 30, 8), shift('b', 'Jo Pruitt', 28, 7.5), shift('c', 'Sam Ito', 26, 9)].slice(0, count)
  await context.route('**/api/org-timesheets-list', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', punches, rates_visible: true, has_more: false }),
  }))
}

test.describe('the Timesheets row counts the shifts waiting (nav-copy-17)', () => {
  for (const role of ['owner', 'manager']) {
    test(`a ${role} sees how many shifts wait, at the end of the row`, async ({ context, page }, testInfo) => {
      await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
      await signIn(context, { role })
      await serveShifts(context, 3)
      await open(page, '/workspace')
      const row = page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: /^Timesheets/ })
      await expect(row).toHaveAccessibleName('Timesheets 3 shifts waiting', { timeout: 15_000 })
      const count = row.locator('.fhws-row__count')
      await expect(count).toBeVisible()
      // The count sits at the end of the row, after the name.
      const [label, pill] = [await row.locator('.fhws-row__label').boundingBox(), await count.boundingBox()]
      expect((pill?.x ?? 0)).toBeGreaterThan((label?.x ?? 0))
    })
  }

  test('one shift says shift', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'Phone')
    await page.setViewportSize(PHONE)
    await signIn(context)
    await serveShifts(context, 1)
    await open(page, '/workspace')
    const row = page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: /^Timesheets/ })
    await expect(row).toHaveAccessibleName('Timesheets 1 shift waiting', { timeout: 15_000 })
  })

  test('nothing waiting, no count', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'Phone')
    await page.setViewportSize(PHONE)
    await signIn(context)
    await serveShifts(context, 0)
    await open(page, '/workspace')
    const row = page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: /^Timesheets/ })
    await expect(row).toBeVisible()
    await page.waitForTimeout(1500)
    await expect(row).toHaveAccessibleName('Timesheets')
    await expect(row.locator('.fhws-row__count')).toHaveCount(0)
  })
})

// nav-copy-8, the leak the rescore still found: a manager on a customer
// page opened straight from a link was offered Back to customers, which
// landed on Today with no word why, since a manager cannot open the
// Customers list. A manager reaches a customer from Money, so Back says
// Money and goes there.
test.describe('a manager\'s Back from a customer (nav-copy-8)', () => {
  test('says Money and goes to Money, never to a list the manager cannot open', async ({ context, page }, testInfo) => {
    await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await signIn(context, { role: 'manager' })
    await open(page, '/clients/cl-1')
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: /customers/i })).toHaveCount(0)
    const back = page.getByRole('button', { name: 'Back to Money', exact: true })
    await expect(back).toBeVisible()
    await back.click()
    await expect(page).toHaveURL(/\/invoices$/)
  })

  test('an owner\'s Back still goes to Customers', async ({ context, page }, testInfo) => {
    await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await signIn(context)
    await open(page, '/clients/cl-1')
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Back to customers', exact: true }).click()
    await expect(page).toHaveURL(/\/clients$/)
  })
})

// craft-phone-r3, a wave 1 regression: under the lead's name the email
// broke in the middle of a word (office@hillsidedental.example.co, then a
// lone m), and seven outlined buttons stood above the main action, so
// Schedule visit dropped to y 555 on a 390 phone and off a 320 phone's
// first screen. The email keeps one line, Call, Text, Email and Directions
// are one row of labelled icon buttons, and the main action is back where
// it was.
const HILLSIDE = {
  id: 'cl-hill', user_id: 'qa-user-1', org_id: 'org-1', name: 'Hillside Dental Group', phone: '918-555-0136',
  email: 'office@hillsidedental.example.com', address: '4510 S Harvard Ave, Tulsa, OK', company_name: null, notes: null,
}
const HILL_LEAD = {
  id: 'l-hill', user_id: 'qa-user-1', org_id: 'org-1', client_id: 'cl-hill', status: 'open', title: 'ADA ramp and sidewalk replacement',
  job_type: 'Concrete', source: 'Website', referred_by: 'Website', notes: null, last_contact: null, quote_id: null, follow_up_on: null,
  origin_contact_id: null, created_at: '2026-10-01T15:00:00Z', updated_at: '2026-10-01T15:00:00Z', fh_clients: HILLSIDE,
}

test.describe('the lead\'s contact block (craft-phone-r3)', () => {
  for (const size of [PHONE, { width: 320, height: 568 }]) {
    test(`at ${size.width} the email keeps one line and the four contact actions are one row`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'The phone layout')
      await page.setViewportSize(size)
      await signIn(context, { tables: { fh_leads: [HILL_LEAD] } })
      await open(page, '/leads/l-hill')
      const who = page.getByRole('region', { name: 'Who' })
      const email = who.getByText('office@hillsidedental.example.com', { exact: true })
      await expect(email).toBeVisible({ timeout: 30_000 })
      // One line box, and never past the screen's edge.
      const lines = await email.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top))).size
      })
      expect(lines).toBe(1)
      const box = (await email.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(size.width - 16)

      const actions = who.getByRole('list', { name: 'Contact' })
      const tiles = actions.getByRole('link')
      await expect(tiles).toHaveText(['Call', 'Text', 'Email', 'Directions'])
      await expect(actions.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:918-555-0136')
      await expect(actions.getByRole('link', { name: 'Text' })).toHaveAttribute('href', 'sms:918-555-0136')
      await expect(actions.getByRole('link', { name: 'Email' })).toHaveAttribute('href', 'mailto:office@hillsidedental.example.com')
      await expect(actions.getByRole('link', { name: 'Directions' })).toHaveAttribute('href', /4510%20S%20Harvard%20Ave/)
      const boxes = await Promise.all((await tiles.all()).map((t) => t.boundingBox()))
      expect(new Set(boxes.map((b) => Math.round(b!.y))).size).toBe(1)
      for (const b of boxes) {
        expect(b!.height).toBeGreaterThanOrEqual(44)
        expect(b!.width).toBeGreaterThanOrEqual(44)
      }
      // Nothing else outlined sits between the name and the main action:
      // Edit contact and Open the customer are further down the lead.
      await expect(who.getByRole('button', { name: 'Edit contact' })).toHaveCount(0)
      await expect(who.getByRole('link', { name: 'Open the customer' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Edit contact' })).toHaveCount(1)
      await expect(page.getByRole('link', { name: 'Open the customer' })).toHaveAttribute('href', '/clients/cl-hill')
    })
  }

  test('Schedule visit is on the first screen of a 390 phone, where it was before wave 1', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'The phone layout')
    await page.setViewportSize(PHONE)
    await signIn(context, { tables: { fh_leads: [HILL_LEAD] } })
    await open(page, '/leads/l-hill')
    const main = page.getByRole('link', { name: 'Schedule visit' })
    await expect(main).toBeVisible({ timeout: 30_000 })
    const box = (await main.boundingBox())!
    expect(box.y).toBeLessThan(470)
  })

  // Edit details moved onto its section title's line. On a wide screen it
  // stays beside the title, not 1,200 px away at the far edge of the page.
  test('on a desktop Edit details sits beside What they need', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The desktop layout')
    await page.setViewportSize(DESKTOP)
    await signIn(context, { tables: { fh_leads: [HILL_LEAD] } })
    await open(page, '/leads/l-hill')
    const title = page.getByRole('heading', { level: 2, name: 'What they need' })
    const edit = page.getByRole('button', { name: 'Edit details', exact: true })
    await expect(edit).toBeVisible({ timeout: 30_000 })
    const t = (await title.boundingBox())!
    const e = (await edit.boundingBox())!
    expect(Math.abs((e.y + e.height / 2) - (t.y + t.height / 2))).toBeLessThanOrEqual(4)
    expect(e.x - (t.x + t.width)).toBeLessThanOrEqual(40)
  })
})

// nav-copy-10, what the rescore found left: Back on the Forecast opened
// first (a link, a notification) left the app for about:blank, and Back
// on New, Notifications or a customer opened first put its parent on top
// of it, so the phone's own Back from there came straight back. Each now
// goes to its parent in its own place, once, and stays out.
/** Where history stands: the router's index and the number of entries. */
function historyAt(page: Page) {
  return page.evaluate(() => ({ idx: (window.history.state as { idx?: number } | null)?.idx ?? -1, length: window.history.length }))
}

test.describe('Back from a screen opened first stays in the app and never returns (nav-copy-10)', () => {
  const cases = [
    { path: '/pour-window', heading: 'Forecast', back: { name: 'Back', exact: true }, parent: /\/$/ },
    { path: '/new', heading: 'New', back: { name: 'Back', exact: true }, parent: /\/$/ },
    { path: '/notifications', heading: /Notifications|Activity/, back: { name: 'Back', exact: true }, parent: /\/$/ },
    { path: '/clients/cl-1', heading: 'Jeff Roy', back: { name: 'Back to customers', exact: true }, parent: /\/clients$/ },
  ]
  for (const c of cases) {
    test(`${c.path} opened first: Back goes to its parent in its place`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name) && c.path === '/pour-window', 'The phone Forecast has the Back control')
      await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
      await signIn(context)
      await open(page, c.path)
      await expect(page.getByRole('heading', { level: 1, name: c.heading }).first()).toBeVisible({ timeout: 30_000 })
      const before = await historyAt(page)
      expect(before.idx).toBe(0)
      await page.getByRole('button', c.back).first().click()
      await expect(page).toHaveURL(c.parent)
      expect(page.url()).not.toContain('about:blank')
      // In the opened screen's place: no entry was added behind the parent.
      expect(await historyAt(page)).toEqual(before)
    })
  }
})

// nav-copy-m1, what the rescore found left: a job and a lead that are gone
// say so plainly with one way to their list, but a customer said Customer
// not found. with no heading, a visit said This visit is gone above Save
// changes, a job's payment screen said This job is gone above Record
// payment, and a quote had no heading. Four wordings for one state. Each
// now shows the job's: Back, a heading with the record's word, one line,
// one button to its list, and no form button and no Try again under it.
test.describe('a record that is gone reads the same on every screen (nav-copy-m1)', () => {
  const cases = [
    { path: '/clients/cl-gone', noun: 'customer', list: 'Customers', href: '/clients', form: null },
    { path: '/schedule/s-gone/edit', noun: 'visit', list: 'Schedule', href: '/schedule', form: 'Save changes' },
    { path: '/jobs/c-gone/payment', noun: 'job', list: 'Jobs', href: '/jobs', form: 'Record payment' },
    { path: '/jobs/c-gone/complete', noun: 'job', list: 'Jobs', href: '/jobs', form: 'Mark complete' },
    { path: '/quotes/q-gone', noun: 'quote', list: 'Quotes', href: '/quotes', form: null },
  ]
  for (const c of cases) {
    test(`${c.path} says this ${c.noun} is not here any more`, async ({ context, page }, testInfo) => {
      await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
      await signIn(context)
      await open(page, c.path)
      const main = page.locator('#fh-main')
      await expect(main.getByRole('heading', { level: 1, name: `This ${c.noun} is not here any more` })).toBeVisible({ timeout: 30_000 })
      await expect(main.getByText('It may have been deleted.', { exact: false })).toBeVisible()
      await expect(main.getByRole('link', { name: `Open ${c.list}`, exact: true })).toHaveAttribute('href', c.href)
      await expect(main.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
      // One heading, and none of the old words.
      await expect(main.locator('h1')).toHaveCount(1)
      await expect(main).not.toContainText(/not found|Contact|is gone|←/)
      // A record that does not exist will not come back by trying again,
      // and there is nothing to save.
      await expect(main.getByRole('button', { name: /Try again|Retry/ })).toHaveCount(0)
      if (c.form) await expect(main.getByRole('button', { name: c.form })).toHaveCount(0)
      // On the record's own screen the tab says the same, as on the job.
      if (!c.form) await expect(page).toHaveTitle(new RegExp(`^This ${c.noun} is not here any more`))
    })
  }

  test('a customer that could not be read offers Try again, which reads it again', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'One layout is enough for the read')
    await page.setViewportSize(PHONE)
    await signIn(context)
    let refuse = true
    await context.route((url) => url.pathname === '/rest/v1/fh_clients', (route) => refuse && route.request().method() === 'GET'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'unavailable' }) })
      : route.fallback())
    await open(page, '/clients/cl-1')
    const main = page.locator('#fh-main')
    await expect(main.getByText("Couldn't load this customer", { exact: true })).toBeVisible({ timeout: 45_000 })
    await expect(main.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
    await expect(main).not.toContainText(/not here any more|←/)
    refuse = false
    await main.getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(main.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
  })
})

// nav-copy-1, what the rescore found left: Back from a job returns where
// the person came from, but on a customer it lost the tab. Projects
// chosen, a job opened, Back landed on Overview, halfway down another
// part of the page, since the tab was not kept in the address. The tab is
// kept now, and the place on the page with it, so Back lands on the job's
// own card.
test.describe('Back to a customer keeps its tab and place (nav-copy-1)', () => {
  test('Projects, a job, then Back: Projects again, with the job where it was', async ({ context, page }, testInfo) => {
    await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await signIn(context)
    await open(page, '/clients/cl-1')
    const main = page.locator('#fh-main')
    await expect(main.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    // The phone's tabs say which is chosen with aria-selected, the desktop's
    // section buttons with aria-current.
    const phone = isPhone(testInfo.project.name)
    const projects = phone
      ? main.getByRole('tab', { name: 'Projects' })
      : main.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Projects', exact: true })
    const chosen: [string, string] = phone ? ['aria-selected', 'true'] : ['aria-current', 'page']
    await expect(projects).toBeVisible()
    // Down to the tabs, as a person scrolls to them, then Projects.
    const tabsTop = await projects.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
    await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, tabsTop - 120))
    await page.waitForTimeout(300)
    await projects.click()
    await expect(projects).toHaveAttribute(chosen[0], chosen[1])
    const card = main.getByText('Slab + trench', { exact: true }).first()
    await expect(card).toBeInViewport()
    const at = await page.evaluate(() => window.scrollY)
    expect(at).toBeGreaterThan(0)
    // A tap where the card is, with no scroll after the tab changed (a
    // Playwright click would first scroll the card to the middle).
    await card.dispatchEvent('click')
    await expect(page).toHaveURL(/\/jobs\/c-job1/)
    await expect(main.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 })

    await main.getByRole('button', { name: 'Back', exact: true }).first().click()
    await expect(page).toHaveURL(/\/clients\/cl-1/)
    await expect(projects).toHaveAttribute(chosen[0], chosen[1], { timeout: 15_000 })
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY)), { timeout: 5_000 }).toBe(Math.round(at))
    await expect(card).toBeInViewport()
    // Back went back: no entry was added for the customer.
    expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx)).toBe(0)
  })
})
