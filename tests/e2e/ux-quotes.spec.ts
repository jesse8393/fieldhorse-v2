// Quotes: sending, status and terms (the UI and UX audit of 2026-12-01,
// lane quotes). From an open quote the owner always sees the one right next
// step, sends it in one or two taps even to a client with no email on file,
// and never tells a customer something the owner did not choose.
//
// Nothing here sends anything. The send route, the storage upload and every
// table a quote touches are answered from this file: writes stick for the
// life of one browser context, so a send turns the quote to Sent and an
// email typed on the quote is on the client afterwards, as on the database.
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'
import { queryRows, restResponse } from '../../scripts/qa-mock.mjs'

const NOW = Date.now()
const HOUR = 3600e3
const DAY = 24 * HOUR
const iso = (ms: number) => new Date(ms).toISOString()

type Row = Record<string, any>
type World = {
  T: Record<string, Row[]>
  /** Every body posted to /api/send-quote. */
  sends: Row[]
  /** Every write to a table this file answers. */
  writes: { table: string; method: string; body: any; url: string }[]
  rpc: { name: string; body: any }[]
}

const STATEFUL = ['fh_quotes', 'fh_clients', 'fh_quote_items', 'fh_public_links', 'fh_leads']
const RESERVED = ['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']

// Invented people. Dana has an email and a phone unless a test takes one away.
function client(over: Row = {}): Row {
  return {
    id: 'cl-dana', user_id: 'qa-user-1', name: 'Dana Whitfield', company_name: null, phone: '(615) 555-0142',
    email: 'dana@whitfield.example', address: '18 Larkspur Ln', notes: null, created_at: iso(NOW - 60 * DAY), ...over
  }
}

function quote(over: Row = {}): Row {
  return {
    id: 'q-1', user_id: 'qa-user-1', client_id: 'cl-dana', origin_contact_id: null, lead_id: null, job_id: null,
    title: 'Driveway replacement', amount: 3150, status: 'draft', sent_at: null, expires_at: null,
    scope_text: null, terms_text: null, exclusions_text: null, job_type: null, change_request_note: null,
    change_requested_at: null, approved_version_id: null, created_at: iso(NOW - 3 * DAY), updated_at: iso(NOW - 2 * DAY),
    ...over
  }
}

function item(id: string, description: string, over: Row = {}): Row {
  return {
    id, user_id: 'qa-user-1', quote_id: 'q-1', contact_id: null, section: null, description, qty: 1, unit: null,
    rate: 0, amount: 0, notes: null, is_optional: false, is_excluded: false, sort_order: 0,
    created_at: iso(NOW - 2 * DAY), updated_at: iso(NOW - 2 * DAY), ...over
  }
}

const ITEMS = [
  item('qi1', 'Excavate and grade', { qty: 1100, unit: 'sq ft', rate: 2, amount: 2200, sort_order: 0 }),
  item('qi2', 'Pump truck', { qty: 1, unit: 'day', rate: 950, amount: 950, sort_order: 1 })
]

/** Signs in and answers the quote tables, the send and the upload from memory. */
async function world(context: BrowserContext, seed: Record<string, Row[]>, mode: 'day' | 'night' = 'day', extra: string[] = []): Promise<World> {
  const tracked = [...STATEFUL, ...extra]
  const T: Record<string, Row[]> = {}
  for (const name of tracked) T[name] = (seed[name] ?? []).map((row) => ({ org_id: 'org-1', ...row }))
  const rest = Object.fromEntries(Object.entries(seed).filter(([name]) => !tracked.includes(name)))
  await signIn(context, { mode, tables: rest })
  const w: World = { T, sends: [], writes: [], rpc: [] }
  // A quote and a lead carry their client the way the join does.
  const link = () => {
    for (const name of ['fh_quotes', 'fh_leads']) {
      for (const row of T[name]) row.fh_clients = T.fh_clients.find((c) => c.id === row.client_id) ?? null
    }
  }
  const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) })

  await context.route((url) => tracked.some((name) => url.pathname.endsWith(`/rest/v1/${name}`)), async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const table = url.pathname.split('/rest/v1/')[1]
    const method = req.method().toUpperCase()
    const headers = req.headers()
    link()
    if (method === 'GET' || method === 'HEAD') {
      const r = restResponse(req.url(), { method, headers, tables: T })
      return route.fulfill({ status: r.status, contentType: 'application/json', body: r.body, headers: r.headers })
    }
    let body: any = null
    try { body = req.postDataJSON() } catch { body = null }
    w.writes.push({ table, method, body, url: req.url() })
    const filters = new URLSearchParams(url.searchParams)
    for (const key of RESERVED) filters.delete(key)
    const stamp = new Date().toISOString()
    let affected: Row[] = []
    if (method === 'POST') {
      for (const given of Array.isArray(body) ? body : [body]) {
        if (given?.id && T[table].some((row) => row.id === given.id)) {
          return route.fulfill(json(409, { code: '23505', message: 'duplicate key value violates unique constraint', details: null, hint: null }))
        }
        const base = table === 'fh_quotes' ? quote({ id: undefined, title: null, amount: 0 }) : table === 'fh_clients' ? client({ id: undefined, name: null, phone: null, email: null, address: null }) : {}
        const row = { ...base, org_id: 'org-1', created_at: stamp, updated_at: stamp, ...given, id: given?.id ?? `${table}-${T[table].length + 1}` }
        T[table].push(row)
        affected.push(row)
      }
    } else if (method === 'PATCH') {
      affected = queryRows(T[table], filters).rows
      for (const row of affected) Object.assign(row, body, { updated_at: stamp })
    } else if (method === 'DELETE') {
      affected = queryRows(T[table], filters).rows
      T[table] = T[table].filter((row) => !affected.includes(row))
    }
    // As the database does: a line write keeps the quote's amount in step,
    // which moves the quote's updated_at too.
    if (table === 'fh_quote_items') {
      for (const id of new Set(affected.map((row) => row.quote_id))) {
        const q = T.fh_quotes.find((row) => row.id === id)
        if (!q) continue
        q.amount = T.fh_quote_items.filter((i) => i.quote_id === id && !i.is_optional && !i.is_excluded).reduce((sum, i) => sum + Number(i.amount || 0), 0)
        q.updated_at = stamp
      }
    }
    link()
    if (!/return=representation/.test(headers.prefer || '')) return route.fulfill({ status: method === 'POST' ? 201 : 204, body: '' })
    if ((headers.accept || '').includes('vnd.pgrst.object')) {
      if (affected.length !== 1) return route.fulfill(json(406, { code: 'PGRST116', details: `The result contains ${affected.length} rows`, hint: null, message: 'JSON object requested, multiple (or no) rows returned' }))
      return route.fulfill(json(200, affected[0]))
    }
    return route.fulfill(json(method === 'POST' ? 201 : 200, affected))
  })

  // The send: recorded, never sent. The quote reads Sent afterwards, as the
  // real function leaves it.
  await context.route('**/api/send-quote', (route) => {
    const body = route.request().postDataJSON() ?? {}
    w.sends.push(body)
    const q = T.fh_quotes.find((row) => row.id === body.quote_id)
    if (q) {
      const stamp = new Date().toISOString()
      if (q.status !== 'approved') q.status = 'sent'
      q.sent_at = stamp
      q.updated_at = stamp
    }
    return route.fulfill(json(200, { ok: true }))
  })
  await context.route('**/storage/v1/object/**', (route) =>
    route.request().method() === 'POST' ? route.fulfill(json(200, { Key: 'job-files/qa.pdf' })) : route.fallback())
  await context.route('**/rest/v1/rpc/fh_make_job_from_quote', (route) => {
    const body = route.request().postDataJSON() ?? {}
    w.rpc.push({ name: 'fh_make_job_from_quote', body })
    const q = T.fh_quotes.find((row) => row.id === body.p_quote_id)
    if (q) {
      q.job_id = 'c-job1'
      if (T.fh_contacts) T.fh_contacts.push({
        id: q.job_id, user_id: q.user_id, org_id: q.org_id, client_id: q.client_id,
        name: q.fh_clients.name, email: q.fh_clients.email, job_title: q.title,
        stage: 'job', amount: q.amount, created_at: iso(NOW), updated_at: iso(NOW)
      })
    }
    return route.fulfill(json(200, JSON.stringify('c-job1')))
  })
  return w
}

// Text the link hands the message to the phone's Messages app by opening an
// sms: address. The test browser has no such app and takes no more taps
// once the address is opened, so the test stands in for Messages, as
// communication-history.spec.ts does: it keeps each address the page opens
// and stays on the page, the way a phone comes back to the browser after.
async function catchHandoffs(context: BrowserContext) {
  await context.addInitScript(() => {
    const handoffs: string[] = []
    Object.assign(window, { __handoffs: handoffs })
    const navigation = (window as unknown as { navigation?: EventTarget }).navigation
    navigation?.addEventListener('navigate', (event) => {
      const { destination } = event as Event & { destination: { url: string } }
      if (!/^(sms|mailto|tel):/.test(destination.url)) return
      handoffs.push(destination.url)
      event.preventDefault()
    })
  })
}
const handoffs = (page: Page) => page.evaluate(() => (window as unknown as { __handoffs: string[] }).__handoffs)

const isPhone = (info: TestInfo) => info.project.name.startsWith('mobile')

/** The audit's phone: 390 by 844. */
async function phone(page: Page, info: TestInfo) {
  test.skip(!isPhone(info), 'Phone layout')
  await page.setViewportSize({ width: 390, height: 844 })
}

async function openQuote(page: Page, path = '/quotes/q-1') {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fhqt-page')).toBeVisible({ timeout: 30_000 })
}

