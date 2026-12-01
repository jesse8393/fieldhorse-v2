// Leads, from the UI and UX audit of 2026-12-01. Each test names the
// finding it pins and failed on the code before its fix: a lead is quick
// to correct, quick to move forward, and stops asking for work once the
// deal has moved on.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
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
    await expect(page.getByRole('link', { name: 'Navigate' })).toHaveAttribute('href', /88%20Mill%20Creek%20Rd/)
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
    // On to the client's page inside the app, as a search result would go.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/clients/cl-pat?edit=contact' } })))
    await expect(page).toHaveURL(/\/clients\/cl-pat/)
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
    await expect(page.getByText('Saved to the client, so quotes and jobs see it too.')).toBeVisible()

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
    // Back on the lead as it reads, with the control that opened the editor in hand.
    await expect(page.getByRole('button', { name: 'Edit contact' })).toBeFocused()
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
    await expect(page.getByRole('button', { name: 'Edit contact' })).toBeFocused()
    expect(writes).toEqual([])
  })
})
