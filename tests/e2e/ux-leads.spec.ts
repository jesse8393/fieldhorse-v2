// Leads, from the UI and UX audit of 2026-12-01. Each test names the
// finding it pins and failed on the code before its fix: a lead is quick
// to correct, quick to move forward, and stops asking for work once the
// deal has moved on.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'
import { queryRows, restResponse } from '../../scripts/qa-mock.mjs'

const NOW = '2026-10-08T15:00:00.000Z'
const USER = 'qa-user-1'
const PHONE = { width: 390, height: 844 }

type Rows = Record<string, Record<string, unknown>[]>

function client(partial: Record<string, unknown>) {
  return { user_id: USER, org_id: 'org-1', name: 'Pat Lindqvist', phone: null, email: null, address: null, company_name: null, notes: null, created_at: NOW, ...partial }
}

function lead(partial: Record<string, unknown>) {
  return {
    user_id: USER, org_id: 'org-1', client_id: 'cl-pat', status: 'open', title: 'Shed slab', notes: null, last_contact: null, quote_id: null,
    follow_up_on: null, origin_contact_id: null, job_type: null, referred_by: null, source: null,
    created_at: NOW, updated_at: NOW, ...partial
  }
}

function quote(partial: Record<string, unknown>) {
  return {
    user_id: USER, org_id: 'org-1', client_id: 'cl-pat', title: 'Shed slab', amount: 4200, status: 'draft', scope_text: null, terms_text: null,
    exclusions_text: null, job_type: null, sent_at: null, expires_at: null, change_request_note: null, change_requested_at: null,
    approved_version_id: null, lead_id: null, job_id: null, origin_contact_id: null, created_at: NOW, updated_at: NOW, ...partial
  }
}

function visit(partial: Record<string, unknown>) {
  return { user_id: USER, org_id: 'org-1', contact_id: null, lead_id: null, quote_id: null, title: 'Estimate', description: null, created_at: NOW, ...partial }
}

/**
 * Signs in with these tables and makes writes to them stick for this
 * context, as the database would: a PATCH changes the rows it names, a
 * DELETE removes them, and a lead or quote read carries its client as it
 * is now. The shared mock answers writes without keeping them, which is
 * enough for one screen but not for "save here, see it there".
 */
async function signInKeepingWrites(context: BrowserContext, tables: Rows): Promise<Rows> {
  const live: Rows = {}
  for (const [name, rows] of Object.entries(tables)) live[name] = rows.map((row) => ({ ...row }))
  const embedClients = () => {
    for (const name of ['fh_leads', 'fh_quotes']) {
      for (const row of live[name] ?? []) row.fh_clients = (live.fh_clients ?? []).find((c) => c.id === row.client_id) ?? null
    }
  }
  embedClients()
  await signIn(context, { tables: live })
  const names = Object.keys(live).join('|')
  await context.route(new RegExp(`/rest/v1/(${names})\\?`), async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const table = url.pathname.split('/rest/v1/')[1]
    const method = req.method()
    if (method === 'GET' || method === 'HEAD') {
      const r = restResponse(req.url(), { method, headers: req.headers(), tables: live })
      return route.fulfill({ status: r.status, contentType: 'application/json', body: r.body, headers: r.headers })
    }
    const filters = new URLSearchParams(url.search)
    for (const key of ['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']) filters.delete(key)
    const hit = queryRows(live[table], filters).rows
    if (method === 'PATCH') for (const row of hit) Object.assign(row, req.postDataJSON())
    if (method === 'DELETE') live[table] = live[table].filter((row) => !hit.includes(row))
    embedClients()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(hit) })
  })
  return live
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

/** Every write the page sends to a table, as "METHOD query body". */
function watchWrites(page: Page, table: string): string[] {
  const seen: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (req.method() === 'GET' || req.method() === 'HEAD' || !url.pathname.endsWith(`/rest/v1/${table}`)) return
    seen.push(`${req.method()} ${decodeURIComponent(url.search)} ${req.postData() ?? ''}`)
  })
  return seen
}

/** True when the element is on screen, above the dock when there is one. */
function inView(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return false
    const r = el.getBoundingClientRect()
    const dock = document.querySelector('.fhs-dock:not(.is-hidden)')
    const floor = dock ? Math.min(window.innerHeight, dock.getBoundingClientRect().top) : window.innerHeight
    return r.top >= 0 && r.bottom <= floor
  }, selector)
}