const capsule = (page: Page) => page.locator('.fhqt-total')
const next = (page: Page) => page.getByRole('group', { name: 'Next step' })
const chip = (page: Page) => page.locator('.fhqt-head .fhc-chip')
const lines = (page: Page) => page.getByRole('list', { name: 'Line items' })
const writesTo = (w: World, table: string, method: string) => w.writes.filter((x) => x.table === table && x.method === method)

/* ------------------------------------------------------------------ */

test.describe('flows-sales-3 and first-impression-m7: the gold button follows the status', () => {
  test('a draft sends once, then waits: Send again is quieter and asks for a second tap', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()

    const gold = capsule(page).locator('.fhc-btn--primary')
    await expect(gold).toHaveText('Send for approval')
    await gold.click()
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(1)
    await expect(chip(page)).toHaveText('Sent')

    // Sent: nothing gold, and never a second Send for approval.
    await expect(page.getByRole('button', { name: 'Send for approval' })).toHaveCount(0)
    await expect(capsule(page).locator('.fhc-btn--primary')).toHaveCount(0)
    await expect(next(page)).toContainText('Sent today to dana@whitfield.example. Waiting on Dana.')

    // One tap on Send again emails nobody.
    const again = next(page).getByRole('button', { name: 'Send again' })
    await expect(again).toBeVisible()
    await again.click()
    await expect(next(page).getByRole('button', { name: 'Tap again to send it again' })).toBeVisible()
    await page.waitForTimeout(1500)
    expect(w.sends.length).toBe(1)

    // The second, deliberate tap does.
    await next(page).getByRole('button', { name: 'Tap again to send it again' }).click()
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(2)
  })

  test('a sent quote opens waiting, with when it was sent', async ({ context, page }) => {
    await world(context, {
      fh_quotes: [quote({ status: 'sent', sent_at: iso(NOW - DAY), updated_at: iso(NOW - DAY) })], fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(next(page)).toContainText('Sent yesterday. Waiting on Dana.')
    await expect(page.getByRole('button', { name: 'Send for approval' })).toHaveCount(0)
    await expect(page.locator('.fhc-btn--primary')).toHaveCount(0)
    await expect(next(page).getByRole('button', { name: 'Send again' })).toBeEnabled()
    // Said once: the capsule carries it, so the line under the title does not repeat it.
    expect((await page.locator('.fhqt-page').innerText()).match(/Sent yesterday/g)).toHaveLength(1)
  })

  test('a quote with changes requested leads with what the customer asked', async ({ context, page }) => {
    await world(context, {
      fh_quotes: [quote({
        status: 'changes_requested', sent_at: iso(NOW - 3 * DAY), updated_at: iso(NOW - 2 * HOUR),
        change_request_note: 'Please separate the cabinet allowance.', change_requested_at: iso(NOW - 2 * HOUR)
      })],
      fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(next(page).locator('.fhqt-next__line')).toHaveText('Dana asked for changes: Please separate the cabinet allowance.')
    const gold = page.locator('.fhc-btn--primary')
    await expect(gold).toHaveCount(1)
    await expect(gold).toHaveText('Send the revision')
  })

  test('an approved quote leads with Make this a job, above the dock', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, {
      fh_quotes: [quote({ status: 'approved', sent_at: iso(NOW - DAY), updated_at: iso(NOW - HOUR) })], fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()

    const gold = page.locator('.fhc-btn--primary')
    await expect(gold).toHaveCount(1)
    await expect(gold).toHaveText('Make this a job')
    // On the first screen, clear of the dock, with nothing scrolled.
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    const box = await gold.boundingBox()
    const dockTop = await page.getByRole('navigation', { name: 'Primary' }).evaluate((el) => el.getBoundingClientRect().top)
    expect(box!.y + box!.height).toBeLessThanOrEqual(dockTop)
    expect(box!.y).toBeLessThan(764)
    // One button makes the job: no second one further down.
    await expect(page.getByRole('button', { name: 'Make this a job' })).toHaveCount(1)

    // Send again is still there, quieter, and one tap sends nothing.
    await next(page).getByRole('button', { name: 'Send again' }).click()
    await page.waitForTimeout(800)
    expect(w.sends.length).toBe(0)

    await gold.click()
    await expect.poll(() => w.rpc.length, { timeout: 30_000 }).toBe(1)
    expect(w.rpc[0].body).toEqual({ p_quote_id: 'q-1' })
  })

  test('an approved quote leads with Make this a job on a desktop', async ({ context, page }, info) => {
    test.skip(isPhone(info), 'Desktop layout')
    await page.setViewportSize({ width: 1440, height: 900 })
    await world(context, {
      fh_quotes: [quote({ status: 'approved', sent_at: iso(NOW - DAY), updated_at: iso(NOW - HOUR) })], fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    const gold = page.locator('.fhc-btn--primary')
    await expect(gold).toHaveCount(1)
    await expect(gold).toHaveText('Make this a job')
    const box = await gold.boundingBox()
    expect(box!.y + box!.height).toBeLessThan(900)
  })

  test('a quote that became a job leads with Open the job', async ({ context, page }) => {
    await world(context, {
      fh_quotes: [quote({ status: 'approved', sent_at: iso(NOW - DAY), updated_at: iso(NOW - HOUR), job_id: 'c-job1' })], fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    const gold = page.locator('.fhc-btn--primary')
    await expect(gold).toHaveCount(1)
    await expect(gold).toHaveText('Open the job')
    await expect(gold).toHaveAttribute('href', /\/jobs\/c-job1$/)
    await expect(page.getByRole('button', { name: 'Make this a job' })).toHaveCount(0)
  })

  test('the waiting line reads in Day and in Night', async ({ context, page }, info) => {
    await phone(page, info)
    for (const mode of ['day', 'night'] as const) {
      await context.clearCookies()
      await page.goto('about:blank')
      await world(context, {
        fh_quotes: [quote({ status: 'sent', sent_at: iso(NOW - DAY), updated_at: iso(NOW - DAY) })], fh_clients: [client()], fh_quote_items: ITEMS
      }, mode)
      await openQuote(page)
      await page.evaluate((m) => { localStorage.setItem('fh:theme-mode', m) }, mode)
      await page.reload({ waitUntil: 'domcontentloaded' })
      const line = next(page).locator('.fhqt-next__line')
      await expect(line).toBeVisible({ timeout: 30_000 })
      expect(await contrastOf(line), `${mode} contrast`).toBeGreaterThanOrEqual(4.5)
      const again = next(page).getByRole('button', { name: 'Send again' })
      expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
  })
})

/* ------------------------------------------------------------------ */

test.describe('flows-sales-m2: an expired quote does not go out as it is', () => {
  test('it leads with a new date, then sends', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, {
      fh_quotes: [quote({ status: 'sent', sent_at: iso(NOW - 10 * DAY), updated_at: iso(NOW - 10 * DAY), expires_at: iso(NOW - 2 * DAY) })],
      fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(chip(page)).toHaveText('Expired')

    // No send of any kind while it is expired.
    await expect(next(page)).toContainText(/Expired .+\. Set a new date before it goes out again\./)
    await expect(next(page).getByRole('button', { name: /send/i })).toHaveCount(0)
    await expect(next(page).getByRole('link', { name: 'Text the link' })).toHaveCount(0)
    const share = page.getByRole('list', { name: 'Share or download' })
    await expect(share.getByRole('button', { name: /Copy a share link/ })).toBeDisabled()
    await expect(share.getByRole('button', { name: /Send for electronic signature/ })).toBeDisabled()

    const gold = capsule(page).locator('.fhc-btn--primary')
    await expect(gold).toHaveText('Set a new date')
    await gold.click()
    await expect(page).toHaveURL(/\/quotes\/q-1\/terms/)
    const expires = page.getByLabel('Quote expires')
    await expect(expires).toBeFocused()
    expect(w.sends.length).toBe(0)

    // A new date, saved: the quote may go out again, and says it changed.
    await expires.fill(new Date(NOW + 30 * DAY).toISOString().slice(0, 10))
    await page.getByRole('button', { name: 'Save terms' }).click()
    await expect(page).toHaveURL(/\/quotes\/q-1$/)
    await expect(chip(page)).toHaveText('Sent')
    await expect(capsule(page).locator('.fhc-btn--primary')).toHaveText('Send again')
    await capsule(page).locator('.fhc-btn--primary').click()
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(1)
  })

  test('a quote with changes requested past its date asks for a new date before the revision goes out', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, {
      fh_quotes: [quote({
        status: 'changes_requested', sent_at: iso(NOW - 10 * DAY), updated_at: iso(NOW - 3 * DAY), expires_at: iso(NOW - 2 * DAY),
        change_request_note: 'Please separate the cabinet allowance.', change_requested_at: iso(NOW - 3 * DAY)
      })],
      fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()

    // What Dana asked stays in front, then why it cannot go out yet.
    await expect(next(page)).toContainText('Dana asked for changes: Please separate the cabinet allowance.')
    await expect(next(page)).toContainText(/The date passed .+\. Set a new date, then send the revision\./)
    await expect(next(page).getByRole('button', { name: /send/i })).toHaveCount(0)
    await expect(next(page).getByRole('link', { name: 'Text the link' })).toHaveCount(0)
    const share = page.getByRole('list', { name: 'Share or download' })
    await expect(share.getByRole('button', { name: /Copy a share link/ })).toBeDisabled()
    await expect(share.getByRole('button', { name: /Mark as sent/ })).toBeDisabled()

    const gold = capsule(page).locator('.fhc-btn--primary')
    await expect(gold).toHaveText('Set a new date')
    await gold.click()
    await expect(page).toHaveURL(/\/quotes\/q-1\/terms/)
    const expires = page.getByLabel('Quote expires')
    await expect(expires).toBeFocused()
    await expires.fill(new Date(NOW + 30 * DAY).toISOString().slice(0, 10))
    await page.getByRole('button', { name: 'Save terms' }).click()
    await expect(page).toHaveURL(/\/quotes\/q-1$/)
    expect(w.sends.length).toBe(0)

    // With a date ahead, the revision goes out.
    await expect(capsule(page).locator('.fhc-btn--primary')).toHaveText('Send the revision')
    await page.waitForTimeout(600)
    await capsule(page).locator('.fhc-btn--primary').click()
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(1)
  })

  test('a draft past its date says so plainly, and cannot be marked sent', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, {
      fh_quotes: [quote({ expires_at: iso(NOW - DAY) })], fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(chip(page)).toHaveText('Expired')
    // It never went out, so nothing says "again".
    await expect(next(page)).toContainText(/Expired .+\. Set a new date before it goes out\./)
    await expect(next(page)).not.toContainText('again')
    const share = page.getByRole('list', { name: 'Share or download' })
    const mark = share.getByRole('button', { name: /Mark as sent/ })
    await expect(mark).toBeDisabled()
    await expect(mark).toContainText(/Set a new date first/)
    // The row names the date as passed, not as one still ahead.
    const terms = page.getByRole('link', { name: /Scope and terms/ })
    await expect(terms).toContainText(/Expired [A-Z][a-z]{2} \d{1,2}/)
    await expect(terms).not.toContainText(/Expires /)
  })
})

/* ------------------------------------------------------------------ */

test.describe('flows-sales-16: a change after the send is said on the quote', () => {
  test('editing a line on a sent quote says so, and Send again leads until it is resent', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, {
      fh_quotes: [quote({ status: 'sent', sent_at: iso(NOW - HOUR), updated_at: iso(NOW - HOUR) })], fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(page.locator('.fhqt-page')).not.toContainText('Changed since it was sent')
    await expect(capsule(page).locator('.fhc-btn--primary')).toHaveCount(0)

    await lines(page).getByText('Pump truck').click()
    const form = page.getByRole('form', { name: 'Edit line' })
    await form.getByLabel('Rate').fill('1250')
    await form.getByRole('button', { name: 'Save changes' }).click()
    await expect(capsule(page).getByText('$3,450.00', { exact: true })).toBeVisible()

    await expect(next(page)).toContainText(/Changed since it was sent .+\. Dana has not been told\./)
    const gold = capsule(page).locator('.fhc-btn--primary')
    await expect(gold).toHaveText('Send again')
    await page.waitForTimeout(600)
    await gold.click()
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(1)

    // Resent: the note goes, and the quote waits again.
    await expect(page.locator('.fhqt-page')).not.toContainText('Changed since it was sent')
    await expect(capsule(page).locator('.fhc-btn--primary')).toHaveCount(0)
    await expect(next(page)).toContainText('Sent today to dana@whitfield.example. Waiting on Dana.')
  })
})

/* ------------------------------------------------------------------ */

test.describe('flows-sales-5 and first-impression-7: a client with no email is not a dead end', () => {
  const noEmail = () => ({ fh_quotes: [quote()], fh_clients: [client({ email: null })], fh_quote_items: ITEMS })

  test('the email is asked for on the quote, saved to the client and the quote sends', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, noEmail())
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()

    const email = next(page).getByLabel('Email for Dana')
    await expect(email).toBeVisible()
    await expect(email).toHaveAttribute('type', 'email')
    // New words say customer, as the owner chose on 2026-12-02.
    await expect(next(page).getByText('No email on file for Dana. This one is saved to the customer.')).toBeVisible()
    // The old dead end: a sentence with nothing to tap, and a button that only copied.
    await expect(page.getByRole('button', { name: 'Copy approval link' })).toHaveCount(0)
    const gold = capsule(page).locator('.fhc-btn--primary')
    await expect(gold).toHaveText('Send for approval')

    // Nothing typed: the field says what it needs, and nothing is sent.
    await gold.click()
    await expect(next(page).getByText('Enter an email like name@example.com.')).toBeVisible()
    expect(w.sends.length).toBe(0)

    await email.fill('Dana@Whitfield.example')
    await page.waitForTimeout(600)
    await gold.click()
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(1)
    expect(w.sends[0]).toMatchObject({ quote_id: 'q-1', recipient_email: 'dana@whitfield.example' })
    const saved = writesTo(w, 'fh_clients', 'PATCH')
    expect(saved.length).toBe(1)
    expect(saved[0].body).toMatchObject({ email: 'dana@whitfield.example' })
    expect(saved[0].url).toContain('id=eq.cl-dana')
    // The address is on the client now, so the field is gone.
    await expect(chip(page)).toHaveText('Sent')
    await expect(next(page).getByLabel('Email for Dana')).toHaveCount(0)
  })

  test('with a phone on file, Text the link opens Messages with the customer link', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, noEmail())
    await catchHandoffs(context)
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()

    const text = next(page).getByRole('link', { name: 'Text the link' })
    await expect(text).toBeVisible()
    const href = (await text.getAttribute('href')) || ''
    expect(href.startsWith('sms:6155550142?body=')).toBe(true)
    expect(href).toContain('/p/')
    const body = decodeURIComponent(href.split('?body=')[1])
    const token = /\/p\/([A-Za-z0-9]+)/.exec(body)?.[1]
    expect(token, body).toBeTruthy()
    expect((await text.boundingBox())!.height).toBeGreaterThanOrEqual(44)

    // The link is made the way Copy a share link makes it, when it is tapped.
    expect(writesTo(w, 'fh_public_links', 'POST').length).toBe(0)
    await text.click()
    await expect.poll(() => writesTo(w, 'fh_public_links', 'POST').length, { timeout: 30_000 }).toBe(1)
    expect(writesTo(w, 'fh_public_links', 'POST')[0].body).toMatchObject({ quote_id: 'q-1', kind: 'proposal', token })
    // Messages got Dana's number and the link that was just saved. Our servers send nothing.
    await expect.poll(() => handoffs(page)).toEqual([href])
    expect(w.sends.length).toBe(0)

    // The texted link must open a proposal Dana can approve, and a draft's
    // cannot be: the quote is marked sent before Messages opens, so nothing
    // waits on a tap the owner has to come back for.
    const marks = writesTo(w, 'fh_quotes', 'PATCH')
    expect(marks.length).toBe(1)
    expect(marks[0].body).toMatchObject({ status: 'sent' })
    await expect(chip(page)).toHaveText('Sent')
    // Said, with a way back while Messages may not have sent it (flows-sales-x1).
    await expect(next(page)).toContainText('Marked as sent when Messages opened.')
    await expect(page.getByRole('button', { name: 'Mark as sent' })).toHaveCount(0)
  })

  test('no phone on file: no Text the link', async ({ context, page }) => {
    await world(context, { fh_quotes: [quote()], fh_clients: [client({ email: null, phone: null })], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(next(page).getByLabel('Email for Dana')).toBeVisible()
    await expect(next(page).getByRole('link', { name: 'Text the link' })).toHaveCount(0)
  })

  test('New quote asks for the email and phone of a new name, and the quote sends without leaving it', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: [], fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/quotes/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const name = page.getByRole('combobox', { name: 'Customer' })
    await expect(name).toBeVisible({ timeout: 30_000 })
    // Nothing extra until a name is typed that is not a client yet.
    await expect(page.getByLabel('Email')).toHaveCount(0)
    // While an existing customer is listed under the name, nothing extra
    // either: the next tap is most likely that customer.
    await name.fill('Da')
    await expect(page.getByRole('option', { name: /Dana Whitfield/ })).toBeVisible()
    await page.waitForTimeout(600)
    await expect(page.getByLabel('Email')).toHaveCount(0)
    await expect(page.getByLabel('Phone')).toHaveCount(0)
    await name.fill('Marcus Oyelaran')
    await expect(page.getByLabel('Email')).toBeVisible()
    await expect(page.getByLabel('Phone')).toBeVisible()
    await page.getByLabel('Email').fill('marcus@oyelaran.example')
    await page.getByLabel('Title').fill('Garage slab')

    let taps = 0
    await page.getByRole('button', { name: 'Save quote' }).click(); taps += 1
    await expect(page).toHaveURL(/\/quotes\/[0-9a-f-]{36}/, { timeout: 30_000 })
    const made = writesTo(w, 'fh_clients', 'POST')
    expect(made.length).toBe(1)
    expect(made[0].body).toMatchObject({ name: 'Marcus Oyelaran', email: 'marcus@oyelaran.example' })

    const add = page.getByRole('form', { name: 'Add a line' })
    await add.getByLabel('Description').fill('Pour and finish'); taps += 1
    await add.getByLabel('Rate').fill('4200'); taps += 1
    await add.getByRole('button', { name: 'Add line', exact: true }).click(); taps += 1
    const gold = capsule(page).locator('.fhc-btn--primary')
    await expect(gold).toHaveText('Send for approval')
    await expect(next(page).getByLabel(/^Email for/)).toHaveCount(0)
    await expect(gold).toBeEnabled()
    await page.waitForTimeout(600)
    await gold.click(); taps += 1
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(1)
    expect(w.sends[0]).toMatchObject({ recipient_email: 'marcus@oyelaran.example' })
    // From the New quote form to the email: five taps, where it took nine.
    expect(taps).toBeLessThanOrEqual(5)
  })

  test('picking an existing client on New quote shows no extra fields', async ({ context, page }) => {
    await world(context, { fh_quotes: [], fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/quotes/new?client=cl-dana', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Dana Whitfield', { timeout: 30_000 })
    await expect(page.getByLabel('Email')).toHaveCount(0)
    await expect(page.getByLabel('Phone')).toHaveCount(0)
  })
})

/* ------------------------------------------------------------------ */

test.describe('flows-sales-19: the proposal preview ends with the quote\'s own next step', () => {
  test('a draft can be sent from the foot of the preview, once', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page, '/quotes/q-1/preview')
    await expect(page.getByRole('group', { name: 'Quote preview' }).getByText('Excavate and grade').first()).toBeVisible({ timeout: 30_000 })

    const gold = page.locator('.fhc-btn--primary')
    await expect(gold).toHaveCount(1)
    await expect(gold).toHaveText('Send for approval')
    // The same step as the quote, then Download, in that order.
    const download = page.getByRole('button', { name: 'Download the PDF' })
    expect((await gold.boundingBox())!.y).toBeLessThan((await download.boundingBox())!.y)

    await gold.click()
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(1)
    await expect(page.locator('.fhc-btn--primary')).toHaveCount(0)
    await expect(next(page)).toContainText('Sent today to dana@whitfield.example. Waiting on Dana.')
    await next(page).getByRole('button', { name: 'Send again' }).click()
    await page.waitForTimeout(800)
    expect(w.sends.length).toBe(1)
  })

  test('the preview of a sent quote offers no gold send', async ({ context, page }) => {
    await world(context, {
      fh_quotes: [quote({ status: 'sent', sent_at: iso(NOW - DAY), updated_at: iso(NOW - DAY) })], fh_clients: [client()], fh_quote_items: ITEMS
    })
    await openQuote(page, '/quotes/q-1/preview')
    await expect(page.getByRole('group', { name: 'Quote preview' }).getByText('Excavate and grade').first()).toBeVisible({ timeout: 30_000 })
    await expect(next(page)).toContainText('Sent yesterday. Waiting on Dana.')
    await expect(page.getByRole('button', { name: 'Send for approval' })).toHaveCount(0)
    await expect(page.locator('.fhc-btn--primary')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Download the PDF' })).toBeVisible()
  })
})

/* ------------------------------------------------------------------ */

const STANDARD = '50% deposit due upon approval · 40% due at material delivery or midpoint · 10% due upon substantial completion.'

test.describe('flows-sales-1 and first-impression-17: the owner sees the payment terms the customer reads', () => {
  const oneLine = () => ({
    fh_quotes: [quote({ amount: 11925 })], fh_clients: [client()],
    fh_quote_items: [item('qi1', 'Concrete driveway', { qty: 900, unit: 'sq ft', rate: 13.25, amount: 11925 })]
  })

  test('a quote with no terms shows the standard sentence the document prints, never Not added yet', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, oneLine())
    await openQuote(page)
    await expect(lines(page).getByText('Concrete driveway')).toBeVisible()
    await expect(capsule(page)).toContainText('Deposit $5,962.50 at approval')

    const row = page.getByRole('link', { name: /Scope and terms/ })
    await expect(row).not.toContainText('Not added yet')
    await expect(row).toContainText(STANDARD)

    // The same words on the document the customer reads.
    await page.getByRole('link', { name: /Preview as Dana/ }).click()
    const doc = page.getByRole('group', { name: 'Quote preview' })
    await expect(doc.getByText('Concrete driveway').first()).toBeVisible({ timeout: 30_000 })
    await expect(doc).toContainText(STANDARD)
  })

  test('Scope and terms opens with those terms in the field, to keep or change', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, oneLine())
    await openQuote(page, '/quotes/q-1/terms')
    const terms = page.getByLabel('Payment terms')
    await expect(terms).toHaveValue(STANDARD, { timeout: 30_000 })

    // Kept as they are: the quote still has no terms of its own, so the
    // document, the deposit and the draws read the standard schedule.
    await page.getByLabel('Scope of work').fill('Remove and replace the driveway.')
    await page.getByRole('button', { name: 'Save terms' }).click()
    await expect(page).toHaveURL(/\/quotes\/q-1$/)
    const first = writesTo(w, 'fh_quotes', 'PATCH')
    expect(first.length).toBe(1)
    expect(first[0].body).toEqual({ scope_text: 'Remove and replace the driveway.' })

    // Changed: the owner's words are saved and the quote follows them.
    await page.getByRole('link', { name: /Scope and terms/ }).click()
    await page.getByLabel('Payment terms').fill('30% deposit, balance due on completion.')
    await page.getByRole('button', { name: 'Save terms' }).click()
    await expect(page).toHaveURL(/\/quotes\/q-1$/)
    expect(writesTo(w, 'fh_quotes', 'PATCH')[1].body).toEqual({ terms_text: '30% deposit, balance due on completion.' })
    await expect(capsule(page)).toContainText('Deposit $3,577.50 at approval')
    const row = page.getByRole('link', { name: /Scope and terms/ })
    await expect(row).not.toContainText(STANDARD)
    await expect(row).toContainText('Payment terms')
  })
})

/* ------------------------------------------------------------------ */

test.describe('flows-sales-1: a company sets its payment terms and quote expiry once', () => {
  test('Settings keeps default payment terms and how long a quote stays open', async ({ context, page }) => {
    await world(context, { fh_quotes: [], fh_clients: [client()], fh_quote_items: [] })
    const saves: Row[] = []
    await context.route((url) => url.pathname.endsWith('/rest/v1/profiles'), (route) => {
      const method = route.request().method()
      if (method === 'POST' || method === 'PATCH') saves.push(route.request().postDataJSON())
      return route.fallback()
    })
    await page.goto('/settings?section=documents', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const terms = page.getByLabel('Default payment terms')
    await expect(terms).toBeVisible({ timeout: 30_000 })
    const days = page.getByLabel('Quotes expire after (days)')
    await expect(days).toBeVisible()
    // They reach the quotes of whoever sets them, and the hints say so
    // rather than promise every quote in the company.
    await expect(page.getByText(/^Your new quotes start with these/)).toBeVisible()
    await expect(page.getByText(/^Your new quotes get an expiry date/)).toBeVisible()
    await expect(page.getByText(/^Every new quote/)).toHaveCount(0)
    await terms.fill('30% deposit, balance due on completion.')
    await days.fill('30')
    await page.getByRole('button', { name: /^Save/ }).first().click()
    const withPreferences = () => saves.filter((body) => body && body.preferences)
    await expect.poll(() => withPreferences().length, { timeout: 30_000 }).toBeGreaterThan(0)
    expect(withPreferences().at(-1)?.preferences).toMatchObject({
      // What was there stays.
      quote_follow_up: { enabled: true, days: 3 },
      quote_defaults: { payment_terms: '30% deposit, balance due on completion.', expires_days: 30 }
    })
  })

  test('a new quote starts with the company defaults already in it', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, {
      fh_quotes: [], fh_clients: [client()], fh_quote_items: [],
      profiles: [{
        user_id: 'qa-user-1', full_name: 'Jesse Parker', company_name: 'Parker Construction Company', onboarded_at: iso(NOW - 90 * DAY),
        logo_url: null, services: ['Concrete'], company_email: 'office@parker.example', brand_accent_hex: null,
        preferences: { quote_follow_up: { enabled: true, days: 3 }, quote_defaults: { payment_terms: '30% deposit, balance due on completion.', expires_days: 30 } }
      }]
    })
    await page.goto('/quotes/new?client=cl-dana', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Dana Whitfield', { timeout: 30_000 })
    await page.getByLabel('Title').fill('Patio')
    await page.getByRole('button', { name: 'Save quote' }).click()
    await expect(page).toHaveURL(/\/quotes\/[0-9a-f-]{36}/, { timeout: 30_000 })
    const made = writesTo(w, 'fh_quotes', 'POST')
    expect(made.length).toBe(1)
    expect(made[0].body.terms_text).toBe('30% deposit, balance due on completion.')
    const expires = Date.parse(made[0].body.expires_at)
    expect(Math.abs(expires - (Date.now() + 30 * DAY))).toBeLessThan(2 * DAY)
    // On the quote from the first second.
    const row = page.getByRole('link', { name: /Scope and terms/ })
    await expect(row).toContainText('Payment terms')
    await expect(row).toContainText(/Expires /)
  })
})

/* ------------------------------------------------------------------ */

test.describe('flows-sales-15: Quote this does not stop at a form that is already filled', () => {
  const lead = (over: Row = {}): Row => ({
    id: 'l-1', user_id: 'qa-user-1', client_id: 'cl-dana', origin_contact_id: null, status: 'open', title: 'Driveway replacement',
    job_type: 'Concrete', source: 'Referral', referred_by: null, notes: null, last_contact: null, quote_id: null, follow_up_on: null,
    created_at: iso(NOW - 2 * DAY), updated_at: iso(NOW - DAY), ...over
  })

  test('a lead with a client and a title lands on the new quote with its first line open', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_leads: [lead()], fh_quotes: [], fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/leads/l-1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('link', { name: 'Quote this' }).click()

    await expect(page).toHaveURL(/\/quotes\/[0-9a-f-]{36}$/, { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Driveway replacement' })).toBeVisible()
    await expect(page.getByRole('form', { name: 'Add a line' })).toBeVisible()
    await page.waitForTimeout(500)
    const made = writesTo(w, 'fh_quotes', 'POST')
    expect(made.length).toBe(1)
    expect(made[0].body).toMatchObject({ client_id: 'cl-dana', lead_id: 'l-1', title: 'Driveway replacement', job_type: 'Concrete', status: 'draft' })
    // The lead points at its quote.
    expect(writesTo(w, 'fh_leads', 'PATCH').at(-1)?.body).toMatchObject({ status: 'quoted', quote_id: made[0].body.id })
    // Back goes to the lead, not to a form.
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/leads\/l-1$/)
  })

  test('a lead with nothing written down still asks for the title', async ({ context, page }) => {
    const w = await world(context, { fh_leads: [lead({ title: null })], fh_quotes: [], fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/leads/l-1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('link', { name: 'Quote this' }).click()
    await expect(page).toHaveURL(/\/quotes\/new\?lead=l-1/)
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Dana Whitfield', { timeout: 30_000 })
    await expect(page.getByLabel('Title')).toHaveValue('')
    await expect(page.getByRole('button', { name: 'Save quote' })).toBeVisible()
    await page.waitForTimeout(800)
    expect(writesTo(w, 'fh_quotes', 'POST').length).toBe(0)
  })
})

/* ------------------------------------------------------------------ */
/* Part 2: lines, the list and reuse.                                  */
/* ------------------------------------------------------------------ */

const dockTop = (page: Page) => page.getByRole('navigation', { name: 'Primary' }).evaluate((el) => el.getBoundingClientRect().top)
const addForm = (page: Page) => page.getByRole('form', { name: 'Add a line' })

test.describe('flows-sales-6: a line is description, quantity, unit and rate, then Add', () => {
  test('Add and start another is on the first screen, above the optional blocks', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await page.getByRole('button', { name: 'Add a line', exact: true }).click()
    const form = addForm(page)
    await expect(form.getByLabel('Description')).toBeFocused()
    await page.waitForTimeout(400)

    // Both Add buttons sit above the dock with nothing scrolled by hand.
    const bottom = await dockTop(page)
    for (const name of ['Add and start another', 'Add line']) {
      const box = (await form.getByRole('button', { name, exact: true }).boundingBox())!
      expect(box.y, `${name} below the header`).toBeGreaterThan(56)
      expect(box.y + box.height, `${name} above the dock`).toBeLessThanOrEqual(bottom)
    }
    // Where it counts, Section and Notes wait behind one row that opens in place.
    await expect(form.getByRole('radiogroup')).toHaveCount(0)
    await expect(form.getByLabel('Section')).toHaveCount(0)
    await expect(form.getByLabel('Notes')).toHaveCount(0)
    const more = form.getByRole('button', { name: /Where it counts, section and notes/ })
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    // The needed fields come first, then the two Add buttons, then the rest
    // (the saved lines offered under Description aside).
    const order = await form.evaluate((el) => [...el.querySelectorAll('input, button:not(.fhqt-suggest__item)')].map((n) => (n as HTMLInputElement).labels?.[0]?.textContent || n.textContent?.trim() || ''))
    expect(order.slice(0, 7)).toEqual(['Description', 'Quantity', 'Unit', 'Rate', 'Amount', 'Add and start another', 'Add line'])
    await more.click()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await expect(form.getByRole('radio', { name: 'Optional' })).toBeVisible()
    await expect(form.getByLabel('Section')).toBeVisible()
    await expect(form.getByLabel('Notes')).toBeVisible()
  })

  test('Add and start another keeps the unit, as it keeps the section', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await page.getByRole('button', { name: 'Add a line', exact: true }).click()
    const form = addForm(page)
    await form.getByLabel('Description').fill('Remove old driveway')
    await form.getByLabel('Quantity').fill('900')
    await form.getByLabel('Unit').fill('sq ft')
    await form.getByLabel('Rate').fill('2.5')
    await form.getByRole('button', { name: 'Add and start another', exact: true }).click()
    await expect.poll(() => writesTo(w, 'fh_quote_items', 'POST').length).toBe(1)
    await expect(form.getByLabel('Description')).toHaveValue('')
    await expect(form.getByLabel('Description')).toBeFocused()
    await expect(form.getByLabel('Unit')).toHaveValue('sq ft')
    // The row says what the next line carries.
    await expect(form.getByRole('button', { name: /Where it counts, section and notes/ })).toContainText('In the total')
  })

  test('picking a saved line moves on to Quantity, ready to type over', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await page.getByRole('button', { name: 'Add a line', exact: true }).click()
    const form = addForm(page)
    await form.getByLabel('Description').pressSequentially('Exc')
    await page.getByRole('list', { name: /Suggestions/ }).getByRole('button', { name: /Excavate and grade/ }).click()
    const qty = form.getByLabel('Quantity')
    await expect(qty).toBeFocused()
    await page.keyboard.type('900')
    await expect(qty).toHaveValue('900')
    await expect(form.getByLabel('Unit')).toHaveValue('sq ft')
    // A money field at rest reads as money (forms-6).
    await expect(form.getByLabel('Amount')).toHaveValue('1,800.00')
  })
})

