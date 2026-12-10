// Customers, the list and the customer page (UI and UX audit, lane clients).
// A list of customers first, whole numbers and honest labels.
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { USER } from '../../scripts/qa-mock.mjs'

const NOW = Date.now()
const DAY = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString()
const day = (ms: number) => iso(ms).slice(0, 10)
const isPhone = (testInfo: TestInfo) => testInfo.project.name.startsWith('mobile')

// Eight invented customers. Six jobs add up to $149,600.00 of won work, and
// $31,805.00 paid on them leaves $117,795.00 of contract balance.
const CLIENTS = [
  ['cl-avery', 'Marisol Avery', '918-555-0117'],
  ['cl-kessler', 'Kessler Farm Supply', '918-555-0163'],
  ['cl-tuttle', 'Graham and Lena Tuttle', '918-555-0188'],
  ['cl-oak', 'Oak Hollow Community Church', '918-555-0124'],
  ['cl-raman', 'Priya Raman', '918-555-0179'],
  ['cl-hill', 'Hillside Dental Group', '918-555-0136'],
  ['cl-brennan', 'Colin Brennan', '918-555-0151'],
  ['cl-north', 'Northgate Self Storage', '918-555-0195']
].map(([id, name, phone], i) => ({
  id, user_id: USER.id, name, phone, email: `${id}@example.com`, address: `${100 + i} Willow Bend Dr`, company_name: null,
  created_at: iso(NOW - 90 * DAY), last_activity_at: iso(NOW - (i + 1) * DAY)
}))
const nameOf = (id: string) => CLIENTS.find((c) => c.id === id)!.name

const job = (id: string, clientId: string, stage: string, title: string, amount: number) => ({
  id, user_id: USER.id, client_id: clientId, name: nameOf(clientId), stage, job_title: title, job_type: 'Concrete', amount,
  created_at: iso(NOW - 30 * DAY), updated_at: iso(NOW - 2 * DAY)
})
const JOBS = [
  job('c-avery', 'cl-avery', 'job', 'Driveway tear out and repour', 18450),
  job('c-kessler', 'cl-kessler', 'job', 'Shop slab, 40 by 60', 31800),
  job('c-tuttle', 'cl-tuttle', 'invoice', 'Stamped patio and front walk', 12900),
  job('c-oak', 'cl-oak', 'job', 'Parking lot patch and curb repair', 46200),
  job('c-brennan', 'cl-brennan', 'job', 'Storm damage reroof', 17850),
  job('c-north', 'cl-north', 'closed', 'Metal roof coating', 22400)
]
const PAYMENTS = [
  { id: 'p-1', user_id: USER.id, contact_id: 'c-tuttle', invoice_id: 'inv-tuttle-1', amount: 3870, method: 'check', paid_on: day(NOW - 31 * DAY), created_at: iso(NOW - 31 * DAY) },
  { id: 'p-2', user_id: USER.id, contact_id: 'c-avery', invoice_id: null, amount: 5535, method: 'card', paid_on: day(NOW - 18 * DAY), created_at: iso(NOW - 18 * DAY) },
  { id: 'p-3', user_id: USER.id, contact_id: 'c-north', invoice_id: null, amount: 22400, method: 'transfer', paid_on: day(NOW - DAY), created_at: iso(NOW - DAY) }
]
const INVOICES = [
  { id: 'inv-tuttle-1', user_id: USER.id, client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Deposit', amount: 3870, status: 'paid', sequence_number: 1041, issued_at: iso(NOW - 34 * DAY), due_at: day(NOW - 27 * DAY), created_at: iso(NOW - 34 * DAY), updated_at: iso(NOW - 31 * DAY) },
  { id: 'inv-tuttle-2', user_id: USER.id, client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Final balance', amount: 9030, status: 'sent', sequence_number: 1052, issued_at: iso(NOW - 5 * DAY), due_at: day(NOW + 9 * DAY), created_at: iso(NOW - 5 * DAY), updated_at: iso(NOW - 5 * DAY) }
]
const BOOK = {
  fh_clients: CLIENTS,
  fh_contacts: JOBS,
  fh_leads: [],
  fh_quotes: [],
  fh_invoices: INVOICES,
  fh_payments: PAYMENTS,
  fh_change_orders: [],
  fh_notes: [],
  fh_job_files: [],
  fh_schedule: []
}

// One very large book: a single job of $9,876,543.21, nothing paid.
const BIG_BOOK = { ...BOOK, fh_contacts: [job('c-big', 'cl-avery', 'job', 'Distribution center slab', 9_876_543.21)], fh_payments: [], fh_invoices: [] }

async function openList(page: Page) {
  await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  // Each row is the kit's row, a link to the customer (craft-phone-6).
  await expect(page.getByRole('list').getByRole('link', { name: /^Marisol Avery/ })).toBeVisible({ timeout: 30_000 })
}

/** How many line boxes the text inside an element takes. */
function lineCount(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((nodes) => nodes.map((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)))
    return { text: (node.textContent || '').trim(), lines: tops.size, overflow: node.scrollWidth - node.clientWidth }
  }))
}