test.describe('a lead is quick to correct (flows-sales-7, forms-10)', () => {
  test('Add address opens the address field in place, focused and in view, and the lead shows what was saved', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', phone: '6155550111' })],
      fh_leads: [lead({ id: 'l-pat' })]
    })
    const writes = watchWrites(page, 'fh_clients')
    await open(page, '/leads/l-pat')
    await expect(page.getByText('No address yet.')).toBeVisible({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Add address' }).click()
    // No second screen: the field is on the lead, under the thumb.
    await expect(page).toHaveURL(/\/leads\/l-pat$/)
    const address = page.getByLabel('Address', { exact: true })
    await expect(address).toBeFocused()
    expect(await inView(page, ':focus')).toBe(true)

    await address.fill('88 Mill Creek Rd')
    await page.getByRole('button', { name: 'Save contact' }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toContain('id=eq.cl-pat')
    expect(JSON.parse(writes[0].slice(writes[0].indexOf('{')))).toEqual({ address: '88 Mill Creek Rd' })
    // The lead says so at once, with no reload and no trip to the client.
    await expect(page.getByText('88 Mill Creek Rd')).toBeVisible()
    await expect(page.getByText('No address yet.')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Directions' })).toHaveAttribute('href', /88%20Mill%20Creek%20Rd/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('Add phone opens the phone field in place', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', address: '88 Mill Creek Rd' })],
      fh_leads: [lead({ id: 'l-pat' })]
    })
    await open(page, '/leads/l-pat')
    await page.getByRole('button', { name: 'Add phone' }).click({ timeout: 30_000 })
    await expect(page).toHaveURL(/\/leads\/l-pat$/)
    await expect(page.getByLabel('Phone', { exact: true })).toBeFocused()
    await expect(page.getByLabel('Phone', { exact: true })).toHaveAttribute('type', 'tel')
  })

  test('the lead links to its customer, so the rest of the customer is one tap away', async ({ context, page }) => {
    // The lead's only ways out were Call, Message, Navigate and the next
    // step: nothing led to the customer the lead belongs to. The link sits
    // under the next step, with Edit contact (craft-phone-r3).
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', phone: '6155550111', address: '12 Old Pike' })],
      fh_leads: [lead({ id: 'l-pat' })]
    })
    await open(page, '/leads/l-pat')
    const link = page.getByRole('link', { name: 'Open the customer' })
    await expect(link).toHaveAttribute('href', '/clients/cl-pat', { timeout: 30_000 })
    const box = await link.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
  })

  test('a client saved on its own page shows on the lead right after', async ({ context, page }) => {
    // The lead reads its client's phone and address. Seen once, the lead was
    // kept for 30 seconds, and a client save refreshed the client only, so
    // the lead went on showing the old address.
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', phone: '6155550111', address: '12 Old Pike' })],
      fh_leads: [lead({ id: 'l-pat' })]
    })
    await open(page, '/leads')
    await page.getByRole('link', { name: /Pat Lindqvist/ }).click({ timeout: 30_000 })
    await expect(page.getByText('12 Old Pike')).toBeVisible()
    // On to the client's page from the lead, and its editor there.
    await page.getByRole('link', { name: 'Open the customer' }).click()
    await expect(page).toHaveURL(/\/clients\/cl-pat$/)
    await page.locator('main').getByRole('button', { name: 'Edit customer' }).first().click({ timeout: 30_000 })
    const address = page.locator('main').getByRole('textbox', { name: 'Address', exact: true })
    await address.fill('88 Mill Creek Rd', { timeout: 30_000 })
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(/\/leads\/l-pat$/)
    const who = page.getByRole('region', { name: 'Who' })
    await expect(who).toContainText('88 Mill Creek Rd', { timeout: 5000 })
    await expect(who).not.toContainText('12 Old Pike')
  })

  test('the phone, email and address can be corrected from the lead, and are saved to the client', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', phone: '6155550111', email: 'pat@exmaple.com', address: '88 Mill Creek Rd' })],
      fh_leads: [lead({ id: 'l-pat' })]
    })
    const writes = watchWrites(page, 'fh_clients')
    await open(page, '/leads/l-pat')
    await expect(page.getByText('(615) 555-0111')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('pat@exmaple.com')).toBeVisible()

    await page.getByRole('button', { name: 'Edit contact' }).click()
    const phone = page.getByLabel('Phone', { exact: true })
    await expect(phone).toBeFocused()
    await expect(phone).toHaveValue('6155550111')
    await expect(page.getByLabel('Email', { exact: true })).toHaveValue('pat@exmaple.com')
    await expect(page.getByLabel('Address', { exact: true })).toHaveValue('88 Mill Creek Rd')
    await expect(page.getByText('Saved to the customer, so quotes and jobs see it too.')).toBeVisible()

    // An email that cannot be one is the field's own error, and nothing is sent.
    await page.getByLabel('Email', { exact: true }).fill('pat@')
    await page.getByRole('button', { name: 'Save contact' }).click()
    await expect(page.getByText('Enter an email like name@example.com.')).toBeVisible()
    expect(writes).toEqual([])

    await phone.fill('615-555-0199')
    await page.getByLabel('Email', { exact: true }).fill('pat@example.com')
    await page.getByRole('button', { name: 'Save contact' }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toContain('id=eq.cl-pat')
    expect(JSON.parse(writes[0].slice(writes[0].indexOf('{')))).toEqual({ phone: '615-555-0199', email: 'pat@example.com' })
    await expect(page.getByText('(615) 555-0199')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:615-555-0199')
    await expect(page.getByText('pat@example.com')).toBeVisible()
    // Back on the lead as it reads, focus on its name just above what was
    // saved: Edit contact is further down the lead (craft-phone-r3), and
    // focus there would scroll away from the new number.
    await expect(page.getByRole('heading', { level: 1, name: 'Pat Lindqvist' })).toBeFocused()
  })

  test('Cancel leaves the client as it was', async ({ context, page }) => {
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', phone: '6155550111' })],
      fh_leads: [lead({ id: 'l-pat' })]
    })
    const writes = watchWrites(page, 'fh_clients')
    await open(page, '/leads/l-pat')
    await page.getByRole('button', { name: 'Edit contact' }).click({ timeout: 30_000 })
    await page.getByLabel('Phone', { exact: true }).fill('000')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByText('(615) 555-0111')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Pat Lindqvist' })).toBeFocused()
    expect(writes).toEqual([])
  })
})

