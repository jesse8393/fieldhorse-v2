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

    const next = page.getByRole('region', { name: 'Next visit' })
    await expect(next.getByText('Next visit, 10:00 am')).toBeVisible()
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
    await expect(page.getByRole('region', { name: 'Next visit' }).getByRole('link', { name: 'Open lead' })).toHaveAttribute('href', '/leads/l-dana')
  })
})

// With no address on the customer, the visit's typed Where line still gives
// the row and the next stop card a place to navigate to.
test('an estimate for a customer with no address on file navigates to the visit\'s Where line', async ({ context, page, isMobile }) => {
  const noAddress = { ...DANA, address: null }
  await openToday(context, page, {
    viewport: isMobile ? PHONE : DESKTOP,
    tables: { fh_clients: [noAddress], fh_leads: [{ ...DANA_LEAD, fh_clients: noAddress }], fh_schedule: [ESTIMATE] }
  })
  const row = page.getByRole('region', { name: 'Your day' }).getByRole('listitem').filter({ hasText: 'Dana Whitfield' })
  await expect(row.getByRole('link', { name: 'Navigate to 88 Mill Creek Rd, Smyrna' })).toHaveAttribute('href', /88%20Mill%20Creek%20Rd/)
  await expect(row).not.toContainText('Dana Whitfield, 88 Mill Creek Rd')
  const next = page.getByRole('region', { name: 'Next visit' })
  await expect(next.getByRole('link', { name: 'Navigate', exact: true })).toHaveAttribute('href', /88%20Mill%20Creek%20Rd/)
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

// flows-ops-7: in the afternoon the headline still read "Three stops. First
// pour at 7:00 am." while the list below marked two of them Done.
const visitAt = (id: string, title: string, startUtc: string, endUtc: string) => ({
  id, user_id: 'qa-user-1', contact_id: 'c-job1', lead_id: null, quote_id: null, title, description: null,
  start_at: startUtc, end_at: endUtc, created_at: iso(NINE_AM.getTime() - DAY)
})
const JOB = {
  id: 'c-job1', user_id: 'qa-user-1', client_id: DANA.id, name: 'Marisol Avery', job_title: 'Driveway tear out', stage: 'job', amount: 18000,
  address: '1408 Willow Bend Dr', phone: null, email: null, notes: null, follow_up_on: null, completed_at: null, proposal_status: null,
  created_at: iso(NINE_AM.getTime() - 20 * DAY), updated_at: iso(NINE_AM.getTime() - DAY), fh_clients: DANA
}
const THREE_VISITS = [
  visitAt('v1', 'Pour driveway, crew A', '2026-12-01T13:00:00Z', '2026-12-01T15:00:00Z'), // 7:00 to 9:00 am
  visitAt('v2', 'Set forms and rebar', '2026-12-01T18:30:00Z', '2026-12-01T20:00:00Z'), // 12:30 to 2:00 pm
  visitAt('v3', 'Walk the lot', '2026-12-01T21:30:00Z', '2026-12-01T23:00:00Z') // 3:30 to 5:00 pm
]

test('the headline follows the clock: in the afternoon it never names the 7:00 am start', async ({ context, page, isMobile }) => {
  // 4:00 pm Central, before sunset in Murfreesboro.
  await openToday(context, page, {
    at: new Date('2026-12-01T22:00:00Z'),
    viewport: isMobile ? PHONE : DESKTOP,
    tables: { fh_clients: [DANA], fh_contacts: [JOB], fh_schedule: THREE_VISITS }
  })
  const headline = page.getByRole('heading', { level: 1 })
  await expect(headline).toHaveText('Two of three visits done. On site since 3:30 pm.')
  await expect(headline).not.toContainText('7:00 am')
  await expect(page.getByRole('region', { name: 'Your day' }).getByText('Done', { exact: true })).toHaveCount(2)
})

// The headline wraps whole: at the smallest phone no line is one word, so
// "3:30 pm." never breaks into "3:30" and a lone "pm.".
test('on a small phone the headline never leaves one word on a line', async ({ context, page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout')
  await openToday(context, page, {
    at: new Date('2026-12-01T22:00:00Z'), // 4:00 pm Central, the third visit under way
    viewport: { width: 320, height: 640 },
    tables: { fh_clients: [DANA], fh_contacts: [JOB], fh_schedule: THREE_VISITS }
  })
  const headline = page.getByRole('heading', { level: 1 })
  await expect(headline).toHaveText('Two of three visits done. On site since 3:30 pm.')
  const lines = await headline.evaluate((h1) => {
    const byTop = new Map<number, string[]>()
    const walker = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      for (const match of text.matchAll(/\S+/g)) {
        const range = document.createRange()
        range.setStart(node, match.index)
        range.setEnd(node, match.index + match[0].length)
        const top = Math.round(range.getBoundingClientRect().top)
        byTop.set(top, [...(byTop.get(top) ?? []), match[0]])
      }
    }
    return [...byTop.entries()].sort((a, b) => a[0] - b[0]).map(([, words]) => words.join(' '))
  })
  for (const line of lines) expect(line.split(' ').length, `headline lines: ${lines.join(' | ')}`).toBeGreaterThan(1)
})

// flows-ops-7 after a winter sunset: at 4:45 pm in December the sun is down
// in Murfreesboro, and Today wrapped up the day with a visit still to come.
test('after sunset with a visit still to come, Today stays on the day and shows it next', async ({ context, page, isMobile }) => {
  const evening = [THREE_VISITS[0], THREE_VISITS[1], visitAt('v3', 'Walk the lot', '2026-12-01T23:30:00Z', '2026-12-02T00:15:00Z')] // 5:30 to 6:15 pm
  await openToday(context, page, {
    at: new Date('2026-12-01T22:45:00Z'), // 4:45 pm Central
    viewport: isMobile ? PHONE : DESKTOP,
    tables: { fh_clients: [DANA], fh_contacts: [JOB], fh_schedule: evening }
  })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Two of three visits done. Next at 5:30 pm.')
  const next = page.getByRole('region', { name: 'Next visit' })
  await expect(next).toBeVisible()
  await expect(next.getByText('Next visit, 5:30 pm')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your day' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Today, done' })).toHaveCount(0)
})

