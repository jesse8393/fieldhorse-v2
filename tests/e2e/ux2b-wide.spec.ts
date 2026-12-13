// Wave 2b, lane wide (part 1): the Jobs and Customers lists on a phone and
// on a wide screen. A book the size of a small company: 24 customers, 18
// jobs, 8 leads, 8 quotes, invoices and the week's visits, all invented.
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

const isPhone = (project: string) => project.startsWith('mobile')

const USER_ID = 'qa-user-1'
const NOW = Date.now()
const DAY = 86_400_000
const at = (ms: number) => new Date(NOW + ms).toISOString()
const dateOnly = (ms: number) => at(ms).slice(0, 10)

const BASE_CLIENTS = [
  { id: 'cl-avery', name: 'Marisol Avery', phone: '918-555-0117', email: 'marisol.avery@example.com', address: '1408 Willow Bend Dr, Broken Arrow, OK' },
  { id: 'cl-kessler', name: 'Kessler Farm Supply', phone: '918-555-0163', email: 'orders@kesslerfarm.example.com', address: '9800 E 71st St, Tulsa, OK' },
  { id: 'cl-tuttle', name: 'Graham and Lena Tuttle', phone: '918-555-0188', email: 'lena.tuttle@example.com', address: '57 Ridgecrest Ct, Jenks, OK' },
  { id: 'cl-oak', name: 'Oak Hollow Community Church', phone: '918-555-0124', email: 'facilities@oakhollow.example.org', address: '3300 S Memorial Dr, Tulsa, OK' },
  { id: 'cl-raman', name: 'Priya Raman', phone: '918-555-0179', email: 'priya.raman@example.com', address: '822 Larkspur Ln, Bixby, OK' },
  { id: 'cl-hill', name: 'Hillside Dental Group', phone: '918-555-0136', email: 'office@hillsidedental.example.com', address: '4510 S Harvard Ave, Tulsa, OK' },
  { id: 'cl-brennan', name: 'Colin Brennan', phone: '918-555-0151', email: 'colin.brennan@example.com', address: '19 Sandstone Pl, Owasso, OK' },
  { id: 'cl-north', name: 'Northgate Self Storage', phone: '918-555-0195', email: 'manager@northgate.example.com', address: '7600 N Garnett Rd, Owasso, OK' }
]
const EXTRA_NAMES = ['Abel Thornton', 'Bea Lindqvist', 'Caldwell Auto Body', 'Dmitri Sokolov', 'Elm Street Bakery', 'Fiona Castellanos',
  'Garrison Veterinary Clinic', 'Hattie Nakamura', 'Ivo Marchetti', 'Juniper Ridge Homeowners Association', 'Kofi Mensah',
  'Lark and Finch Realty', 'Mateo Villanueva', 'Nell Abernathy', 'Osage County Fairgrounds', 'Paloma Reyes']
const CLIENTS = [
  ...BASE_CLIENTS,
  ...EXTRA_NAMES.map((name, i) => ({ id: `cl-x${i}`, name, phone: `918-555-02${String(10 + i)}`, email: `contact${i}@example.com`, address: `${100 + i * 37} Cedar Ave, Tulsa, OK` }))
]
const client = (id: string) => CLIENTS.find((c) => c.id === id)!

function job(p: Record<string, unknown> & { client_id: string }) {
  const c = client(p.client_id)
  return {
    user_id: USER_ID, phone: c.phone, email: c.email, address: c.address, name: c.name, notes: null, scope_text: null,
    milestones: [], created_at: at(-40 * DAY), updated_at: at(-DAY), proposal_status: 'approved', follow_up_on: null,
    completed_at: null, invoice_no: null, cost: null, job_type: 'Concrete', referred_by: null, client_name: c.name, fh_clients: c, ...p
  }
}
const EXTRA_JOB_TITLES = ['Garage floor grind and seal', 'Loading dock apron', 'Sidewalk trip hazard repair', 'Hail damage reroof, 22 squares',
  'Dumpster pad and bollards', 'Back patio extension', 'Flat roof membrane patch', 'Barn slab, 30 by 50', 'Curb and gutter, north lot',
  'Chimney flashing repair', 'Pool deck resurface', 'Retaining wall footing']
