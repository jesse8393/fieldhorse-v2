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
//
// The data is the audit's (scratchpad/uiux/flows-ops/lib.mjs): a concrete
// and roofing company on Tuesday, December 1, 2026, 6:30 am in Tulsa.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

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