// first-impression-21: a brand new owner's empty Today offered "Plan the
// week" with nothing to plan, and no first steps.
test('a brand new owner gets the first real steps, each gone once its record exists', async ({ context, page, isMobile }) => {
  const viewport = isMobile ? PHONE : DESKTOP
  await openToday(context, page, { viewport })
  const start = page.getByRole('region', { name: 'Get started' })
  await expect(start).toBeVisible()
  await expect(start.getByRole('link', { name: /Add your first customer/ })).toHaveAttribute('href', '/clients/new')
  await expect(start.getByRole('link', { name: 'Import, bring your customers in from a spreadsheet' })).toHaveAttribute('href', '/import')
  await expect(start.getByRole('link', { name: /Make your first quote/ })).toHaveAttribute('href', '/quotes/new')
  await expect(start.getByRole('link', { name: /Add your first job/ })).toHaveAttribute('href', '/jobs/new')
  await expect(page.getByRole('link', { name: 'Plan the week' })).toHaveCount(0)
  expect(await page.locator('main .fhc-btn--primary').count()).toBeLessThanOrEqual(1)

  // A quote made and sent: its step is done, Today says it is waiting on
  // Dana, and Plan the week waits for the first job (first-impression-x1).
  await page.close()
  const second = await context.newPage()
  await openToday(context, second, { viewport, tables: { fh_clients: [DANA], fh_quotes: [{ ...DANA_YES, status: 'sent' }] } })
  const after = second.getByRole('region', { name: 'Get started' })
  await expect(after.getByRole('link', { name: /Add your first job/ })).toBeVisible()
  await expect(after.getByRole('link', { name: /Make your first quote/ })).toHaveCount(0)
  await expect(after.getByRole('link', { name: /Add your first customer/ })).toHaveCount(0)
  await expect(second.getByRole('region', { name: 'Waiting on customers' })).toContainText('waiting on Dana Whitfield')
  await expect(second.getByRole('link', { name: 'Plan the week' })).toHaveCount(0)
})