/** A job as fh_contacts holds it. */
function job(partial: Record<string, unknown>) {
  return {
    user_id: USER, org_id: 'org-1', client_id: 'cl-pat', stage: 'job', name: 'Pat Lindqvist', client_name: 'Pat Lindqvist', job_title: 'Shed slab',
    amount: 4200, phone: '6155550111', email: null, address: '88 Mill Creek Rd', notes: null, scope_text: null, milestones: [],
    proposal_status: null, follow_up_on: null, completed_at: null, invoice_no: null, created_at: NOW, updated_at: NOW, ...partial
  }
}

/** A time some days from now, at 9:00 am Central, as fh_schedule holds it. */
function daysAhead(days: number): string {
  const d = new Date(Date.now() + days * 86400000)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15, 0)).toISOString()
}

test.describe('a deal that became a job is one job (flows-sales-8)', () => {
  // One client, one lead, its approved quote and the job that quote became.
  const WON: Rows = {
    fh_clients: [client({ id: 'cl-pat', phone: '6155550111', address: '88 Mill Creek Rd' })],
    fh_leads: [lead({ id: 'l-won', status: 'quoted', quote_id: 'q-won' })],
    fh_quotes: [quote({ id: 'q-won', lead_id: 'l-won', job_id: 'c-won', status: 'approved' })],
    fh_contacts: [job({ id: 'c-won' })],
    fh_schedule: [], fh_invoices: [], fh_payments: [], fh_notes: []
  }

  test('the Jobs screen counts it once', async ({ context, page, isMobile }) => {
    // The phone and the desktop draw the same list with the same counts.
    if (isMobile) await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, WON)
    await open(page, '/jobs')
    const count = (name: RegExp) => page.getByRole('tab', { name }).locator('.fhjl-tab__count')
    await expect(count(/^Jobs/)).toHaveText('1', { timeout: 30_000 })
    await expect(count(/^All/)).toHaveText('1')
    await expect(count(/^Leads/)).toHaveText('0')
    await expect(count(/^Quotes/)).toHaveText('0')
    // One row for the deal: the job.
    await expect(page.locator('main').getByText('Shed slab', { exact: true })).toHaveCount(1)
  })

  // Review 1: the Leads count rests on the quotes as well as the leads,
  // but it showed as soon as the leads were in, so on a slow signal the
  // won deal was counted as an open lead first, and a failed quotes read
  // left it counted for good.
  test('while the quotes are still coming, the Leads count waits instead of counting the deal', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, WON)
    await page.route(/\/rest\/v1\/fh_quotes\?/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2500))
      await route.fallback()
    })
    // Every value the Leads count and its rows show, from the first paint.
    await page.addInitScript(() => {
      const seen: string[] = []
      ;(window as unknown as { __leads: string[] }).__leads = seen
      new MutationObserver(() => {
        for (const tab of document.querySelectorAll('[role="tab"]')) {
          if (!/^\s*Leads/.test(tab.textContent ?? '')) continue
          const shown = tab.querySelector('.fhjl-tab__count')?.textContent ?? ''
          if (seen[seen.length - 1] !== shown) seen.push(shown)
        }
      }).observe(document, { subtree: true, childList: true, characterData: true })
    })
    await open(page, '/jobs')
    const count = (name: RegExp) => page.getByRole('tab', { name }).locator('.fhjl-tab__count')
    await expect(count(/^Quotes/)).toHaveText('0', { timeout: 30_000 })
    await expect(count(/^Leads/)).toHaveText('0')
    expect(await page.evaluate(() => (window as unknown as { __leads: string[] }).__leads)).not.toContain('1')
  })

  test('when the quotes cannot be read, the Leads count says it is unknown', async ({ context, page, isMobile }) => {
    if (isMobile) await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, WON)
    await page.route(/\/rest\/v1\/fh_quotes\?/, (route) => route.request().method() === 'GET'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'internal server error', details: null, hint: null }) })
      : route.fallback())
    await open(page, '/jobs')
    await expect(page.getByRole('tab', { name: 'Quotes, count unavailable' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('tab', { name: 'Leads, count unavailable' })).toBeVisible()
    await expect(page.getByRole('tab', { name: /^Leads/ }).locator('.fhjl-tab__count')).toHaveCount(0)
  })

  test('the Leads list no longer lists it as open', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, WON)
    await open(page, '/leads')
    await expect(page.getByText('No open leads.')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('1 open lead.')).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Pat Lindqvist/ })).toHaveCount(0)
  })

  test('the lead says it became a job, opens the job, and stops asking for work', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, WON)
    await open(page, '/leads/l-won')
    await expect(page.getByRole('heading', { level: 1, name: 'Pat Lindqvist' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('region', { name: 'Who' }).getByText('Became a job', { exact: true })).toBeVisible()
    const gold = page.locator('main .fhc-btn--primary')
    await expect(gold).toHaveCount(1)
    await expect(gold).toHaveText('Open the job')
    await expect(gold).toHaveAttribute('href', '/jobs/c-won')
    await expect(page.getByRole('link', { name: 'Open the quote' })).toHaveAttribute('href', '/quotes/q-won')
    await expect(page.getByRole('link', { name: 'Schedule visit' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Quote this' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /mark lost/i })).toHaveCount(0)
    await expect(page.getByLabel('Follow up on')).toHaveCount(0)
  })
})

test.describe("the lead's gold button follows its state (flows-sales-12)", () => {
  const BASE: Rows = {
    fh_clients: [client({ id: 'cl-pat', phone: '6155550111', address: '88 Mill Creek Rd' })],
    fh_leads: [lead({ id: 'l-pat' })],
    fh_quotes: [],
    fh_schedule: []
  }
  const gold = (page: Page) => page.locator('main .fhc-btn--primary')

  test('with nothing booked it is Schedule visit, with Quote this beside it', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, BASE)
    await open(page, '/leads/l-pat')
    await expect(gold(page)).toHaveText('Schedule visit', { timeout: 30_000 })
    await expect(gold(page)).toHaveCount(1)
    await expect(page.getByRole('link', { name: 'Quote this' })).toBeVisible()
  })

  test('with a visit booked it is Quote this, and the visit can be opened or cancelled from the lead', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    const live = await signInKeepingWrites(context, {
      ...BASE,
      fh_schedule: [visit({ id: 's-est', lead_id: 'l-pat', start_at: daysAhead(2), end_at: daysAhead(2) })]
    })
    const writes = watchWrites(page, 'fh_schedule')
    await open(page, '/leads/l-pat')
    const block = page.getByRole('region', { name: 'Next visit' })
    await expect(block).toBeVisible({ timeout: 30_000 })
    await expect(gold(page)).toHaveText('Quote this')
    await expect(gold(page)).toHaveCount(1)
    await expect(gold(page)).toHaveAttribute('href', '/quotes/new?lead=l-pat')
    // No second visit by accident: nothing on the lead books one now.
    await expect(page.getByRole('link', { name: 'Schedule visit' })).toHaveCount(0)
    // The visit opens for a change of day or time.
    await expect(block.getByRole('link', { name: 'Change' })).toHaveAttribute('href', '/schedule/s-est/edit')

    // Cancel takes a second tap on the same button, then the visit is gone
    // and the lead offers Schedule visit again.
    await block.getByRole('button', { name: 'Cancel visit' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(writes).toEqual([])
    await page.waitForTimeout(600)
    await block.getByRole('button', { name: 'Tap again to cancel' }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toMatch(/^DELETE \?id=eq\.s-est/)
    await expect(block).toHaveCount(0)
    await expect(gold(page)).toHaveText('Schedule visit')
    expect(live.fh_schedule).toEqual([])
  })

  // Review 1: the lead read only visits still to start, so the moment the
  // estimator arrived the visit was gone from the lead and the gold button
  // went back to Schedule visit, one tap from a second visit.
  const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString()
  for (const [when, start, end, heading] of [
    ['under way', -10, 50, 'Visit under way'],
    ['from yesterday', -1440, -1380, 'Last visit']
  ] as const) {
    test(`with a visit ${when} it is still Quote this, and never Schedule visit`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signInKeepingWrites(context, {
        ...BASE,
        fh_schedule: [visit({ id: 's-est', lead_id: 'l-pat', start_at: minutesFromNow(start), end_at: minutesFromNow(end) })]
      })
      await open(page, '/leads/l-pat')
      await expect(gold(page)).toHaveText('Quote this', { timeout: 30_000 })
      await expect(gold(page)).toHaveCount(1)
      await expect(gold(page)).toHaveAttribute('href', '/quotes/new?lead=l-pat')
      await expect(page.getByRole('link', { name: 'Schedule visit' })).toHaveCount(0)
      // The visit is still on the lead, with its day and time, and can be moved.
      const block = page.getByRole('region', { name: heading })
      await expect(block).toBeVisible()
      await expect(block.getByRole('heading', { name: heading })).toBeVisible()
      await expect(block).toContainText(/\d{1,2}:\d{2}/)
      await expect(block.getByRole('link', { name: 'Change' })).toHaveAttribute('href', '/schedule/s-est/edit')
      // A visit that has started is not cancelled from here.
      await expect(block.getByRole('button', { name: 'Cancel visit' })).toHaveCount(0)
    })
  }

  test('back from booking a visit, Schedule visit is not offered while the visit is still being read', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    const live = await signInKeepingWrites(context, BASE)
    await open(page, '/leads')
    await page.getByRole('link', { name: /Pat Lindqvist/ }).click({ timeout: 30_000 })
    await expect(gold(page)).toHaveText('Schedule visit')
    // On to the event screen and back, with the visit booked meanwhile and
    // the lead's read of it slow, as on a weak signal.
    await gold(page).click()
    await expect(page).toHaveURL(/\/schedule\/new\?lead=l-pat$/)
    // From a lead the event screen is titled Schedule visit (flows-sales-11, 53997c2).
    await expect(page.getByRole('heading', { level: 1, name: 'Schedule visit' })).toBeVisible({ timeout: 30_000 })
    live.fh_schedule.push({ ...visit({ id: 's-est', lead_id: 'l-pat', start_at: daysAhead(2), end_at: daysAhead(2) }) })
    await page.route(/\/rest\/v1\/fh_schedule\?.*lead_id=eq\.l-pat/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.fallback()
    })
    await page.goBack()
    await expect(page).toHaveURL(/\/leads\/l-pat$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Pat Lindqvist' })).toBeVisible()
    // What the lead remembered (no visit) is not trusted for the gold button:
    // looked at now, while the read is still out.
    await expect(gold(page)).toHaveAttribute('aria-busy', 'true')
    expect(await page.getByRole('link', { name: 'Schedule visit' }).count()).toBe(0)
    await expect(gold(page)).toHaveText('Quote this', { timeout: 10_000 })
    await expect(page.getByRole('link', { name: 'Schedule visit' })).toHaveCount(0)
  })

  for (const mode of ['day', 'night'] as const) {
    test(`the visit's controls can be read and tapped in ${mode}`, async ({ context, page, isMobile }) => {
      test.skip(!isMobile, 'Tap targets are a phone measure')
      await page.setViewportSize(PHONE)
      await signIn(context, {
        mode,
        tables: {
          fh_clients: BASE.fh_clients, fh_leads: [{ ...BASE.fh_leads[0], fh_clients: BASE.fh_clients[0] }], fh_quotes: [],
          fh_schedule: [visit({ id: 's-est', lead_id: 'l-pat', start_at: daysAhead(2), end_at: daysAhead(2) })]
        }
      })
      await open(page, '/leads/l-pat')
      const block = page.getByRole('region', { name: 'Next visit' })
      const change = block.getByRole('link', { name: 'Change' })
      const cancel = block.getByRole('button', { name: 'Cancel visit' })
      await expect(change).toBeVisible({ timeout: 30_000 })
      for (const control of [change, cancel]) {
        const box = await control.boundingBox()
        expect(box!.height).toBeGreaterThanOrEqual(44)
        expect(box!.width).toBeGreaterThanOrEqual(44)
        expect(await contrastOf(control)).toBeGreaterThanOrEqual(4.5)
      }
      await cancel.click()
      const armed = block.getByRole('button', { name: 'Tap again to cancel' })
      await expect(armed).toBeVisible()
      expect(await contrastOf(armed)).toBeGreaterThanOrEqual(4.5)
      // The armed label is longer: it still fits the phone.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    })
  }

  test('once quoted it is Open the quote', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, {
      ...BASE,
      fh_leads: [lead({ id: 'l-pat', status: 'quoted', quote_id: 'q-pat' })],
      fh_quotes: [quote({ id: 'q-pat', lead_id: 'l-pat', status: 'sent' })]
    })
    await open(page, '/leads/l-pat')
    await expect(gold(page)).toHaveText('Open the quote', { timeout: 30_000 })
    await expect(gold(page)).toHaveCount(1)
    await expect(gold(page)).toHaveAttribute('href', '/quotes/q-pat')
    await expect(page.getByRole('link', { name: 'Schedule visit' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Who' }).getByText('Quoted', { exact: true })).toBeVisible()
  })
})

test.describe('a lead made in error can be removed (flows-sales-17)', () => {
  const MISTAKE: Rows = {
    fh_clients: [client({ id: 'cl-pat', name: 'Wrong Person', phone: '6155550111' })],
    fh_leads: [lead({ id: 'l-oops', title: 'Typed by mistake' })],
    fh_quotes: [],
    fh_schedule: []
  }

  test('Delete lead takes a second tap on the same button, then the lead is gone', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    const live = await signInKeepingWrites(context, MISTAKE)
    const writes = watchWrites(page, 'fh_leads')
    await open(page, '/leads')
    await page.getByRole('link', { name: /Wrong Person/ }).click({ timeout: 30_000 })
    await expect(page).toHaveURL(/\/leads\/l-oops$/)

    const del = page.getByRole('button', { name: 'Delete lead' })
    await del.scrollIntoViewIfNeeded()
    // A double tap is one decision, not two: it arms and nothing more (S04).
    await del.dblclick()
    await page.waitForTimeout(300)
    expect(writes).toEqual([])
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const again = page.getByRole('button', { name: 'Tap again to delete' })
    await expect(again).toBeVisible()
    await page.waitForTimeout(400)
    await again.click()

    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toMatch(/^DELETE \?id=eq\.l-oops/)
    expect(live.fh_leads).toEqual([])
    // Back on the list, which no longer has it, and Back does not return to it.
    await expect(page).toHaveURL(/\/leads$/)
    await expect(page.getByText('No open leads.')).toBeVisible()
    await expect(page.getByText('Lead deleted')).toBeVisible()
    // The list it came from, not a second Leads stacked on the first
    // (review 1): one Back from the list leaves it.
    expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx ?? 0)).toBe(0)
    await page.locator('main').getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/jobs$/)
  })

  test('a lead with a quote is kept: Delete lead is not offered', async ({ context, page }) => {
    await signInKeepingWrites(context, {
      ...MISTAKE,
      fh_leads: [lead({ id: 'l-oops', status: 'quoted', quote_id: 'q-1' })],
      fh_quotes: [quote({ id: 'q-1', lead_id: 'l-oops', status: 'sent' })]
    })
    await open(page, '/leads/l-oops')
    await expect(page.getByRole('button', { name: 'Mark lost' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Delete lead' })).toHaveCount(0)
  })

  test("while the lead's quotes cannot be read, Delete lead is not offered", async ({ context, page }) => {
    // Review 1: a quote that names the lead would quietly lose that link
    // (fh_quotes.lead_id is on delete set null), so the lead is deleted
    // only once it is known to have no quote.
    await signInKeepingWrites(context, MISTAKE)
    await page.route(/\/rest\/v1\/fh_quotes\?/, (route) => route.request().method() === 'GET'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'internal server error', details: null, hint: null }) })
      : route.fallback())
    await open(page, '/leads/l-oops')
    await expect(page.getByRole('button', { name: 'Mark lost' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Delete lead' })).toHaveCount(0)
  })

  test('a lead already marked lost to get rid of it can be deleted too', async ({ context, page }) => {
    await signInKeepingWrites(context, { ...MISTAKE, fh_leads: [lead({ id: 'l-oops', status: 'lost' })] })
    await open(page, '/leads/l-oops')
    await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Delete lead' })).toBeVisible()
  })
})

