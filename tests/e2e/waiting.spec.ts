// Waits for you (Parker leads phase 1, Task 9): every agent draft and
// escalation that waits on the owner, with Send, Skip and Take over, and
// the call outcome and Take over on a lead. Every test runs against the
// mock (scripts/qa-mock.mjs), so nothing is ever really sent.
import { expect, test, type Page } from '@playwright/test'
import { signIn, type SignInOptions } from './helpers/signIn.ts'
import { rpcCalls } from './helpers/rpcCalls.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'

// Tuesday, December 1, 2026, 10:00 am in Murfreesboro (Central time).
test.use({ timezoneId: 'America/Chicago' })
const MORNING = new Date('2026-12-01T16:00:00Z')

const ENGINE_ON = { engine_enabled: true }

function run(partial: Record<string, unknown>) {
  return { status: 'proposed', conversation_id: null, error: null, fh_agents: { name: 'Lead qualifier' }, ...partial }
}

const RUNS = [
  run({
    id: 'run-reyes', client_id: 'cl-reyes', conversation_id: 'conv-reyes', created_at: '2026-12-01T15:45:00Z',
    proposal: { escalate: 'Asked whether her insurance will cover the hail damage on the back slope.', actions: [{ type: 'add_tag', tag: 'needs_owner' }] },
    fh_clients: { name: 'Marisol Reyes', company_name: null, address: '77 Old Fort Pkwy, Smyrna, TN 37167' }
  }),
  run({
    id: 'run-maple', client_id: 'cl-maple', conversation_id: 'conv-maple', created_at: '2026-12-01T15:10:00Z',
    error: 'time not offered',
    proposal: {
      body: 'Thanks Dana! Would Wednesday at 10 work for a quick call with a Parker representative about the deck?',
      channel: 'sms', actions: [],
      refused_booking: { booking_type_key: 'phone_call', start: '2026-12-02T16:00:00Z', reason: 'time not offered' }
    },
    fh_clients: { name: 'Dana Whitfield', company_name: null, address: '418 Kingwood Dr, Murfreesboro, TN 37130' }
  }),
  run({
    id: 'run-oak', client_id: 'cl-oak', created_at: '2026-12-01T14:40:00Z',
    error: 'daily agent text ceiling reached',
    proposal: {
      body: 'Perfect, Thursday at 2:30 it is. A Parker representative will call you from this number.',
      channel: 'sms', actions: [{ type: 'book', booking_type_key: 'phone_call', start: '2026-12-03T14:30:00-06:00' }]
    },
    fh_clients: { name: 'Oak Hollow Properties', company_name: null, address: '2210 Ridgecrest Dr, La Vergne, TN 37086' }
  }),
  run({
    id: 'run-hughes', client_id: 'cl-hughes', conversation_id: 'conv-hughes', created_at: '2026-11-30T21:20:00Z',
    error: 'message confirms a time that was not booked',
    proposal: { body: "You're all set for Friday morning. Talk soon!", channel: 'sms', actions: [] },
    fh_agents: { name: 'Follow up' },
    fh_clients: { name: 'Thad Hughes', company_name: null, address: '9 Mill Creek Ln, Eagleville' }
  })
]