test.describe('forms-3: typing in a number that starts filled replaces it', () => {
  test('Quantity 12 at Rate 850 reads 12, 850 and 10200', async ({ context, page }) => {
    await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await page.getByRole('button', { name: 'Add a line', exact: true }).click()
    const form = addForm(page)
    await form.getByLabel('Description').fill('Cabinet allowance')
    const qty = form.getByLabel('Quantity')
    const rate = form.getByLabel('Rate')
    await expect(qty).toHaveValue('1')
    // A money field at rest reads as money (forms-6), and as the plain
    // figure while it is typed in.
    await expect(rate).toHaveValue('0.00')
    // A tap lands the caret in the middle of the field, as a finger does.
    await qty.click()
    await page.keyboard.type('12')
    await expect(qty).toHaveValue('12')
    await rate.click()
    await page.keyboard.type('850')
    await expect(rate).toHaveValue('850')
    await expect(form.getByLabel('Amount')).toHaveValue('10,200.00')
    // Tab in selects as well.
    await form.getByLabel('Amount').focus()
    await page.keyboard.press('Shift+Tab')
    await expect(rate).toBeFocused()
    await page.keyboard.type('900')
    await expect(rate).toHaveValue('900')
  })
})

test.describe('flows-sales-9: Return never adds a half filled line', () => {
  test('Return moves on through the fields, and only the last one adds the line', async ({ context, page }) => {
    const w = await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await page.getByRole('button', { name: 'Add a line', exact: true }).click()
    const form = addForm(page)
    const desc = form.getByLabel('Description')
    await desc.fill('Rebar')
    await expect(desc).toHaveAttribute('enterkeyhint', 'next')
    await desc.press('Enter')
    await expect(form.getByLabel('Quantity')).toBeFocused()
    await page.waitForTimeout(600)
    expect(writesTo(w, 'fh_quote_items', 'POST').length).toBe(0)
    await expect(form).toBeVisible()
    await expect(lines(page).locator('li')).toHaveCount(3)

    await page.keyboard.type('40')
    await page.keyboard.press('Enter')
    await expect(form.getByLabel('Unit')).toBeFocused()
    await page.keyboard.type('bar')
    await page.keyboard.press('Enter')
    await expect(form.getByLabel('Rate')).toBeFocused()
    await page.keyboard.type('12')
    await page.keyboard.press('Enter')
    const amount = form.getByLabel('Amount')
    await expect(amount).toBeFocused()
    await expect(amount).toHaveValue('480')
    await expect(amount).toHaveAttribute('enterkeyhint', 'done')
    expect(writesTo(w, 'fh_quote_items', 'POST').length).toBe(0)
    // The last field adds it.
    await page.keyboard.press('Enter')
    await expect.poll(() => writesTo(w, 'fh_quote_items', 'POST').length).toBe(1)
    expect(writesTo(w, 'fh_quote_items', 'POST')[0].body).toMatchObject({ description: 'Rebar', qty: 40, unit: 'bar', rate: 12, amount: 480 })
  })
})