test.describe('the second tap lands on the same control on a narrow phone (flows-sales-17, review 1)', () => {
  // At 320 and 360 an armed label is longer than the row has room for: it
  // wrapped to a new line, so the second tap, where the thumb already was,
  // hit Mark lost or empty space instead of the armed control.
  const SET: Rows = {
    fh_clients: [client({ id: 'cl-pat', name: 'Wrong Person', phone: '6155550111' })],
    fh_leads: [lead({ id: 'l-oops', title: 'Typed by mistake' })],
    fh_quotes: [],
    fh_schedule: [visit({ id: 's-est', lead_id: 'l-oops', start_at: daysAhead(2), end_at: daysAhead(2) })]
  }
  const CONTROLS = [
    { rest: 'Cancel visit', table: 'fh_schedule', write: /^DELETE \?id=eq\.s-est/ },
    { rest: 'Delete lead', table: 'fh_leads', write: /^DELETE \?id=eq\.l-oops/ },
    { rest: 'Mark lost', table: 'fh_leads', write: /^PATCH \?id=eq\.l-oops.*"status":"lost"/ }
  ] as const
  for (const width of [320, 360]) {
    for (const { rest, table, write } of CONTROLS) {
      test(`${rest} at ${width} px: armed where it rested, and a second tap there confirms`, async ({ context, page }) => {
        await page.setViewportSize({ width, height: 844 })
        await signInKeepingWrites(context, SET)
        const writes = watchWrites(page, table)
        await open(page, '/leads/l-oops')
        const button = page.getByRole('button', { name: rest, exact: true })
        await button.scrollIntoViewIfNeeded({ timeout: 30_000 })
        const before = (await button.boundingBox())!
        const x = before.x + before.width / 2
        const y = before.y + before.height / 2
        await page.mouse.click(x, y)
        const armed = page.getByRole('button', { name: /^Tap again/ })
        await expect(armed).toBeVisible()
        expect(writes).toEqual([])
        // The armed control covers the whole of where it rested: same row,
        // nothing slid out from under the thumb.
        const after = (await armed.boundingBox())!
        expect(Math.round(after.y)).toBe(Math.round(before.y))
        expect(after.x).toBeLessThanOrEqual(before.x + 0.5)
        expect(after.x + after.width).toBeGreaterThanOrEqual(before.x + before.width - 0.5)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

        await page.waitForTimeout(600)
        await page.mouse.click(x, y)
        await expect.poll(() => writes.length).toBe(1)
        expect(writes[0]).toMatch(write)
        if (rest === 'Delete lead') await expect(page.getByText('Its visit is still on the schedule.')).toBeVisible()
      })
    }
  }
})