const JOBS = [
  job({ id: 'c-avery', client_id: 'cl-avery', stage: 'job', job_title: 'Driveway tear out and repour', amount: 18450, created_at: at(-21 * DAY) }),
  job({ id: 'c-kessler', client_id: 'cl-kessler', stage: 'job', job_title: 'Shop slab, 40 by 60 with thickened edges', amount: 31800, created_at: at(-18 * DAY) }),
  job({ id: 'c-tuttle', client_id: 'cl-tuttle', stage: 'invoice', job_title: 'Stamped patio and front walk', amount: 12900, created_at: at(-35 * DAY) }),
  job({ id: 'c-oak', client_id: 'cl-oak', stage: 'job', job_title: 'Parking lot patch and curb repair', amount: 46200, created_at: at(-12 * DAY) }),
  job({ id: 'c-brennan', client_id: 'cl-brennan', stage: 'job', job_type: 'Roofing', job_title: 'Storm damage reroof, 28 squares', amount: 17850, created_at: at(-9 * DAY) }),
  job({ id: 'c-north', client_id: 'cl-north', stage: 'closed', job_type: 'Roofing', job_title: 'Metal roof coating, building C', amount: 22400, completed_at: at(-16 * DAY), created_at: at(-60 * DAY) }),
  ...EXTRA_JOB_TITLES.map((t, i) => job({
    id: `c-x${i}`, client_id: `cl-x${i}`, stage: i % 5 === 4 ? 'closed' : i % 3 === 2 ? 'invoice' : 'job', job_title: t,
    amount: 4200 + i * 2350, completed_at: i % 5 === 4 ? at(-(5 + i) * DAY) : null, created_at: at(-(6 + i * 3) * DAY)
  }))
]
const LEADS = [
  { id: 'l-hill', client_id: 'cl-hill', title: 'ADA ramp and sidewalk replacement', job_type: 'Concrete', source: 'Website', referred_by: 'Website', follow_up_on: dateOnly(0), created_at: at(-3 * DAY), updated_at: at(-DAY) },
  { id: 'l-north2', client_id: 'cl-north', title: 'Gutter and downspout replacement', job_type: 'Roofing', source: 'Repeat customer', referred_by: 'Repeat customer', follow_up_on: dateOnly(DAY), created_at: at(-2 * DAY), updated_at: at(-2 * DAY) },
  ...['Stamped walkway', 'Roof leak over the kitchen', 'New shop floor', 'Driveway widening', 'Carport slab', 'Skylight replacement'].map((t, i) => ({
    id: `l-x${i}`, client_id: `cl-x${i + 6}`, title: t, job_type: 'Concrete', source: 'Referral', referred_by: 'Referral',
    follow_up_on: dateOnly((i + 2) * DAY), created_at: at(-(4 + i) * DAY), updated_at: at(-(1 + i) * DAY)
  }))
].map((l) => ({ user_id: USER_ID, status: 'open', notes: null, last_contact: null, quote_id: null, origin_contact_id: null, fh_clients: client(l.client_id), ...l }))
const QUOTES = [
  { id: 'q-raman', client_id: 'cl-raman', title: 'Architectural shingle reroof', job_type: 'Roofing', amount: 21640, status: 'sent', sent_at: at(-2 * DAY), expires_at: dateOnly(28 * DAY), created_at: at(-4 * DAY), updated_at: at(-2 * DAY) },
  { id: 'q-hill', client_id: 'cl-hill', title: 'ADA ramp and sidewalk replacement', job_type: 'Concrete', amount: 9875, status: 'draft', sent_at: null, created_at: at(-DAY), updated_at: at(-DAY) },
  ...['Stamped walkway', 'Kitchen roof leak repair', 'Shop floor, 24 by 36', 'Driveway widening', 'Carport slab'].map((t, i) => ({
    id: `q-x${i}`, client_id: `cl-x${i + 6}`, title: t, job_type: 'Concrete', amount: 3200 + i * 4100, status: ['sent', 'draft', 'sent', 'viewed', 'sent'][i],
    sent_at: i === 1 ? null : at(-(2 + i) * DAY), created_at: at(-(5 + i) * DAY), updated_at: at(-(1 + i) * DAY)
  }))
].map((q) => ({
  user_id: USER_ID, origin_contact_id: null, lead_id: null, job_id: null, terms_text: null, exclusions_text: null, change_request_note: null,
  change_requested_at: null, approved_version_id: null, scope_text: null, expires_at: null, fh_clients: client(q.client_id), ...q
}))
const INVOICES = [
  { id: 'inv-tuttle-2', client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Final balance', amount: 9030, status: 'sent', sequence_number: 1052, issued_at: at(-5 * DAY), due_at: dateOnly(5 * DAY) },
  { id: 'inv-oak-1', client_id: 'cl-oak', contact_id: 'c-oak', title: 'Mobilization and materials', amount: 13860, status: 'sent', sequence_number: 1049, issued_at: at(-19 * DAY), due_at: dateOnly(-4 * DAY) },
  { id: 'inv-kessler-1', client_id: 'cl-kessler', contact_id: 'c-kessler', title: 'Deposit, shop slab', amount: 9540, status: 'sent', sequence_number: 1053, issued_at: at(-3 * DAY), due_at: dateOnly(6 * DAY) }
].map((i) => ({ user_id: USER_ID, description: null, notes: null, created_at: i.issued_at, updated_at: at(-DAY), fh_clients: client(i.client_id), ...i }))
const SCHEDULE = [
  { id: 's-1', contact_id: 'c-avery', title: 'Pour driveway, crew A', start_at: at(2 * 3600e3), end_at: at(5 * 3600e3) },
  { id: 's-3', contact_id: 'c-kessler', title: 'Set forms and rebar, shop slab', start_at: at(DAY), end_at: at(DAY + 3 * 3600e3) },
  { id: 's-2', contact_id: 'c-brennan', title: 'Tear off and dry in', start_at: at(2 * DAY), end_at: at(2 * DAY + 6 * 3600e3) },
  { id: 's-7', contact_id: 'c-oak', title: 'Patch and curb repair', start_at: at(3 * DAY), end_at: at(3 * DAY + 4 * 3600e3) }
].map((s) => ({ user_id: USER_ID, description: null, created_at: at(-5 * DAY), lead_id: null, quote_id: null, ...s }))

const BOOK = {
  fh_contacts: JOBS,
  fh_leads: LEADS,
  fh_quotes: QUOTES,
  fh_clients: CLIENTS.map((c) => ({ ...c, user_id: USER_ID, company_name: null, created_at: at(-90 * DAY) })),
  fh_invoices: INVOICES,
  fh_payments: [],
  fh_schedule: SCHEDULE
}

async function openJobs(page: Page, path = '/jobs') {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
}

async function signInWide(context: BrowserContext, page: Page, size: { width: number; height: number }, options: Parameters<typeof signIn>[1] = {}) {
  await page.setViewportSize(size)
  await signIn(context, { tables: BOOK, ...options })
}

const jobsTable = (page: Page) => page.getByRole('table', { name: 'Jobs' })
const bodyRows = (table: Locator) => table.locator('[role="row"]:not(:has([role="columnheader"]))')

// ---- craft-wide-2: from 744 px the Jobs list is a dense table ----

test.describe('the Jobs list on a wide screen is a table (craft-wide-2)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Wide screens')
  })

  test('at 1440 by 900 it fits about 14 jobs under one band, in columns', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 900 })
    await openJobs(page)
    const table = jobsTable(page)
    await expect(table).toBeVisible({ timeout: 30_000 })
    await expect(bodyRows(table).first()).toBeVisible({ timeout: 30_000 })

    const heads = (await table.getByRole('columnheader').allInnerTexts()).map((t) => t.trim()).filter(Boolean)
    expect(heads.slice(0, 6)).toEqual(['Customer', 'Job', 'Address', 'Next visit', 'Status', 'Amount'])

    const m = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[role="table"][aria-label="Jobs"] [role="row"]')]
        .filter((r) => !r.querySelector('[role="columnheader"]'))
      const boxes = rows.map((r) => r.getBoundingClientRect())
      const full = boxes.filter((b) => b.top >= 0 && b.bottom <= window.innerHeight).length
      const amount = rows[0]?.querySelector('[data-col="amount"]') as HTMLElement | null
      const s = amount ? getComputedStyle(amount) : null
      return {
        firstTop: Math.round(boxes[0]?.top ?? 0),
        full,
        heights: [...new Set(boxes.slice(0, 12).map((b) => Math.round(b.height)))],
        amountAlign: s?.textAlign,
        amountNums: s?.fontVariantNumeric,
        pageHeight: document.documentElement.scrollHeight
      }
    })
    // The first row starts near 200 px, under the top bar and one band.
    expect(m.firstTop).toBeLessThanOrEqual(240)
    expect(m.full).toBeGreaterThanOrEqual(13)
    for (const h of m.heights) {
      expect(h).toBeGreaterThanOrEqual(44)
      expect(h).toBeLessThanOrEqual(48)
    }
    expect(m.amountAlign).toBe('right')
    expect(m.amountNums).toContain('tabular-nums')

    // The next visit the phone row shows is in its own column.
    const avery = bodyRows(table).filter({ hasText: 'Marisol Avery' })
    await expect(avery.locator('[data-col="visit"]')).not.toHaveText(/^\s*$/)
    await expect(avery.locator('[data-col="address"]')).toContainText('1408 Willow Bend Dr')
    await expect(avery.locator('[data-col="amount"]')).toHaveText('$18,450.00')
  })

  test('a row washes under the mouse, the band stays under the top bar, and a heading sorts', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 900 })
    await openJobs(page)
    const table = jobsTable(page)
    const rows = bodyRows(table)
    await expect(rows.first()).toBeVisible({ timeout: 30_000 })

    const second = rows.nth(1)
    const before = await second.evaluate((el) => getComputedStyle(el).backgroundColor)
    // The row's link covers it, so the pointer goes to the address's place.
    const cell = await second.locator('[data-col="address"]').boundingBox()
    await page.mouse.move(cell!.x + cell!.width / 2, cell!.y + cell!.height / 2)
    await expect.poll(() => second.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(before)

    // Scrolled well down, the title, search, tabs and column heads hold
    // their place under the top bar.
    const headTop = () => page.getByRole('columnheader', { name: /Customer/ }).evaluate((el) => Math.round(el.getBoundingClientRect().top))
    const resting = await headTop()
    await page.mouse.wheel(0, 900)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(400)
    await expect.poll(headTop).toBe(resting)
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeInViewport()
    await expect(page.getByRole('searchbox', { name: 'Search jobs' })).toBeInViewport()
    await page.evaluate(() => window.scrollTo(0, 0))

    // Customer sorts A to Z, then Z to A.
    const customer = table.getByRole('columnheader', { name: /Customer/ })
    await customer.getByRole('button').click()
    await expect(customer).toHaveAttribute('aria-sort', 'ascending')
    const names = await rows.locator('[data-col="customer"]').allInnerTexts()
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    await customer.getByRole('button').click()
    await expect(customer).toHaveAttribute('aria-sort', 'descending')
    const back = await rows.locator('[data-col="customer"]').allInnerTexts()
    expect(back).toEqual([...back].sort((a, b) => b.localeCompare(a)))

    // Amount sorts biggest first, and the sort is kept in the address.
    const amount = table.getByRole('columnheader', { name: /Amount/ })
    await amount.getByRole('button').click()
    await expect(amount).toHaveAttribute('aria-sort', 'descending')
    await expect(page).toHaveURL(/[?&]sort=amount\b/)
    const amounts = (await rows.locator('[data-col="amount"]').allInnerTexts()).map((t) => Number(t.replace(/[^0-9.]/g, '')) || 0)
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a))
  })

  test('the tablet tier from 744 px is the table too, and below it the phone list stays', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 820, height: 1180 })
    await openJobs(page)
    await expect(bodyRows(jobsTable(page)).first()).toBeVisible({ timeout: 30_000 })
    const tablet = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[role="table"][aria-label="Jobs"] [role="row"]')].filter((r) => !r.querySelector('[role="columnheader"]'))
      return rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= window.innerHeight - 80 }).length
    })
    expect(tablet).toBeGreaterThanOrEqual(16)

    await page.setViewportSize({ width: 743, height: 1000 })
    await expect(jobsTable(page)).toHaveCount(0)
    await expect(page.locator('.fhjl-rows > li').first()).toBeVisible()
  })
})