// A yes from a customer: the first job is made from that quote, the same
// place Needs an answer's Make job goes, never a blank job form to retype.
test('the first job step opens the quote a customer approved', async ({ context, page, isMobile }) => {
  await openToday(context, page, { viewport: isMobile ? PHONE : DESKTOP, tables: { fh_clients: [DANA], fh_quotes: [DANA_YES] } })
  const start = page.getByRole('region', { name: 'Get started' })
  const job = start.getByRole('link', { name: /Add your first job/ })
  await expect(job).toHaveAttribute('href', '/quotes/q-dana')
  await expect(start).toContainText('Dana Whitfield said yes. Make it a job.')
  await expect(start.locator('a[href="/jobs/new"]')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Needs an answer' }).getByRole('link', { name: 'Make job, Dana Whitfield approved the quote' })).toHaveAttribute('href', '/quotes/q-dana')
})

// Get started also asks for the crew until a second person is on the team
// (first-impression-21), so the card is gone once that is done too.
test('the first steps are gone once a customer, a quote, a job and a second person exist', async ({ context, page, isMobile }) => {
  const member = (id: string, userId: string, role: string) => ({ id, org_id: 'org-1', user_id: userId, role, revoked_at: null, joined_at: iso(NINE_AM.getTime() - 30 * DAY), default_hourly_rate: null, status: 'active' })
  await openToday(context, page, {
    viewport: isMobile ? PHONE : DESKTOP,
    tables: { fh_clients: [DANA], fh_quotes: [{ ...DANA_YES, status: 'sent' }], fh_contacts: [JOB], org_members: [member('m1', 'qa-user-1', 'owner'), member('m2', 'crew-jo', 'crew')] }
  })
  await expect(page.getByRole('link', { name: 'Plan the week' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Get started' })).toHaveCount(0)
})

// a11y-2: the keyboard ring on the next stop card was 2 px #F5F5F5 on the
// white paper card in Day, 1.09 to 1. Reads the ring its ::after draws
// around the band against the surface painted behind the link.
async function nextStopRingContrast(page: Page) {
  const link = page.getByRole('region', { name: 'Next visit' }).locator('.fht-next__link')
  await expect(link).toBeVisible()
  await link.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(link).toBeFocused()
  return link.evaluate((element) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const rgba = (css: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    const chain: Element[] = []
    for (let node: Element | null = element; node; node = node.parentElement) chain.unshift(node)
    let behind = [255, 255, 255]
    for (const node of chain) {
      const [r, g, b, a] = rgba(getComputedStyle(node).backgroundColor)
      if (a > 0) behind = [r, g, b].map((c, i) => c * a + behind[i] * (1 - a))
    }
    const ring = getComputedStyle(element, '::after')
    const [r, g, b, a] = rgba(ring.outlineColor)
    const fore = [r, g, b].map((c, i) => c * a + behind[i] * (1 - a))
    const lum = (c: number[]) => c.map((v) => {
      const s = v / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    const x = lum(fore), y = lum(behind)
    return { style: `${ring.outlineStyle} ${ring.outlineWidth}`, ratio: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  })
}

// The card for a job visit, the case the findings below describe, and for
// an estimate on a lead, which can be the next stop too (flows-sales-2).
const NEXT_JOB_VISIT = { ...visitAt('v-next', 'Pour driveway', iso(NINE_AM.getTime() + HOUR), iso(NINE_AM.getTime() + 3 * HOUR)), assigned_user_ids: null, assigned_to: null, recurring: null, weather_locked: null }
const NEXT_JOB = { fh_clients: [DANA], fh_contacts: [JOB], fh_schedule: [NEXT_JOB_VISIT] }
const NEXT_ESTIMATE = { fh_clients: [DANA], fh_leads: [DANA_LEAD], fh_schedule: [ESTIMATE] }

for (const [mode, next] of [['day', 'job'], ['night', 'job'], ['day', 'estimate']] as const) {
  test(`the keyboard ring on the next stop card shows in ${mode === 'day' ? 'Day' : 'Night'}, for ${next === 'job' ? 'a job visit' : 'an estimate'}`, async ({ context, page, isMobile }) => {
    await signIn(context, { mode, tables: { ...EMPTY, ...(next === 'job' ? NEXT_JOB : NEXT_ESTIMATE) } })
    await context.route('https://api.open-meteo.com/**', (route) => route.abort('internetdisconnected'))
    await page.setViewportSize(isMobile ? PHONE : DESKTOP)
    await page.clock.setFixedTime(NINE_AM)
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const { style, ratio } = await nextStopRingContrast(page)
    expect(style).toBe('solid 2px')
    expect(ratio, `ring contrast ${ratio.toFixed(2)} to 1`).toBeGreaterThanOrEqual(3)
  })
}

// nav-copy-17 and flows-ops-7: crew hours waiting for approval showed
// nowhere on Today; the owner found them through the avatar menu.
const punch = (id: string, name: string, minutes: number, inAt: string, outAt: string) => ({
  id, user_id: `u-${name}`, user_name: name, user_email: null, contact_id: 'c-job1', contact_name: 'Marisol Avery',
  punch_in_at: inAt, punch_out_at: outAt, minutes, hourly_rate: 30, cost: (minutes / 60) * 30, break_minutes: 0,
  notes: null, flagged: false, flag_reason: null, invalid: false, is_self: false
})
const PENDING = {
  ok: true, caller_role: 'owner', org_id: 'org-1', rates_visible: true, has_more: false, next_offset: null,
  punches: [
    punch('p1', 'Rafael Ortiz', 480, '2026-11-30T13:00:00Z', '2026-11-30T21:00:00Z'),
    punch('p2', 'Kim Tran', 540, '2026-11-30T13:00:00Z', '2026-11-30T22:00:00Z')
  ]
}

for (const role of ['owner', 'manager']) {
  test(`shifts waiting for approval show on Today for the ${role}, with the count, and open Timesheets`, async ({ context, page, isMobile }) => {
    await signIn(context, { role, tables: { ...EMPTY, fh_clients: [DANA], fh_contacts: [JOB] } })
    await context.route('**/api/org-timesheets-list', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...PENDING, caller_role: role }) }))
    await context.route('https://api.open-meteo.com/**', (route) => route.abort('internetdisconnected'))
    await page.setViewportSize(isMobile ? PHONE : DESKTOP)
    await page.clock.setFixedTime(NINE_AM)
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const answers = page.getByRole('region', { name: 'Needs an answer' })
    const row = answers.getByRole('listitem').filter({ hasText: '2 shifts waiting for approval' })
    await expect(row).toContainText('17:00 total · $510')
    const review = row.getByRole('link', { name: 'Review, 2 shifts waiting for approval' })
    await expect(review).toHaveAttribute('href', '/timesheets?window=all')
    await review.click()
    await expect(page.getByText(/2 shifts waiting/)).toBeVisible({ timeout: 30_000 })
  })
}

test('crew, who cannot approve, never ask for the shifts waiting', async ({ context, page, isMobile }) => {
  await signIn(context, { role: 'crew', tables: { ...EMPTY, fh_clients: [DANA], fh_contacts: [JOB] } })
  let asked = 0
  await context.route('**/api/org-timesheets-list', (route) => { asked += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PENDING) }) })
  await context.route('https://api.open-meteo.com/**', (route) => route.abort('internetdisconnected'))
  await page.setViewportSize(isMobile ? PHONE : DESKTOP)
  await page.clock.setFixedTime(NINE_AM)
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page).toHaveURL(/\/crew/, { timeout: 30_000 })
  await page.waitForLoadState('networkidle')
  expect(asked).toBe(0)
  await expect(page.getByText(/waiting for approval/)).toHaveCount(0)
})