test.describe('Edit details keeps keyboard focus (a11y-4)', () => {
  test('opening moves focus into the editor, and saving or cancelling gives it back', async ({ context, page }) => {
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', phone: '6155550111' })],
      fh_leads: [lead({ id: 'l-pat' })]
    })
    await open(page, '/leads/l-pat')
    const edit = page.getByRole('button', { name: 'Edit details' })
    await edit.focus({ timeout: 30_000 })
    await page.keyboard.press('Enter')
    const need = page.getByRole('textbox', { name: 'What they need' })
    await expect(need).toBeFocused()

    // Cancel: back on the control that opened the editor.
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(edit).toBeFocused()

    // Save: the same.
    await page.keyboard.press('Enter')
    await expect(need).toBeFocused()
    await need.fill('Shed slab, 12 by 16')
    await page.getByRole('button', { name: 'Save details' }).click()
    await expect(page.getByText('Shed slab, 12 by 16')).toBeVisible()
    await expect(edit).toBeFocused()
  })
})

test.describe('Back from a lead opened first never loops (nav-copy-10)', () => {
  test('a lead opened from a link goes back to Leads, then to Jobs, and stays out', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    // The first screen of the visit, as a notification tapped on a closed app opens it.
    await open(page, '/leads/l-lead1')
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    const back = page.locator('main').getByRole('button', { name: 'Back' })

    await back.click()
    await expect(page).toHaveURL(/\/leads$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Leads' })).toBeVisible()

    await back.click()
    // Not the lead again: the list's own parent.
    await expect(page).toHaveURL(/\/jobs$/)
    // Nothing was stacked up behind: the visit is still one screen deep.
    expect(await page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx ?? 0)).toBe(0)
  })
})