// ---- craft-wide-10: a row that opens a record is a link ----

/**
 * The point at the middle of `cell` belongs to a link to `href`, and
 * Command or Control click and a middle click there open that link in a
 * new tab while this one stays where it is.
 */
async function opensInNewTab(page: Page, context: BrowserContext, cell: Locator, href: RegExp) {
  await cell.scrollIntoViewIfNeeded()
  const box = (await cell.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const under = await page.evaluate(([px, py]) => (document.elementFromPoint(px, py)?.closest('a[href]') as HTMLAnchorElement | null)?.getAttribute('href') ?? null, [x, y])
  expect(under, 'a link lies under the row').toMatch(href)
  const here = page.url()
  for (const how of ['command', 'middle'] as const) {
    const opened = context.waitForEvent('page', { timeout: 10_000 })
    if (how === 'command') {
      await page.keyboard.down('ControlOrMeta')
      await page.mouse.click(x, y)
      await page.keyboard.up('ControlOrMeta')
    } else {
      await page.mouse.click(x, y, { button: 'middle' })
    }
    const tab = await opened
    await expect.poll(() => tab.url()).toMatch(href)
    await tab.close()
    expect(page.url()).toBe(here)
  }
  return { x, y }
}

test.describe('a row that opens a record is a link (craft-wide-10)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Wide screens')
  })

  test('a Jobs row, and its More link stays its own', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 900 })
    await openJobs(page)
    // The job's title is on its link, at any width (the old wide card was
    // a button, so nothing opened in a new tab).
    const title = page.locator('#fh-main').getByText('Driveway tear out and repour', { exact: true }).first()
    await expect(title).toBeVisible({ timeout: 30_000 })
    await opensInNewTab(page, context, title, /\/jobs\/c-avery$/)
    const row = bodyRows(jobsTable(page)).filter({ hasText: 'Marisol Avery' })
    await opensInNewTab(page, context, row.locator('[data-col="address"]'), /\/jobs\/c-avery$/)
    await opensInNewTab(page, context, row.getByRole('link', { name: 'Actions for Marisol Avery' }), /\/jobs\/c-avery\/more$/)
    // A plain click opens the job here, as before.
    const box = (await row.locator('[data-col="status"]').boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page).toHaveURL(/\/jobs\/c-avery$/)
  })

  test('a Customers row', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 900 })
    await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const row = page.getByRole('table', { name: 'Customers' }).getByRole('row').filter({ hasText: 'Marisol Avery' })
    await expect(row).toBeVisible({ timeout: 30_000 })
    const { x, y } = await opensInNewTab(page, context, row.getByRole('cell').nth(2), /\/clients\/cl-avery$/)
    await page.mouse.click(x, y)
    await expect(page).toHaveURL(/\/clients\/cl-avery$/)
  })

  test('a Money invoice row, with Remind still its own', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 900 })
    await page.goto('/invoices', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const overdue = page.getByRole('region', { name: 'Overdue' })
    const row = overdue.getByRole('row').filter({ hasText: 'Oak Hollow Community Church' })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await opensInNewTab(page, context, row.getByRole('cell').nth(1), /\/invoices\/inv-oak-1$/)
    await opensInNewTab(page, context, row.getByRole('link', { name: /^Remind/ }), /\/invoices\/inv-oak-1\/remind$/)
    const soon = page.getByRole('region', { name: 'Due soon' }).getByRole('row').filter({ hasText: 'Graham and Lena Tuttle' })
    const { x, y } = await opensInNewTab(page, context, soon.getByRole('cell').nth(2), /\/invoices\/inv-tuttle-2$/)
    await page.mouse.click(x, y)
    await expect(page).toHaveURL(/\/invoices\/inv-tuttle-2$/)
  })

  test('a visit on the Schedule board', async ({ context, page }) => {
    test.slow()
    // Anchor an overnight visit inside the displayed week. A relative
    // visit two hours ahead on Saturday night can land entirely next week.
    const overnight = { ...SCHEDULE[0], start_at: '2026-05-13T03:00:00Z', end_at: '2026-05-13T06:00:00Z' }
    await signInWide(context, page, { width: 1440, height: 900 }, { tables: { ...BOOK, fh_schedule: [overnight] } })
    await page.clock.setFixedTime(new Date('2026-05-13T01:00:00Z'))
    await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const visit = page.locator('.fhsch-event').filter({ hasText: 'Pour driveway, crew A' }).first()
    await expect(visit).toBeVisible({ timeout: 30_000 })
    const { x, y } = await opensInNewTab(page, context, visit, /\/schedule\/s-1\/edit$/)
    await page.mouse.click(x, y)
    await expect(page).toHaveURL(/\/schedule\/s-1\/edit$/)
  })

  test('a row of the list beside a job at 1700 px', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1700, height: 1000 })
    await page.goto('/jobs/c-avery', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const rail = page.getByRole('navigation', { name: 'Jobs list' })
    const row = rail.getByRole('listitem').filter({ hasText: 'Kessler Farm Supply' })
    await expect(row).toBeVisible({ timeout: 30_000 })
    const { x, y } = await opensInNewTab(page, context, row, /\/jobs\/c-kessler$/)
    await page.mouse.click(x, y)
    await expect(page).toHaveURL(/\/jobs\/c-kessler$/)
  })
})

// ---- craft-wide-x1: the Customers table on an iPad Pro held upright ----

test.describe('the Customers table at 1024 by 1366 (craft-wide-x1)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Wide screens')
  })

  test('the figures sit above the table, which takes the width, and no customer name is cut', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1024, height: 1366 })
    await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const table = page.getByRole('table', { name: 'Customers' })
    await expect(table.getByRole('row').filter({ hasText: 'Marisol Avery' })).toBeVisible({ timeout: 30_000 })
    const m = await page.evaluate(() => {
      const rail = document.querySelector('.fh-client-index .fh-build-rail--page')!.getBoundingClientRect()
      const card = document.querySelector('.fh-build-clients-table')!.getBoundingClientRect()
      const head = [...document.querySelectorAll('[role="table"][aria-label="Customers"] [role="columnheader"]')]
      const customerHead = head[0].getBoundingClientRect()
      const names = [...document.querySelectorAll('[role="table"][aria-label="Customers"] [role="row"]')]
        .map((row) => row.querySelector('[role="cell"]') as HTMLElement | null)
        .filter((cell): cell is HTMLElement => !!cell)
      const cut = names.filter((cell) => cell.scrollWidth > cell.clientWidth + 1 || cell.scrollHeight > cell.clientHeight + 1)
        .map((cell) => cell.innerText.trim())
      const rowCut = [...document.querySelectorAll('[role="table"][aria-label="Customers"] [role="cell"]')]
        .filter((cell) => getComputedStyle(cell).textOverflow === 'ellipsis' && (cell as HTMLElement).scrollWidth > (cell as HTMLElement).clientWidth + 1)
        .map((cell) => (cell as HTMLElement).innerText.trim())
      return { railBottom: rail.bottom, cardTop: card.top, cardWidth: card.width, customerWidth: customerHead.width, names: names.length, cut, rowCut }
    })
    // The figures are a row above the table, which takes the full width.
    expect(m.railBottom).toBeLessThanOrEqual(m.cardTop)
    expect(m.cardWidth).toBeGreaterThanOrEqual(900)
    // The Customer column takes the room, and no name or cell is cut.
    expect(m.customerWidth).toBeGreaterThanOrEqual(200)
    expect(m.names).toBeGreaterThanOrEqual(24)
    expect(m.cut).toEqual([])
    expect(m.rowCut).toEqual([])
  })
})

// ---- The phone: Jobs and Customers on the one look kit ----

