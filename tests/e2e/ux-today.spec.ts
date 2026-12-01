// Today tells the owner the truth about the day at the time they look, and
// surfaces everything that is waiting on them (UI and UX re-audit, lane
// today). Each test names the finding it pins.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn, type SignInOptions } from './helpers/signIn.ts'

// The mock company sits in Murfreesboro, Tennessee, on Central time. The
// clock is fixed: Tuesday, December 1, 2026, 9:00 am Central.
test.use({ timezoneId: 'America/Chicago' })
const NINE_AM = new Date('2026-12-01T15:00:00Z')
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }

const iso = (ms: number) => new Date(ms).toISOString()
const HOUR = 3_600_000
const DAY = 86_400_000

// Invented people. Dana's lead has an estimate booked at 10:00 am; she has
// an address on file, and no job yet.
const DANA = { id: 'cl-dana', user_id: 'qa-user-1', name: 'Dana Whitfield', phone: '6155550142', email: null, address: '88 Mill Creek Rd, Smyrna', company_name: null, created_at: iso(NINE_AM.getTime() - DAY) }
const DANA_LEAD = {
  id: 'l-dana', user_id: 'qa-user-1', client_id: DANA.id, status: 'open', title: 'Driveway replacement', job_type: null,
  source: null, referred_by: null, notes: null, last_contact: null, quote_id: null, follow_up_on: null, origin_contact_id: null,
  created_at: iso(NINE_AM.getTime() - DAY), updated_at: iso(NINE_AM.getTime() - DAY), fh_clients: DANA
}
const ESTIMATE = {
  id: 's-est', user_id: 'qa-user-1', contact_id: null, lead_id: DANA_LEAD.id, quote_id: null, title: 'Estimate',
  description: 'Dana Whitfield, 88 Mill Creek Rd, Smyrna', start_at: iso(NINE_AM.getTime() + HOUR), end_at: iso(NINE_AM.getTime() + 2 * HOUR),
  created_at: iso(NINE_AM.getTime() - DAY), recurring: null, assigned_user_ids: null, assigned_to: null, weather_locked: null
}

// Nothing else in the company, so each test seeds only what it is about.
const EMPTY = { fh_clients: [], fh_leads: [], fh_quotes: [], fh_contacts: [], fh_schedule: [], fh_invoices: [], fh_payments: [], fh_notes: [] }

async function openToday(
  context: BrowserContext,
  page: Page,
  { at = NINE_AM, tables = {}, role, viewport }: { at?: Date; tables?: SignInOptions['tables']; role?: string; viewport: { width: number; height: number } }
) {
  await signIn(context, { role, tables: { ...EMPTY, ...tables } })
  // No forecast: the weather is not what these tests are about.
  await context.route('https://api.open-meteo.com/**', (route) => route.abort('internetdisconnected'))
  await page.setViewportSize(viewport)
  await page.clock.setFixedTime(at)
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Today', { timeout: 30_000 })
}