test.describe('craft-phone-1, states-12: Customers totals never break inside the number', () => {
  for (const [label, tables, won, balance] of [
    ['an ordinary book', BOOK, '$149,600.00', '$117,795.00'],
    ['a very large book', BIG_BOOK, '$9,876,543.21', '$9,876,543.21']
  ] as const) {
    test(`each total is one line at 320, 375 and 390 px wide, ${label}`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo), 'The phone Customers list')
      await signIn(context, { tables })
      for (const [width, height] of [[390, 844], [375, 667], [320, 568]]) {
        await page.setViewportSize({ width, height })
        await openList(page)
        const totals = page.getByRole('region', { name: 'Customer totals' })
        await expect(totals.getByText(won, { exact: true }).first()).toBeVisible()
        await expect(totals.getByText(balance, { exact: true }).last()).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        const figures = await lineCount(page, '[aria-label="Customer totals"] strong')
        expect(figures.map((f) => f.text)).toEqual([won, balance])
        for (const f of figures) {
          expect(f.lines, `${f.text} at ${width} px is on one line`).toBe(1)
          expect(f.overflow, `${f.text} at ${width} px fits its box`).toBeLessThanOrEqual(1)
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      }
    })
  }
})

const nextFrame = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))

test('craft-phone-3: a small phone shows three customers on the first screen', async ({ context, page }, testInfo) => {
  test.skip(!isPhone(testInfo), 'The phone Customers list')
  // As in the audit's sample book, no customer has a recorded last activity,
  // so the list is in the order they were added: Marisol Avery, Colin
  // Brennan, Hillside Dental Group first. A longer name takes two lines.
  await signIn(context, { tables: { ...BOOK, fh_clients: CLIENTS.map((c) => ({ ...c, last_activity_at: null })) } })
  await page.setViewportSize({ width: 375, height: 667 })
  await openList(page)
  await page.evaluate(() => document.fonts.ready)
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.fh-customers-list')!).transform)).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
  const shape = await page.evaluate(() => {
    const dockTop = document.querySelector('.fhs-dock')!.getBoundingClientRect().top
    const rows = [...document.querySelectorAll('.fh-customers-rows > li')].map((r) => r.getBoundingClientRect())
    const search = document.querySelector('.fh-customers-search input')!.getBoundingClientRect()
    const filters = [...document.querySelectorAll('[role="tablist"][aria-label="Customer views"] [role="tab"]')].map((b) => Math.round(b.getBoundingClientRect().top))
    return { dockTop, rowsOnFirstScreen: rows.filter((r) => r.bottom <= dockTop).length, searchBottom: search.bottom, filterRows: new Set(filters).size }
  })
  expect(shape.rowsOnFirstScreen, 'customers that end above the dock').toBeGreaterThanOrEqual(3)
  expect(shape.searchBottom, 'search stays on the first screen').toBeLessThan(shape.dockTop)
  expect(shape.filterRows, 'the filters are one row').toBe(1)
  // The guide card sits after the list, as on Jobs, Quotes and Today.
  const help = page.locator('summary', { hasText: 'Keep customer details together' })
  const lastRow = page.locator('.fh-customers-rows > li').last()
  expect((await help.boundingBox())!.y).toBeGreaterThan((await lastRow.boundingBox())!.y)

  // Every name is whole, the thing a person scans the list for: never cut
  // short with an ellipsis to make room for the figure beside it.
  for (const [width, height] of [[375, 667], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await nextFrame(page)
    const cut = await page.locator('.fh-customers-rows .fhc-row__title').evaluateAll((names) => names
      .filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)
      .map((n) => n.textContent))
    expect(cut, `names cut short at ${width} px`).toEqual([])
  }
})