/** Where a list's first record starts and how many sit above the dock. */
async function recordsFirst(page: Page, labels: string[]) {
  return page.evaluate((names) => {
    const main = document.querySelector('#fh-main')!
    const dockTop = document.querySelector('.fhs-dock')?.getBoundingClientRect().top ?? window.innerHeight
    const headerBottom = document.querySelector('.fhs-header')?.getBoundingClientRect().bottom ?? 0
    const found: { top: number; bottom: number }[] = []
    for (const name of names) {
      const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT)
      let node: Node | null
      while ((node = walk.nextNode())) {
        if (node.textContent?.trim() !== name) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const r = range.getBoundingClientRect()
        if (r.width > 0) { found.push({ top: r.top, bottom: r.bottom }); break }
      }
    }
    found.sort((a, b) => a.top - b.top)
    return {
      share: found.length ? (found[0].top - headerBottom) / (dockTop - headerBottom) : 1,
      shown: found.filter((f) => f.bottom <= dockTop).length,
      of: found.length
    }
  }, labels)
}

/** The controls filled with the page's copper, in any of its shades, as the browser paints them. */
const copperFilled = (page: Page, within: string) => page.evaluate((sel) => {
  const coppers = new Set(['--fh-gold', '--fh-gold-hi', '--fh-gold-lo'].map((token) => {
    const probe = document.createElement('span')
    probe.style.background = `var(${token})`
    document.querySelector('.fh-app')!.appendChild(probe)
    const copper = getComputedStyle(probe).backgroundColor
    probe.remove()
    return copper
  }))
  return [...document.querySelectorAll(`${sel} :is(a, button, [role="radio"], [role="switch"], [role="tab"])`)]
    .filter((el) => el.getBoundingClientRect().width > 0 && coppers.has(getComputedStyle(el).backgroundColor))
    .map((el) => (el as HTMLElement).innerText.trim() || el.getAttribute('aria-label'))
}, within)

test.describe('Jobs on a phone (craft-phone-14, craft-phone-9)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'Phone screens')
  })

  test('the groups are flat sections on the gutter, rows start where the title does', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(context, { tables: BOOK })
    await openJobs(page)
    await expect(page.locator('.fhjl-group').first()).toBeVisible({ timeout: 30_000 })
    const m = await page.evaluate(() => {
      const groups = [...document.querySelectorAll('.fhjl-group')] as HTMLElement[]
      const title = document.querySelector('.fhjl-title')!
      const range = document.createRange()
      range.selectNodeContents(title)
      const titleLeft = range.getBoundingClientRect().left
      const rowTitle = document.querySelector('.fhjl-group .fhc-row__title')!.getBoundingClientRect().left
      const groupTitle = document.querySelector('.fhjl-group__title')!.getBoundingClientRect().left
      return {
        titleLeft, rowTitle, groupTitle,
        groups: groups.map((g) => {
          const s = getComputedStyle(g)
          const b = g.getBoundingClientRect()
          return { left: b.left, width: b.width, border: s.borderTopWidth, radius: s.borderTopLeftRadius, bg: s.backgroundColor, rule: s.boxShadow }
        }),
        vw: document.documentElement.clientWidth
      }
    })
    expect(m.groups.length).toBeGreaterThan(1)
    for (const g of m.groups) {
      expect(g.border).toBe('0px')
      expect(g.radius).toBe('0px')
      expect(g.bg).toBe('rgba(0, 0, 0, 0)')
      expect(g.left).toBe(0)
      expect(g.width).toBe(m.vw)
    }
    // A full width hairline between groups.
    for (const g of m.groups.slice(1)) expect(g.rule).toContain('inset')
    expect(Math.abs(m.rowTitle - m.titleLeft)).toBeLessThanOrEqual(1)
    expect(Math.abs(m.groupTitle - m.titleLeft)).toBeLessThanOrEqual(1)
  })

  for (const mode of ['day', 'night'] as const) {
    test(`one filled copper control, New job, and a neutral sort in ${mode}`, async ({ context, page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await signIn(context, { tables: BOOK, mode })
      await openJobs(page)
      await expect(page.locator('.fhjl-group').first()).toBeVisible({ timeout: 30_000 })
      expect(await copperFilled(page, '#fh-main')).toEqual(['New job'])
      // The sort is the kit's Segmented control.
      const sort = page.getByRole('radiogroup', { name: 'Sort by' })
      await expect(sort).toHaveClass(/fhc-seg/)
      await sort.getByRole('radio', { name: 'Amount' }).click()
      await expect(sort.getByRole('radio', { name: 'Amount' })).toHaveAttribute('aria-checked', 'true')
      await page.getByRole('switch', { name: 'Show lost jobs' }).click()
      await expect(page.getByRole('switch', { name: 'Show lost jobs' })).toHaveAttribute('aria-checked', 'true')
      expect(await copperFilled(page, '#fh-main')).toEqual(['New job'])
    })
  }
})

test.describe('Customers on a phone (craft-phone-6, craft-phone-3, a11y-8)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'Phone screens')
  })

  async function openCustomers(page: Page) {
    await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Customers' })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#fh-main').getByText('Marisol Avery', { exact: true })).toBeVisible({ timeout: 30_000 })
  }

  for (const mode of ['day', 'night'] as const) {
    test(`the list is on the kit, on the gutter, with whole totals in ink, in ${mode}`, async ({ context, page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await signIn(context, { tables: BOOK, mode })
      await openCustomers(page)
      const main = page.locator('#fh-main')
      await expect(main.locator('.fhc-pagehead h1')).toHaveText('Customers')
      const views = main.getByRole('tablist', { name: 'Customer views' })
      for (const name of ['All', 'Active', 'Recent']) await expect(views.getByRole('tab', { name: new RegExp(`^${name}`) })).toBeVisible()
      // Each row is the kit's row, one link to the customer.
      const rows = main.locator('.fhc-row')
      expect(await rows.count()).toBeGreaterThanOrEqual(8)
      await expect(rows.first().locator('a.fhc-row__main')).toHaveAttribute('href', /^\/clients\/cl-/)
      // A customer with an open lead and quote reads as the desktop column
      // does, never as "work items" (the naming rule).
      await expect(rows.filter({ hasText: 'Hillside Dental Group' })).toContainText('Active work: 2')
      await expect(main).not.toContainText(/work item/i)
      const m = await page.evaluate(() => {
        const ink = (() => {
          const probe = document.createElement('span')
          probe.style.color = 'var(--fh-ink)'
          document.querySelector('.fh-app')!.appendChild(probe)
          const c = getComputedStyle(probe).color
          probe.remove()
          return c
        })()
        const figures = [...document.querySelectorAll('#fh-main .fh-customers-totals strong')] as HTMLElement[]
        const title = document.querySelector('#fh-main .fhc-pagehead__title')!
        const range = document.createRange()
        range.selectNodeContents(title)
        return {
          ink,
          figures: figures.map((f) => ({ text: f.innerText, color: getComputedStyle(f).color, cut: f.scrollWidth > f.clientWidth + 1 })),
          titleLeft: range.getBoundingClientRect().left,
          rowLeft: document.querySelector('#fh-main .fhc-row__title')!.getBoundingClientRect().left,
          searchLeft: document.querySelector('#fh-main .fh-customers-search input')!.getBoundingClientRect().left
        }
      })
      // Nothing is paid in this book, so the balance is the whole won value.
      expect(m.figures.map((f) => f.text)).toEqual(['$355,100.00', '$355,100.00'])
      for (const f of m.figures) {
        expect(f.color).toBe(m.ink)
        expect(f.cut).toBe(false)
      }
      expect(Math.round(m.titleLeft)).toBe(20)
      expect(Math.round(m.rowLeft)).toBe(20)
      expect(Math.round(m.searchLeft)).toBe(20)
    })
  }

  test('at 375 by 667 the first customer is a third of the way down and three show', async ({ context, page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await signIn(context, { tables: BOOK })
    await openCustomers(page)
    const m = await recordsFirst(page, ['Marisol Avery', 'Colin Brennan', 'Hillside Dental Group', 'Kessler Farm Supply', 'Northgate Self Storage'])
    expect(m.share).toBeLessThanOrEqual(0.35)
    expect(m.shown).toBeGreaterThanOrEqual(3)
  })

  test('the search says how many match, or that none do, through one status line', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(context, { tables: BOOK })
    await openCustomers(page)
    const status = page.locator('#fh-main [role="status"]')
    // One line, in the page before anything is typed.
    await expect(status).toHaveCount(1)
    const search = page.getByRole('textbox', { name: 'Search customers' })
    await search.fill('avery')
    await expect(status).toHaveText('1 customer matching your search')
    await search.fill('zzzzqq')
    await expect(status).toHaveText('No customers match "zzzzqq".')
    await expect(status).toHaveCount(1)
  })
})