/** Makes every write to a table answer as a server that fell over. Returns a way to let writes through again. */
async function failWrites(page: Page, table: string): Promise<() => Promise<void>> {
  const pattern = new RegExp(`/rest/v1/${table}\\?`)
  const handler = async (route: import('@playwright/test').Route) => {
    const method = route.request().method()
    if (method === 'GET' || method === 'HEAD') return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'internal server error', details: null, hint: null }) })
  }
  await page.route(pattern, handler)
  return () => page.unroute(pattern, handler)
}

const count = (text: string, part: string) => text.split(part).length - 1

test.describe('a failed save on a lead says one clear sentence, once (states-19)', () => {
  const DUE: Rows = {
    fh_clients: [client({ id: 'cl-pat', phone: '6155550111' })],
    fh_leads: [lead({ id: 'l-pat', follow_up_on: '2026-10-09' })],
    fh_quotes: [],
    fh_schedule: []
  }
  const toasts = (page: Page) => page.locator('[data-sonner-toast]')

  test('Follow up done refused by the server: one message with one cause, and a second try does not stack another', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, DUE)
    await open(page, '/leads/l-pat')
    const done = page.getByRole('button', { name: 'Follow up done' })
    await expect(done).toBeVisible({ timeout: 30_000 })
    await failWrites(page, 'fh_leads')

    await done.click()
    await expect(toasts(page)).toHaveCount(1)
    const said = (await toasts(page).innerText()).replace(/\s+/g, ' ')
    expect(count(said, 'Could not save the lead')).toBe(1)
    // The cause is the server, said once. Not the connection, and not twice.
    expect(said).toContain('Something went wrong on our side. Try again in a minute.')
    expect(said).not.toContain('Check your connection')

    await done.click()
    await page.waitForTimeout(800)
    await expect(toasts(page)).toHaveCount(1)
  })

  test('Follow up done with no signal says so, and nothing about a second cause', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, DUE)
    await open(page, '/leads/l-pat')
    const done = page.getByRole('button', { name: 'Follow up done' })
    await expect(done).toBeVisible({ timeout: 30_000 })
    // No signal: the phone knows it, and nothing reaches the server (the
    // mock answers before the network, so its routes are cut as well).
    await context.setOffline(true)
    await page.route(/\/rest\/v1\//, (route) => route.abort('internetdisconnected'))
    await done.click()
    // It is kept on the phone and sent when the signal is back, as the
    // notes are (states-4), and the one message says so at once.
    await expect(toasts(page)).toHaveCount(1, { timeout: 5_000 })
    const said = (await toasts(page).innerText()).replace(/\s+/g, ' ')
    expect(said).toContain('Saved on this phone. It will send when the signal is back.')
    expect(said).not.toContain('Could not save the lead')
    expect(said).not.toContain('Check your connection')
    await context.setOffline(false)
  })

  test('notes the server refuses: one save is sent and one message shows', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, DUE)
    const writes = watchWrites(page, 'fh_leads')
    await open(page, '/leads/l-pat')
    const notes = page.getByLabel('Notes')
    await expect(notes).toBeVisible({ timeout: 30_000 })
    await failWrites(page, 'fh_leads')

    await notes.fill('Wants the ramp before the new year.')
    await notes.blur()
    await expect(toasts(page)).toHaveCount(1)
    // Past the pause that saves after typing stops: it must not send the same edit again.
    await page.waitForTimeout(1500)
    expect(writes.length).toBe(1)
    await expect(toasts(page)).toHaveCount(1)
    const said = (await toasts(page).innerText()).replace(/\s+/g, ' ')
    expect(count(said, 'Could not save the notes')).toBe(1)
    expect(count(said, 'Try again')).toBe(1)
    // What was typed is still in the field, to be saved on the next try.
    await expect(notes).toHaveValue('Wants the ramp before the new year.')
  })
})

