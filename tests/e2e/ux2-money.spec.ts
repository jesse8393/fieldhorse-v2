// The money lane of the second wave of the UI and UX fixes (2026-12). One
// rule for money, drawn the same way on every screen:
//
//   flows-ops-x1   a payment logged against the whole job is named on the
//                  invoice it counts toward, on the job's invoice row and
//                  before it is saved
//   flows-ops-8    Contract, Invoiced, Paid and Balance, plus Not invoiced
//                  yet and Overdue, in one strip wherever a job's or a
//                  customer's money is summed up
//   flows-ops-3    a sent invoice with no due date is due the day it was
//                  sent, on every screen that reads a due date
//   flows-sales-m3 the deposit an approved quote asks for shows on the job
//   flows-ops-x2   every send to a customer takes the same second tap, which
//                  names the address before anything goes
//   native-feel-r1 inside the phone app, the invoice's and the statement's
//                  Share and PDF say they open the share sheet
//   flows-ops-x3   the miles logged on a job show on its Expenses tab
//   nav-copy-x3    a money row says a title the job and invoice share once
//   nav-copy-m1    an invoice that is gone says so the way a job does, with
//                  one way to Money, and Try again only when a read failed
//
// The data is the audit's (scratchpad/uiux/flows-ops/lib.mjs): a concrete
// and roofing company on Tuesday, December 1, 2026, 6:30 am in Tulsa.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'
import { SHELL_FEATURES, bootstrapScript } from '../../mobile/lib/shell.ts'

test.use({ timezoneId: 'America/Chicago' })

const MORNING = new Date('2026-12-01T12:30:00Z')
const DAY = 86_400_000
const at = (days: number) => new Date(MORNING.getTime() + days * DAY).toISOString()
const dateOnly = (days: number) => at(days).slice(0, 10)

const CLIENTS = [
  { id: 'cl-avery', name: 'Marisol Avery', phone: '918-555-0117', email: 'marisol.avery@example.com', address: '1408 Willow Bend Dr, Broken Arrow, OK' },
  { id: 'cl-kessler', name: 'Kessler Farm Supply', phone: '918-555-0163', email: 'orders@kesslerfarm.example.com', address: '9800 E 71st St, Tulsa, OK' },
  { id: 'cl-tuttle', name: 'Graham and Lena Tuttle', phone: '918-555-0188', email: 'lena.tuttle@example.com', address: '57 Ridgecrest Ct, Jenks, OK' },
  { id: 'cl-oak', name: 'Oak Hollow Community Church', phone: '918-555-0124', email: 'facilities@oakhollow.example.org', address: '3300 S Memorial Dr, Tulsa, OK' },
  { id: 'cl-brennan', name: 'Colin Brennan', phone: '918-555-0151', email: 'colin.brennan@example.com', address: '19 Sandstone Pl, Owasso, OK' },
  { id: 'cl-north', name: 'Northgate Self Storage', phone: '918-555-0195', email: 'manager@northgate.example.com', address: '7600 N Garnett Rd, Owasso, OK' }
]
const clientOf = (id: string) => CLIENTS.find((c) => c.id === id) as (typeof CLIENTS)[number]

function job(p: Record<string, unknown> & { id: string; client_id: string }) {
  const c = clientOf(p.client_id)
  return {
    user_id: 'qa-user-1', phone: c.phone, email: c.email, address: c.address, name: c.name,
    notes: null, scope_text: null, terms_text: null, milestones: [], created_at: at(-40), updated_at: at(-1),
    proposal_status: 'approved', follow_up_on: null, completed_at: null, invoice_no: null, cost: null,
    job_type: 'Concrete', referred_by: null, client_name: c.name, fh_clients: c, ...p
  }
}

function invoice(i: Record<string, unknown> & { id: string; client_id: string; issued_at: string | null }) {
  return { user_id: 'qa-user-1', description: null, notes: null, created_at: i.issued_at || at(-1), updated_at: at(-1), fh_clients: clientOf(i.client_id), ...i }
}

function payment(p: Record<string, unknown> & { id: string; amount: number }) {
  return { user_id: 'qa-user-1', kind: null, method: 'check', reference: null, invoice_id: null, paid_on: dateOnly(-1), created_at: at(-1), ...p }
}

type Tables = Record<string, object[]>

