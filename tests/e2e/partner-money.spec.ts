// A partner on a job another company shared sees its money and changes none
// of it, whatever role they hold in their own company. The database refuses
// the writes (scripts/validate-partner-money-sql.mjs); this checks that no
// screen offers one. The mock's active company is org-1; the shared job is
// org-2's.
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

const CLIENT = { id: 'cl-kessler', name: 'Dana Kessler', phone: '555-0199', email: 'dana@kessler.example' }

function job(partial: Record<string, unknown>) {
  return {
    id: 'c-shared', stage: 'job', name: 'Dana Kessler', job_title: 'Barn foundation', amount: 52000, cost: 900,
    client_id: CLIENT.id, phone: CLIENT.phone, email: CLIENT.email, address: '88 Mill Creek Rd', notes: null, scope_text: null,
    milestones: [], created_at: '2026-09-01T12:00:00Z', updated_at: '2026-10-01T12:00:00Z', proposal_status: null,
    follow_up_on: null, completed_at: null, quote_sent_at: null, invoice_no: null, fh_clients: CLIENT, ...partial
  }
}
const SHARED = job({ org_id: 'org-2', user_id: 'other-owner' })
const OWN = job({ id: 'c-own', org_id: 'org-1', user_id: 'qa-user-1' })

function tables(contact: Record<string, unknown>) {
  const of = { org_id: contact.org_id, user_id: contact.user_id, contact_id: contact.id, created_at: '2026-09-20T12:00:00Z' }
  return {
    fh_contacts: [contact], fh_leads: [], fh_quotes: [], fh_schedule: [], fh_invoices: [],
    fh_payments: [{ ...of, id: 'pay-1', amount: 12000, method: 'check', reference: '2044', paid_on: '2026-09-20', invoice_id: null }],
    fh_expenses: [{ ...of, id: 'exp-1', amount: 640, description: 'Rebar', category: 'Materials', expense_date: '2026-09-21' }],
    fh_subs: [{ ...of, id: 'sub-1', name: 'Luis Ortega', trade: 'Framer', phone: null, rate: 260, status: 'active' }]
  }
}

async function open(context: BrowserContext, page: Page, contact: Record<string, unknown>, path: string) {
  await signIn(context, { tables: tables(contact), role: 'owner' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

async function none(main: Locator, names: RegExp[]) {
  for (const name of names) await expect(main.getByRole('button', { name })).toHaveCount(0)
}

test('a partner reads the money on a shared job and gets no control that changes it', async ({ context, page }) => {
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' && /\/rest\/v1\/fh_(payments|expenses|subs|quote_items|contacts)/.test(r.url())) writes.push(`${r.method()} ${r.url()}`)
  })
  await open(context, page, SHARED, '/jobs/c-shared?tab=financials')
  const main = page.locator('main').last()
  await expect(main.getByText('Only the company that shared this job can change its money.')).toBeVisible()
  await expect(main.getByText('$12,000', { exact: false }).first()).toBeVisible()
  await expect(main.getByText('Check', { exact: false }).first()).toBeVisible()
  await none(main, [/collect payment/i, /delete the .* payment/i, /^email/i, /share link/i])
  await page.goto('/jobs/c-shared?tab=expenses')
  await expect(main.getByText('Rebar')).toBeVisible()
  await none(main, [/add expense/i, /delete expense/i])
  await page.goto('/jobs/c-shared?tab=subs')
  await expect(main.getByText('Luis Ortega')).toBeVisible()
  await none(main, [/add sub/i, /delete sub/i])
  expect(writes).toEqual([])
})

test('the company that owns the job keeps every money control', async ({ context, page }) => {
  await open(context, page, OWN, '/jobs/c-own?tab=financials')
  const main = page.locator('main').last()
  await expect(main.getByRole('button', { name: /collect payment/i }).first()).toBeVisible()
  await expect(main.getByRole('button', { name: /delete the .* payment/i })).toHaveCount(1)
  await expect(main.getByText('Only the company that shared this job can change its money.')).toHaveCount(0)
  await page.goto('/jobs/c-own?tab=expenses')
  await expect(main.getByRole('button', { name: /add expense/i })).toBeVisible()
  await expect(main.getByRole('button', { name: /delete expense/i })).toHaveCount(1)
  await page.goto('/jobs/c-own?tab=subs')
  await expect(main.getByRole('button', { name: /add sub/i })).toBeVisible()
  await expect(main.getByRole('button', { name: /delete sub/i })).toHaveCount(1)
})

for (const step of ['payment', 'complete', 'partner']) {
  test(`a partner who opens /${step} on a shared job lands back on the job`, async ({ context, page }) => {
    await open(context, page, SHARED, `/jobs/c-shared/${step}`)
    await expect(page).toHaveURL(/\/jobs\/c-shared(\?.*)?$/)
    await expect(page.getByText('Barn foundation').first()).toBeVisible()
  })
}

test('a partner cannot edit the price or invite anyone from the job page', async ({ context, page }) => {
  await open(context, page, SHARED, '/jobs/c-shared?edit=1')
  await expect(page.getByText('Barn foundation').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /mark complete|invite partner|invite a partner/i })).toHaveCount(0)
  await expect(page.getByLabel('Price')).toHaveCount(0)
})