test('craft-phone-3: a 320 px phone shows two customers on the first screen, New customer on the title row', async ({ context, page }, testInfo) => {
  test.skip(!isPhone(testInfo), 'The phone Customers list')
  // The audit's sample order, as in the test above.
  await signIn(context, { tables: { ...BOOK, fh_clients: CLIENTS.map((c) => ({ ...c, last_activity_at: null })) } })
  await page.setViewportSize({ width: 320, height: 568 })
  await openList(page)
  await page.evaluate(() => document.fonts.ready)
  // Measure once the list has finished sliding in.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.fh-customers-list')!).transform)).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
  const create = page.getByRole('button', { name: 'New customer', exact: true })
  const [title, button] = [await page.getByRole('heading', { level: 1, name: 'Customers' }).boundingBox(), await create.boundingBox()]
  // New customer stays beside the title, a 44 px target.
  expect(button!.y, 'New customer on the title row').toBeLessThan(title!.y + title!.height)
  // Rounded: a phone's pixel ratio draws 44 px as 43.99.
  expect(Math.round(button!.width)).toBeGreaterThanOrEqual(44)
  expect(Math.round(button!.height)).toBeGreaterThanOrEqual(44)
  const shape = await page.evaluate(() => {
    const dockTop = document.querySelector('.fhs-dock')!.getBoundingClientRect().top
    const rows = [...document.querySelectorAll('.fh-customers-rows > li')].map((r) => r.getBoundingClientRect())
    return { rowsOnFirstScreen: rows.filter((r) => r.bottom <= dockTop).length, wide: document.documentElement.scrollWidth }
  })
  expect(shape.rowsOnFirstScreen, 'customers that end above the dock').toBeGreaterThanOrEqual(2)
  expect(shape.wide).toBeLessThanOrEqual(320)
  await create.click()
  await expect(page).toHaveURL(/\/clients\/new$/)
})