test.describe('the pill does not say Synced after a save failed (states-m6)', () => {
  test('it reads Not saved until the save goes through', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', phone: '6155550111' })],
      fh_leads: [lead({ id: 'l-pat', follow_up_on: '2026-10-09' })],
      fh_quotes: [],
      fh_schedule: []
    })
    await open(page, '/leads/l-pat')
    const pill = page.locator('.fhl-head').getByRole('status')
    const done = page.getByRole('button', { name: 'Follow up done' })
    await expect(done).toBeVisible({ timeout: 30_000 })
    // Everything saved: nothing is drawn, and a screen reader hears so.
    await expect(pill).toHaveText('Everything is saved.')
    await expect(page.locator('.fhl-head .fhc-sync')).toHaveCount(0)
    const letWritesThrough = await failWrites(page, 'fh_leads')

    await done.click()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(1)
    // One screen, one story: the message says not saved, and so does the pill.
    await expect(pill).toContainText('Not saved')
    await expect(pill).not.toContainText('Synced')
    await expect(pill).toContainText('The last change was not saved. Try again.')

    // The retry works: the pill goes quiet again, and the message is gone.
    await letWritesThrough()
    await done.click()
    await expect(pill).toHaveText('Everything is saved.')
    await expect(page.locator('.fhl-head .fhc-sync')).toHaveCount(0)
    await expect(pill).not.toContainText('Not saved')
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  })

  test('notes that did not save keep it at Not saved, even after another save works', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signInKeepingWrites(context, {
      fh_clients: [client({ id: 'cl-pat', phone: '6155550111' })],
      fh_leads: [lead({ id: 'l-pat', follow_up_on: '2026-10-09' })],
      fh_quotes: [],
      fh_schedule: []
    })
    await open(page, '/leads/l-pat')
    const pill = page.locator('.fhl-head').getByRole('status')
    const notes = page.getByLabel('Notes')
    await expect(notes).toBeVisible({ timeout: 30_000 })
    const letWritesThrough = await failWrites(page, 'fh_leads')
    await notes.fill('Gate code 4411.')
    await notes.blur()
    await expect(pill).toContainText('Not saved')

    await letWritesThrough()
    await page.getByRole('button', { name: 'Follow up done' }).click()
    await expect(page.getByText('No follow up set.')).toBeVisible()
    // The notes are still only on this phone.
    await expect(pill).toContainText('Not saved')
    // Leaving the field again saves them, and then everything is saved.
    await notes.focus()
    await notes.blur()
    await expect(pill).toHaveText('Everything is saved.')
  })
})