test.describe('Schedule on a small phone (craft-phone-3)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'Phone screens')
  })

  test('at 375 by 667 the first visit is a third of the way down and three show', async ({ context, page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    // Tuesday, May 12, 2026, 6:40 in the morning in Central time, with three visits that day.
    const day = (h: number, m: number) => new Date(Date.UTC(2026, 4, 12, h + 5, m)).toISOString()
    const visits = [
      { id: 's-a', contact_id: 'c-avery', title: 'Pour driveway, crew A', start_at: day(7, 0), end_at: day(11, 30) },
      { id: 's-b', contact_id: 'c-kessler', title: 'Set forms and rebar, shop slab', start_at: day(12, 30), end_at: day(16, 0) },
      { id: 's-c', contact_id: 'c-oak', title: 'Walk the lot with the facilities team', start_at: day(16, 30), end_at: day(17, 15) }
    ].map((s) => ({ user_id: USER_ID, description: null, created_at: day(0, 0), lead_id: null, quote_id: null, ...s }))
    await signIn(context, { tables: { ...BOOK, fh_schedule: visits } })
    await page.clock.install({ time: new Date(Date.UTC(2026, 4, 12, 11, 40)) })
    await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('#fh-main').getByText('Pour driveway, crew A', { exact: true })).toBeVisible({ timeout: 30_000 })
    const m = await recordsFirst(page, visits.map((v) => v.title))
    expect(m.of).toBe(3)
    expect(m.share).toBeLessThanOrEqual(0.35)
    expect(m.shown).toBe(3)
  })
})

// ---- Wave 2b, lane wide (part 2): the tablet tier, the top bar, an empty Money ----

// Three conversations in the Inbox, with the people already in the book.
function conversation(p: Record<string, unknown>) {
  return {
    org_id: 'org-1', company_name: null, last_channel: 'sms', unread_count: 0, pending_drafts: 0, held_messages: 0, starred: false,
    status: 'open', snoozed_until: null, email: null, phone: '918-555-0179', latest_stage: null, ...p
  }
}
const INBOX_ROWS = [
  conversation({ conversation_id: 'conv-raman', client_id: 'cl-raman', client_name: 'Priya Raman', last_preview: 'Can we push the roof walk to 11:30?', last_message_at: at(-2 * 3600e3), unread_count: 1, latest_record: 'quote', latest_record_id: 'q-raman' }),
  conversation({ conversation_id: 'conv-avery', client_id: 'cl-avery', client_name: 'Marisol Avery', last_preview: 'Thanks, the crew did great work.', last_message_at: at(-20 * 3600e3), latest_record: 'job', latest_record_id: 'c-avery', latest_stage: 'job' }),
  conversation({ conversation_id: 'conv-hill', client_id: 'cl-hill', client_name: 'Hillside Dental Group', last_preview: 'We can start Monday if the weather holds.', last_message_at: at(-3 * DAY), latest_record: 'lead', latest_record_id: 'l-hill' })
]
const INBOX_MESSAGES = [
  { id: 'm-1', conversation_id: 'conv-raman', org_id: 'org-1', direction: 'outbound', channel: 'sms', body: 'Hi Priya, we are set for the roof walk at 10:30 tomorrow.', status: 'delivered', created_at: at(-26 * 3600e3), sent_at: at(-26 * 3600e3) },
  { id: 'm-2', conversation_id: 'conv-raman', org_id: 'org-1', direction: 'inbound', channel: 'sms', body: 'Can we push the roof walk to 11:30?', status: 'received', created_at: at(-2 * 3600e3), sent_at: at(-2 * 3600e3) }
]
const BOOK_WITH_INBOX = { ...BOOK, fh_v_inbox: INBOX_ROWS, fh_messages: INBOX_MESSAGES, fh_agent_runs: [], fh_org_settings: [{ engine_enabled: true }] }

const TABLET_WIDTHS = [744, 820, 834]

/**
 * The phone's chrome holds on a tablet held upright: the dock at the foot
 * and no top navigation. Nothing runs off the side of the page.
 */
async function phoneChromeAndNoSideScroll(page: Page, width: number) {
  const m = await page.evaluate(() => {
    const shown = (el: Element | null) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0
    return {
      dock: shown(document.querySelector('.fhs-dock')),
      topNav: shown(document.querySelector('.fh-glass-nav')),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }
  })
  expect(m.dock, `the dock at ${width}`).toBe(true)
  expect(m.topNav, `no top navigation at ${width}`).toBe(false)
  expect(m.overflow, `nothing runs off the side at ${width}`).toBeLessThanOrEqual(0)
}

