// The money lane of the 2026-12 UI and UX re-audit. Every figure about
// money is right, whole, and means the same thing wherever it appears:
//
//   flows-ops-2, nav-copy-m4  Who owes you and its count agree with each
//                             customer's statement; a draft is never open
//
// The data is the audit's (scratchpad/uiux/flows-ops/lib.mjs): a concrete
// and roofing company on Tuesday, December 1, 2026, 6:30 am in Tulsa. Five
// customers have contract money left, three have a sent invoice unpaid.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'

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
    notes: null, scope_text: null, milestones: [], created_at: at(-40), updated_at: at(-1),
    proposal_status: 'approved', follow_up_on: null, completed_at: null, invoice_no: null, cost: null,
    job_type: 'Concrete', referred_by: null, client_name: c.name, fh_clients: c, ...p
  }
}

function invoice(i: Record<string, unknown> & { id: string; client_id: string; issued_at: string | null }) {
  return { user_id: 'qa-user-1', description: null, notes: null, created_at: i.issued_at || at(-1), updated_at: at(-1), fh_clients: clientOf(i.client_id), ...i }
}

type Tables = Record<string, object[]>

function auditTables(over: { contractOak?: number } = {}): Tables {
  const JOBS = [
    job({ id: 'c-avery', client_id: 'cl-avery', stage: 'job', job_title: 'Driveway tear out and repour', amount: 18450, cost: 11200, created_at: at(-21) }),
    job({ id: 'c-kessler', client_id: 'cl-kessler', stage: 'job', job_title: 'Shop slab, 40 by 60 with thickened edges', amount: 31800, cost: 21400, created_at: at(-18) }),
    job({ id: 'c-tuttle', client_id: 'cl-tuttle', stage: 'invoice', job_title: 'Stamped patio and front walk', amount: 12900, cost: 7600, created_at: at(-35) }),
    job({ id: 'c-oak', client_id: 'cl-oak', stage: 'job', job_title: 'Parking lot patch and curb repair', amount: over.contractOak ?? 46200, cost: 30100, created_at: at(-12) }),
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
    { id: 'p-1', contact_id: 'c-tuttle', invoice_id: 'inv-tuttle-1', amount: 3870, method: 'check', reference: '2291', paid_on: dateOnly(-31), created_at: at(-31) },
    { id: 'p-2', contact_id: 'c-avery', invoice_id: 'inv-avery-1', amount: 5535, method: 'card', reference: null, paid_on: dateOnly(-18), created_at: at(-18) },
    { id: 'p-3', contact_id: 'c-north', invoice_id: 'inv-north-1', amount: 22400, method: 'transfer', reference: null, paid_on: dateOnly(-1), created_at: at(-1) }
  ].map((p) => ({ user_id: 'qa-user-1', kind: null, ...p }))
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

async function open(context: BrowserContext, page: Page, path: string, tables: Tables = auditTables(), mode: 'day' | 'night' = 'day') {
  await signIn(context, { tables, mode })
  await page.clock.setFixedTime(MORNING)
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

async function go(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

const moneyText = (s: string) => Number(s.replace(/[^0-9.]/g, ''))

/* ---------------- flows-ops-2, nav-copy-m4 ---------------- */

test.describe('who owes you agrees with each statement', () => {
  test('the count, the list and each statement say the same thing', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
    await open(context, page, '/invoices')
    const statements = page.getByRole('link', { name: /^Statements/ })
    await expect(statements).toContainText('3 customers owe you', { timeout: 30_000 })

    await statements.click()
    await expect(page.getByRole('heading', { level: 1, name: 'Who owes you' })).toBeVisible()
    const buttons = page.getByRole('button', { name: /^Statement for / })
    await expect(buttons).toHaveCount(3)
    await expect(page.getByText('Colin Brennan', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Marisol Avery', { exact: true })).toHaveCount(0)

    // Each row's amount is that customer's statement Total due.
    const expected: Record<string, number> = {
      'Oak Hollow Community Church': 13860,
      'Kessler Farm Supply': 9540,
      'Graham and Lena Tuttle': 9030
    }
    const rows = isMobile ? page.locator('.fhm-panel li.fhc-row') : page.getByRole('table', { name: 'Who owes you' }).locator('tbody tr')
    await expect(rows).toHaveCount(3)
    for (let i = 0; i < 3; i++) {
      const row = rows.nth(i)
      const text = await row.innerText()
      const who = Object.keys(expected).find((n) => text.includes(n))
      expect(who, text).toBeTruthy()
      const amount = isMobile
        ? await row.locator('.fhc-row__money').innerText()
        : await row.locator('.fhmd-cell--amount').innerText()
      expect(moneyText(amount), who).toBe(expected[who as string])
    }
    // Uninvoiced work is named for what it is, apart from the amount.
    await expect(page.getByText(/\$32,340\.00 not invoiced yet/)).toBeVisible()
    // Aging counts invoiced money only.
    await expect(page.getByText('4 days overdue', { exact: true })).toBeVisible()

    for (const [id, total] of [['cl-oak', '$13,860.00'], ['cl-kessler', '$9,540.00'], ['cl-tuttle', '$9,030.00']]) {
      await go(page, `/clients/${id}/statement`)
      await expect(page.locator('.fhcs-total__amount')).toHaveText(total, { timeout: 30_000 })
    }
    for (const id of ['cl-brennan', 'cl-avery']) {
      await go(page, `/clients/${id}/statement`)
      await expect(page.getByText(/^Nothing outstanding for this customer right now/)).toBeVisible({ timeout: 30_000 })
    }
  })

  test('All invoices counts a draft under its own word, and its page says the same', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
    await open(context, page, '/invoices')
    const all = page.getByRole('link', { name: /^All invoices/ })
    await expect(all).toContainText('3 open, 1 draft', { timeout: 30_000 })
    await all.click()
    await expect(page.getByRole('heading', { level: 1, name: 'All invoices' })).toBeVisible()
    await expect(page.getByText('3 open, 1 draft', { exact: true })).toBeVisible()
    await expect(page.getByText('Draft', { exact: true })).toHaveCount(1)
  })
})

test.describe('who owes you and the statement read the same invoices', () => {
  // A deposit bill was voided after it was paid and the work billed again:
  // the money paid on the voided bill pays the new one, on Money and on the
  // customer's statement alike.
  test('money paid on a voided bill counts the same on both', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
    const t = auditTables()
    t.fh_invoices = [
      ...t.fh_invoices,
      invoice({ id: 'inv-north-2', client_id: 'cl-north', contact_id: 'c-north', title: 'Deposit, building D', amount: 4000, status: 'void', sequence_number: 1060, issued_at: at(-10), due_at: dateOnly(-3) }),
      invoice({ id: 'inv-north-3', client_id: 'cl-north', contact_id: 'c-north', title: 'Deposit, building D, again', amount: 4000, status: 'sent', sequence_number: 1061, issued_at: at(-2), due_at: dateOnly(5) })
    ]
    t.fh_contacts = (t.fh_contacts as Array<Record<string, unknown>>).map((j) => j.id === 'c-north' ? { ...j, amount: 40000 } : j)
    t.fh_payments = [...t.fh_payments, { id: 'p-north-2', user_id: 'qa-user-1', kind: null, contact_id: 'c-north', invoice_id: 'inv-north-2', amount: 4000, method: 'check', reference: null, paid_on: dateOnly(-4), created_at: at(-4) }]
    await open(context, page, '/invoices?panel=statements', t)
    await expect(page.getByRole('heading', { level: 1, name: 'Who owes you' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: /^Statement for / })).toHaveCount(3)
    await expect(page.getByText('Northgate Self Storage', { exact: true })).toHaveCount(0)
    await go(page, '/clients/cl-north/statement')
    await expect(page.getByText(/^Nothing outstanding for this customer right now/)).toBeVisible({ timeout: 30_000 })
  })
})

/* ---------------- flows-ops-5, craft-phone-m1 ---------------- */

// Seven figure money: the widest a contractor's figures get.
function bigTables(): Tables {
  const t = auditTables({ contractOak: 9999999 })
  t.fh_invoices = (t.fh_invoices as Array<Record<string, unknown>>).map((inv) => inv.id === 'inv-oak-1' ? { ...inv, amount: 9876543.21 } : inv)
  t.fh_payments = [...t.fh_payments, { id: 'p-oak', user_id: 'qa-user-1', kind: null, contact_id: 'c-oak', invoice_id: 'inv-oak-1', amount: 1111111.11, method: 'check', reference: null, paid_on: dateOnly(-2), created_at: at(-2) }]
  return t
}

type MoneyBreak = { text: string; where: string; lines: number; right: number; room: number; viewport: number }

/**
 * Every dollar figure under `root` that wraps onto a second line, runs past
 * the screen edge or runs out of the box that holds it.
 */
async function moneyBreaks(page: Page, root: string): Promise<{ checked: number; broken: MoneyBreak[] }> {
  return page.evaluate((selector) => {
    const out: MoneyBreak[] = []
    let checked = 0
    for (const scope of Array.from(document.querySelectorAll(selector))) {
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const whole = node.textContent || ''
        // Each figure on its own: a sentence may wrap between words, a
        // figure may not wrap inside itself.
        for (const m of whole.matchAll(/\$\d[\d,]*\.\d\d/g)) {
          const range = document.createRange()
          range.setStart(node, m.index ?? 0)
          range.setEnd(node, (m.index ?? 0) + m[0].length)
          const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5)
          if (rects.length === 0) continue
          checked++
          const tops = new Set(rects.map((r) => Math.round(r.top / 4)))
          const right = Math.max(...rects.map((r) => r.right))
          let block = node.parentElement as HTMLElement
          while (block && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement as HTMLElement
          const room = block.getBoundingClientRect().right
          if (tops.size > 1 || right > innerWidth + 0.5 || right > room + 1) {
            out.push({ text: m[0], where: String(block.className).split(' ')[0] || block.tagName.toLowerCase(), lines: tops.size, right: Math.round(right), room: Math.round(room), viewport: innerWidth })
          }
        }
      }
    }
    return { checked, broken: out }
  }, root)
}

const NARROW = [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
  { width: 390, height: 844 }
]

test.describe('money figures stay whole on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone widths')

  for (const size of NARROW) {
    test(`job money at ${size.width} wide`, async ({ context, page }) => {
      await page.setViewportSize(size)
      await open(context, page, '/jobs/c-oak?tab=financials', bigTables())
      const hero = page.locator('.fh-job-money .fh-invoice-detail__hero')
      await expect(hero).toContainText('$8,888,887.89', { timeout: 30_000 })
      await page.evaluate(() => document.fonts.ready)
      const job = await moneyBreaks(page, '.fh-job-money')
      expect(job.checked).toBeGreaterThan(0)
      expect(job.broken).toEqual([])
    })

    // craft-phone-m1: the Contract, Paid and Balance figures on Mark complete.
    test(`Mark complete at ${size.width} wide`, async ({ context, page }) => {
      await page.setViewportSize(size)
      await open(context, page, '/jobs/c-oak/complete', bigTables())
      const facts = page.locator('.fhja-facts')
      await expect(facts).toContainText('$9,999,999.00', { timeout: 30_000 })
      await expect(facts).toContainText('$8,888,887.89')
      await page.evaluate(() => document.fonts.ready)
      const complete = await moneyBreaks(page, '.fhja-facts')
      // Contract, Invoiced, Paid and Balance (flows-ops-8).
      expect(complete.checked).toBe(4)
      expect(complete.broken).toEqual([])
    })

    test(`Money, its pages and the statement at ${size.width} wide`, async ({ context, page }) => {
      await page.setViewportSize(size)
      await open(context, page, '/invoices', bigTables())
      await expect(page.getByRole('link', { name: /^Statements/ })).toBeVisible({ timeout: 30_000 })
      for (const path of ['/invoices', '/invoices?panel=statements', '/invoices?panel=invoices', '/invoices?panel=balances', '/clients/cl-oak/statement']) {
        if (path !== '/invoices') await go(page, path)
        await expect(page.getByText(/\$\d,\d{3},\d{3}\.\d\d/).first()).toBeVisible({ timeout: 30_000 })
        await page.evaluate(() => document.fonts.ready)
        const found = await moneyBreaks(page, 'main')
        expect(found.checked, path).toBeGreaterThan(0)
        expect(found.broken, path).toEqual([])
      }
    })
  }
})