test.describe("Capture's Lead row hands over what was said (flows-sales-18)", () => {
  const SAID = 'Dana Whitfield 615 555 0142 wants her driveway replaced'

  test('the name and the phone are in their fields and the rest is in Notes', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    const posts: string[] = []
    page.on('request', (req) => { if (req.method() === 'POST' && /\/rest\/v1\/fh_(leads|clients)/.test(req.url())) posts.push(req.url()) })
    await open(page, `/leads/new?text=${encodeURIComponent(SAID)}`)
    await expect(page.getByRole('heading', { name: 'New lead' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByLabel('Name')).toHaveValue('Dana Whitfield')
    const phone = await page.getByLabel('Phone').inputValue()
    expect(phone.replace(/\D/g, '')).toBe('6155550142')
    await expect(page.getByLabel('Notes')).toHaveValue('wants her driveway replaced')
    // Nothing is guessed into the other fields, and nothing saves until Save lead.
    await expect(page.getByLabel('What they need')).toHaveValue('')
    await expect(page.getByLabel('Address')).toHaveValue('')
    await page.waitForTimeout(500)
    expect(posts).toEqual([])
  })

  test('words it cannot place stay in Notes as they were said', async ({ context, page }) => {
    await signIn(context)
    const said = 'call Dana back about the driveway'
    await open(page, `/leads/new?text=${encodeURIComponent(said)}`)
    await expect(page.getByLabel('Notes')).toHaveValue(said, { timeout: 30_000 })
    await expect(page.getByLabel('Name')).toHaveValue('')
    await expect(page.getByLabel('Phone')).toHaveValue('')
  })
})