async function start(context: Parameters<typeof signIn>[0], page: Page, path: string, options: SignInOptions = {}) {
  await signIn(context, { ...options, tables: { fh_org_settings: [ENGINE_ON], fh_agent_runs: RUNS, ...options.tables } })
  await page.clock.setFixedTime(MORNING)
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

const cards = (page: Page) => page.locator('.fhw-card')
const card = (page: Page, name: string) => cards(page).filter({ has: page.getByRole('heading', { level: 2, name }) })

test.describe('the waiting list', () => {
  test('shows every draft and escalation, newest first, with why each waits', async ({ context, page }) => {
    await start(context, page, '/waiting')
    await expect(page.getByRole('heading', { level: 1, name: 'Waits for you' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('3 drafts to check, 1 needs you')).toBeVisible()
    await expect(cards(page).getByRole('heading', { level: 2 })).toHaveText(['Marisol Reyes', 'Dana Whitfield', 'Oak Hollow Properties', 'Thad Hughes'])

    const dana = card(page, 'Dana Whitfield')
    await expect(dana.getByText('Murfreesboro · Lead qualifier')).toBeVisible()
    await expect(dana.getByText('It tried to book a time it never offered.')).toBeVisible()
    await expect(dana.getByText('Tried to book a phone call')).toBeVisible()
    await expect(dana.getByText('Wed, Dec 2 at 10:00 am')).toBeVisible()
    await expect(dana.getByText('That time was never offered, so nothing was booked.')).toBeVisible()
    await expect(dana.getByRole('textbox')).toHaveValue(/Wednesday at 10/)

    const oak = card(page, 'Oak Hollow Properties')
    await expect(oak.getByText('This client hit the daily limit on agent texts.')).toBeVisible()
    await expect(oak.getByText('Send also books a phone call')).toBeVisible()
    await expect(oak.getByText('Thu, Dec 3 at 2:30 pm')).toBeVisible()
    await expect(oak.getByRole('button', { name: 'Send and book' })).toBeVisible()

    const marisol = card(page, 'Marisol Reyes')
    await expect(marisol.getByText('Asked whether her insurance will cover the hail damage on the back slope.')).toBeVisible()
    await expect(marisol.getByRole('link', { name: 'Reply to Marisol' })).toHaveAttribute('href', '/inbox/conv-reyes')

    await expect(card(page, 'Thad Hughes').getByText('The text promises a time nobody booked.')).toBeVisible()
    // Nothing a person reads here uses a dash.
    expect(await page.locator('.fhw').innerText()).not.toMatch(/[‐-―]| - /)
  })

  test('Send approves the draft with the text as edited, and the card leaves', async ({ context, page }) => {
    await start(context, page, '/waiting')
    const dana = card(page, 'Dana Whitfield')
    await dana.getByRole('textbox').fill('Thanks Dana. What time tomorrow works for a quick call?')
    await dana.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(dana).toHaveCount(0)
    expect(rpcCalls(context, 'fh_agent_run_approve').map((c) => c.body)).toEqual([
      { p_agent_run_id: 'run-maple', p_body: 'Thanks Dana. What time tomorrow works for a quick call?' }
    ])
  })

  test('an emptied draft cannot be sent', async ({ context, page }) => {
    await start(context, page, '/waiting')
    const dana = card(page, 'Dana Whitfield')
    await dana.getByRole('textbox').fill('   ')
    await expect(dana.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
    await expect(dana.getByText('Write the text before sending.')).toBeVisible()
  })

  test('Skip turns the run down and sends nothing', async ({ context, page }) => {
    await start(context, page, '/waiting')
    await card(page, 'Thad Hughes').getByRole('button', { name: 'Skip' }).click()
    await expect(card(page, 'Thad Hughes')).toHaveCount(0)
    expect(rpcCalls(context, 'fh_agent_run_reject').map((c) => c.body)).toEqual([{ p_agent_run_id: 'run-hughes', p_reason: 'skipped' }])
    expect(rpcCalls(context, 'fh_agent_run_approve')).toEqual([])
  })

  test('Take over asks for a second tap, then stops the agents on that client', async ({ context, page }) => {
    await start(context, page, '/waiting')
    const oak = card(page, 'Oak Hollow Properties')
    await oak.getByRole('button', { name: 'Take over' }).click()
    await expect(oak.getByRole('button', { name: /Tap again: agents stop texting Oak/ })).toBeVisible()
    expect(rpcCalls(context, 'fh_owner_takeover')).toEqual([])
    await page.waitForTimeout(600)
    await oak.getByRole('button', { name: /Tap again/ }).click()
    await expect(oak).toHaveCount(0)
    expect(rpcCalls(context, 'fh_owner_takeover').map((c) => c.body)).toEqual([{ p_org_id: 'org-1', p_client_id: 'cl-oak', p_source: 'app_button' }])
  })

  test('a text link opens its card first and marks it', async ({ context, page }) => {
    await start(context, page, '/waiting/run-hughes')
    await expect(cards(page).first().getByRole('heading', { level: 2 })).toHaveText('Thad Hughes', { timeout: 30_000 })
    await expect(cards(page).first()).toHaveClass(/is-target/)
  })

  test('a link to one already handled says so, and the note closes', async ({ context, page }) => {
    await start(context, page, '/waiting/run-gone')
    await expect(page.getByText('That one was already handled.')).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Close this note' }).click()
    await expect(page).toHaveURL(/\/waiting$/)
    await expect(page.getByText('That one was already handled.')).toHaveCount(0)
  })

  test('nothing waiting reads as finished', async ({ context, page }) => {
    await start(context, page, '/waiting', { tables: { fh_agent_runs: [] } })
    await expect(page.getByText('Nothing waits for you.')).toBeVisible({ timeout: 30_000 })
  })

  test('crew never open it', async ({ context, page }) => {
    await start(context, page, '/waiting', { role: 'crew' })
    await expect(page).not.toHaveURL(/\/waiting/, { timeout: 30_000 })
  })
})

test.describe('on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone layout')

  test('the header shows how many wait, and nothing runs off the side', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await start(context, page, '/')
    await expect(page.getByRole('link', { name: 'Waits for you, 4 waiting' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('link', { name: 'Waits for you, 4 waiting' }).click()
    await expect(cards(page)).toHaveCount(4)
    await nothingRunsOffTheSide(page, 'Waits for you at 390')
  })
})

test.describe('on a desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop nav')

  test('the nav names it with the count', async ({ context, page }) => {
    await start(context, page, '/')
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: /Waits for you.*4 waiting/ })).toBeVisible({ timeout: 30_000 })
  })

  test('it stays out of the nav while the engine is off', async ({ context, page }) => {
    await start(context, page, '/', { tables: { fh_org_settings: [] } })
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Today' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('link', { name: /Waits for you/ })).toHaveCount(0)
  })
})