// flows-sales-m7: the button on a change request said Reply, but it opens
// the quote, where nothing can be replied. It says what it does.
test('a change request row says Revise and opens the quote with the customer\'s note', async ({ context, page, isMobile }) => {
  const asked = {
    ...DANA_YES, id: 'q-asked', status: 'changes_requested', change_request_note: 'Please separate the railing allowance.',
    change_requested_at: iso(NINE_AM.getTime() - 2 * HOUR)
  }
  await openToday(context, page, { viewport: isMobile ? PHONE : DESKTOP, tables: { fh_clients: [DANA], fh_quotes: [asked] } })
  const answers = page.getByRole('region', { name: 'Needs an answer' })
  await expect(answers.getByRole('link', { name: 'Reply, Dana Whitfield asked for quote changes' })).toHaveCount(0)
  const revise = answers.getByRole('link', { name: 'Revise, Dana Whitfield asked for quote changes' })
  await expect(revise).toHaveAttribute('href', '/quotes/q-asked')
  await revise.click()
  await expect(page).toHaveURL(/\/quotes\/q-asked$/)
  // The note is in the change request panel. The next step line repeats
  // it, so the check looks in the panel, not anywhere on the page.
  const panel = page.getByRole('region', { name: 'Customer requested changes' })
  await expect(panel.getByText('Please separate the railing allowance.')).toBeVisible({ timeout: 30_000 })
})