test.describe('craft-wide-6: the customer page figures are whole at every desktop width', () => {
  for (const [label, tables, id, lifetime] of [
    ['a customer with $12,900.00 of work', BOOK, 'cl-tuttle', '$12,900.00'],
    ['a customer with $9,876,543.21 of work', BIG_BOOK, 'cl-avery', '$9,876,543.21']
  ] as const) {
    test(`each of the four figures is one line from 900 to 1400 px, ${label}`, async ({ context, page }, testInfo) => {
      test.skip(isPhone(testInfo), 'The desktop customer page')
      await signIn(context, { tables })
      await page.setViewportSize({ width: 1180, height: 820 })
      await page.goto(`/clients/${id}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const tiles = page.locator('.fh-client-workspace .fh-build-mini')
      await expect(tiles).toHaveCount(4, { timeout: 30_000 })
      await expect(tiles.filter({ hasText: 'Lifetime value' }).locator('strong')).toHaveText(lifetime)
      // Open value always names a figure, $0.00 when nothing is open.
      await expect(tiles.filter({ hasText: 'Open value' }).locator('strong')).toHaveText(/^\$[\d,]+\.\d{2}$/)
      await page.evaluate(() => document.fonts.ready)
      for (const width of [...Array.from({ length: 26 }, (_, i) => 900 + i * 20), 1133]) {
        await page.setViewportSize({ width, height: 820 })
        await nextFrame(page)
        const figures = await lineCount(page, '.fh-client-workspace .fh-build-mini strong')
        expect(figures).toHaveLength(4)
        for (const f of figures) {
          expect(f.lines, `${f.text} at ${width} px is on one line`).toBe(1)
          expect(f.overflow, `${f.text} at ${width} px fits its tile`).toBeLessThanOrEqual(1)
        }
        // One row of tiles is one size: a figure that has to be drawn
        // smaller takes the other three with it.
        const sizes = await page.locator('.fh-client-workspace .fh-build-mini strong').evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).fontSize))
        expect(new Set(sizes).size, `the four figures at ${width} px are ${sizes.join(', ')}`).toBe(1)
      }
    })
  }
})

// What the customer page reads. Anything else (the bell, the header) is not
// part of opening a customer.
const CUSTOMER_TABLES = new Set(['fh_clients', 'fh_contacts', 'fh_leads', 'fh_quotes', 'fh_invoices', 'fh_notes', 'fh_job_files', 'fh_payments', 'fh_change_orders', 'fh_schedule', 'fh_messages'])
const ANSWER_MS = 1500

// A bill straight to the customer, with no job, and a payment on it.
const DIRECT_INVOICE = { id: 'inv-tuttle-gate', user_id: USER.id, client_id: 'cl-tuttle', contact_id: null, title: 'Gate post repair', amount: 1250, status: 'sent', sequence_number: 1060, issued_at: iso(NOW - 3 * DAY), due_at: day(NOW + 11 * DAY), created_at: iso(NOW - 3 * DAY), updated_at: iso(NOW - 3 * DAY) }
const DIRECT_PAYMENT = { id: 'p-gate', user_id: USER.id, contact_id: null, invoice_id: 'inv-tuttle-gate', amount: 500, method: 'check', paid_on: day(NOW - DAY), created_at: iso(NOW - DAY) }

const OPEN_CASES: [label: string, extra: Record<string, object[]>, lifetime: string][] = [
  ['work on jobs', {}, '$12,900.00'],
  ['a bill with no job as well', { fh_invoices: [...INVOICES, DIRECT_INVOICE], fh_payments: [...PAYMENTS, DIRECT_PAYMENT] }, '$14,150.00']
]
for (const [label, extra, lifetime] of OPEN_CASES) test(`states-13: a customer opened from the list shows at once and reads everything in one round, ${label}`, async ({ context, page }, testInfo) => {
  test.skip(!isPhone(testInfo), 'The phone customer page')
  await signIn(context, {
    tables: {
      ...BOOK,
      ...extra,
      fh_notes: [{ id: 'n-1', user_id: USER.id, contact_id: 'c-tuttle', text: 'Sealer goes on after the walkthrough.', category: 'note', created_at: iso(NOW - 2 * DAY) }],
      fh_schedule: [{ id: 's-1', user_id: USER.id, contact_id: 'c-tuttle', title: 'Final walkthrough', start_at: iso(NOW + DAY), end_at: iso(NOW + DAY + 3_600_000), created_at: iso(NOW - 5 * DAY) }]
    }
  })
  // Warm the customer page's code on another customer, then go back to the list.
  await page.goto('/clients/cl-kessler', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Kessler Farm Supply' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Back to customers' }).click()
  await expect(page.getByRole('list').getByRole('link', { name: /^Graham and Lena Tuttle/ })).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(500)

  // Every answer from here on takes 1.5 s, as on a weak signal.
  const starts: { table: string; at: number }[] = []
  await context.route((u) => u.hostname === 'qa-mock.supabase.co' && u.pathname.startsWith('/rest/v1/') && !u.pathname.includes('/rpc/'), async (route) => {
    if (route.request().method() === 'GET') {
      starts.push({ table: new URL(route.request().url()).pathname.split('/rest/v1/')[1], at: Date.now() })
      await new Promise((resolve) => setTimeout(resolve, ANSWER_MS))
    }
    await route.fallback()
  })

  const tapped = Date.now()
  await page.getByRole('list').getByRole('link', { name: /^Graham and Lena Tuttle/ }).click()
  // The name and Call come from the list already on the phone, before any answer.
  await expect(page.getByRole('heading', { level: 1, name: 'Graham and Lena Tuttle' })).toBeVisible({ timeout: ANSWER_MS - 300 })
  await expect(page.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:918-555-0188', { timeout: 100 })
  const shown = Date.now() - tapped
  expect(shown, 'name and Call before the first answer').toBeLessThan(ANSWER_MS - 300)

  // The figures arrive after one wait, not one wait per round.
  await expect(page.getByText(lifetime, { exact: true }).first()).toBeVisible({ timeout: 4 * ANSWER_MS })
  const content = Date.now() - tapped
  await page.waitForTimeout(2 * ANSWER_MS + 500)
  const reads = starts.filter((s) => CUSTOMER_TABLES.has(s.table)).map((s) => ({ table: s.table, after: s.at - tapped }))
  expect(reads.length, 'the customer page read its records').toBeGreaterThanOrEqual(8)
  expect(reads.filter((r) => r.after > ANSWER_MS - 500), 'reads that waited for an earlier answer').toEqual([])
  expect(content, 'the figures after one round of answers').toBeLessThan(2 * ANSWER_MS - 100)
})

// Opened any other way than from Customers, the page has no list to start
// from, so everything it shows waits for its own reads: they still go out
// together, one wait, not two.
for (const how of ['from Today', 'by its address'] as const) test(`states-13: a customer opened ${how} reads everything in one round`, async ({ context, page }) => {
  await signIn(context, {
    tables: {
      ...BOOK,
      fh_invoices: [...INVOICES, DIRECT_INVOICE],
      fh_payments: [...PAYMENTS, DIRECT_PAYMENT],
      fh_schedule: [{ id: 's-1', user_id: USER.id, contact_id: 'c-tuttle', title: 'Final walkthrough', start_at: iso(NOW - 3 * DAY), end_at: iso(NOW - 3 * DAY + 3_600_000), created_at: iso(NOW - 5 * DAY) }]
    }
  })
  const starts: { table: string; at: number }[] = []
  const slow = async () => context.route((u) => u.hostname === 'qa-mock.supabase.co' && u.pathname.startsWith('/rest/v1/') && !u.pathname.includes('/rpc/'), async (route) => {
    if (route.request().method() === 'GET') {
      starts.push({ table: new URL(route.request().url()).pathname.split('/rest/v1/')[1], at: Date.now() })
      await new Promise((resolve) => setTimeout(resolve, ANSWER_MS))
    }
    await route.fallback()
  })
  if (how === 'from Today') {
    // Today first, then the customer by a link, with no Customers list read.
    await page.goto('/today', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForLoadState('networkidle')
    await slow()
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/clients/cl-tuttle' } })))
  } else {
    await slow()
    await page.goto('/clients/cl-tuttle', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Graham and Lena Tuttle' })).toBeVisible({ timeout: 6 * ANSWER_MS })
  // The delivery and billing review and the statement come with it.
  const review = page.getByRole('region', { name: 'Delivery and billing review' })
  await expect(review).toBeVisible({ timeout: 4 * ANSWER_MS })
  await expect(review).not.toContainText('Checking linked records', { timeout: 4 * ANSWER_MS })
  await expect(page.getByRole('button', { name: /Statement/ }).first()).toBeVisible()
  await page.waitForTimeout(2 * ANSWER_MS + 500)
  const reads = starts.filter((r) => CUSTOMER_TABLES.has(r.table))
  expect(reads.length, 'the customer page read its records').toBeGreaterThanOrEqual(8)
  // Measured from the read of the customer's own row. On a fresh load the
  // app first learns which company it is in, and a read that needs only the
  // customer may go out before that; none may go out a wait after it.
  const first = reads.find((r) => r.table === 'fh_clients')!.at
  const late = reads.map((r) => ({ table: r.table, after: r.at - first })).filter((r) => r.after > 1000)
  expect(late, 'reads that waited for an earlier answer').toEqual([])
})

test('flows-sales-21: a person who called today with an open lead is a Lead, not Inactive', async ({ context, page }, testInfo) => {
  const PAT = { id: 'cl-pat', user_id: USER.id, name: 'Pat Lindqvist', phone: '918-555-0142', email: null, address: null, company_name: null, created_at: iso(NOW - 60_000), last_activity_at: null }
  await signIn(context, {
    tables: {
      ...BOOK,
      fh_clients: [PAT],
      fh_contacts: [],
      fh_invoices: [],
      fh_payments: [],
      fh_leads: [{ id: 'l-pat', user_id: USER.id, client_id: 'cl-pat', title: 'Patio slab', job_type: 'Concrete', status: 'open', follow_up_on: null, created_at: iso(NOW - 60_000), updated_at: iso(NOW - 60_000) }]
    }
  })
  await page.goto('/clients/cl-pat', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Pat Lindqvist' })).toBeVisible({ timeout: 30_000 })
  const header = isPhone(testInfo) ? page.locator('.fh-client-detail__hero') : page.locator('.fh-build-hero-row--detail')
  await expect(header.getByText('Lead', { exact: true })).toBeVisible()
  await expect(header).not.toContainText(/Inactive|Dormant/)
})

test('flows-sales-21: a person who called today, with only old work, is not Inactive', async ({ context, page }, testInfo) => {
  // A customer whose one job closed three months ago rings this morning.
  const ROSA = { id: 'cl-rosa', user_id: USER.id, name: 'Rosa Delgado', phone: '918-555-0107', email: null, address: null, company_name: null, created_at: iso(NOW - 200 * DAY), last_activity_at: iso(NOW - 90 * DAY) }
  const OLD_JOB = { ...job('c-rosa', 'cl-avery', 'closed', 'Back porch slab', 6400), client_id: 'cl-rosa', name: 'Rosa Delgado', created_at: iso(NOW - 120 * DAY), updated_at: iso(NOW - 90 * DAY) }
  const CALL = { id: 'm-rosa', client_id: 'cl-rosa', contact_id: null, conversation_id: 'cv-rosa', channel: 'voice', direction: 'inbound', status: 'completed', purpose: 'conversation', sent_by_kind: 'customer', call_duration_sec: 140, body: null, media: [], created_at: iso(NOW - 2 * 3_600_000), updated_at: iso(NOW - 2 * 3_600_000) }
  await signIn(context, { tables: { ...BOOK, fh_clients: [ROSA], fh_contacts: [OLD_JOB], fh_invoices: [], fh_payments: [], fh_messages: [CALL] } })
  await page.goto('/clients/cl-rosa', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Rosa Delgado' })).toBeVisible({ timeout: 30_000 })
  const header = isPhone(testInfo) ? page.locator('.fh-client-detail__hero') : page.locator('.fh-build-hero-row--detail')
  await expect(header).toContainText(isPhone(testInfo) ? 'Lifetime' : 'Last touch 2h ago')
  await expect(header).not.toContainText(/Inactive|Dormant/)
})

test('flows-sales-21: the Customers list and the customer page agree on a person who called today', async ({ context, page }, testInfo) => {
  // Rosa's one job closed three months ago and she rang this morning; Owen's
  // one job closed four months ago and nothing has happened since.
  const ROSA = { id: 'cl-rosa', user_id: USER.id, name: 'Rosa Delgado', phone: '918-555-0107', email: null, address: null, company_name: null, created_at: iso(NOW - 200 * DAY), last_activity_at: iso(NOW - 90 * DAY) }
  const ROSA_JOB = { ...job('c-rosa', 'cl-avery', 'closed', 'Back porch slab', 6400), client_id: 'cl-rosa', name: 'Rosa Delgado', created_at: iso(NOW - 120 * DAY), updated_at: iso(NOW - 90 * DAY) }
  const OWEN = { id: 'cl-owen', user_id: USER.id, name: 'Owen Pratt', phone: '918-555-0112', email: null, address: null, company_name: null, created_at: iso(NOW - 300 * DAY), last_activity_at: iso(NOW - 120 * DAY) }
  const OWEN_JOB = { ...job('c-owen', 'cl-avery', 'closed', 'Garage apron', 4200), client_id: 'cl-owen', name: 'Owen Pratt', created_at: iso(NOW - 150 * DAY), updated_at: iso(NOW - 120 * DAY) }
  const OWEN_PAID = { id: 'p-owen', user_id: USER.id, contact_id: 'c-owen', invoice_id: null, amount: 4200, method: 'check', paid_on: day(NOW - 121 * DAY), created_at: iso(NOW - 121 * DAY) }
  const CALL = { id: 'm-rosa', client_id: 'cl-rosa', contact_id: null, conversation_id: 'cv-rosa', channel: 'voice', direction: 'inbound', status: 'completed', purpose: 'conversation', sent_by_kind: 'customer', call_duration_sec: 140, body: null, media: [], created_at: iso(NOW - 2 * 3_600_000), updated_at: iso(NOW - 2 * 3_600_000) }
  await signIn(context, { tables: { ...BOOK, fh_clients: [...CLIENTS, ROSA, OWEN], fh_contacts: [...JOBS, ROSA_JOB, OWEN_JOB], fh_payments: [...PAYMENTS, OWEN_PAID], fh_messages: [CALL] } })

  if (isPhone(testInfo)) {
    await openList(page)
    // Each row is a link to the customer, and the views are Tabs (craft-phone-6).
    const rosa = page.getByRole('list').getByRole('link', { name: /^Rosa Delgado/ })
    await expect(rosa).toContainText('Last activity Today')
    await expect(page.getByRole('list').getByRole('link', { name: /^Owen Pratt/ })).toContainText('Last activity 4mo ago')
    // Recent holds the person who called today, and not the one gone quiet.
    await page.getByRole('tab', { name: /^Recent/ }).click()
    await expect(rosa).toBeVisible()
    await expect(page.getByRole('list').getByRole('link', { name: /^Owen Pratt/ })).toHaveCount(0)
    await rosa.click()
    await expect(page.getByRole('heading', { level: 1, name: 'Rosa Delgado' })).toBeVisible()
    await expect(page.locator('.fh-client-detail__hero')).not.toContainText(/Inactive|Dormant/)
    return
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const table = page.getByRole('table', { name: 'Customers' })
  const rosa = table.getByRole('row', { name: /^Rosa Delgado/ })
  await expect(rosa).toBeVisible({ timeout: 30_000 })
  // No word is claimed for her, and her last touch is the call.
  await expect(rosa.getByRole('cell').nth(1)).not.toHaveText(/Dormant|Inactive|Cooling/)
  await expect(rosa.getByRole('cell').nth(2)).toHaveText('2h ago')
  // A person with nothing in the last 30 days still reads Inactive.
  const owen = table.getByRole('row', { name: /^Owen Pratt/ })
  await expect(owen.getByRole('cell').nth(1)).toHaveText('Inactive')
  await page.locator('.fh-build-filterbar').getByRole('button', { name: /^Recent/ }).click()
  await expect(rosa).toBeVisible()
  await expect(owen).toHaveCount(0)
  // Her page says the same.
  await rosa.getByRole('link', { name: 'Rosa Delgado' }).click()
  const header = page.locator('.fh-build-hero-row--detail')
  await expect(header).toContainText('Last touch 2h ago')
  await expect(header).not.toContainText(/Inactive|Dormant/)
})

test('a11y-11: the desktop Customers table is a table to a screen reader', async ({ context, page }, testInfo) => {
  test.skip(isPhone(testInfo), 'The desktop Customers table')
  await signIn(context, { tables: BOOK })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const table = page.getByRole('table', { name: 'Customers' })
  await expect(table).toBeVisible({ timeout: 30_000 })
  // Six column headers, each named for its column, not "Sort by ...".
  const headers = table.getByRole('columnheader')
  const COLUMNS = ['Customer', 'Status', 'Last touch', 'Contract balance', 'Active work', 'Next action']
  await expect(headers).toHaveCount(6)
  for (const [i, name] of COLUMNS.entries()) await expect(headers.nth(i)).toHaveAccessibleName(name)
  // A row per customer under the header row, and nothing else in the table.
  await expect(table.getByRole('row')).toHaveCount(CLIENTS.length + 1)
  expect(await table.evaluate((el) => [...el.children].map((c) => c.getAttribute('role')))).toEqual(Array(CLIENTS.length + 1).fill('row'))
  // Its cells read in order, with one link: the name.
  const row = table.getByRole('row', { name: /^Graham and Lena Tuttle/ })
  const cells = row.getByRole('cell')
  await expect(cells).toHaveCount(6)
  await expect(cells.nth(0)).toHaveText('Graham and Lena Tuttle')
  await expect(cells.nth(1)).toHaveText('Active')
  await expect(cells.nth(3)).toHaveText('$9,030.00')
  await expect(cells.nth(4)).toHaveText('1')
  await expect(row.getByRole('link')).toHaveCount(1)
  await expect(row.getByRole('link', { name: 'Graham and Lena Tuttle' })).toHaveAttribute('href', '/clients/cl-tuttle')
  await expect(table.getByRole('button', { name: /Graham and Lena Tuttle/ })).toHaveCount(0)

  // How a column is sorted is said on its header, not in hidden text.
  for (const header of await headers.all()) await expect(header).not.toHaveAttribute('aria-sort')
  await expect(table.getByText('Not sorted')).toHaveCount(0)
  await table.getByRole('button', { name: 'Customer', exact: true }).click()
  await expect(headers.first()).toHaveAttribute('aria-sort', 'ascending')
  await table.getByRole('button', { name: 'Customer', exact: true }).click()
  await expect(headers.first()).toHaveAttribute('aria-sort', 'descending')
  for (const header of (await headers.all()).slice(1)) await expect(header).not.toHaveAttribute('aria-sort')

  // From the last header, Tab reaches the first customer's name, and the
  // whole row shows the focus ring.
  await table.getByRole('button', { name: 'Next action', exact: true }).focus()
  await page.keyboard.press('Tab')
  const first = table.getByRole('row').nth(1)
  await expect(first.getByRole('link')).toBeFocused()
  expect(await first.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid')

  // The whole row still opens the customer for the mouse: the name's link
  // covers the row (craft-wide-10), so the pointer goes to a cell's place.
  const cell = (await cells.nth(4).boundingBox())!
  await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2)
  await expect(page).toHaveURL(/\/clients\/cl-tuttle$/)
})

test('a11y-11: no cell in the desktop Customers table is blank to a screen reader', async ({ context, page }, testInfo) => {
  test.skip(isPhone(testInfo), 'The desktop Customers table')
  // A customer added yesterday with nothing on file yet: no work, no date.
  const WREN = { id: 'cl-wren', user_id: USER.id, name: 'Wren Ashby', phone: null, email: null, address: null, company_name: null, created_at: iso(NOW - DAY), last_activity_at: null }
  await signIn(context, { tables: { ...BOOK, fh_clients: [...CLIENTS, WREN] } })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/clients', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const table = page.getByRole('table', { name: 'Customers' })
  await expect(table.getByRole('row')).toHaveCount(CLIENTS.length + 2, { timeout: 30_000 })
  const cells = await table.getByRole('row').evaluateAll((rows) => rows.slice(1).map((row) =>
    [...row.querySelectorAll('[role="cell"]')].map((cell) => (cell.textContent || '').trim())))
  for (const row of cells) for (const [i, text] of row.entries()) expect(text, `${row[0]}, cell ${i + 1}`).not.toBe('')
  // Nothing owed reads None, and no date yet says so, in the muted ink.
  const hill = table.getByRole('row', { name: /^Hillside Dental Group/ }).getByRole('cell')
  await expect(hill.nth(3)).toHaveText('None')
  const wren = table.getByRole('row', { name: /^Wren Ashby/ }).getByRole('cell')
  await expect(wren.nth(2)).toHaveText('None yet')
  await expect(wren.nth(1)).toHaveText('No status')
  // The word No status is for a screen reader; to the eye the cell stays empty.
  const hidden = await wren.nth(1).getByText('No status').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { width: r.width, height: r.height, clip: getComputedStyle(el).clipPath }
  })
  expect(hidden.width).toBeLessThanOrEqual(1)
  expect(hidden.height).toBeLessThanOrEqual(1)
  expect(hidden.clip).toBe('inset(50%)')
})
