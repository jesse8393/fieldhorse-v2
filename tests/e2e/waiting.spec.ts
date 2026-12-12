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

// Agents are on for a company with the engine on and an owner alert phone
// (Task 10 sets it for Parker only). The mock's owner is Jesse Parker of
// Parker Construction Company, so Send blocks "Jesse".
const AGENTS_ON = { engine_enabled: true, owner_alert_phone: '+16155550142' }
const ENGINE_ONLY = { engine_enabled: true, owner_alert_phone: null }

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

// The clients the runs point at, in the company (take over checks that).
const CLIENTS = ['cl-reyes', 'cl-maple', 'cl-oak', 'cl-hughes', 'cl-pine', 'cl-1'].map((id) => ({ id, name: id, user_id: 'qa-user-1' }))

async function start(context: Parameters<typeof signIn>[0], page: Page, path: string, options: SignInOptions = {}) {
  await signIn(context, {
    ...options,
    tables: { fh_org_settings: [AGENTS_ON], fh_agent_runs: RUNS, fh_clients: CLIENTS, fh_client_tags: [], ...options.tables }
  })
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
    // The refused booking says it once: what, when, why.
    await expect(dana.getByText('Tried to book a phone call')).toBeVisible()
    await expect(dana.getByText('Wed, Dec 2 at 10:00 am')).toBeVisible()
    await expect(dana.getByText('That time was never offered, so nothing was booked.')).toBeVisible()
    await expect(dana.getByText('It tried to book a time it never offered.')).toHaveCount(0)
    // The field's name is just the draft; the hint stays out of it.
    await expect(dana.getByRole('textbox', { name: 'Lead qualifier’s draft', exact: true })).toHaveValue(/Wednesday at 10/)

    const oak = card(page, 'Oak Hollow Properties')
    await expect(oak.getByText('This customer hit the daily limit on agent texts.')).toBeVisible()
    await expect(oak.getByText('Send also books a phone call')).toBeVisible()
    await expect(oak.getByText('Thu, Dec 3 at 2:30 pm')).toBeVisible()
    await expect(oak.getByRole('button', { name: 'Send and book' })).toBeEnabled()
    // A company is never cut to its first word.
    await oak.getByRole('button', { name: 'Take over' }).click()
    await expect(oak.getByRole('button', { name: 'Tap again: agents stop texting Oak Hollow Properties' })).toBeVisible()

    const marisol = card(page, 'Marisol Reyes')
    await expect(marisol.getByText('Asked whether her insurance will cover the hail damage on the back slope.')).toBeVisible()
    await expect(marisol.getByRole('link', { name: 'Reply to Marisol' })).toHaveAttribute('href', '/inbox/conv-reyes')

    // Nothing a person reads here uses a dash.
    expect(await page.locator('.fhw').innerText()).not.toMatch(/[‐-―]| - /)
  })

  test('Send approves the draft with the text as edited, and focus moves to the next card', async ({ context, page }) => {
    await start(context, page, '/waiting')
    const dana = card(page, 'Dana Whitfield')
    await dana.getByRole('textbox').fill('Thanks Dana. What time tomorrow works for a quick call?')
    await dana.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(dana).toHaveCount(0)
    expect(rpcCalls(context, 'fh_agent_run_approve').map((c) => c.body)).toEqual([
      { p_agent_run_id: 'run-maple', p_body: 'Thanks Dana. What time tomorrow works for a quick call?' }
    ])
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Oak Hollow Properties')
  })

  test('Send stays off while the text names the owner, carries a price, or is emptied', async ({ context, page }) => {
    await start(context, page, '/waiting')
    const dana = card(page, 'Dana Whitfield')
    const sendButton = dana.getByRole('button', { name: 'Send', exact: true })
    await dana.getByRole('textbox').fill('JESSE will call you Wednesday.')
    await expect(sendButton).toBeDisabled()
    await expect(dana.getByText('Take your name out to send.')).toBeVisible()
    await dana.getByRole('textbox').fill('It runs about $4,000 for that deck.')
    await expect(sendButton).toBeDisabled()
    await expect(dana.getByText('Take the price out to send.')).toBeVisible()
    await dana.getByRole('textbox').fill('   ')
    await expect(sendButton).toBeDisabled()
    await expect(dana.getByText('Write the text before sending.')).toBeVisible()
    await dana.getByRole('textbox').fill('A Parker representative will call you Wednesday.')
    await expect(sendButton).toBeEnabled()
  })

  test('a text that promises an unbooked time waits until it is changed', async ({ context, page }) => {
    await start(context, page, '/waiting')
    const thad = card(page, 'Thad Hughes')
    const sendButton = thad.getByRole('button', { name: 'Send', exact: true })
    await expect(thad.getByText('The text promises a time nobody booked.')).toBeVisible()
    await expect(sendButton).toBeDisabled()
    await expect(thad.getByText('Change the time in the text to send it.')).toBeVisible()
    await thad.getByRole('textbox').fill('What morning this week works for a quick call?')
    await expect(sendButton).toBeEnabled()
  })

  test('a time taken since turns Send and book into Send text only, once the time is changed', async ({ context, page }) => {
    await start(context, page, '/waiting')
    await page.route('**/rest/v1/rpc/fh_agent_run_approve', (route) => route.fulfill({
      status: 409, contentType: 'application/json',
      body: JSON.stringify({ code: '23505', details: null, hint: null, message: 'slot no longer available' })
    }))
    const oak = card(page, 'Oak Hollow Properties')
    await oak.getByRole('button', { name: 'Send and book' }).click()
    await expect(page.getByText('Nothing was sent. That time is no longer open.')).toBeVisible()
    await expect(oak.getByText('That time is no longer open', { exact: true })).toBeVisible()
    const textOnly = oak.getByRole('button', { name: 'Send text only' })
    await expect(textOnly).toBeDisabled()
    await oak.getByRole('textbox').fill('Thursday at 2:30 just filled up. What other time works for a quick call?')
    await expect(oak.getByText('Sends as your own text, without the booking.')).toBeVisible()
    await textOnly.click()
    await expect(oak).toHaveCount(0)
    expect(rpcCalls(context, 'fh_send_message').map((c) => c.body)).toEqual([
      { p_body: 'Thursday at 2:30 just filled up. What other time works for a quick call?', p_channel: 'sms', p_client_id: 'cl-oak' }
    ])
    expect(rpcCalls(context, 'fh_agent_run_reject').map((c) => c.body)).toEqual([{ p_agent_run_id: 'run-oak', p_reason: 'sent_without_booking' }])
  })

  test('a booking with no text whose time has passed cannot be booked, only skipped', async ({ context, page }) => {
    const late = run({
      id: 'run-late', client_id: 'cl-pine', created_at: '2026-12-01T13:00:00Z', error: 'owner is handling this client',
      proposal: { actions: [{ type: 'book', booking_type_key: 'phone_call', start: '2026-12-01T09:00:00-06:00' }] },
      fh_clients: { name: 'Wes Pinkerton', company_name: null, address: null }
    })
    await start(context, page, '/waiting', { tables: { fh_agent_runs: [late] } })
    const wes = card(page, 'Wes Pinkerton')
    await expect(wes.getByText('The phone call time has passed')).toBeVisible({ timeout: 30_000 })
    await expect(wes.getByRole('button', { name: 'Book it' })).toBeDisabled()
    await expect(wes.getByRole('button', { name: 'Skip' })).toBeEnabled()
  })

  test('a draft the agent flagged shows its note above the text, and not the reason again', async ({ context, page }) => {
    const flagged = run({
      id: 'run-flag', client_id: 'cl-pine', created_at: '2026-12-01T15:55:00Z', error: 'agent requested owner review',
      proposal: { body: 'Thanks for the photos. A Parker representative will follow up today.', channel: 'sms', escalate: 'Says the last crew left the job half done and asks if we finish other jobs.', actions: [] },
      fh_clients: { name: 'Wes Pinkerton', company_name: null, address: null }
    })
    await start(context, page, '/waiting', { tables: { fh_agent_runs: [flagged] } })
    const wes = card(page, 'Wes Pinkerton')
    await expect(wes.getByText('Says the last crew left the job half done and asks if we finish other jobs.')).toBeVisible({ timeout: 30_000 })
    await expect(wes.getByText('The agent asked you to look first.')).toHaveCount(0)
    await expect(wes.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  })

  test('Skip turns a draft down and sends nothing', async ({ context, page }) => {
    await start(context, page, '/waiting')
    await card(page, 'Dana Whitfield').getByRole('button', { name: 'Skip' }).click()
    await expect(card(page, 'Dana Whitfield')).toHaveCount(0)
    await expect(page.getByText('Skipped.', { exact: true })).toBeVisible()
    expect(rpcCalls(context, 'fh_agent_run_reject').map((c) => c.body)).toEqual([{ p_agent_run_id: 'run-maple', p_reason: 'skipped' }])
    expect(rpcCalls(context, 'fh_agent_run_approve')).toEqual([])
    expect(rpcCalls(context, 'fh_tag_remove')).toEqual([])
  })

  test('Skip on an escalation lets the agents carry on with that client', async ({ context, page }) => {
    await start(context, page, '/waiting', { tables: { fh_client_tags: [{ client_id: 'cl-reyes', tag: 'needs_owner', source: 'agent' }] } })
    await card(page, 'Marisol Reyes').getByRole('button', { name: 'Skip' }).click()
    await expect(card(page, 'Marisol Reyes')).toHaveCount(0)
    expect(rpcCalls(context, 'fh_tag_remove').map((c) => c.body)).toEqual([{ p_org_id: 'org-1', p_client_id: 'cl-reyes', p_tag: 'needs_owner' }])
  })

  test('Take over asks for a second tap, then stops the agents on that client', async ({ context, page }) => {
    await start(context, page, '/waiting')
    const oak = card(page, 'Oak Hollow Properties')
    await oak.getByRole('button', { name: 'Take over' }).click()
    await expect(oak.getByRole('button', { name: /Tap again: agents stop texting Oak Hollow Properties/ })).toBeVisible()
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

  test('no badge and no menu row for a company without an owner alert phone', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await start(context, page, '/workspace', { tables: { fh_org_settings: [ENGINE_ONLY] } })
    await expect(page.getByRole('heading', { level: 1, name: 'Workspace' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: /Waits for you/ })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Waits for you/ })).toHaveCount(0)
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

  test('a company with the engine on but no owner alert phone keeps its nav as it was', async ({ context, page }) => {
    await start(context, page, '/', { tables: { fh_org_settings: [ENGINE_ONLY] } })
    const nav = page.getByRole('navigation', { name: 'Primary' })
    await expect(nav.getByRole('link', { name: 'Inbox' })).toBeVisible({ timeout: 30_000 })
    expect((await nav.getByRole('link').allInnerTexts()).map((l) => l.trim())).toEqual(['Today', 'Jobs', 'Money', 'Schedule', 'Inbox', 'Customers', 'Reports', 'More'])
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
  const tables = (extra: Record<string, object[]> = {}) => ({ fh_leads: [lead], fh_appointments: [call({})], ...extra })

  test('How did the call go? records the outcome, and stays gone after Close', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: tables() })
    await expect(page.getByRole('heading', { name: 'How did the call go?' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: /Book a visit/ }).click()
    // The mock company has no active lead qualifier, so no agent will follow up.
    await expect(page.getByText('Marked: Book a visit')).toBeVisible()
    expect(rpcCalls(context, 'fh_call_outcome').map((c) => c.body)).toEqual([{ p_appointment_id: 'appt-call', p_outcome: 'book_visit' }])
    await expect(page.getByText('No agent will follow up on this one. Text them yourself.')).toBeVisible()
    await page.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByText('Marked: Book a visit')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'How did the call go?' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Show call outcome' })).toHaveCount(0)
  })

  test('Quote, no visit opens the new quote', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: tables() })
    await page.getByRole('button', { name: /Quote, no visit/ }).click({ timeout: 30_000 })
    await expect(page).toHaveURL(/\/quotes\/new\?lead=l-call/)
    expect(rpcCalls(context, 'fh_call_outcome').map((c) => c.body)).toEqual([{ p_appointment_id: 'appt-call', p_outcome: 'quote_no_visit' }])
  })

  test('Not now hides it, and Show call outcome brings it back', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: tables() })
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 30_000 })
    await expect(page.getByRole('heading', { name: 'How did the call go?' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Show call outcome' }).click()
    await expect(page.getByRole('heading', { name: 'How did the call go?' })).toBeVisible()
  })

  test('for a client you took over, Book a visit drafts the times for your OK', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: tables({ fh_client_tags: [{ client_id: 'cl-1', tag: 'owner_handling', source: 'owner:app_button' }] }) })
    await expect(page.getByText('The agent drafts visit times for your OK.')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('You have this one')).toBeVisible()
  })

  test('the panel waits for the call, and an older unmarked call never returns once a newer one is marked', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', {
      tables: tables({ fh_appointments: [call({ id: 'appt-old', start_at: '2026-11-28T15:00:00Z' }), call({ id: 'appt-new', start_at: '2026-11-30T15:00:00Z', call_outcome: 'not_fit' }), call({ id: 'appt-next', start_at: '2026-12-01T18:00:00Z' })] })
    })
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Take over this lead')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'How did the call go?' })).toHaveCount(0)
  })

  test('Take over on the lead asks for a second tap', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: tables({ fh_appointments: [] }) })
    const row = page.locator('.fhla-row')
    await row.getByRole('button', { name: 'Take over' }).click({ timeout: 30_000 })
    expect(rpcCalls(context, 'fh_owner_takeover')).toEqual([])
    await page.waitForTimeout(600)
    await row.getByRole('button', { name: 'Tap again' }).click()
    await expect(page.getByText('You have this one')).toBeVisible()
    expect(rpcCalls(context, 'fh_owner_takeover').map((c) => c.body)).toEqual([{ p_org_id: 'org-1', p_client_id: 'cl-1', p_source: 'app_button' }])
  })

  test('a company with the engine off sees the lead as before', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: tables({ fh_org_settings: [] }) })
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('How did the call go?')).toHaveCount(0)
    await expect(page.getByText('Take over this lead')).toHaveCount(0)
  })

  test('a company with the engine on but no owner alert phone sees the lead as before', async ({ context, page }) => {
    await start(context, page, '/leads/l-call', { tables: tables({ fh_org_settings: [ENGINE_ONLY] }) })
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('link', { name: 'Schedule visit' })).toBeVisible()
    await expect(page.getByText('How did the call go?')).toHaveCount(0)
    await expect(page.getByText('Take over this lead')).toHaveCount(0)
  })
})