// craft-phone-23: the Next stop card and the Needs an answer card sit one
// above the other but started their text at 41 px and 37 px.
test('the cards on Today start their text at the same inset', async ({ context, page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout')
  const asked = { ...DANA_YES, id: 'q-asked', status: 'changes_requested', change_request_note: 'Please separate the railing allowance.', change_requested_at: iso(NINE_AM.getTime() - 2 * HOUR) }
  await openToday(context, page, { viewport: PHONE, tables: { ...NEXT_JOB, fh_quotes: [asked] } })
  const left = (selector: string) => page.locator(selector).first().evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return Math.round(range.getBoundingClientRect().left)
  })
  await expect(page.locator('.fht-next__link')).toBeVisible()
  const nextStop = await left('.fht-next .fhc-photo__eyebrow')
  const nextName = await left('.fht-next__link')
  const answersHead = await left('#fht-answers')
  const answersRow = await left('.fht-section--answers .fhc-row__title')
  expect(nextName).toBe(nextStop)
  expect(answersHead, `next stop text at ${nextStop}, Needs an answer at ${answersHead}`).toBe(nextStop)
  // The rows' text hangs after their status dot, as it does on every list.
  expect(answersRow).toBeGreaterThan(answersHead)
})

// native-feel-23: the customer name link on the next stop card was 210 by
// 33 px. Every control Today draws on a phone or an iPad is 44 px or more.
for (const viewport of [PHONE, { width: 820, height: 1180 }]) {
  test(`every control on Today is at least 44 px at ${viewport.width} px`, async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'Touch layouts')
    const asked = { ...DANA_YES, id: 'q-asked', status: 'changes_requested', change_request_note: 'Please separate the railing allowance.', change_requested_at: iso(NINE_AM.getTime() - 2 * HOUR) }
    // A job visit is the next stop; the estimate on Dana's lead comes later
    // in the day list, so the sweep covers both kinds of row.
    const laterEstimate = { ...ESTIMATE, start_at: iso(NINE_AM.getTime() + 4 * HOUR), end_at: iso(NINE_AM.getTime() + 5 * HOUR) }
    await openToday(context, page, {
      viewport,
      tables: { fh_clients: [DANA, PAT], fh_contacts: [JOB], fh_leads: [DANA_LEAD, PAT_LEAD], fh_schedule: [NEXT_JOB_VISIT, laterEstimate], fh_quotes: [asked] }
    })
    await expect(page.locator('.fht-next__link')).toHaveText('Marisol Avery')
    await expect(page.locator('.fht-next__link')).toBeVisible()
    const small = await page.locator('main').evaluate((main) => [...main.querySelectorAll('a, button, summary')]
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0 && (box.width < 44 || box.height < 44))
      .map(({ el, box }) => `${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)} ${Math.round(box.width)} by ${Math.round(box.height)}`))
    expect(small).toEqual([])
  })
}