test.describe('the lead buttons', () => {
  const lead = {
    id: 'l-call', user_id: 'qa-user-1', client_id: 'cl-1', status: 'open', title: 'Back deck rebuild', notes: null, last_contact: null,
    quote_id: null, follow_up_on: null, origin_contact_id: null, job_type: 'Decks', referred_by: null, source: 'Website',
    created_at: '2026-11-30T15:00:00Z', updated_at: '2026-11-30T15:00:00Z',
    fh_clients: { id: 'cl-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.com', address: '412 Burkitt Station Rd, Murfreesboro, TN' }
  }
  const call = (partial: Record<string, unknown>) => ({
    id: 'appt-call', client_id: 'cl-1', status: 'booked', call_outcome: null, start_at: '2026-12-01T15:00:00Z',
    fh_booking_types: { location_mode: 'phone' }, ...partial
  })

  test('How did the call go? shows after the call and records the outcome', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: { fh_leads: [lead], fh_appointments: [call({})], fh_client_tags: [] } })
    await expect(page.getByRole('heading', { name: 'How did the call go?' })).toBeVisible({ timeout: 30_000 })
    await page.route('**/rest/v1/rpc/fh_call_outcome', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, outcome: 'book_visit', already: false, needs_owner: true })
    }))
    await page.getByRole('button', { name: /Book a visit/ }).click()
    await expect(page.getByText('Marked: Book a visit')).toBeVisible()
    await expect(page.getByText('No agent will follow up on this one. Text them yourself.')).toBeVisible()
    await page.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByText('Marked: Book a visit')).toHaveCount(0)
  })

  test('Quote, no visit opens the new quote', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: { fh_leads: [lead], fh_appointments: [call({})], fh_client_tags: [] } })
    await page.route('**/rest/v1/rpc/fh_call_outcome', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, outcome: 'quote_no_visit', already: false, needs_owner: false, quote_path: '/quotes/new?lead=l-call' })
    }))
    await page.getByRole('button', { name: /Quote, no visit/ }).click({ timeout: 30_000 })
    await expect(page).toHaveURL(/\/quotes\/new\?lead=l-call/)
  })

  test('the panel waits for the call, and stays away once it has an outcome', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: { fh_leads: [lead], fh_appointments: [call({ start_at: '2026-12-01T18:00:00Z' }), call({ id: 'appt-old', start_at: '2026-11-30T15:00:00Z', call_outcome: 'not_fit' })], fh_client_tags: [] } })
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Take over this lead')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'How did the call go?' })).toHaveCount(0)
  })

  test('Take over on the lead asks for a second tap', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: { fh_leads: [lead], fh_appointments: [], fh_client_tags: [] } })
    const row = page.locator('.fhla-row')
    await row.getByRole('button', { name: 'Take over' }).click({ timeout: 30_000 })
    expect(rpcCalls(context, 'fh_owner_takeover')).toEqual([])
    await page.waitForTimeout(600)
    await row.getByRole('button', { name: 'Tap again' }).click()
    await expect(page.getByText('You have this one')).toBeVisible()
    expect(rpcCalls(context, 'fh_owner_takeover').map((c) => c.body)).toEqual([{ p_org_id: 'org-1', p_client_id: 'cl-1', p_source: 'app_button' }])
  })

  test('another company with the engine off sees the lead as before', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: { fh_org_settings: [], fh_leads: [lead], fh_appointments: [call({})], fh_client_tags: [] } })
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Schedule estimate' }).or(page.getByRole('link', { name: 'Schedule estimate' }))).toBeVisible()
    await expect(page.getByText('How did the call go?')).toHaveCount(0)
    await expect(page.getByText('Take over this lead')).toHaveCount(0)
  })
})