function auditTables(): Tables {
  const JOBS = [
    job({ id: 'c-avery', client_id: 'cl-avery', stage: 'job', job_title: 'Driveway tear out and repour', amount: 18450, cost: 11200, created_at: at(-21) }),
    job({ id: 'c-kessler', client_id: 'cl-kessler', stage: 'job', job_title: 'Shop slab, 40 by 60 with thickened edges', amount: 31800, cost: 21400, created_at: at(-18) }),
    job({ id: 'c-tuttle', client_id: 'cl-tuttle', stage: 'invoice', job_title: 'Stamped patio and front walk', amount: 12900, cost: 7600, created_at: at(-35) }),
    job({ id: 'c-oak', client_id: 'cl-oak', stage: 'job', job_title: 'Parking lot patch and curb repair', amount: 46200, cost: 30100, created_at: at(-12) }),
    job({ id: 'c-brennan', client_id: 'cl-brennan', stage: 'job', job_type: 'Roofing', job_title: 'Storm damage reroof, 28 squares', amount: 17850, cost: 10900, created_at: at(-9) }),
    job({ id: 'c-north', client_id: 'cl-north', stage: 'closed', job_type: 'Roofing', job_title: 'Metal roof coating, building C', amount: 22400, cost: 14300, completed_at: at(-16), created_at: at(-60) })
  ]
  const INVOICES = [
    invoice({ id: 'inv-tuttle-1', client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Deposit', amount: 3870, status: 'paid', sequence_number: 1041, issued_at: at(-34), due_at: dateOnly(-27) }),
    invoice({ id: 'inv-tuttle-2', client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Final balance', amount: 9030, status: 'sent', sequence_number: 1052, issued_at: at(-5), due_at: dateOnly(9) }),
    invoice({ id: 'inv-avery-1', client_id: 'cl-avery', contact_id: 'c-avery', title: 'Deposit, driveway', amount: 5535, status: 'paid', sequence_number: 1047, issued_at: at(-20), due_at: dateOnly(-13) }),
    invoice({ id: 'inv-oak-1', client_id: 'cl-oak', contact_id: 'c-oak', title: 'Mobilization and materials', amount: 13860, status: 'sent', sequence_number: 1049, issued_at: at(-19), due_at: dateOnly(-4) }),
    invoice({ id: 'inv-north-1', client_id: 'cl-north', contact_id: 'c-north', title: 'Roof coating, building C', amount: 22400, status: 'paid', sequence_number: 1038, issued_at: at(-16), due_at: dateOnly(-1) }),
    invoice({ id: 'inv-kessler-1', client_id: 'cl-kessler', contact_id: 'c-kessler', title: 'Deposit, shop slab', amount: 9540, status: 'sent', sequence_number: 1053, issued_at: at(-3), due_at: dateOnly(11) }),
    invoice({ id: 'inv-brennan-1', client_id: 'cl-brennan', contact_id: 'c-brennan', title: 'Insurance first check', amount: 8925, status: 'draft', sequence_number: 1054, issued_at: null, due_at: null })
  ]
  const PAYMENTS = [
    payment({ id: 'p-1', contact_id: 'c-tuttle', invoice_id: 'inv-tuttle-1', amount: 3870, reference: '2291', paid_on: dateOnly(-31), created_at: at(-31) }),
    payment({ id: 'p-2', contact_id: 'c-avery', invoice_id: 'inv-avery-1', amount: 5535, method: 'card', paid_on: dateOnly(-18), created_at: at(-18) }),
    payment({ id: 'p-3', contact_id: 'c-north', invoice_id: 'inv-north-1', amount: 22400, method: 'transfer', paid_on: dateOnly(-1), created_at: at(-1) })
  ]
  return {
    profiles: [{
      user_id: 'qa-user-1', full_name: 'Dana Whitfield', company_name: 'Red Clay Concrete and Roofing', onboarded_at: at(-200), logo_url: null,
      location_lat: 36.15, location_lon: -95.99, services: ['Concrete', 'Roofing'], company_email: 'office@redclayexample.com',
      company_phone: '918-555-0142', company_address: '2210 Foundry Lane, Tulsa, OK 74107', brand_accent_hex: null,
      preferences: { quote_follow_up: { enabled: true, days: 3 } }
    }],
    fh_clients: CLIENTS.map((c) => ({ ...c, user_id: 'qa-user-1', company_name: null, created_at: at(-90) })),
    fh_contacts: JOBS,
    fh_invoices: INVOICES,
    fh_payments: PAYMENTS,
    fh_quotes: [],
    fh_change_orders: []
  }
}

/** The audit's data after a $2,000.00 check was logged against Kessler's whole job (flows-ops-x1). */
function wholeJobPaid(): Tables {
  const t = auditTables()
  t.fh_payments = [...t.fh_payments, payment({ id: 'p-whole', contact_id: 'c-kessler', amount: 2000, reference: '4417', paid_on: dateOnly(0), created_at: at(0) })]
  return t
}

async function open(context: BrowserContext, page: Page, path: string, tables: Tables = auditTables(), mode: 'day' | 'night' = 'day') {
  await signIn(context, { tables, mode })
  await page.clock.setFixedTime(MORNING)
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

async function go(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

const PHONE = { width: 390, height: 844 }

/* ---------------- flows-ops-x1 ---------------- */

test.describe('a payment on the whole job is named where it counts', () => {
  test('the invoice lists the job payment its headline counts', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/invoices/inv-kessler-1', wholeJobPaid())
    const hero = page.getByRole('region', { name: 'Invoice summary' })
    await expect(hero).toContainText('$7,540.00', { timeout: 30_000 })
    // The facts under the headline count it.
    await expect(hero).toContainText('$9,540.00 invoice amount, $2,000.00 paid on it')
    const payments = page.locator('section[aria-labelledby="fhinv-payments-title"]')
    await expect(payments).not.toContainText('No payments on this invoice yet')
    await expect(payments).toContainText('Paid on the job')
    await expect(payments).toContainText('applied to this invoice')
    await expect(payments).toContainText('$2,000.00')
    // It opens the job, where the payment lives and can be deleted.
    await expect(payments.getByRole('link', { name: /Paid on the job/ })).toHaveAttribute('href', '/jobs/c-kessler?tab=financials')
  })

  test("the job's invoice row shows what is still due and that it is partly paid", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-kessler?tab=draws', wholeJobPaid())
    const row = page.locator('.fh-draws-row').filter({ hasText: 'Deposit, shop slab' })
    await expect(row).toContainText('$7,540.00', { timeout: 30_000 })
    await expect(row).toContainText('Partly paid')
    await expect(row).toContainText('of $9,540.00')
  })

  test("on a 320 px phone the invoice row's title, amount and marks do not run into each other", async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'The narrowest phone')
    await page.setViewportSize({ width: 320, height: 640 })
    await open(context, page, '/jobs/c-oak?tab=draws', oakPaid())
    const row = page.locator('.fh-draws-row').filter({ hasText: 'Mobilization and materials' })
    await expect(row).toContainText('Partly paid', { timeout: 30_000 })
    await expect(row).toContainText('of $13,860.00')
    const found = await row.evaluate((el) => {
      const box = (r: DOMRect) => ({ l: r.left, r: r.right, t: r.top, b: r.bottom })
      const meet = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1
      const glyphs = (node: Element) => {
        const range = document.createRange()
        range.selectNodeContents(node)
        return Array.from(range.getClientRects()).filter((r) => r.width > 0).map(box)
      }
      const [number, content, amount] = Array.from(el.children)
      const title = content.children[0]
      const amounts = Array.from(amount.children).flatMap(glyphs)
      const words = [...glyphs(title), ...glyphs(number)]
      const overlaps = words.filter((w) => amounts.some((a) => meet(w, a))).length
      const marks = Array.from(content.querySelectorAll('span')).filter((s) => /overdue|Partly paid/.test(s.textContent || '') && s.children.length === 0)
      const wrapped = marks.filter((m) => new Set(Array.from(m.getClientRects()).map((r) => Math.round(r.top))).size > 1).map((m) => m.textContent)
      const offScreen = [...words, ...amounts].filter((w) => w.r > window.innerWidth + 0.5).length
      return { overlaps, wrapped, offScreen }
    })
    expect(found).toEqual({ overlaps: 0, wrapped: [], offScreen: 0 })
  })

  test('Whole job balance says where the money will go before Record', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-kessler/payment')
    await page.getByRole('button', { name: /Whole job balance/ }).click({ timeout: 30_000 })
    const amount = page.getByRole('textbox', { name: /Amount/ })
    await amount.fill('2000')
    await expect(page.getByText('Counts toward Deposit, shop slab, leaving $7,540.00 owed on it.')).toBeVisible()
    await amount.fill('12000')
    await expect(page.getByText('Pays Deposit, shop slab in full. The other $2,460.00 counts toward work not invoiced yet.')).toBeVisible()
  })
})

/* ---------------- flows-ops-8 ---------------- */

/** Oak Hollow with a $3,000.00 check on its invoice, which is 4 days overdue (the rescore's check). */
function oakPaid(): Tables {
  const t = auditTables()
  t.fh_payments = [...t.fh_payments, payment({ id: 'p-oak', contact_id: 'c-oak', invoice_id: 'inv-oak-1', amount: 3000, reference: '5512', paid_on: dateOnly(-3), created_at: at(-3) })]
  return t
}

const OAK = { Contract: '$46,200.00', Invoiced: '$13,860.00', Paid: '$3,000.00', Balance: '$43,200.00' }
const OAK_PARTS = ['$10,860.00 due on invoices', '$32,340.00 not invoiced yet', '$10,860.00 overdue']

/** The figures of a money strip, by its words, in the order it shows them. */
async function stripFigures(page: Page, name: string, nth = 0) {
  const list = page.getByRole('list', { name, exact: true }).nth(nth)
  await expect(list).toBeVisible({ timeout: 30_000 })
  await expect(list.locator('.is-loading')).toHaveCount(0)
  const cells = await list.locator('li').allInnerTexts()
  return Object.fromEntries(cells.map((c) => c.split('\n').map((x) => x.trim()).filter(Boolean)).map(([k, v]) => [k, v]))
}

const OLD_WORDS = /Contract total|Invoiced so far|Paid to date|Unbilled|Remaining contract value|paid of|Contract value not yet issued|Issued invoice balance|appear under Draws/

test.describe('one set of money words on every money screen', () => {
  test("the job's Invoices and Contract balance tabs read the job page's strip", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-oak?tab=draws', oakPaid())
    const draws = page.locator('.fh-draws')
    expect(await stripFigures(page, 'Money on this job, Invoices tab')).toEqual(OAK)
    for (const part of OAK_PARTS) await expect(draws).toContainText(part)
    // The job page's own strip, above the tabs, reads the same.
    expect(await stripFigures(page, 'Money on this job')).toEqual(OAK)
    await expect(page.locator('main')).not.toContainText(OLD_WORDS)

    await go(page, '/jobs/c-oak?tab=financials')
    const hero = page.locator('.fh-job-money .fh-invoice-detail__hero')
    await expect(hero).toContainText('Overdue', { timeout: 30_000 })
    expect(await stripFigures(page, 'Money on this job, Contract balance tab')).toEqual(OAK)
    for (const part of OAK_PARTS) await expect(hero).toContainText(part)
    await expect(page.locator('main')).not.toContainText(OLD_WORDS)
    await expect(page.locator('main')).toContainText('under Invoices')
  })

  test('the Contract balance tab says its Balance once, and each strip on the job has its own name', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-oak?tab=financials', oakPaid())
    expect(await stripFigures(page, 'Money on this job, Contract balance tab')).toEqual(OAK)
    const hero = page.locator('.fh-job-money .fh-invoice-detail__hero')
    const heroText = await hero.innerText()
    expect(heroText.split(OAK.Balance).length - 1, heroText).toBe(1)
    await go(page, '/jobs/c-oak?tab=draws')
    expect(await stripFigures(page, 'Money on this job, Invoices tab')).toEqual(OAK)
    // The job page's own strip keeps its name, once.
    await expect(page.getByRole('list', { name: 'Money on this job', exact: true })).toHaveCount(1)
  })

  test("the Contract balance tab's strip waits for the invoices, and says so when they do not come", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await signIn(context, { tables: oakPaid(), mode: 'day' })
    // The job's invoices are held back, then refused.
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    let refuse = false
    await context.route('**/rest/v1/fh_invoices**', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      if (refuse) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'upstream unavailable' }) })
      await held
      return route.fallback()
    })
    await page.clock.setFixedTime(MORNING)
    await go(page, '/jobs/c-oak?tab=financials')
    const hero = page.locator('.fh-job-money .fh-invoice-detail__hero')
    const tabStrip = page.getByRole('list', { name: 'Money on this job, Contract balance tab', exact: true })
    // What the payments say is there at once; what the invoices say is not guessed.
    await expect(tabStrip).toContainText('$46,200.00', { timeout: 30_000 })
    await page.waitForTimeout(1500)
    await expect(tabStrip.locator('.is-loading')).toHaveCount(1)
    await expect(hero).not.toContainText(/\$0\.00|not invoiced yet|due on invoices|Open/)
    // Then the invoices come, and the tab reads what the job page reads.
    release()
    expect(await stripFigures(page, 'Money on this job, Contract balance tab')).toEqual(OAK)
    await expect(hero).toContainText('Overdue')
    for (const part of OAK_PARTS) await expect(hero).toContainText(part)

    // A read that fails says so, with Try again, and still guesses nothing.
    refuse = true
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(hero.getByText("The invoices on this job did not load.")).toBeVisible({ timeout: 30_000 })
    await expect(hero.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(hero).not.toContainText(/\$0\.00|not invoiced yet|due on invoices|Open/)
    await expect(tabStrip).toContainText('$46,200.00')
    refuse = false
    await hero.getByRole('button', { name: 'Try again' }).click()
    expect(await stripFigures(page, 'Money on this job, Contract balance tab')).toEqual(OAK)
    await expect(hero).toContainText('Overdue')
  })

  test('a draft is not invoiced yet, on the job page strip and its Invoices tab alike', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-brennan?tab=draws')
    const brennan = { Contract: '$17,850.00', Invoiced: '$0.00', Paid: '$0.00', Balance: '$17,850.00' }
    expect(await stripFigures(page, 'Money on this job, Invoices tab')).toEqual(brennan)
    expect(await stripFigures(page, 'Money on this job')).toEqual(brennan)
    await expect(page.locator('.fh-draws')).toContainText('$17,850.00 not invoiced yet')
  })

  test("Money's job balances, the statement and Who owes you use the same words", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/clients/cl-oak/statement', oakPaid())
    expect(await stripFigures(page, 'Money with Oak Hollow Community Church')).toEqual(OAK)
    for (const part of OAK_PARTS) await expect(page.locator('.fhcs-body')).toContainText(part)
    // What is due on invoices is the statement's Total due.
    await expect(page.locator('.fhcs-total__amount')).toHaveText('$10,860.00')

    await go(page, '/invoices?panel=statements')
    // Oak, Kessler and Tuttle owe on sent invoices.
    expect(await stripFigures(page, 'Money with these customers')).toEqual({
      Contract: '$90,900.00', Invoiced: '$36,300.00', Paid: '$6,870.00', Balance: '$84,030.00'
    })
    await expect(page.getByText('$29,430.00 due on invoices')).toBeVisible()
    // Each customer's amount is what their sent invoices ask for, so the
    // table never calls it Balance.
    if (!isMobile) await expect(page.getByRole('columnheader', { name: 'Due on invoices', exact: true })).toBeVisible()

    await go(page, '/invoices?panel=balances')
    const aging = page.getByRole('region', { name: 'Balances by reference age' })
    await expect(aging.getByRole('list', { name: 'Money on these jobs', exact: true })).toContainText(/Balance\s*\$[\d,]+\.\d\d/, { timeout: 30_000 })
    expect(await stripFigures(page, 'Money on these jobs')).toMatchObject({ Contract: expect.stringMatching(/^\$/), Invoiced: expect.stringMatching(/^\$/) })
    await expect(page.locator('main')).not.toContainText(OLD_WORDS)

    await go(page, '/invoices')
    const reconciliation = page.getByRole('region', { name: 'Billing reconciliation', exact: true })
    await reconciliation.locator('summary').click({ timeout: 30_000 })
    const unbilled = reconciliation.getByRole('link', { name: /^Not invoiced yet/ })
    await expect(unbilled).toBeVisible()
    await expect(unbilled).toHaveAttribute('href', '/invoices?panel=reconciliation&bucket=unbilled')
    await expect(page.locator('main')).not.toContainText(OLD_WORDS)
  })

  test('Job balances says its Balance once, in the strip, over the ages', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/invoices?panel=balances', oakPaid())
    const aging = page.getByRole('region', { name: 'Balances by reference age' })
    const figures = await stripFigures(page, 'Money on these jobs')
    // Oak, Kessler, Brennan, Avery and Tuttle still owe on their contracts.
    expect(figures.Balance).toBe('$114,795.00')
    // The strip carries the balance; nothing above it says it a second time.
    const text = await aging.innerText()
    const said = text.match(new RegExp(`Balance\\s*${figures.Balance.replace(/[$.]/g, '\\$&')}`, 'g')) || []
    expect(said.length, text).toBe(1)
    // The ages still break that balance down, each with its amount.
    await expect(aging.getByRole('link', { name: `Up to 30 days, ${figures.Balance}` })).toBeVisible()
    // The strip leads the card, from its top left corner.
    const box = await aging.boundingBox()
    const strip = await aging.getByRole('list', { name: 'Money on these jobs', exact: true }).boundingBox()
    expect(strip && box && { top: strip.y - box.y < 40, left: strip.x - box.x < 40 }).toEqual({ top: true, left: true })
  })

  test('the parts of the balance read in Day and Night', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'The phone, where the strip is read outdoors')
    await page.setViewportSize(PHONE)
    for (const mode of ['day', 'night'] as const) {
      await open(context, page, '/clients/cl-oak/statement', oakPaid(), mode)
      await page.evaluate((m) => localStorage.setItem('fh:theme-mode', m), mode)
      await page.reload({ waitUntil: 'domcontentloaded' })
      for (const path of ['/clients/cl-oak/statement', '/invoices?panel=balances', '/jobs/c-oak?tab=draws']) {
        if (path !== '/clients/cl-oak/statement') await go(page, path)
        const parts = page.locator('.fh-moneystrip__parts > span')
        await expect(parts.first()).toBeVisible({ timeout: 30_000 })
        for (let i = 0; i < await parts.count(); i++) {
          await expect.poll(() => contrastOf(parts.nth(i)), `${mode} ${path} part ${i}`).toBeGreaterThanOrEqual(4.5)
        }
        const labels = page.locator('.fh-moneystrip .fhj-moneyline__label')
        for (let i = 0; i < await labels.count(); i++) {
          await expect.poll(() => contrastOf(labels.nth(i)), `${mode} ${path} label ${i}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  test("the customer page calls what is left on the contracts Balance, as every money screen does", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/clients/cl-oak', oakPaid())
    const main = page.locator('main')
    // Phone: "Balance $43,200.00" under Lifetime. Desktop: "$43,200.00 Balance".
    await expect(main).toContainText(/Balance\s*\$43,200\.00|\$43,200\.00\s*Balance/, { timeout: 30_000 })
    await expect(main).not.toContainText(/Contract balance\s*\$|Remaining contract value/)
  })

  test('Mark complete says what has been invoiced', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-oak/complete', oakPaid())
    const facts = page.locator('.fhja-facts')
    await expect(facts).toContainText('Invoiced', { timeout: 30_000 })
    await expect(facts).toContainText('$13,860.00')
  })
})

/* ---------------- flows-ops-3 ---------------- */

/** An old invoice to Colin Brennan, sent October 2 with no due date (the rescore's c10-nodue). */
function sentWithNoDueDate(): Tables {
  const t = auditTables()
  t.fh_invoices = [...t.fh_invoices, invoice({ id: 'inv-old', client_id: 'cl-brennan', contact_id: 'c-brennan', title: 'Tear off progress bill', amount: 4000, status: 'sent', sequence_number: 1001, issued_at: '2026-10-02T15:00:00Z', due_at: null })]
  return t
}

test.describe('a sent invoice with no due date is due the day it was sent', () => {
  test('Who owes you puts it first, with its age, and the statement and the job agree', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/invoices?panel=statements', sentWithNoDueDate())
    await expect(page.getByRole('heading', { level: 1, name: 'Who owes you' })).toBeVisible({ timeout: 30_000 })
    const rows = isMobile ? page.locator('.fhm-panel li.fhc-row') : page.getByRole('table', { name: 'Who owes you' }).locator('tbody tr')
    await expect(rows.first()).toContainText('Colin Brennan')
    await expect(rows.first()).toContainText('60 days overdue')

    await go(page, '/clients/cl-brennan/statement')
    const line = page.locator('.fhcs-invoice').filter({ hasText: 'Tear off progress bill' })
    await expect(line).toContainText('Due Oct 2', { timeout: 30_000 })
    await expect(line).toContainText('60 days overdue')

    await go(page, '/jobs/c-brennan?tab=draws')
    const row = page.locator('.fh-draws-row').filter({ hasText: 'Tear off progress bill' })
    await expect(row).toContainText('60 days overdue', { timeout: 30_000 })
    await expect(row).toContainText('Due Oct 2')
  })
})

/* ---------------- flows-sales-m3 ---------------- */

/** A driveway job a quote became; the approved terms ask for 30% at approval and nothing is invoiced. */
function jobFromQuote(): Tables {
  const t = auditTables()
  t.fh_contacts = [...t.fh_contacts, job({ id: 'c-drive', client_id: 'cl-avery', stage: 'job', job_title: 'Concrete driveway, 900 square feet', amount: 11925, terms_text: '30% deposit, balance due on completion.', created_at: at(-1) })]
  t.fh_quotes = [{ id: 'q-drive', user_id: 'qa-user-1', client_id: 'cl-avery', job_id: 'c-drive', title: 'Concrete driveway', status: 'approved', amount: 11925, terms_text: '30% deposit, balance due on completion.', created_at: at(-5), updated_at: at(-1) }]
  return t
}

test.describe('the deposit an approved quote asks for reaches the job', () => {
  test('the job says the deposit and its gold button invoices it', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-drive', jobFromQuote())
    const invoiceDeposit = page.getByRole('button', { name: 'Invoice the deposit' }).or(page.getByRole('link', { name: 'Invoice the deposit' })).first()
    await expect(invoiceDeposit).toBeVisible({ timeout: 30_000 })
    if (isMobile) await expect(page.getByText('$3,577.50, 30% due at approval')).toBeVisible()
    await invoiceDeposit.click()
    await expect(page).toHaveURL(/\/invoices\/new\?job=c-drive/)
    await expect(page.getByRole('textbox', { name: /Amount/ })).toHaveValue(/3,?577\.50/, { timeout: 30_000 })
  })

  test('on a 320 px phone the gold button and the deposit under it take a line each', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'The phone capsule')
    await page.setViewportSize({ width: 320, height: 640 })
    await open(context, page, '/jobs/c-drive', jobFromQuote())
    const capsule = page.locator('.fhj-capsule')
    const gold = capsule.locator('.fhj-capsule__primary')
    await expect(gold).toHaveText(/deposit/, { timeout: 30_000 })
    await expect(capsule.locator('.fhj-capsule__hint')).toContainText('$3,577.50')
    const lines = await capsule.evaluate((c) => {
      const count = (el: Element | null) => el ? Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) : 0
      return { label: count(c.querySelector('.fhj-capsule__primary .fhc-btn__text')), hint: count(c.querySelector('.fhj-capsule__hint')) }
    })
    expect(lines).toEqual({ label: 1, hint: 1 })
    // It still opens New invoice on the deposit.
    await gold.click()
    await expect(page).toHaveURL(/\/invoices\/new\?job=c-drive/)
  })

  test("the job's Invoices tab names the deposit and opens it in one tap", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-drive?tab=draws', jobFromQuote())
    const draws = page.locator('.fh-draws')
    await expect(draws).toContainText('$3,577.50 deposit, 30% due at approval', { timeout: 30_000 })
    await expect(draws.getByRole('link', { name: 'Invoice the deposit' })).toHaveAttribute('href', '/invoices/new?job=c-drive')
  })
})

/* ---------------- flows-ops-x2 ---------------- */

/** Northgate's roof job, closed, with its closeout on file. */
function closedWithCloseout(): Tables {
  const t = auditTables()
  t.fh_closeouts = [{
    id: 'co-north', user_id: 'qa-user-1', contact_id: 'c-north', warranty_months: 12, warranty_start_date: dateOnly(-16),
    signoff_method: 'verbal', signoff_name: 'Ray Ostrander', notes: 'Walkthrough done.', final_amount: 22400, created_at: at(-16)
  }]
  t.fh_job_files = []
  return t
}

/**
 * Opens a screen with every email a test could start answered here, and
 * counts what reached the send function. Registered after the mock, so
 * these answer first.
 */
async function openCountingSends(context: BrowserContext, page: Page, path: string, tables: Tables = auditTables()) {
  await signIn(context, { tables, mode: 'day' })
  const sends = await countSends(context)
  await page.clock.setFixedTime(MORNING)
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  return sends
}

async function countSends(context: BrowserContext) {
  const sends = { invoice: 0, statement: 0, certificate: 0 }
  await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"Key":"job-files/qa.pdf"}' }))
  await context.route('**/api/send-invoice', async (route) => {
    sends.invoice++
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  })
  await context.route('**/api/send-statement', async (route) => {
    sends.statement++
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  })
  await context.route('**/api/send-certificate', async (route) => {
    sends.certificate++
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  })
  return sends
}

/** After one tap: the armed label comes, or an email goes. Then nothing may have gone. */
async function oneTapSendsNothing(page: Page, sent: () => number, armedName: string) {
  const armed = page.getByRole('button', { name: armedName, exact: true })
  await expect.poll(async () => sent() > 0 || await armed.isVisible(), { timeout: 20_000 }).toBe(true)
  await page.waitForTimeout(1500)
  expect(sent(), 'one tap emails nobody').toBe(0)
}

/** The armed control reads its whole label: the address is never cut off. */
async function readsWhole(page: Page, name: string) {
  const armed = page.getByRole('button', { name, exact: true })
  await expect(armed).toBeVisible()
  await expect(armed).toHaveAttribute('data-armed', 'true')
  const cut = await armed.evaluate((el) => Array.from(el.querySelectorAll<HTMLElement>('*')).concat(el as HTMLElement)
    .filter((n) => n.childElementCount === 0 && (n.textContent || '').includes('@'))
    .some((n) => n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > window.innerWidth))
  expect(cut, `${name} is cut off`).toBe(false)
}

/**
 * The address on an armed control as it is laid out: its lines joined with
 * a newline, read from where each character sits on the screen.
 */
async function addressLines(page: Page, name: string, address: string) {
  const armed = page.getByRole('button', { name, exact: true })
  await expect(armed).toBeVisible()
  return armed.evaluate((el, addr) => {
    const chars: { ch: string; top: number }[] = []
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const text = node.textContent || ''
      for (let i = 0; i < text.length; i++) {
        if (!text[i].trim()) continue
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const rect = range.getBoundingClientRect()
        if (rect.width > 0) chars.push({ ch: text[i], top: Math.round(rect.top) })
      }
    }
    const start = chars.map((c) => c.ch).join('').lastIndexOf(addr)
    if (start < 0) return ''
    let out = ''
    for (let i = start; i < start + addr.length; i++) {
      if (i > start && chars[i].top > chars[i - 1].top + 4) out += '\n'
      out += chars[i].ch
    }
    return out
  }, address)
}

test.describe('every send to a customer takes the same second tap', () => {
  test('Resend on the invoice names the address and sends on the second tap', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    const sends = await openCountingSends(context, page, '/invoices/inv-tuttle-2')
    const resend = page.locator('.fhinv-actions').getByRole('button', { name: 'Resend', exact: true })
    await expect(resend).toBeEnabled({ timeout: 30_000 })
    await resend.click()
    await oneTapSendsNothing(page, () => sends.invoice, 'Tap again to email lena.tuttle@example.com')
    await readsWhole(page, 'Tap again to email lena.tuttle@example.com')
    await page.getByRole('button', { name: 'Tap again to email lena.tuttle@example.com' }).click()
    await expect.poll(() => sends.invoice, { timeout: 30_000 }).toBe(1)
  })

  test('Send invoice on a draft names the address and sends on the second tap', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    const sends = await openCountingSends(context, page, '/invoices/inv-brennan-1')
    const send = page.getByRole('button', { name: 'Send invoice', exact: true })
    await expect(send).toBeEnabled({ timeout: 30_000 })
    await send.click()
    await oneTapSendsNothing(page, () => sends.invoice, 'Tap again to email colin.brennan@example.com')
    await readsWhole(page, 'Tap again to email colin.brennan@example.com')
    await page.getByRole('button', { name: 'Tap again to email colin.brennan@example.com' }).click()
    await expect.poll(() => sends.invoice, { timeout: 30_000 }).toBe(1)
  })

  test('Email statement names the address and sends on the second tap', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    const sends = await openCountingSends(context, page, '/clients/cl-oak/statement')
    const email = page.getByRole('button', { name: 'Email statement', exact: true })
    await expect(email).toBeEnabled({ timeout: 30_000 })
    await email.click()
    await oneTapSendsNothing(page, () => sends.statement, 'Tap again to email facilities@oakhollow.example.org')
    await readsWhole(page, 'Tap again to email facilities@oakhollow.example.org')
    await page.getByRole('button', { name: 'Tap again to email facilities@oakhollow.example.org' }).click()
    await expect.poll(() => sends.statement, { timeout: 30_000 }).toBe(1)
  })

  test("Email on the job's Contract balance tab names the address and sends on the second tap", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    const sends = await openCountingSends(context, page, '/jobs/c-tuttle?tab=financials')
    const email = page.locator('.fh-job-money__actions').getByRole('button', { name: 'Email', exact: true })
    await expect(email).toBeEnabled({ timeout: 30_000 })
    await email.click()
    await oneTapSendsNothing(page, () => sends.invoice, 'Tap again to email lena.tuttle@example.com')
    await readsWhole(page, 'Tap again to email lena.tuttle@example.com')
    await page.getByRole('button', { name: 'Tap again to email lena.tuttle@example.com' }).click()
    await expect.poll(() => sends.invoice, { timeout: 30_000 }).toBe(1)
  })

  test('Send certificate on Mark complete names the address and sends on the second tap', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    const sends = await openCountingSends(context, page, '/jobs/c-north/complete', closedWithCloseout())
    const send = page.getByRole('button', { name: 'Send certificate', exact: true })
    await expect(send).toBeEnabled({ timeout: 30_000 })
    await send.click()
    await oneTapSendsNothing(page, () => sends.certificate, 'Tap again to email manager@northgate.example.com')
    await readsWhole(page, 'Tap again to email manager@northgate.example.com')
    await page.getByRole('button', { name: 'Tap again to email manager@northgate.example.com' }).click()
    await expect.poll(() => sends.certificate, { timeout: 30_000 }).toBe(1)
  })

  test('on a 320 px phone an armed address breaks only after the @, never inside a word', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'The narrowest phone')
    await page.setViewportSize({ width: 320, height: 640 })
    await openCountingSends(context, page, '/clients/cl-oak/statement', closedWithCloseout())
    for (const [path, rest, address] of [
      ['/clients/cl-oak/statement', 'Email statement', 'facilities@oakhollow.example.org'],
      ['/jobs/c-north/complete', 'Send certificate', 'manager@northgate.example.com'],
      ['/invoices/inv-tuttle-2', 'Resend', 'lena.tuttle@example.com'],
      ['/jobs/c-tuttle?tab=financials', 'Email', 'lena.tuttle@example.com']
    ] as const) {
      await go(page, path)
      const resting = page.locator('#fh-main').getByRole('button', { name: rest, exact: true })
      await expect(resting).toBeEnabled({ timeout: 30_000 })
      await resting.click()
      const name = `Tap again to email ${address}`
      await readsWhole(page, name)
      const lines = (await addressLines(page, name, address)).split('\n')
      // A break, when the line needs one, comes only after the @: the name,
      // then the whole domain.
      expect(lines.slice(0, -1).every((line) => line.endsWith('@')), `${rest} at 320: ${lines.join(' | ')}`).toBe(true)
      expect(lines.length, `${rest} at 320: ${lines.join(' | ')}`).toBeLessThanOrEqual(2)
      if (address.length > 30) expect(lines, `${rest} at 320`).toEqual(['facilities@', 'oakhollow.example.org'])
      // The armed control stays on the screen.
      const box = await page.getByRole('button', { name, exact: true }).boundingBox()
      expect((box?.x ?? 0) + (box?.width ?? 0), `${rest} fits 320`).toBeLessThanOrEqual(320)
    }
  })

  test('the armed sends read in Day and Night', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'The phone, where the sends are tapped outdoors')
    await page.setViewportSize(PHONE)
    for (const mode of ['day', 'night'] as const) {
      await open(context, page, '/invoices/inv-brennan-1', closedWithCloseout(), mode)
      await page.evaluate((m) => localStorage.setItem('fh:theme-mode', m), mode)
      for (const [path, button] of [
        ['/invoices/inv-brennan-1', 'Send invoice'],
        ['/invoices/inv-tuttle-2', 'Resend'],
        ['/clients/cl-oak/statement', 'Email statement'],
        ['/jobs/c-tuttle?tab=financials', 'Email'],
        ['/jobs/c-north/complete', 'Send certificate']
      ] as const) {
        await go(page, path)
        const resting = page.locator('#fh-main').getByRole('button', { name: button, exact: true })
        await expect(resting).toBeEnabled({ timeout: 30_000 })
        await resting.click()
        const armed = page.locator('[data-armed="true"]')
        await expect(armed).toContainText('Tap again to email')
        // The words with the address: a span in a design system button or
        // row, the button itself on the job's Contract balance tab.
        const inner = armed.locator('*').filter({ hasText: '@' })
        const words = (await inner.count()) ? inner.last() : armed
        await expect.poll(() => contrastOf(words), `${mode} ${path}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

/* ---------------- native-feel-r1 ---------------- */

/** Plays the iPhone app with today's features (share, pull), and records what the page posts to it. */
async function asTheApp(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as { __posted: unknown[]; ReactNativeWebView: { postMessage: (text: string) => void } }
    w.__posted = []
    w.ReactNativeWebView = { postMessage: (text: string) => { w.__posted.push(JSON.parse(text)) } }
  })
  await context.addInitScript(bootstrapScript({ platform: 'ios', version: '1.1.0', features: [...SHELL_FEATURES] }))
}

const postedTypes = (page: Page) => page.evaluate(() => ((window as unknown as { __posted: { type: string }[] }).__posted || []).map((m) => m.type))
const toastWords = (page: Page) => page.locator('[data-sonner-toast]').allInnerTexts()

/** What a row in the invoice's list says under its title. */
function rowSub(page: Page, title: string) {
  return page.locator('.fhinv-list .fhc-row').filter({ has: page.locator('.fhc-row__title', { hasText: new RegExp(`^${title}$`) }) }).locator('.fhc-row__sub')
}

test.describe('inside the app, Share and PDF say what they do there', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chrome', 'The phone app')
    await page.setViewportSize(PHONE)
  })

  test('the invoice says its link and its PDF open the share sheet', async ({ context, page }) => {
    await asTheApp(context)
    await open(context, page, '/invoices/inv-tuttle-2')
    await expect(rowSub(page, 'Share link')).toHaveText("Opens your phone's share sheet.", { timeout: 30_000 })
    await expect(rowSub(page, 'PDF')).toHaveText("Opens your phone's share sheet to save, print or send it.")
    await expect(page.locator('.fhinv-list')).not.toContainText(/Copies|Saves a copy/)
  })

  test('the statement says Share the PDF and Share link, and its PDF is not called downloaded', async ({ context, page }) => {
    await asTheApp(context)
    await open(context, page, '/clients/cl-oak/statement')
    const actions = page.locator('.fhcs-actions')
    await expect(actions.getByRole('button', { name: 'Share the PDF', exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(actions.getByRole('button', { name: 'Share link', exact: true })).toBeVisible()
    await expect(actions).not.toContainText(/Download|Copy share link/)
    await actions.getByRole('button', { name: 'Share the PDF', exact: true }).click()
    await expect.poll(() => postedTypes(page), { timeout: 30_000 }).toContain('file:save')
    await page.waitForTimeout(800)
    expect((await toastWords(page)).join(' ')).not.toMatch(/download/i)
  })

  test('a browser keeps Copy and Download, which is what they do there', async ({ context, page }) => {
    await open(context, page, '/invoices/inv-tuttle-2')
    await expect(rowSub(page, 'Share link')).toHaveText('Copies a link the customer can open.', { timeout: 30_000 })
    await expect(rowSub(page, 'PDF')).toHaveText('Saves a copy to this device.')
    await go(page, '/clients/cl-oak/statement')
    const actions = page.locator('.fhcs-actions')
    await expect(actions.getByRole('button', { name: 'Download', exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(actions.getByRole('button', { name: 'Copy share link', exact: true })).toBeVisible()
  })
})

/* ---------------- flows-ops-x3 ---------------- */

/** 42 miles to Marisol Avery's driveway today, and a drive on another job. */
function drives(): Tables {
  const t = auditTables()
  t.fh_mileage = [
    { id: 'mi-avery', user_id: 'qa-user-1', contact_id: 'c-avery', miles: 42, drove_on: dateOnly(0), purpose: null, created_at: at(0) },
    { id: 'mi-kessler', user_id: 'qa-user-1', contact_id: 'c-kessler', miles: 10, drove_on: dateOnly(0), purpose: null, created_at: at(0) }
  ]
  return t
}

test.describe('miles logged on a job show on that job', () => {
  test("the job's Expenses tab lists the drive, its IRS figure, and that it is not job cost", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/jobs/c-avery?tab=expenses', drives())
    const line = page.getByRole('group', { name: 'Miles on this job' })
    await expect(line).toBeVisible({ timeout: 30_000 })
    await expect(line).toContainText('42 miles driven')
    await expect(line).toContainText('$31.92')
    await expect(line).toContainText('1 drive, Dec 1, 2026 · at the IRS rate, not in job cost')
    // Only this job's drives.
    await expect(line).not.toContainText('52')
  })
})

/* ---------------- nav-copy-x3 ---------------- */

test.describe('a money row says a repeated title once', () => {
  test("Money's Paid row names Northgate's roof job once", async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await open(context, page, '/invoices')
    const main = page.locator('main')
    await expect(main.getByText('Metal roof coating, building C').first()).toBeVisible({ timeout: 30_000 })
    await expect(main).not.toContainText(/building C, roof coating, building C/i)
  })
})

/* ---------------- nav-copy-m1 ---------------- */

test.describe('an invoice that is gone says so, like a job or a lead', () => {
  for (const size of [PHONE, { width: 1440, height: 900 }]) {
    test(`/invoices/inv-gone at ${size.width}`, async ({ context, page, isMobile }) => {
      test.skip(isMobile !== (size.width < 600), 'one size per project')
      await page.setViewportSize(size)
      await open(context, page, '/invoices/inv-gone')
      const main = page.locator('#fh-main')
      await expect(main.getByRole('heading', { level: 1, name: 'This invoice is not here any more' })).toBeVisible({ timeout: 30_000 })
      await expect(main.getByText('It may have been deleted. The Money list has the rest.')).toBeVisible()
      await expect(main.getByRole('link', { name: 'Open Money' })).toHaveAttribute('href', '/invoices')
      // Nothing a retry could help, and no screen of an invoice under it.
      await expect(main.getByRole('button', { name: 'Try again' })).toHaveCount(0)
      await expect(main).not.toContainText(/Couldn't load|Collect payment|Void/)
    })
  }

  test('a read that failed offers Try again instead', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await signIn(context, { tables: auditTables(), mode: 'day' })
    await context.route('**/rest/v1/fh_invoices**', (route) => route.request().method() === 'GET'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'upstream unavailable' }) })
      : route.fallback())
    await page.clock.setFixedTime(MORNING)
    await go(page, '/invoices/inv-tuttle-2')
    const main = page.locator('#fh-main')
    await expect(main.getByText("Couldn't load this invoice")).toBeVisible({ timeout: 30_000 })
    await expect(main.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(main).not.toContainText('not here any more')
  })
})