/** Text that reads at 4.5 to 1 against what is behind it. */
async function readable(locator: Locator, what: string) {
  const ratio = await locator.evaluate((element) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const rgb = (css: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    let behind = [255, 255, 255]
    const chain: Element[] = []
    for (let node: Element | null = element; node; node = node.parentElement) chain.unshift(node)
    for (const node of chain) {
      const [r, g, b, a] = rgb(getComputedStyle(node).backgroundColor)
      if (a > 0) behind = [r, g, b].map((c, i) => c * a + behind[i] * (1 - a))
    }
    const [r, g, b, a] = rgb(getComputedStyle(element).color)
    const fore = [r, g, b].map((c, i) => c * a + behind[i] * (1 - a))
    const lum = (c: number[]) => {
      const [R, G, B] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
      return 0.2126 * R + 0.7152 * G + 0.0722 * B
    }
    const [hi, lo] = [lum(fore), lum(behind)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  })
  expect(ratio, what).toBeGreaterThanOrEqual(4.5)
}

test.describe('an iPad held upright takes the wide layouts from 744 px (craft-wide-4)', () => {
  test.use({ hasTouch: true })
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Tablet widths, set in the test')
  })

  for (const mode of ['day', 'night'] as const) {
    test(`the Inbox is a list of about 300 px beside the open conversation, in ${mode}`, async ({ context, page }) => {
      test.slow()
      await signInWide(context, page, { width: 820, height: 1180 }, { mode, tables: BOOK_WITH_INBOX })
      await page.goto('/inbox', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const list = page.getByRole('complementary', { name: 'Conversations' })
      await expect(list.getByText('Priya Raman')).toBeVisible({ timeout: 30_000 })
      for (const width of TABLET_WIDTHS) {
        await page.setViewportSize({ width, height: 1180 })
        await expect(list).toBeVisible()
        const box = (await list.boundingBox())!
        expect(box.width, `the list at ${width}`).toBeGreaterThanOrEqual(280)
        expect(box.width, `the list at ${width}`).toBeLessThanOrEqual(330)
        const detail = (await page.getByRole('region', { name: 'Conversation' }).boundingBox())!
        expect(detail.x).toBeGreaterThanOrEqual(box.x + box.width - 1)
        await phoneChromeAndNoSideScroll(page, width)
      }
      // A tap opens the conversation beside the list, which stays.
      await list.getByRole('link', { name: /Priya Raman/ }).first().click()
      await expect(page).toHaveURL(/\/inbox\/conv-raman$/)
      await expect(page.getByRole('region', { name: 'Conversation' }).getByText('Hi Priya, we are set for the roof walk at 10:30 tomorrow.')).toBeVisible({ timeout: 30_000 })
      await expect(list).toBeVisible()
      await expect(list.getByText('Marisol Avery')).toBeVisible()
      // The reply box sits above the dock, the whole of it on the screen.
      const reply = page.getByRole('textbox').last()
      await expect(reply).toBeVisible()
      const m = await page.evaluate(() => ({
        dockTop: document.querySelector('.fhs-dock')!.getBoundingClientRect().top,
        composerBottom: (document.querySelector('.fhi-composer') ?? document.querySelector('.fhi-split__detail textarea'))!.getBoundingClientRect().bottom,
        appBar: (() => { const h = document.querySelector('.fh-app-header'); return !!h && getComputedStyle(h).display !== 'none' })()
      }))
      expect(m.composerBottom).toBeLessThanOrEqual(m.dockTop)
      expect(m.appBar, 'the app bar stays with the list beside the thread').toBe(true)
      await readable(list.getByText('Priya Raman').first(), `a conversation's name in ${mode}`)
      // Below the tier the phone list holds.
      await page.goto('/inbox', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await page.setViewportSize({ width: 743, height: 1000 })
      await expect(page.locator('#fh-main').getByText('Priya Raman')).toBeVisible({ timeout: 30_000 })
      await expect(page.locator('.fhi--split')).toHaveCount(0)
    })

    test(`Money is tables, in ${mode}`, async ({ context, page }) => {
      test.slow()
      await signInWide(context, page, { width: 820, height: 1180 }, { mode })
      await page.goto('/invoices', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const overdue = page.getByRole('region', { name: 'Overdue' })
      await expect(overdue.getByText('Oak Hollow Community Church')).toBeVisible({ timeout: 30_000 })
      for (const width of TABLET_WIDTHS) {
        await page.setViewportSize({ width, height: 1180 })
        await expect(overdue.getByRole('table')).toBeVisible()
        await expect(page.getByRole('region', { name: 'Due soon' }).getByRole('table')).toBeVisible()
        const row = overdue.getByRole('row').filter({ hasText: 'Oak Hollow Community Church' })
        const rowBox = (await row.boundingBox())!
        // The name over at most three lines of its job (a card was 159 px).
        expect(rowBox.height, `an invoice row at ${width}`).toBeLessThanOrEqual(112)
        const remind = (await row.getByRole('link', { name: /^Remind/ }).boundingBox())!
        expect(remind.width, `Remind at ${width}`).toBeLessThanOrEqual(120)
        expect(remind.height).toBeGreaterThanOrEqual(44)
        await phoneChromeAndNoSideScroll(page, width)
      }
      await readable(page.getByRole('region', { name: 'Overdue' }).getByRole('cell').filter({ hasText: '$13,860.00' }), `an amount in ${mode}`)
      await page.setViewportSize({ width: 743, height: 1000 })
      await expect(page.locator('#fh-main').getByRole('table')).toHaveCount(0)
    })

    test(`Customers is a table, in ${mode}`, async ({ context, page }) => {
      test.slow()
      await signInWide(context, page, { width: 820, height: 1180 }, { mode })
      await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const table = page.getByRole('table', { name: 'Customers' })
      await expect(table.getByRole('row').filter({ hasText: 'Marisol Avery' })).toBeVisible({ timeout: 30_000 })
      for (const width of TABLET_WIDTHS) {
        await page.setViewportSize({ width, height: 1180 })
        await expect(table).toBeVisible()
        const m = await page.evaluate(() => {
          const rows = [...document.querySelectorAll('[role="table"][aria-label="Customers"] [role="row"]')]
            .filter((r) => !r.querySelector('[role="columnheader"]'))
          const cells = [...document.querySelectorAll('[role="table"][aria-label="Customers"] [role="cell"]')] as HTMLElement[]
          const cut = cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((cell) => cell.innerText.trim())
          const heights = rows.slice(0, 8).map((r) => Math.round(r.getBoundingClientRect().height))
          const dockTop = document.querySelector('.fhs-dock')!.getBoundingClientRect().top
          const shown = rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= dockTop }).length
          return { rows: rows.length, cut, shown, tallest: Math.max(...heights) }
        })
        expect(m.rows, `rows at ${width}`).toBeGreaterThanOrEqual(24)
        expect(m.cut, `no cell is cut at ${width}`).toEqual([])
        expect(m.tallest, `a row at ${width}`).toBeLessThanOrEqual(80)
        // Ten customers or more on the first screen, above the dock.
        expect(m.shown, `customers on the first screen at ${width}`).toBeGreaterThanOrEqual(10)
        await phoneChromeAndNoSideScroll(page, width)
      }
      await readable(table.getByRole('row').filter({ hasText: 'Marisol Avery' }).getByRole('cell').first(), `a customer's name in ${mode}`)
      await page.setViewportSize({ width: 743, height: 1000 })
      await expect(page.getByRole('table', { name: 'Customers' })).toHaveCount(0)
    })

    test(`Today is two columns, with the day on the first screen, in ${mode}`, async ({ context, page }) => {
      test.slow()
      // Tuesday, May 12, 2026, 6:40 in the morning in Central time, with three visits that day.
      const day = (h: number, m: number) => new Date(Date.UTC(2026, 4, 12, h + 5, m)).toISOString()
      const visits = [
        { id: 's-a', contact_id: 'c-avery', title: 'Pour driveway, crew A', start_at: day(7, 0), end_at: day(11, 30) },
        { id: 's-b', contact_id: 'c-kessler', title: 'Set forms and rebar, shop slab', start_at: day(12, 30), end_at: day(16, 0) },
        { id: 's-c', contact_id: 'c-oak', title: 'Walk the lot with the facilities team', start_at: day(16, 30), end_at: day(17, 15) }
      ].map((s) => ({ user_id: USER_ID, description: null, created_at: day(0, 0), lead_id: null, quote_id: null, ...s }))
      // A quote the customer approved, with no job yet: it needs an answer.
      const approved = { ...QUOTES[0], id: 'q-tuttle2', client_id: 'cl-tuttle', fh_clients: client('cl-tuttle'), title: 'Sealer recoat, patio and walk', amount: 1450, status: 'approved', sent_at: day(-200, 0), created_at: day(-220, 0), updated_at: day(-140, 0) }
      await signInWide(context, page, { width: 820, height: 1180 }, { mode, tables: { ...BOOK, fh_schedule: visits, fh_quotes: [...QUOTES, approved] } })
      await page.clock.install({ time: new Date(Date.UTC(2026, 4, 12, 11, 40)) })
      await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const yourDay = page.getByRole('heading', { name: 'Your day' })
      await expect(yourDay).toBeVisible({ timeout: 30_000 })
      await expect(page.getByRole('heading', { name: 'Needs an answer' })).toBeVisible({ timeout: 30_000 })
      for (const width of TABLET_WIDTHS) {
        await page.setViewportSize({ width, height: 1180 })
        await page.evaluate(() => window.scrollTo(0, 0))
        const m = await page.evaluate(() => {
          const heading = (name: string) => [...document.querySelectorAll('#fh-main h2')].find((h) => h.textContent?.trim().startsWith(name))!
          const day = heading('Your day').closest('section')!.getBoundingClientRect()
          const answers = heading('Needs an answer').closest('section')!.getBoundingClientRect()
          return {
            dayTop: heading('Your day').getBoundingClientRect().top,
            dockTop: document.querySelector('.fhs-dock')!.getBoundingClientRect().top,
            day: { left: day.left, right: day.right, width: day.width },
            answers: { left: answers.left, top: answers.top, width: answers.width },
            answerButtons: [...document.querySelectorAll('.fht-section--answers .fhc-btn')]
              .map((b) => Math.round(b.getBoundingClientRect().width)),
            weekDays: [...document.querySelectorAll('.fhtd-day__link')].map((d) => Math.floor(d.getBoundingClientRect().width))
          }
        })
        // Two columns: Needs an answer sits beside the day, not under it.
        expect(m.answers.left, `the second column at ${width}`).toBeGreaterThanOrEqual(m.day.right)
        expect(m.answers.top, `the second column starts at the top at ${width}`).toBeLessThanOrEqual(200)
        expect(m.answers.width).toBeGreaterThanOrEqual(300)
        expect(m.day.width).toBeGreaterThanOrEqual(340)
        // The day starts on the first screen, well above the dock.
        expect(m.dayTop, `Your day at ${width}`).toBeLessThanOrEqual(m.dockTop - 200)
        for (const w of m.answerButtons) expect(w).toBeLessThanOrEqual(240)
        // Each day of the week is a 44 px target.
        expect(m.weekDays.length).toBe(7)
        for (const w of m.weekDays) expect(w, `a day of the week at ${width}`).toBeGreaterThanOrEqual(44)
        await phoneChromeAndNoSideScroll(page, width)
      }
      await readable(yourDay, `the Your day heading in ${mode}`)
      await page.setViewportSize({ width: 743, height: 1000 })
      await expect(page.locator('.fhtd')).toHaveCount(0)
    })
  }
})