test.describe('a11y-4: the line editor gives focus back to what opened it', () => {
  test('Escape on a quote with no lines lands on Add a line', async ({ context, page }) => {
    await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: [] })
    await openQuote(page)
    const add = page.getByRole('button', { name: 'Add a line', exact: true })
    await add.focus()
    await page.keyboard.press('Enter')
    await expect(addForm(page).getByLabel('Description')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(addForm(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add a line', exact: true })).toBeFocused()
  })

  test('Escape and Save changes on a line land back on that line', async ({ context, page }) => {
    await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    const row = () => lines(page).getByRole('button', { name: /Pump truck/ })
    await row().focus()
    await page.keyboard.press('Enter')
    const editor = page.getByRole('form', { name: 'Edit line' })
    await expect(editor.getByLabel('Description')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect(row()).toBeFocused()

    await row().focus()
    await page.keyboard.press('Enter')
    await editor.getByLabel('Description').fill('Pump truck, half day')
    await editor.getByRole('button', { name: 'Save changes' }).click()
    await expect(editor).toHaveCount(0)
    await expect(lines(page).getByRole('button', { name: /Pump truck, half day/ })).toBeFocused()
  })

  test('Add line lands on Add a line, ready for the next', async ({ context, page }) => {
    await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await page.getByRole('button', { name: 'Add a line', exact: true }).click()
    const form = addForm(page)
    await form.getByLabel('Description').fill('Haul off')
    await form.getByLabel('Rate').fill('300')
    await form.getByRole('button', { name: 'Add line', exact: true }).click()
    await expect(form).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add a line', exact: true })).toBeFocused()
  })
})

test.describe('craft-phone-17: a quote row leads with the customer, as Jobs does', () => {
  test('the same quote reads customer first on Quotes and on Jobs', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [quote({ status: 'sent', sent_at: iso(NOW - 2 * DAY) })], fh_clients: [client()], fh_quote_items: ITEMS })
    await page.goto('/quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const row = page.getByRole('list', { name: 'Quotes', exact: true }).getByRole('listitem').first()
    await expect(row.locator('.fhc-row__title')).toHaveText('Dana Whitfield', { timeout: 30_000 })
    await expect(row.locator('.fhc-row__sub')).toContainText('Driveway replacement')

    await page.goto('/jobs?stage=quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const job = page.getByRole('link', { name: /Driveway replacement/ }).first()
    await expect(job).toBeVisible({ timeout: 30_000 })
    expect((await job.innerText()).trim().split('\n')[0]).toBe('Dana Whitfield')
  })
})

test.describe('flows-sales-13: the Quotes list says who has waited longest', () => {
  const waiting = () => [
    quote({ id: 'q-a', title: 'Sent yesterday', amount: 4200, status: 'sent', sent_at: iso(NOW - DAY), updated_at: iso(NOW - DAY) }),
    quote({ id: 'q-b', title: 'Sent nine days ago', amount: 18400, status: 'sent', sent_at: iso(NOW - 9 * DAY), updated_at: iso(NOW - 9 * DAY) }),
    quote({ id: 'q-c', title: 'Sent twenty days ago', amount: 46200, status: 'viewed', sent_at: iso(NOW - 20 * DAY), updated_at: iso(NOW - 18 * DAY) }),
    quote({ id: 'q-d', title: 'Runs out tomorrow', amount: 7300, status: 'sent', sent_at: iso(NOW - 6 * DAY), expires_at: iso(NOW + DAY), updated_at: iso(NOW - 6 * DAY) }),
    quote({ id: 'q-e', title: 'Draft with lines', amount: 3150, status: 'draft', updated_at: iso(NOW - 2 * DAY) }),
    quote({ id: 'q-f', title: 'Approved with no job', amount: 9900, status: 'approved', sent_at: iso(NOW - 4 * DAY), updated_at: iso(NOW - HOUR) }),
    quote({ id: 'q-g', title: 'Fresh draft', amount: 3150, status: 'draft', updated_at: iso(NOW - HOUR) })
  ]
  const rows = (page: Page) => page.getByRole('list', { name: 'Quotes', exact: true }).getByRole('listitem')
  const filter = (page: Page, name: RegExp) => page.getByRole('group', { name: 'Filter quotes' }).getByRole('button', { name })

  test('Awaiting reply puts the soonest expiry first, then the longest wait, and says how long', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: waiting(), fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(rows(page)).toHaveCount(7, { timeout: 30_000 })
    await filter(page, /^Awaiting reply/).click()
    await expect(rows(page)).toHaveCount(4)
    const subs = await rows(page).locator('.fhc-row__sub').allInnerTexts()
    expect(subs.map((t) => t.split('\n')[0])).toEqual(['Runs out tomorrow', 'Sent twenty days ago', 'Sent nine days ago', 'Sent yesterday'])
    await expect(rows(page).nth(0)).toContainText('Sent 6 days ago · Expires tomorrow')
    await expect(rows(page).nth(1)).toContainText('Sent 20 days ago')
    await expect(rows(page).nth(2)).toContainText('Sent 9 days ago')
    await expect(rows(page).nth(3)).toContainText('Sent yesterday')
    // Expiring within three days reads in the danger tone.
    await expect(rows(page).nth(0).locator('.fhqt-wait')).toHaveClass(/is-soon/)
    await expect(rows(page).nth(1).locator('.fhqt-wait')).not.toHaveClass(/is-soon/)
  })

  test('All leads with what needs the owner, and Needs attention counts it', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: waiting(), fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(rows(page)).toHaveCount(7, { timeout: 30_000 })
    const subs = (await rows(page).locator('.fhc-row__sub').allInnerTexts()).map((t) => t.split('\n')[0])
    expect(subs).toEqual(['Runs out tomorrow', 'Approved with no job', 'Sent twenty days ago', 'Sent nine days ago', 'Sent yesterday', 'Fresh draft', 'Draft with lines'])
    await expect(rows(page).nth(1)).toContainText('Approved, no job yet')
    await expect(filter(page, /^Needs attention/)).toContainText('2')
    await filter(page, /^Needs attention/).click()
    await expect(rows(page)).toHaveCount(2)
  })

  test('the expiry warning reads in Day and in Night', async ({ context, page }, info) => {
    await phone(page, info)
    for (const mode of ['day', 'night'] as const) {
      await context.clearCookies()
      await page.goto('about:blank')
      await world(context, { fh_quotes: waiting(), fh_clients: [client()], fh_quote_items: [] }, mode)
      await page.goto('/quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await page.evaluate((m) => { localStorage.setItem('fh:theme-mode', m) }, mode)
      await page.reload({ waitUntil: 'domcontentloaded' })
      const soon = rows(page).locator('.fhqt-wait.is-soon').first()
      await expect(soon).toBeVisible({ timeout: 30_000 })
      expect(await contrastOf(soon), `${mode} contrast`).toBeGreaterThanOrEqual(4.5)
      expect(await contrastOf(rows(page).locator('.fhqt-wait:not(.is-soon)').first()), `${mode} contrast`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

test.describe('flows-sales-14: Duplicate makes a new draft from a quote', () => {
  test('one tap copies the customer, lines and terms into a new draft and opens it', async ({ context, page }, info) => {
    await phone(page, info)
    const source = quote({
      status: 'sent', sent_at: iso(NOW - 9 * DAY), expires_at: iso(NOW - DAY), job_type: 'Concrete',
      scope_text: 'Tear out and repour the driveway.', exclusions_text: 'Permits.', terms_text: '30% deposit, balance at completion.'
    })
    const four = [
      ...ITEMS,
      item('qi3', 'Saw cut control joints', { qty: 1, unit: 'ea', rate: 450, amount: 450, sort_order: 2, section: 'Labor', notes: 'Every 10 ft' }),
      item('qi4', 'Sealer', { qty: 1100, unit: 'sq ft', rate: 0.5, amount: 550, sort_order: 3, is_optional: true })
    ]
    const w = await world(context, { fh_quotes: [source], fh_clients: [client()], fh_quote_items: four })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    const duplicate = page.getByRole('button', { name: /Duplicate this quote/ })
    await expect(duplicate).toContainText('A new draft for Dana with these lines and terms.')
    await duplicate.click()

    await expect(page).toHaveURL(/\/quotes\/(?!q-1)[0-9a-f-]{36}$/, { timeout: 30_000 })
    const id = page.url().split('/').pop()!
    await expect(chip(page)).toHaveText('Draft')
    await expect(page.getByRole('heading', { level: 1, name: 'Driveway replacement' })).toBeVisible()
    await expect(lines(page).getByText('Saw cut control joints')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Optional for Dana' })).toBeVisible()

    const copy = w.T.fh_quotes.find((q) => q.id === id)!
    expect(copy).toMatchObject({
      status: 'draft', client_id: 'cl-dana', title: 'Driveway replacement', job_type: 'Concrete', sent_at: null,
      scope_text: 'Tear out and repour the driveway.', exclusions_text: 'Permits.', terms_text: '30% deposit, balance at completion.'
    })
    // The copy never takes the old date, which has passed.
    expect(copy.expires_at ?? null).toBeNull()
    const copied = w.T.fh_quote_items.filter((i) => i.quote_id === id).sort((a, b) => a.sort_order - b.sort_order)
    expect(copied.map((i) => [i.description, i.qty, i.unit, i.rate, i.amount, i.section, i.notes, i.is_optional])).toEqual(
      four.map((i) => [i.description, i.qty, i.unit, i.rate, i.amount, i.section, i.notes, i.is_optional]))
    // The quote it came from is as it was.
    expect(w.T.fh_quotes.find((q) => q.id === 'q-1')).toMatchObject({ status: 'sent' })
    expect(w.T.fh_quote_items.filter((i) => i.quote_id === 'q-1')).toHaveLength(4)
    expect(w.sends).toHaveLength(0)
  })
})

test.describe('flows-sales-17: a draft made for the wrong customer is moved, not rebuilt', () => {
  const rosa = () => client({ id: 'cl-rosa', name: 'Rosa Delgado', email: 'rosa@delgado.example', phone: '(615) 555-0177', address: '4 Mill Rd' })

  test('Change customer on a draft keeps the lines and moves the quote', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: [quote()], fh_clients: [client(), rosa()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    const change = page.getByRole('button', { name: /Change customer/ })
    await expect(change).toContainText('This draft is for Dana Whitfield. The lines stay.')
    await change.click()
    const form = page.getByRole('form', { name: 'Change customer' })
    const field = form.getByRole('combobox', { name: 'Customer' })
    await expect(field).toBeFocused()
    await field.fill('Rosa')
    await form.getByRole('option', { name: /Rosa Delgado/ }).click()
    await form.getByRole('button', { name: 'Save customer' }).click()

    await expect(form).toHaveCount(0)
    await expect(page.locator('.fhqt-client__link')).toHaveText('Rosa Delgado', { timeout: 30_000 })
    expect(writesTo(w, 'fh_quotes', 'PATCH').at(-1)?.body).toEqual({ client_id: 'cl-rosa' })
    expect(w.T.fh_quote_items.filter((i) => i.quote_id === 'q-1')).toHaveLength(2)
    expect(writesTo(w, 'fh_quote_items', 'DELETE')).toHaveLength(0)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    // The next send goes to the new customer.
    await expect(page.getByRole('button', { name: /Change customer/ })).toContainText('Rosa Delgado')
    await expect(page.getByRole('button', { name: /Change customer/ })).toBeFocused()
  })

  test('a quote that has gone out keeps its customer', async ({ context, page }) => {
    await world(context, { fh_quotes: [quote({ status: 'sent', sent_at: iso(NOW - DAY) })], fh_clients: [client(), rosa()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(page.getByRole('button', { name: /Change customer/ })).toHaveCount(0)
  })

  // The customer link reads the quote's customer as it is now, so a link
  // already handed to Dana would show Rosa's name, address, phone and email.
  test('a draft whose link has gone out keeps its customer', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: [quote()], fh_clients: [client(), rosa()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    const change = page.getByRole('button', { name: /Change customer/ })
    await expect(change).toBeEnabled()

    await page.getByRole('list', { name: 'Share or download' }).getByRole('button', { name: /Copy a share link/ }).click()
    await expect.poll(() => writesTo(w, 'fh_public_links', 'POST').length, { timeout: 30_000 }).toBe(1)
    await expect(change).toBeDisabled()
    await expect(change).toContainText('A link has gone out for this draft. Duplicate it for the right customer.')
    expect(writesTo(w, 'fh_quotes', 'PATCH')).toHaveLength(0)
  })

  test('a draft opened with a live link never offers to move', async ({ context, page }) => {
    const link = { id: 'pl-1', user_id: 'qa-user-1', quote_id: 'q-1', contact_id: null, client_id: null, kind: 'proposal', token: 'tok123', revoked_at: null, expires_at: null, created_at: iso(NOW - HOUR) }
    await world(context, { fh_quotes: [quote()], fh_clients: [client(), rosa()], fh_quote_items: ITEMS, fh_public_links: [link] })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    const change = page.getByRole('button', { name: /Change customer/ })
    await expect(change).toBeDisabled()
    await expect(change).toContainText('A link has gone out for this draft.')
  })
})

test.describe('states-15: nothing on the quote moves under the finger once it has painted', () => {
  const eight = () => Array.from({ length: 8 }, (_, i) => item(`qi${i + 1}`, `Line ${i + 1}`, { qty: i + 1, unit: 'ea', rate: 100, amount: (i + 1) * 100, sort_order: i }))

  // Every read answers 1.5 s late, as on a slow connection, and every layout
  // shift the person did not cause is added up.
  async function slowWorld(context: BrowserContext) {
    await world(context, { fh_quotes: [quote({ amount: 3600 })], fh_clients: [client()], fh_quote_items: eight() })
    await context.route((url) => url.pathname.startsWith('/rest/v1/'), async (route) => {
      if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, 1500))
      return route.fallback()
    })
    await context.addInitScript(() => {
      const w = window as unknown as { __shift: number }
      w.__shift = 0
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) {
          if (!entry.hadRecentInput) w.__shift += entry.value
        }
      }).observe({ type: 'layout-shift', buffered: true })
    })
  }
  const resetShift = (page: Page) => page.evaluate(() => { (window as unknown as { __shift: number }).__shift = 0 })
  const shiftSoFar = (page: Page) => page.evaluate(() => (window as unknown as { __shift: number }).__shift)

  test('a quote opened from the Quotes list, twice, shifts less than 0.1 each time', async ({ context, page }, info) => {
    await phone(page, info)
    await slowWorld(context)
    await page.goto('/quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const row = page.getByRole('list', { name: 'Quotes', exact: true }).getByRole('link', { name: /Driveway replacement/ })
    for (const visit of ['first', 'second']) {
      await expect(row).toBeVisible({ timeout: 30_000 })
      // A person reads the list for a moment before choosing.
      await page.waitForLoadState('networkidle')
      await resetShift(page)
      await row.click()
      await expect(lines(page).getByText('Line 8')).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(2500)
      expect(await shiftSoFar(page), `${visit} open`).toBeLessThan(0.1)
      await page.getByRole('button', { name: 'Back' }).click()
    }
  })

  test('a quote opened by its address shows its lines from last time while it reads them again', async ({ context, page }, info) => {
    await phone(page, info)
    await slowWorld(context)
    await page.goto('/quotes/q-1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(lines(page).getByText('Line 8')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(500)
    // Away and back, as from Today: the lines are there from the first paint.
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Quotes' })).toBeVisible({ timeout: 30_000 })
    await resetShift(page)
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/quotes/q-1' } })))
    await expect(lines(page).getByText('Line 8')).toBeVisible({ timeout: 1000 })
    await expect(page.getByText('Loading the quote lines')).toHaveCount(0)
    await page.waitForTimeout(2500)
    expect(await shiftSoFar(page)).toBeLessThan(0.1)
  })

  test('going from one quote to another never shows the last one\'s lines', async ({ context, page }) => {
    const other = Array.from({ length: 3 }, (_, i) => item(`qo${i + 1}`, `Other ${i + 1}`, { quote_id: 'q-2', rate: 50, amount: 50, sort_order: i }))
    await world(context, {
      fh_quotes: [quote({ amount: 3600 }), quote({ id: 'q-2', title: 'Patio pour', amount: 150 })],
      fh_clients: [client()], fh_quote_items: [...eight(), ...other]
    })
    // The list's read ahead fails, and the second quote's lines answer late.
    await context.route((url) => url.pathname.endsWith('/rest/v1/fh_quote_items'), async (route) => {
      const url = route.request().url()
      if (route.request().method() === 'GET' && /quote_id=in\./.test(url)) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"busy"}' })
      if (route.request().method() === 'GET' && /quote_id=eq\.q-2/.test(url)) await new Promise((resolve) => setTimeout(resolve, 1500))
      return route.fallback()
    })
    // The first quote has been open before, so its lines are kept.
    await page.goto('/quotes/q-1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(lines(page).getByText('Line 8')).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByRole('list', { name: 'Quotes', exact: true }).getByRole('link', { name: /Driveway replacement/ }).click()
    await expect(lines(page).getByText('Line 8')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(500)
    // Straight on to the second, which has never been open here.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/quotes/q-2' } })))
    await expect(page.getByRole('heading', { level: 1, name: 'Patio pour' })).toBeVisible({ timeout: 30_000 })
    // Looked at again and again while the second quote's lines are out.
    const seen: number[] = []
    for (let i = 0; i < 6; i++) {
      seen.push(await page.getByText('Line 8').count())
      await page.waitForTimeout(150)
    }
    expect(seen).toEqual([0, 0, 0, 0, 0, 0])
    await expect(lines(page).getByText('Other 3')).toBeVisible({ timeout: 30_000 })
  })
})

const TEMPLATE = {
  id: 'tpl-1', user_id: 'qa-user-1', name: 'Driveway replacement', description: 'Tear out and repour a residential driveway',
  job_type: 'concrete', total_low: 8100, total_high: 8100, created_at: iso(NOW - 30 * DAY), updated_at: '2026-11-30T15:00:00.000Z',
  line_items: [
    { name: 'Remove and haul off old driveway', qty: 600, unit: 'sq ft', rate_low: 2.5, rate_high: 2.5 },
    { name: '4 in concrete, broom finish', qty: 600, unit: 'sq ft', rate_low: 8.5, rate_high: 8.5 }
  ]
}

async function loadTemplate(page: Page) {
  await page.goto('/bid?view=templates', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.locator('main').getByRole('button', { name: 'Load' }).click()
  const card = page.locator('.fh-bid-workspace__result')
  await expect(card.getByRole('button', { name: /Push to quote/ })).toBeVisible({ timeout: 30_000 })
  return card
}

test.describe('flows-sales-m4: the Estimates result card holds all of its controls on a phone', () => {
  test('its line rows never run into each other, down to 320 wide', async ({ context, page }, info) => {
    test.skip(!isPhone(info), 'Phone layout')
    await world(context, { fh_quotes: [], fh_clients: [client()], fh_quote_items: [], fh_estimate_templates: [TEMPLATE] })
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 })
      const card = await loadTemplate(page)
      await page.waitForTimeout(1200)
      const rows = card.locator('.fh-bid-line')
      await expect(rows).toHaveCount(2)
      const clashes = await rows.evaluateAll((list) => list.flatMap((row) => {
        const parts = ['.fh-bid-line__name', '.fh-bid-line__qty', '.fh-bid-line__range'].map((s) => row.querySelector(s)!.getBoundingClientRect())
        const box = row.getBoundingClientRect()
        const out: string[] = []
        for (let i = 0; i < parts.length; i += 1) {
          if (parts[i].right > box.right + 0.5) out.push(`${i} past the row`)
          for (let j = i + 1; j < parts.length; j += 1) {
            const a = parts[i]
            const b = parts[j]
            if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) out.push(`${i} over ${j}`)
          }
        }
        return out
      }))
      expect(clashes, `${width} wide`).toEqual([])
      // The description reads in lines of words, not a word a line.
      const name = rows.first().locator('.fh-bid-line__name')
      expect((await name.boundingBox())!.width, `${width} wide`).toBeGreaterThan(150)
    }
  })

  test('nothing in the card is wider than the card, and typing a customer does not slide it', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [], fh_clients: [client()], fh_quote_items: [], fh_estimate_templates: [TEMPLATE] })
    await page.goto('/bid?view=templates', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.locator('main').getByRole('button', { name: 'Load' }).click()
    const card = page.locator('.fh-bid-workspace__result')
    const push = card.getByRole('button', { name: /Push to quote/ })
    await expect(push).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1500)
    const overflow = () => card.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const out = [...el.querySelectorAll('button, input, a')].filter((n) => {
        const r = n.getBoundingClientRect()
        return r.width > 0 && (r.right > box.right + 0.5 || r.left < box.left - 0.5)
      }).map((n) => (n as HTMLInputElement).placeholder || n.textContent?.trim())
      return { out, scrollLeft: el.scrollLeft, wide: el.scrollWidth > el.clientWidth + 1 }
    })
    expect(await overflow()).toEqual({ out: [], scrollLeft: 0, wide: false })
    // Every control in the card's head is a full size target.
    for (const control of [card.getByRole('button', { name: /Save template/ }), card.getByRole('button', { name: /^Copy/ }), card.getByRole('combobox', { name: 'Customer for the quote' }), push]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    const field = card.getByRole('combobox', { name: 'Customer for the quote' })
    await field.tap()
    await field.pressSequentially('Dana', { delay: 40 })
    await page.waitForTimeout(400)
    expect(await overflow()).toEqual({ out: [], scrollLeft: 0, wide: false })
    await expect(card.getByText(/^\$[\d,]+$/).first()).toBeVisible()
  })
})

test.describe('nav-copy-m6: the quote library writes dates the way the rest of the app does', () => {
  test('All quotes reads Updated Nov 30, never a numeric date', async ({ context, page }) => {
    await world(context, { fh_quotes: [quote({ updated_at: '2026-11-30T15:00:00.000Z' })], fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/bid?view=quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const rows = page.getByRole('list', { name: 'All quotes' })
    await expect(rows.getByText(/Updated Nov 30$/)).toBeVisible({ timeout: 30_000 })
    expect(await page.locator('main').innerText()).not.toMatch(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/)
  })

  test('Templates reads Updated Nov 30 too', async ({ context, page }) => {
    await world(context, { fh_quotes: [], fh_clients: [client()], fh_quote_items: [], fh_estimate_templates: [TEMPLATE] })
    await page.goto('/bid?view=templates', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const main = page.locator('main')
    await expect(main.getByText(/Updated Nov 30\b/)).toBeVisible({ timeout: 30_000 })
    expect(await main.innerText()).not.toMatch(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/)
  })
})

test.describe('flows-sales-1: Push to quote on Estimates starts with the company defaults', () => {
  test('the new quote carries the default payment terms and expiry', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, {
      fh_quotes: [], fh_clients: [client()], fh_quote_items: [], fh_estimate_templates: [TEMPLATE],
      profiles: [{
        user_id: 'qa-user-1', full_name: 'Jesse Parker', company_name: 'Parker Construction Company', onboarded_at: iso(NOW - 90 * DAY),
        logo_url: null, services: ['Concrete'], company_email: 'office@parker.example', brand_accent_hex: null,
        preferences: { quote_follow_up: { enabled: true, days: 3 }, quote_defaults: { payment_terms: '30% deposit, balance due on completion.', expires_days: 30 } }
      }]
    })
    const card = await loadTemplate(page)
    await card.getByRole('combobox', { name: 'Customer for the quote' }).fill('Dana Whitfield')
    await card.getByRole('button', { name: /Push to quote/ }).click()
    await expect(page).toHaveURL(/\/quotes\/[^/]+$/, { timeout: 30_000 })
    const made = writesTo(w, 'fh_quotes', 'POST')
    expect(made.length).toBe(1)
    expect(made[0].body.terms_text).toBe('30% deposit, balance due on completion.')
    expect(Math.abs(Date.parse(made[0].body.expires_at) - (Date.now() + 30 * DAY))).toBeLessThan(2 * DAY)
  })
})

// One client, one contract and one payment in a single browser session.
// Only the customer's approval, mail delivery and database triggers are simulated.
test('a lead becomes a quoted job and a paid invoice without losing the customer or amount', async ({ context, page }) => {
  test.setTimeout(100_000)
  page.setDefaultTimeout(14000)
  await page.setViewportSize({ width: 393, height: 852 })
  const w = await world(context, {
    fh_leads: [{ id: 'l-field', user_id: 'qa-user-1', client_id: 'cl-dana', title: 'Driveway replacement',
      status: 'open', job_type: 'Concrete', created_at: iso(NOW), updated_at: iso(NOW) }],
    fh_clients: [client()], fh_schedule: [], fh_change_orders: []
  }, 'day', ['fh_contacts', 'fh_invoices', 'fh_payments'])
  const invoiceSends: Row[] = []
  await context.route('**/api/send-invoice', async route => {
    const body = route.request().postDataJSON()
    const invoice = w.T.fh_invoices.find(row => row.id === body.invoice_id)
    if (!invoice) return route.fulfill({ status: 404, json: {} })
    invoiceSends.push(body)
    await route.fulfill({ status: 200, json: { ok: true } })
  })
  await page.goto('/leads/l-field')
  await page.getByRole('link', { name: 'Quote this' }).click()
  const form = page.getByRole('form', { name: 'Add a line' })
  await form.getByLabel('Description').fill('Remove old driveway and pour new concrete')
  await form.getByLabel('Rate').fill('3150')
  await form.getByRole('button', { name: 'Add line', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect.poll(() => w.T.fh_quotes[0]?.amount).toBe(3150)
  const proposal = w.T.fh_quotes[0]
  expect(proposal.client_id).toBe('cl-dana')
  expect(w.T.fh_leads[0].quote_id).toBe(proposal.id)
  // The line editor ignores accidental taps for 500 ms while the rows move.
  await page.waitForTimeout(550)
  await page.getByRole('button', { name: 'Send for approval' }).click()
  await expect(chip(page)).toHaveText('Sent', { timeout: 25000 })
  expect(w.sends).toHaveLength(1)
  // Open the same proposal in a second tab and exercise the public approval form.
  const customer = await context.newPage()
  const approvals: Row[] = []
  await customer.route('**/api/public-link?*', route => route.fulfill({ json: {
    ok: true, kind: 'proposal',
    contact: {
      ...proposal.fh_clients, job_title: proposal.title, stage: 'quote', proposal_status: proposal.status,
      amount: proposal.amount, quote_sent_at: proposal.sent_at, terms_text: proposal.terms_text
    },
    company: { name: 'Example Concrete', estimate_template: 'fieldhorse' },
    items: w.T.fh_quote_items, payments: [], changeOrders: [], invoices: [], photos: []
  } }))
  await customer.route('**/api/public-link-approve', route => {
    const body = route.request().postDataJSON()
    approvals.push(body)
    Object.assign(proposal, { status: 'approved', approved_at: iso(NOW) })
    return route.fulfill({ json: { ok: true, signed_by: body.signature_name, approved_at: proposal.approved_at } })
  })
  await customer.goto('/p/testdriveway')
  await expect(customer.getByRole('region', { name: 'Total' })).toContainText('$3,150.00')
  await expect(customer.getByText('Remove old driveway and pour new concrete', { exact: true })).toBeVisible()
  await customer.getByLabel('Your full name').fill('Dana Whitfield')
  await customer.getByRole('checkbox', { name: /I have the authority/ }).check()
  await customer.getByRole('button', { name: 'Approve this quote' }).click()
  await expect(customer.getByText('Approved', { exact: true })).toBeVisible()
  expect(approvals).toHaveLength(1)
  expect(approvals[0]).toMatchObject({ signature_name: 'Dana Whitfield', expected_total: 3150 })
  await customer.close()
  await page.reload()
  await page.getByRole('button', { name: 'Make this a job' }).click()
  await expect(page).toHaveURL(/\/jobs\/c-job1$/)
  expect(w.rpc).toContainEqual({ name: 'fh_make_job_from_quote', body: { p_quote_id: proposal.id } })
  await page.getByRole('button', { name: 'Invoice the deposit' }).first().click()
  await page.getByRole('group', { name: 'Quick amounts' }).getByRole('button', { name: 'Balance' }).click()
  await expect(page.getByLabel('Amount')).toHaveValue('3,150.00')
  await page.getByRole('button', { name: 'Save invoice' }).click()
  const send = page.getByRole('button', { name: 'Send invoice', exact: true })
  await expect(send).toBeVisible()
  expect(w.T.fh_invoices).toHaveLength(1)
  const invoice = w.T.fh_invoices[0]
  await expect(page.locator('.fhinv-hero__amount')).toHaveText('$3,150.00')
  expect(invoice).toMatchObject({ contact_id: 'c-job1', client_id: 'cl-dana', amount: 3150, status: 'draft' })
  await send.click()
  expect(invoiceSends).toHaveLength(0)
  // An accidental double tap must not send an invoice.
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: 'Tap again to email dana@whitfield.example' }).click()
  await expect.poll(() => invoice.status, { timeout: 25000 }).toBe('sent')
  expect(invoiceSends).toHaveLength(1)
  expect(invoiceSends[0]).toMatchObject({ invoice_id: invoice.id, recipient_email: 'dana@whitfield.example', amount_due: 3150 })
  await expect(page.locator('.fhinv-hero .fhc-chip')).toHaveText('Sent')
  await page.getByRole('link', { name: 'Collect payment', exact: true }).click()
  await expect(page.getByLabel('Amount')).toHaveValue('3,150.00')
  await page.getByRole('button', { name: 'Record $3,150.00', exact: true }).click()
  await expect.poll(() => invoice.status).toBe('paid')
  expect(w.T.fh_payments).toHaveLength(1)
  expect(w.T.fh_payments[0]).toMatchObject({ invoice_id: invoice.id, contact_id: 'c-job1', amount: 3150 })
  await expect(page.locator('.fhinv-hero .fhc-chip')).toHaveText('Paid')
  await page.reload()
  await expect(page.locator('.fhinv-hero__amount')).toHaveText('$3,150.00')
  await expect(page.locator('.fhinv-hero .fhc-chip')).toHaveText('Paid')
})