/* ---------------- flows-ops-23 ---------------- */

test.describe('a statement lists the invoices it covers', () => {
  test('each open invoice with its number, dates, amount, paid, balance and how late it is', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
    await open(context, page, '/clients/cl-oak/statement')
    const total = page.locator('.fhcs-total__amount')
    await expect(total).toHaveText('$13,860.00', { timeout: 30_000 })

    const invoices = page.getByRole('list', { name: 'Open invoices' })
    const row = invoices.getByRole('link', { name: /RCC-COAK-1049/ })
    await expect(row).toHaveCount(1)
    await expect(row).toHaveAttribute('href', '/invoices/inv-oak-1')
    for (const text of ['RCC-COAK-1049', 'Mobilization and materials', 'Sent Nov 12', 'Due Nov 27', '4 days overdue', 'Amount $13,860.00', 'Paid $0.00', '$13,860.00']) {
      await expect(row.getByText(text, { exact: true }), text).toBeVisible()
    }
    // The rows add up to Total due.
    const balances = await invoices.locator('.fhcs-invoice__balance').allInnerTexts()
    expect(balances.reduce((sum, b) => sum + moneyText(b), 0)).toBe(moneyText(await total.innerText()))

    // Work not invoiced yet sits apart, under its own heading, after the total.
    const later = page.getByRole('region', { name: 'Not invoiced yet' })
    await expect(later.getByText('Parking lot patch and curb repair', { exact: true })).toBeVisible()
    await expect(later.getByText('$32,340.00', { exact: true })).toBeVisible()

    // The heading fits in two lines. A line is drawn text whose middles sit
    // together: the word kept for screen readers (.fhc-vh) is not drawn, and
    // where a line falls on the pixel grid does not split it in two.
    const lines = await page.getByRole('heading', { level: 1 }).evaluate((h) => {
      const middles: number[] = []
      const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement?.closest('.fhc-vh')) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const r of Array.from(range.getClientRects())) {
          if (r.width > 1.5 && r.height > 1.5) middles.push(r.top + r.height / 2)
        }
      }
      middles.sort((a, b) => a - b)
      return middles.filter((m, i) => i === 0 || m - middles[i - 1] > 8).length
    })
    expect(lines).toBeLessThanOrEqual(2)
  })

  test('an invoice not yet due says when it falls due and is not called late', async ({ context, page }) => {
    await open(context, page, '/clients/cl-tuttle/statement')
    const row = page.getByRole('list', { name: 'Open invoices' }).getByRole('link', { name: /RCC-TTLE-1052/ })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await expect(row.getByText('Due Dec 10', { exact: true })).toBeVisible()
    await expect(row.getByText(/overdue/)).toHaveCount(0)
    // Only the sent final is listed; the paid deposit is not.
    await expect(page.getByRole('list', { name: 'Open invoices' }).getByRole('link')).toHaveCount(1)
  })
})