// ---- craft-wide-14: the top bar is the same on every screen ----

test.describe('the top bar holds still between screens (craft-wide-14)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The desktop top bar')
  })

  test('at 1440 by 900 its tabs and buttons sit at the same place on Today, Schedule, Money and the rest', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 900 })
    const bars: Record<string, string> = {}
    const tabsFrom: number[] = []
    for (const path of ['/', '/schedule', '/invoices', '/jobs', '/clients', '/leads']) {
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      const bar = await page.evaluate(() => {
        const header = document.querySelector('.fh-app-header') as HTMLElement
        const s = getComputedStyle(header)
        const place = (el: Element) => {
          const b = el.getBoundingClientRect()
          return `${Math.round(b.left)}:${Math.round(b.width)}`
        }
        // The tabs sit in the middle; each is as wide as its word, and the
        // current one is bold, so they are measured on their own below.
        const nav = header.querySelector('.fh-glass-nav')!
        const controls = [...header.querySelectorAll('a, button')]
          .filter((el) => el.getBoundingClientRect().width > 0 && !nav.contains(el))
          .map((el) => `${(el.getAttribute('aria-label') || (el as HTMLElement).innerText || '').trim()} ${place(el)}`)
        return {
          text: [`padding ${s.paddingLeft} ${s.paddingRight}`, `ground ${s.backgroundColor}`, `rule ${s.borderBottomWidth}`, ...controls].join('\n'),
          tabsFrom: nav.getBoundingClientRect().left
        }
      })
      bars[path] = bar.text
      tabsFrom.push(bar.tabsFrom)
    }
    // The tabs move no more than the bold of the current one (it was 4 px).
    expect(Math.max(...tabsFrom) - Math.min(...tabsFrom)).toBeLessThanOrEqual(2)
    // Every screen draws the bar the screen before it drew, to the pixel.
    for (const path of Object.keys(bars)) expect(bars[path], path).toBe(bars['/jobs'])
  })
})

// ---- craft-phone-m3: Money with no records at all ----

const EMPTY_BOOK = {
  fh_contacts: [], fh_leads: [], fh_quotes: [], fh_clients: [], fh_invoices: [], fh_payments: [], fh_schedule: [], fh_change_orders: []
}

/** What an empty Money screen draws in the page: money, empty states, filled controls. */
async function emptyMoney(page: Page) {
  await page.goto('/invoices', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Money' })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#fh-main .fhc-empty')).toBeVisible({ timeout: 30_000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  const text = await page.locator('#fh-main').innerText()
  return {
    zeroMoney: text.match(/\$0\.00/g) ?? [],
    noneYet: /None yet/.test(text),
    empties: await page.locator('#fh-main .fhc-empty').count(),
    filled: await copperFilled(page, '#fh-main'),
    action: (await page.locator('#fh-main .fhc-empty__action').innerText()).trim()
  }
}

test.describe('Money with no records shows one empty state (craft-phone-m3)', () => {
  for (const mode of ['day', 'night'] as const) {
    test(`on a phone, in ${mode}`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'Phone screens')
      await page.setViewportSize({ width: 390, height: 844 })
      await signIn(context, { tables: EMPTY_BOOK, mode })
      const m = await emptyMoney(page)
      // No vault card of $0.00, no $0.00 rows or links, no None yet.
      expect(m.zeroMoney).toEqual([])
      expect(m.noneYet).toBe(false)
      expect(m.empties).toBe(1)
      // One filled control at most, with the words the header used.
      expect(m.filled.length).toBeLessThanOrEqual(1)
      expect(m.action).toBe('New invoice')
      await expect(page.locator('#fh-main').getByRole('link', { name: 'New invoice' })).toHaveCount(1)
      await readable(page.locator('#fh-main .fhc-empty__title'), `the empty state's line in ${mode}`)
    })
  }

  test('on a wide screen, the same', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Wide screens')
    for (const size of [{ width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size)
      if (size.width === 820) await signIn(context, { tables: EMPTY_BOOK })
      const m = await emptyMoney(page)
      expect(m.zeroMoney, `at ${size.width}`).toEqual([])
      expect(m.noneYet).toBe(false)
      expect(m.empties).toBe(1)
      expect(m.filled.length).toBeLessThanOrEqual(1)
      expect(m.action).toBe('New invoice')
      await expect(page.locator('#fh-main').getByRole('link', { name: 'New invoice' })).toHaveCount(1)
    }
  })
})

// ---- After the review: the Jobs table at every width (craft-wide-2) ----

// The same book, with three jobs whose follow up is 12 to 14 days late.
const FOLLOW_BOOK = { ...BOOK, fh_contacts: JOBS.map((j, i) => (i < 3 ? { ...j, follow_up_on: dateOnly(-(12 + i) * DAY) } : j)) }
const JOBS_WIDTHS = [744, 820, 1024, 1180, 1440]

/** Every box in the Jobs table that cuts what it holds, by column and words. */
async function jobsCut(page: Page) {
  return page.evaluate(() => {
    const out: string[] = []
    const table = document.querySelector('[role="table"][aria-label="Jobs"]')!
    for (const el of [...table.querySelectorAll('[role="cell"], [role="cell"] *')] as HTMLElement[]) {
      // Words for a screen reader alone sit in a 1 px box on purpose.
      if (!el.getClientRects().length || el.closest('.fhc-vh')) continue
      const s = getComputedStyle(el)
      const clips = s.overflowX !== 'visible' || s.overflowY !== 'visible' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')
      if (!clips) continue
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
        const col = (el.closest('[role="cell"]') as HTMLElement).dataset.col
        out.push(`${col}: ${el.innerText.trim().slice(0, 48)}`)
      }
    }
    return [...new Set(out)]
  })
}

test.describe('the Jobs table keeps each thing whole and in its column (craft-wide-2)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Wide screens')
  })

  test('an overdue follow up stays in Status, clear of the amount, at every width', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 1000 }, { tables: FOLLOW_BOOK })
    await openJobs(page)
    const table = jobsTable(page)
    await expect(bodyRows(table).first()).toBeVisible({ timeout: 30_000 })
    for (const width of JOBS_WIDTHS) {
      await page.setViewportSize({ width, height: 1000 })
      await expect(table.locator('.fhc-chip--danger')).toHaveCount(3)
      const m = await page.evaluate(() => [...document.querySelectorAll('[role="table"][aria-label="Jobs"] .fhc-chip--danger')].map((chip) => {
        const row = chip.closest('[role="row"]')!
        const cell = chip.closest('[role="cell"]')!.getBoundingClientRect()
        const amount = row.querySelector('[data-col="amount"]')!
        const range = document.createRange()
        range.selectNodeContents(amount)
        return { text: (chip as HTMLElement).innerText, chipRight: chip.getBoundingClientRect().right, cellRight: cell.right, amountLeft: range.getBoundingClientRect().left }
      }))
      for (const c of m) {
        // It says what is overdue, and it ends inside its own column, with
        // room before the amount begins.
        expect(c.text, `at ${width}`).toMatch(/^Follow up .*overdue$/)
        expect(c.chipRight, `${c.text} at ${width}`).toBeLessThanOrEqual(c.cellRight + 0.5)
        expect(c.amountLeft - c.chipRight, `${c.text} against the amount at ${width}`).toBeGreaterThanOrEqual(8)
      }
    }
  })

  test('no customer, job, address or next visit is cut, from 744 to 1440 px', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 1000 }, { tables: FOLLOW_BOOK })
    await openJobs(page)
    const table = jobsTable(page)
    await expect(bodyRows(table).first()).toBeVisible({ timeout: 30_000 })
    for (const width of JOBS_WIDTHS) {
      await page.setViewportSize({ width, height: 1000 })
      await expect(bodyRows(table).filter({ hasText: 'Juniper Ridge Homeowners Association' }).first()).toBeVisible()
      expect(await jobsCut(page), `cut at ${width}`).toEqual([])
      // Each job's title is on the screen at every width, under the name
      // where there is no room for its own column.
      await expect(bodyRows(table).filter({ hasText: 'Shop slab, 40 by 60 with thickened edges' }).first()).toBeVisible()
      // Nothing claims to show a whole value on hover that the row's link covers.
      await expect(table.locator('[role="cell"][title], .fhjt-link[title]')).toHaveCount(0)
    }
    // At 1440 the rows stay one line and dense: 44 to 48 px.
    await page.setViewportSize({ width: 1440, height: 900 })
    const heights = await bodyRows(table).evaluateAll((rows) => rows.slice(0, 12).map((r) => Math.round(r.getBoundingClientRect().height)))
    for (const h of heights) expect(h).toBeLessThanOrEqual(48)
  })

  test('a quote row says it is a quote', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 900 })
    await openJobs(page)
    const table = jobsTable(page)
    await expect(bodyRows(table).first()).toBeVisible({ timeout: 30_000 })
    const statuses = (name: string) => bodyRows(table).filter({ hasText: name }).locator('[data-col="status"]').allInnerTexts()
    expect(await statuses('Kofi Mensah')).toContain('Quote sent')
    expect(await statuses('Hattie Nakamura')).toContain('Draft quote')
    const all = (await table.locator('[data-col="status"] .fhc-chip').allInnerTexts()).map((t) => t.trim())
    for (const bare of ['Sent', 'Viewed', 'Draft']) expect(all).not.toContain(bare)
  })

  test('Reopen on a done job says its word, beside the amount, not over it', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 1440, height: 900 })
    await openJobs(page, '/jobs?stage=done')
    const table = jobsTable(page)
    const row = bodyRows(table).filter({ hasText: 'Northgate Self Storage' })
    await expect(row).toBeVisible({ timeout: 30_000 })
    for (const width of [1440, 744]) {
      await page.setViewportSize({ width, height: 900 })
      const reopen = row.getByRole('button', { name: 'Reopen' })
      await expect(reopen).toHaveText('Reopen')
      const m = await row.evaluate((r) => {
        const button = r.querySelector('.fhjt-reopen')!.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(r.querySelector('[data-col="amount"]')!)
        return { left: button.left, height: button.height, amountRight: range.getBoundingClientRect().right }
      })
      expect(m.height).toBeGreaterThanOrEqual(44)
      expect(m.left, `at ${width}`).toBeGreaterThanOrEqual(m.amountRight)
      expect(await jobsCut(page), `cut at ${width}`).toEqual([])
    }
  })
})