// flows-sales-2: an estimate visit read as the single word Estimate, with
// no customer, no address, no Navigate, no Next stop card, and no way in.
test.describe('an estimate visit reads like any other stop', () => {
  test('on a phone it names who and where, can be the next stop, and opens the lead', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'Phone layout')
    await openToday(context, page, { viewport: PHONE, tables: { fh_clients: [DANA], fh_leads: [DANA_LEAD], fh_schedule: [ESTIMATE] } })

    const day = page.getByRole('region', { name: 'Your day' })
    const row = day.getByRole('listitem').filter({ hasText: 'Dana Whitfield' })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('10:00')
    await expect(row).toContainText('Estimate')
    await expect(row.getByRole('link', { name: /Dana Whitfield/ })).toHaveAttribute('href', '/leads/l-dana')
    await expect(row.getByRole('link', { name: 'Navigate to 88 Mill Creek Rd, Smyrna' })).toHaveAttribute('href', /88%20Mill%20Creek%20Rd/)

    const next = page.getByRole('region', { name: 'Next stop' })
    await expect(next.getByText('Next stop, 10:00 am')).toBeVisible()
    await expect(next.getByText('Dana Whitfield')).toBeVisible()
    await expect(next.getByText(/Driveway replacement/)).toBeVisible()
    await expect(next.getByRole('link', { name: 'Open lead' })).toHaveAttribute('href', '/leads/l-dana')
    await expect(next.getByRole('link', { name: 'Navigate', exact: true })).toHaveAttribute('href', /88%20Mill%20Creek%20Rd/)

    await row.getByRole('link', { name: /Dana Whitfield/ }).click()
    await expect(page).toHaveURL(/\/leads\/l-dana$/)
  })

  test('on a desktop the row and the next stop open the lead too', async ({ context, page, isMobile }) => {
    test.skip(isMobile, 'Desktop layout')
    await openToday(context, page, { viewport: DESKTOP, tables: { fh_clients: [DANA], fh_leads: [DANA_LEAD], fh_schedule: [ESTIMATE] } })
    const row = page.getByRole('region', { name: 'Your day' }).getByRole('listitem').filter({ hasText: 'Dana Whitfield' })
    await expect(row.getByRole('link', { name: /Dana Whitfield/ })).toHaveAttribute('href', '/leads/l-dana')
    await expect(page.getByRole('region', { name: 'Next stop' }).getByRole('link', { name: 'Open lead' })).toHaveAttribute('href', '/leads/l-dana')
  })
})

// flows-sales-4: when a customer said yes, Today said nothing, and a new
// lead with no next step was nowhere on it.
const DANA_YES = {
  id: 'q-dana', user_id: 'qa-user-1', client_id: DANA.id, lead_id: null, job_id: null, title: 'Deck rebuild', amount: 11925, status: 'approved',
  sent_at: iso(NINE_AM.getTime() - 3 * DAY), expires_at: null, change_request_note: null, change_requested_at: null, approved_version_id: null,
  scope_text: null, terms_text: null, exclusions_text: null, job_type: null, origin_contact_id: null,
  created_at: iso(NINE_AM.getTime() - 4 * DAY), updated_at: iso(NINE_AM.getTime() - 2 * HOUR), fh_clients: DANA
}
const PAT = { ...DANA, id: 'cl-pat', name: 'Pat Lindqvist', phone: null, address: null }
const PAT_LEAD = { ...DANA_LEAD, id: 'l-pat', client_id: PAT.id, title: 'Patio', created_at: iso(NINE_AM.getTime() - HOUR), updated_at: iso(NINE_AM.getTime() - HOUR), fh_clients: PAT }

test('Needs an answer leads with an approved quote that has no job, and lists a lead with no next step', async ({ context, page, isMobile }) => {
  await openToday(context, page, {
    viewport: isMobile ? PHONE : DESKTOP,
    tables: { fh_clients: [DANA, PAT], fh_quotes: [DANA_YES], fh_leads: [PAT_LEAD] }
  })
  const answers = page.getByRole('region', { name: 'Needs an answer' })
  const rows = answers.getByRole('listitem')
  await expect(rows.first()).toContainText('Dana Whitfield approved the quote')
  await expect(rows.first()).toContainText('$11,925.00, Deck rebuild, no job yet')
  await expect(answers.getByRole('link', { name: 'Make job, Dana Whitfield approved the quote' })).toHaveAttribute('href', '/quotes/q-dana')

  const pat = rows.filter({ hasText: 'Pat Lindqvist has no next step' })
  await expect(pat).toContainText('Patio, added today')
  await expect(pat.getByRole('link', { name: 'Schedule, Pat Lindqvist has no next step' })).toHaveAttribute('href', '/schedule/new?lead=l-pat')
  await expect(pat.getByRole('link', { name: /Pat Lindqvist has no next step/ }).first()).toHaveAttribute('href', '/leads/l-pat')
})