/* ---------------- flows-ops-24 ---------------- */

function restWrites(page: Page) {
  const writes: { method: string; url: string; body: any }[] = []
  page.on('request', (req) => {
    if (req.method() !== 'GET' && req.method() !== 'HEAD' && req.url().includes('/rest/v1/')) {
      let body: any = null
      try { body = req.postDataJSON() } catch { /* none */ }
      writes.push({ method: req.method(), url: req.url(), body })
    }
  })
  return writes
}

test.describe('Mark complete records only the sign off that happened', () => {
  test('with nothing chosen it records no sign off and says the money is still owed', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
    const writes = restWrites(page)
    await open(context, page, '/jobs/c-tuttle/complete')
    await expect(page.getByText('Mark this job complete', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    const approval = page.getByRole('group', { name: 'Customer approval' })
    await expect(approval.getByRole('button')).toHaveCount(5)
    await expect(approval.locator('[aria-pressed="true"]')).toHaveCount(0)
    await expect(page.getByLabel('Approved by')).toHaveCount(0)
    await expect(page.getByText('$9,030.00 is still owed. Marking the job complete does not mark it paid.', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Mark complete', exact: true }).click()
    await expect.poll(() => writes.some((w) => w.method === 'POST' && w.url.includes('/fh_closeouts'))).toBe(true)
    const closeout = writes.find((w) => w.method === 'POST' && w.url.includes('/fh_closeouts'))
    expect(closeout?.body?.signoff_name ?? null).toBeNull()
    await expect.poll(() => writes.some((w) => w.method === 'POST' && w.url.includes('/fh_notes'))).toBe(true)
    const note = writes.find((w) => w.method === 'POST' && w.url.includes('/fh_notes'))
    expect(String(note?.body?.text)).not.toMatch(/signed off|verbal/i)
    expect(String(note?.body?.text)).toMatch(/no customer sign off recorded/i)
  })

  for (const mode of ['day', 'night'] as const) {
    test(`the money still owed and the sign off hint read clearly in ${mode}`, async ({ context, page }) => {
      await open(context, page, '/jobs/c-tuttle/complete', auditTables(), mode)
      const owed = page.locator('.fhja-owed')
      await expect(owed).toBeVisible({ timeout: 30_000 })
      await expect.poll(() => contrastOf(owed)).toBeGreaterThanOrEqual(4.5)
      await expect.poll(() => contrastOf(page.locator('.fhja-hint'))).toBeGreaterThanOrEqual(4.5)
    })
  }

  test('one tap on how they approved fills in the customer and records it', async ({ context, page }) => {
    const writes = restWrites(page)
    await open(context, page, '/jobs/c-tuttle/complete')
    const approval = page.getByRole('group', { name: 'Customer approval' })
    await approval.getByRole('button', { name: 'Verbal', exact: true }).click({ timeout: 30_000 })
    await expect(approval.getByRole('button', { name: 'Verbal', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Approved by')).toHaveValue('Graham and Lena Tuttle')

    await page.getByRole('button', { name: 'Mark complete', exact: true }).click()
    await expect.poll(() => writes.some((w) => w.method === 'POST' && w.url.includes('/fh_notes'))).toBe(true)
    const closeout = writes.find((w) => w.method === 'POST' && w.url.includes('/fh_closeouts'))
    expect(closeout?.body).toMatchObject({ signoff_method: 'verbal', signoff_name: 'Graham and Lena Tuttle' })
    const note = writes.find((w) => w.method === 'POST' && w.url.includes('/fh_notes'))
    expect(String(note?.body?.text)).toBe('Graham and Lena Tuttle signed off (verbal)')
  })

  // On a job already closed, the money still owed is said in the past tense.
  test('a closed job with money owed says closing it did not mark it paid', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
    const t = auditTables()
    t.fh_contacts = (t.fh_contacts as Array<Record<string, unknown>>).map((j) => j.id === 'c-tuttle' ? { ...j, stage: 'closed', completed_at: at(-1) } : j)
    t.fh_closeouts = [{
      id: 'co-tuttle', user_id: 'qa-user-1', contact_id: 'c-tuttle', closed_at: at(-1), warranty_months: 12, warranty_start_date: dateOnly(-1),
      signoff_method: 'verbal', signoff_name: null, signoff_at: at(-1), notes: null, final_amount: 12900, paid_at_close: 3870, final_photo_count: 0, created_at: at(-1)
    }]
    await open(context, page, '/jobs/c-tuttle/complete', t)
    await expect(page.getByText('Closeout on file', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    const owed = page.locator('.fhja-owed')
    await expect(owed).toHaveText('$9,030.00 is still owed. Closing the job did not mark it paid.')
    await expect(page.getByText(/Marking the job complete does not mark it paid/)).toHaveCount(0)
  })

  // Before a name was asked for, In person, Text or Email could be saved
  // with the name left blank. Only Verbal with no name means nobody signed.
  test('a closeout saved with a method and no name keeps its method', async ({ context, page }) => {
    const t = auditTables()
    t.fh_closeouts = [{
      id: 'co-north', user_id: 'qa-user-1', contact_id: 'c-north', closed_at: at(-16), warranty_months: 12, warranty_start_date: dateOnly(-16),
      signoff_method: 'in_person', signoff_name: null, signoff_at: at(-16), notes: null, final_amount: 22400, paid_at_close: 22400, final_photo_count: 0, created_at: at(-16)
    }]
    const writes = restWrites(page)
    await open(context, page, '/jobs/c-north/complete', t)
    await expect(page.getByText('Closeout on file', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    const approval = page.getByRole('group', { name: 'Customer approval' })
    await expect(approval.getByRole('button', { name: 'In person', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(approval.locator('[aria-pressed="true"]')).toHaveCount(1)
    // The empty name does not suggest the customer: the record names nobody.
    await expect(page.getByLabel('Approved by')).toHaveValue('')
    await expect(page.getByLabel('Approved by')).toHaveAttribute('placeholder', 'Not recorded')

    // Saved again as it is, it keeps In person and names nobody.
    await page.getByRole('button', { name: 'Save closeout', exact: true }).click()
    await expect.poll(() => writes.some((w) => w.method === 'POST' && w.url.includes('/fh_notes'))).toBe(true)
    const closeout = writes.find((w) => w.method === 'POST' && w.url.includes('/fh_closeouts'))
    expect(closeout?.body?.signoff_method).toBe('in_person')
    expect(closeout?.body?.signoff_name ?? null).toBeNull()
    const note = writes.find((w) => w.method === 'POST' && w.url.includes('/fh_notes'))
    expect(String(note?.body?.text)).toBe('Customer signed off (in person)')
  })
})

/* ---------------- craft-phone-25 ---------------- */

/** The contrast of a control's edge (its border, else an inset box shadow ring) against the page behind it; 1 when it has none. */
function edgeContrast(locator: ReturnType<Page['locator']>): Promise<number> {
  return locator.evaluate((el) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    const rgba = (css: string): number[] => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const d = ctx.getImageData(0, 0, 1, 1).data
      return [d[0], d[1], d[2], d[3] / 255]
    }
    const over = (top: number[], a: number, bottom: number[]) => [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a))
    let behind = [255, 255, 255]
    const chain: Element[] = []
    for (let n = el.parentElement; n; n = n.parentElement) chain.unshift(n)
    for (const n of chain) {
      const c = rgba(getComputedStyle(n).backgroundColor)
      if (c[3] > 0) behind = over(c, c[3], behind)
    }
    const style = getComputedStyle(el)
    let css = ''
    if (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none') css = style.borderTopColor
    else {
      const ring = /^(rgba?\([^)]*\)|#[0-9a-f]+)\s+0px 0px 0px ([\d.]+)px inset/i.exec(style.boxShadow) || /inset\s+(rgba?\([^)]*\))\s+0px 0px 0px ([\d.]+)px/i.exec(style.boxShadow)
      if (ring && parseFloat(ring[2]) > 0) css = ring[1]
    }
    if (!css) return 1
    const c = rgba(css)
    const fore = over(c, c[3], behind)
    const lum = (v: number[]) => v.map((x) => { const s = x / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0)
    const a = lum(fore), b = lum(behind)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  })
}

test.describe('the top of Money', () => {
  for (const mode of ['day', 'night'] as const) {
    test(`one company mark in ${mode}`, async ({ context, page, isMobile }) => {
      if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
      await open(context, page, '/invoices', auditTables(), mode)
      const vault = page.locator('.fhc-vault')
      await expect(vault).toBeVisible({ timeout: 30_000 })
      // The company's initials sit in the header; the card does not repeat them.
      await expect(vault.locator('.fhc-monogram')).toHaveCount(0)
    })

    test(`Quotes and Reports look tappable in ${mode}`, async ({ context, page, isMobile }) => {
      if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
      await open(context, page, '/invoices', auditTables(), mode)
      await expect(page.locator('.fhc-vault')).toBeVisible({ timeout: 30_000 })

      const links = isMobile ? ['Quotes', 'Reports'] : ['Reports']
      for (const name of links) {
        // The page's own link: the desktop bar has a Reports tab too (nav-copy-14).
        const link = page.locator('#fh-main').getByRole('link', { name, exact: true })
        await expect(link).toBeVisible()
        const box = await link.boundingBox()
        expect(box && box.height >= 44, `${name} is 44 px tall`).toBe(true)
        // An edge, drawn as a border or as the design system's inset ring,
        // that reads at 3 to 1 against the page (WCAG 1.4.11).
        await expect.poll(() => edgeContrast(link), { message: `${name} edge` }).toBeGreaterThanOrEqual(3)
      }
    })
  }
})