// ---- After the review: the Customers table's search speaks (a11y-8) ----

test.describe('the Customers table says how many match, or that none do (a11y-8)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Wide screens')
  })

  for (const size of [{ width: 1440, height: 900 }, { width: 820, height: 1180 }]) {
    test(`through one status line at ${size.width}`, async ({ context, page }) => {
      await signInWide(context, page, size)
      await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.getByRole('table', { name: 'Customers' }).getByRole('row').filter({ hasText: 'Marisol Avery' })).toBeVisible({ timeout: 30_000 })
      const status = page.locator('#fh-main [role="status"]')
      await expect(status).toHaveCount(1)
      const search = page.getByRole('textbox', { name: 'Search customers' })
      await search.fill('avery')
      await expect(status).toHaveText('1 customer matching your search')
      await search.fill('zzzzqq')
      await expect(status).toHaveText('No customers match "zzzzqq".')
      await expect(status).toHaveCount(1)
    })
  }
})

// ---- After the review: the tablet tier keeps the field being typed in (craft-wide-4) ----

test.describe('crossing 744 px keeps the search being typed in (craft-wide-4)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Window widths, set in the test')
  })

  test('on Customers', async ({ context, page }) => {
    await signInWide(context, page, { width: 800, height: 1000 })
    await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('table', { name: 'Customers' }).getByRole('row').filter({ hasText: 'Marisol Avery' })).toBeVisible({ timeout: 30_000 })
    const search = page.getByRole('textbox', { name: 'Search customers' })
    await search.click()
    await search.pressSequentially('ave')
    for (const width of [700, 800]) {
      await page.setViewportSize({ width, height: 1000 })
      await expect(search, `at ${width}`).toBeFocused()
      await expect(search).toHaveValue('ave')
    }
  })

  test('on Jobs, where the phone shows the field that is filtering', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 800, height: 1000 })
    await openJobs(page)
    await expect(bodyRows(jobsTable(page)).first()).toBeVisible({ timeout: 30_000 })
    const search = page.getByRole('searchbox', { name: 'Search jobs' })
    await search.click()
    await search.pressSequentially('avery')
    await expect(page).toHaveURL(/[?&]q=avery/)
    for (const width of [700, 800]) {
      await page.setViewportSize({ width, height: 1000 })
      await expect(search, `at ${width}`).toBeVisible()
      await expect(search, `at ${width}`).toBeFocused()
      await expect(search).toHaveValue('avery')
    }
    await page.setViewportSize({ width: 700, height: 1000 })
    await expect(search).toBeVisible()
    await expect(search).toHaveValue('avery')
    await page.getByRole('button', { name: 'Search jobs' }).click()
    await expect(search).toBeFocused()
  })
})

// ---- After the review: Customers on the tablet tier, numbers in ink (craft-wide-4) ----

test.describe('the Customers table draws its balances in ink (craft-wide-4)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Wide screens')
  })

  for (const mode of ['day', 'night'] as const) {
    test(`with no kicker over the title, in ${mode}`, async ({ context, page }) => {
      await signInWide(context, page, { width: 820, height: 1180 }, { mode })
      await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const row = page.getByRole('table', { name: 'Customers' }).getByRole('row').filter({ hasText: 'Marisol Avery' })
      await expect(row).toBeVisible({ timeout: 30_000 })
      const m = await row.evaluate((r) => {
        const probe = document.createElement('span')
        probe.style.color = 'var(--fh-ink)'
        r.appendChild(probe)
        const ink = getComputedStyle(probe).color
        probe.remove()
        const balance = r.querySelectorAll('[role="cell"]')[3] as HTMLElement
        const title = document.querySelector('#fh-main h1')!
        return {
          ink,
          text: balance.innerText.trim(),
          color: getComputedStyle(balance).color,
          above: (title.previousElementSibling as HTMLElement | null)?.innerText ?? ''
        }
      })
      expect(m.text).toBe('$18,450.00')
      expect(m.color).toBe(m.ink)
      // The title stands alone, as on Jobs and Today.
      expect(m.above).toBe('')
    })
  }
})

// ---- After the review: Money on an upright iPad opens on what to collect (craft-wide-4) ----

test.describe('Money on the tablet tier shows an invoice on the first screen (craft-wide-4)', () => {
  test.use({ hasTouch: true })
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Tablet widths, set in the test')
  })

  test('the Overdue and Due soon tables come straight after the week, as on the phone', async ({ context, page }) => {
    test.slow()
    await signInWide(context, page, { width: 820, height: 1180 })
    await page.goto('/invoices', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const overdue = page.getByRole('region', { name: 'Overdue' })
    const row = overdue.getByRole('row').filter({ hasText: 'Oak Hollow Community Church' })
    await expect(row).toBeVisible({ timeout: 30_000 })
    for (const width of TABLET_WIDTHS) {
      await page.setViewportSize({ width, height: 1180 })
      const m = await page.evaluate(() => {
        const row = [...document.querySelectorAll('#fh-main section[aria-labelledby] tr')].find((r) => (r as HTMLElement).innerText.includes('Oak Hollow Community Church'))!
        const soon = [...document.querySelectorAll('#fh-main .fhmd-group')].find((g) => g.querySelector('h2')?.textContent === 'Due soon')!
        return {
          rowBottom: row.getBoundingClientRect().bottom,
          dockTop: document.querySelector('.fhs-dock')!.getBoundingClientRect().top,
          soonTop: soon.getBoundingClientRect().top,
          agingTop: document.querySelector('#fh-main .fhmd-aging')!.getBoundingClientRect().top
        }
      })
      // The invoice to chase is on the first screen, above the dock.
      expect(m.rowBottom, `the overdue invoice at ${width}`).toBeLessThanOrEqual(m.dockTop)
      // Both due tables come before the balance by age.
      expect(m.soonTop, `Due soon before the balance at ${width}`).toBeLessThan(m.agingTop)
    }
  })
})
