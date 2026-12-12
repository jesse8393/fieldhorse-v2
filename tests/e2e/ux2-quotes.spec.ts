// Quotes on the owner side, wave 2 of the UI and UX fixes (lane quotes).
// The rescore of 2026-12-04 left these moments short of a top app: a quote
// that Text the link marked sent with no way back, a send that spun with no
// signal and went out on its own later, a Quotes tab on Jobs that did not
// say who has waited longest, no start from the customer's last quote, no
// way to call back a customer who asked for changes, and New quote asking
// Email before Phone.
//
// Nothing here sends anything. The send route, the storage upload and every
// table a quote touches are answered from this file, as in ux-quotes.spec.ts:
// writes stick for the life of one browser context.
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'
import { queryRows, restResponse } from '../../scripts/qa-mock.mjs'
import { SHELL_FEATURES, bootstrapScript } from '../../mobile/lib/shell.ts'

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
async function world(context: BrowserContext, seed: Record<string, Row[]>, mode: 'day' | 'night' = 'day'): Promise<World> {
  const T: Record<string, Row[]> = {}
  for (const name of STATEFUL) T[name] = (seed[name] ?? []).map((row) => ({ org_id: 'org-1', ...row }))
  const rest = Object.fromEntries(Object.entries(seed).filter(([name]) => !STATEFUL.includes(name)))
  await signIn(context, { mode, tables: rest })
  const w: World = { T, sends: [], writes: [], rpc: [] }
  // A quote and a lead carry their client the way the join does.
  const link = () => {
    for (const name of ['fh_quotes', 'fh_leads']) {
      for (const row of T[name]) row.fh_clients = T.fh_clients.find((c) => c.id === row.client_id) ?? null
    }
  }
  const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) })

  await context.route((url) => STATEFUL.some((name) => url.pathname.endsWith(`/rest/v1/${name}`)), async (route) => {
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
    if (q) q.job_id = 'c-job1'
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

/** A picture of the moment for a person to look at, kept only when UX2_SHOTS names a folder. */
async function look(page: Page, name: string, info: TestInfo) {
  const folder = process.env.UX2_SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${info.project.name}-${name}.png`, fullPage: false })
}

/* ------------------------------------------------------------------ */

test.describe('states-x2: with no signal, Send for approval says so and never sends later on its own', () => {
  const NO_SIGNAL = 'No signal. The quote is not sent. Send it when the signal is back.'

  test('the tap says no signal at once, the button stays ready, and only a new tap sends', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    const send = capsule(page).getByRole('button', { name: 'Send for approval' })
    await expect(send).toBeEnabled()

    await context.setOffline(true)
    await page.waitForTimeout(1000)
    await send.click()
    // Said at once, beside the button, and read out.
    const said = next(page).getByRole('alert')
    await expect(said).toHaveText(NO_SIGNAL, { timeout: 1500 })
    // The button is ready, not a gray spinner.
    await expect(send).toBeEnabled()
    expect(await send.getAttribute('aria-busy')).not.toBe('true')
    await page.waitForTimeout(2000)
    expect(w.sends).toHaveLength(0)

    // The signal comes back: nothing goes out without a new tap.
    await context.setOffline(false)
    await page.waitForTimeout(5000)
    expect(w.sends).toHaveLength(0)
    expect(w.T.fh_quotes[0].status).toBe('draft')
    await expect(next(page).getByText(NO_SIGNAL)).toHaveCount(0)

    // A new tap sends it.
    await send.click()
    await expect.poll(() => w.sends.length, { timeout: 30_000 }).toBe(1)
    await expect(chip(page)).toHaveText('Sent')
  })

  // Review of states-x2: Send again with no signal said "The quote is not
  // sent." right under "Sent 2d ago. Waiting on Dana.", so the two lines
  // said opposite things.
  test('Send again with no signal says nothing went out this time, under the line that says when it was sent', async ({ context, page }, info) => {
    await phone(page, info)
    const out = iso(NOW - 2 * DAY)
    const w = await world(context, { fh_quotes: [quote({ status: 'sent', sent_at: out, updated_at: out })], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(next(page)).toContainText('Waiting on Dana.')

    await context.setOffline(true)
    await page.waitForTimeout(1000)
    await capsule(page).getByRole('button', { name: 'Send again' }).click()
    // A second tap within half a second is taken as a bounce.
    await page.waitForTimeout(700)
    await capsule(page).getByRole('button', { name: 'Tap again to send it again' }).click()
    const said = next(page).getByRole('alert')
    await expect(said).toHaveText('No signal. Nothing went out this time. Send it again when the signal is back.', { timeout: 1500 })
    await expect(next(page)).toContainText('Waiting on Dana.')
    await expect(next(page)).not.toContainText('The quote is not sent')
    await look(page, 'states-x2-send-again', info)

    // The signal comes back: still nothing goes out without a new tap.
    await context.setOffline(false)
    await page.waitForTimeout(3000)
    expect(w.sends).toHaveLength(0)
    await expect(said).toHaveCount(0)
  })

  test('the words read in Day and in Night', async ({ context, page }, info) => {
    await phone(page, info)
    for (const mode of ['day', 'night'] as const) {
      await context.setOffline(false)
      await page.goto('about:blank')
      await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS }, mode)
      await openQuote(page)
      await page.evaluate((m) => { localStorage.setItem('fh:theme-mode', m) }, mode)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(lines(page).getByText('Pump truck')).toBeVisible({ timeout: 30_000 })
      await context.setOffline(true)
      await page.waitForTimeout(800)
      await capsule(page).getByRole('button', { name: 'Send for approval' }).click()
      const said = next(page).getByRole('alert')
      await expect(said).toHaveText(NO_SIGNAL)
      await said.scrollIntoViewIfNeeded()
      await look(page, `states-x2-${mode}`, info)
      expect(await contrastOf(said), `${mode} contrast`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

test.describe('flows-sales-13: the Quotes tab on Jobs says who has waited longest, as Quotes does', () => {
  const book = () => [
    quote({ id: 'q-a', title: 'Sent yesterday', amount: 4200, status: 'sent', sent_at: iso(NOW - DAY), updated_at: iso(NOW - DAY) }),
    quote({ id: 'q-b', title: 'Sent nine days ago', amount: 18400, status: 'sent', sent_at: iso(NOW - 9 * DAY), updated_at: iso(NOW - 9 * DAY) }),
    quote({ id: 'q-c', title: 'Sent twenty days ago', amount: 46200, status: 'viewed', sent_at: iso(NOW - 20 * DAY), updated_at: iso(NOW - 18 * DAY) }),
    quote({ id: 'q-d', title: 'Runs out tomorrow', amount: 7300, status: 'sent', sent_at: iso(NOW - 6 * DAY), expires_at: iso(NOW + DAY), updated_at: iso(NOW - 6 * DAY) }),
    quote({ id: 'q-e', title: 'Draft with lines', amount: 3150, status: 'draft', updated_at: iso(NOW - 2 * DAY) }),
    quote({ id: 'q-f', title: 'Approved with no job', amount: 9900, status: 'approved', sent_at: iso(NOW - 4 * DAY), updated_at: iso(NOW - HOUR) }),
    quote({ id: 'q-g', title: 'Fresh draft', amount: 3150, status: 'draft', updated_at: iso(NOW - 30 * 60e3) }),
    quote({ id: 'q-h', title: 'Ran out two days ago', amount: 5100, status: 'sent', sent_at: iso(NOW - 32 * DAY), expires_at: iso(NOW - 2 * DAY), updated_at: iso(NOW - 32 * DAY) }),
    quote({
      id: 'q-i', title: 'Asked for changes', amount: 6400, status: 'changes_requested', sent_at: iso(NOW - 5 * DAY),
      change_request_note: 'Split out the pump truck.', change_requested_at: iso(NOW - 3 * HOUR), updated_at: iso(NOW - 3 * HOUR)
    })
  ]
  const firstLines = async (rows: ReturnType<Page['locator']>) =>
    (await rows.locator('.fhc-row__sub').allInnerTexts()).map((t) => t.split('\n')[0])

  test('same order, same sublines and the same Expired as /quotes', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: book(), fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const listed = page.getByRole('list', { name: 'Quotes', exact: true }).getByRole('listitem')
    await expect(listed).toHaveCount(9, { timeout: 30_000 })
    const onQuotes = await firstLines(listed)
    expect(onQuotes).toEqual([
      'Asked for changes', 'Runs out tomorrow', 'Approved with no job', 'Ran out two days ago',
      'Sent twenty days ago', 'Sent nine days ago', 'Sent yesterday', 'Fresh draft', 'Draft with lines'
    ])
    const waitsOnQuotes = await listed.locator('.fhc-row__sub').allInnerTexts()

    await page.goto('/jobs?stage=quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const tab = page.getByRole('region', { name: 'Quotes' }).getByRole('listitem')
    await expect(tab).toHaveCount(9, { timeout: 30_000 })
    expect(await firstLines(tab)).toEqual(onQuotes)
    // Each row says the same about the wait, in the same words.
    expect(await tab.locator('.fhc-row__sub').allInnerTexts()).toEqual(waitsOnQuotes)
    await expect(tab.nth(1)).toContainText('Sent 6 days ago · Expires tomorrow')
    await expect(tab.nth(1).locator('.fhqt-wait')).toHaveClass(/is-soon/)
    await expect(tab.nth(2)).toContainText('Approved, no job yet')
    await expect(tab.nth(5)).toContainText('Sent 9 days ago')
    await expect(tab.nth(5).locator('.fhqt-wait')).not.toHaveClass(/is-soon/)
    // The quote that ran out reads Expired here too, never Sent.
    await expect(tab.nth(3).locator('.fhc-chip')).toHaveText('Expired')
    await expect(tab.nth(3)).toContainText(/Sent 32 days ago · Expired /)
    await look(page, 'flows-sales-13-day', info)
  })

  test('the expiry warning on the Jobs tab reads in Day and in Night', async ({ context, page }, info) => {
    await phone(page, info)
    for (const mode of ['day', 'night'] as const) {
      await page.goto('about:blank')
      await world(context, { fh_quotes: book(), fh_clients: [client()], fh_quote_items: [] }, mode)
      await page.goto('/jobs?stage=quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await page.evaluate((m) => { localStorage.setItem('fh:theme-mode', m) }, mode)
      await page.reload({ waitUntil: 'domcontentloaded' })
      const tab = page.getByRole('region', { name: 'Quotes' })
      const soon = tab.locator('.fhqt-wait.is-soon').first()
      await expect(soon).toBeVisible({ timeout: 30_000 })
      expect(await contrastOf(soon), `${mode} contrast`).toBeGreaterThanOrEqual(4.5)
      expect(await contrastOf(tab.locator('.fhqt-wait:not(.is-soon)').first()), `${mode} contrast`).toBeGreaterThanOrEqual(4.5)
      await look(page, `flows-sales-13-${mode}`, info)
    }
  })

  test('on a desktop the Quotes tab keeps the same order and sublines', async ({ context, page }, info) => {
    test.skip(isPhone(info), 'Desktop layout')
    await page.setViewportSize({ width: 1440, height: 900 })
    await world(context, { fh_quotes: book(), fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/jobs?stage=quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    // From 744 px the tab is the Jobs table (craft-wide-2): a row a quote,
    // its work in the Job column with how long it has waited under it.
    const tab = page.getByRole('table', { name: 'Jobs' }).getByRole('row').filter({ has: page.locator('[role="cell"]') })
    await expect(tab).toHaveCount(9, { timeout: 30_000 })
    const work = tab.locator('[data-col="job"]')
    expect((await work.allInnerTexts()).map((t) => t.split('\n')[0]).slice(0, 4)).toEqual(['Asked for changes', 'Runs out tomorrow', 'Approved with no job', 'Ran out two days ago'])
    await expect(work.nth(1).locator('.fhqt-wait')).toHaveText('Sent 6 days ago · Expires tomorrow')
    await expect(work.nth(1).locator('.fhqt-wait')).toHaveClass(/is-soon/)
    await expect(work.nth(5).locator('.fhqt-wait')).toHaveText('Sent 9 days ago')
    await expect(work.nth(5).locator('.fhqt-wait')).not.toHaveClass(/is-soon/)
  })
})

test.describe('flows-sales-x1: Text the link says it marked the quote sent, and can take it back', () => {
  const toasts = (page: Page) => page.locator('[data-sonner-toast]')

  test('a draft texted from the capsule says so, toasts like Mark as sent, and Not sent yet puts it back', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: [quote()], fh_clients: [client({ email: null })], fh_quote_items: ITEMS })
    await catchHandoffs(context)
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()

    const text = next(page).getByRole('link', { name: 'Text the link' })
    const href = (await text.getAttribute('href')) || ''
    await text.click()
    await expect.poll(() => handoffs(page), { timeout: 30_000 }).toEqual([href])
    await expect.poll(() => w.T.fh_quotes[0].status).toBe('sent')

    // What happened is said: the toast Mark as sent shows, and the capsule line.
    await expect(toasts(page).filter({ hasText: 'Quote marked as sent' })).toBeVisible()
    await expect(next(page).locator('.fhqt-next__line')).toHaveText('Marked as sent when Messages opened.')
    const undo = next(page).getByRole('button', { name: 'Not sent yet' })
    await expect(undo).toBeVisible()
    expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await look(page, 'flows-sales-x1-offered', info)

    // A text that was never sent goes back to a draft, as it was.
    await undo.click()
    await expect.poll(() => w.T.fh_quotes[0].status).toBe('draft')
    expect(w.T.fh_quotes[0].sent_at ?? null).toBeNull()
    await expect(chip(page)).toHaveText('Draft')
    await expect(next(page).getByRole('button', { name: 'Not sent yet' })).toHaveCount(0)
    await expect(capsule(page).locator('.fhc-btn--primary')).toHaveText('Send for approval')
    await expect(page.getByRole('button', { name: /Mark as sent/ })).toBeVisible()
    expect(w.sends).toHaveLength(0)
  })

  test('Not sent yet is offered only until the person leaves the quote', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [quote()], fh_clients: [client({ email: null })], fh_quote_items: ITEMS })
    await catchHandoffs(context)
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await next(page).getByRole('link', { name: 'Text the link' }).click()
    await expect(next(page).getByRole('button', { name: 'Not sent yet' })).toBeVisible({ timeout: 30_000 })

    await page.goto('/quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('list', { name: 'Quotes', exact: true })).toBeVisible({ timeout: 30_000 })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(chip(page)).toHaveText('Sent')
    await expect(next(page)).toContainText('Sent today. Waiting on Dana.')
    await expect(next(page).getByRole('button', { name: 'Not sent yet' })).toHaveCount(0)
  })

  test('a revision texted and not sent goes back to the change request, with its first send date', async ({ context, page }, info) => {
    await phone(page, info)
    const firstSent = iso(NOW - 3 * DAY)
    const w = await world(context, {
      fh_quotes: [quote({
        status: 'changes_requested', sent_at: firstSent, updated_at: iso(NOW - 2 * HOUR),
        change_request_note: 'Please separate the cabinet allowance.', change_requested_at: iso(NOW - 2 * HOUR)
      })],
      fh_clients: [client({ email: null })], fh_quote_items: ITEMS
    })
    await catchHandoffs(context)
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await next(page).getByRole('link', { name: 'Text the link' }).click()
    await expect.poll(() => w.T.fh_quotes[0].status, { timeout: 30_000 }).toBe('sent')
    await next(page).getByRole('button', { name: 'Not sent yet' }).click()
    await expect.poll(() => w.T.fh_quotes[0].status).toBe('changes_requested')
    expect(w.T.fh_quotes[0].sent_at).toBe(firstSent)
    await expect(chip(page)).toHaveText('Changes requested')
  })

  test('the line and Not sent yet read in Day and in Night', async ({ context, page }, info) => {
    await phone(page, info)
    for (const mode of ['day', 'night'] as const) {
      await page.goto('about:blank')
      await world(context, { fh_quotes: [quote()], fh_clients: [client({ email: null })], fh_quote_items: ITEMS }, mode)
      await catchHandoffs(context)
      await openQuote(page)
      await page.evaluate((m) => { localStorage.setItem('fh:theme-mode', m) }, mode)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(lines(page).getByText('Pump truck')).toBeVisible({ timeout: 30_000 })
      await next(page).getByRole('link', { name: 'Text the link' }).click()
      const undo = next(page).getByRole('button', { name: 'Not sent yet' })
      await expect(undo).toBeVisible({ timeout: 30_000 })
      await undo.scrollIntoViewIfNeeded()
      await look(page, `flows-sales-x1-${mode}`, info)
      expect(await contrastOf(next(page).locator('.fhqt-next__line')), `${mode} line`).toBeGreaterThanOrEqual(4.5)
      expect(await contrastOf(undo), `${mode} button`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

test.describe('forms-x2: New quote asks Phone before Email, as New lead and New customer do', () => {
  test('a new name brings Phone, then Email', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [], fh_clients: [client()], fh_quote_items: [] })
    await page.goto('/quotes/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const name = page.getByRole('combobox', { name: 'Customer' })
    await expect(name).toBeVisible({ timeout: 30_000 })
    await name.fill('Zed Novak')
    await expect(page.getByLabel('Phone')).toBeVisible()
    const phoneTop = (await page.getByLabel('Phone').boundingBox())!.y
    const emailTop = (await page.getByLabel('Email').boundingBox())!.y
    expect(phoneTop).toBeLessThan(emailTop)
    // Tab order follows: Customer, then Phone, then Email.
    const order = await page.locator('#fh-main input, #fh-main textarea').evaluateAll((all) =>
      all.map((el) => (el as HTMLInputElement).labels?.[0]?.textContent?.trim() ?? '').filter(Boolean))
    expect(order.slice(0, 3).map((label) => label.replace(/\s*Optional$/, ''))).toEqual(['Customer', 'Phone', 'Email'])
  })
})

test.describe('flows-sales-14: New quote starts from the last quote for the customer', () => {
  const rosa = () => client({ id: 'cl-rosa', name: 'Rosa Delgado', email: 'rosa@delgado.example', phone: '(615) 555-0177', address: '4 Mill Rd' })
  const book = () => [
    quote({ id: 'q-old', title: 'Patio', amount: 900, status: 'lost', created_at: iso(NOW - 90 * DAY), updated_at: iso(NOW - 80 * DAY) }),
    quote({
      id: 'q-1', title: 'Driveway replacement', status: 'approved', job_id: 'c-job1', job_type: 'Concrete',
      sent_at: iso(NOW - 25 * DAY), created_at: iso(NOW - 30 * DAY), updated_at: iso(NOW - 20 * DAY),
      scope_text: 'Tear out and repour the driveway.', exclusions_text: 'Permits.', terms_text: '30% deposit, balance at completion.'
    })
  ]

  test('two taps from the customer to a draft with the last quote\'s lines and terms', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: book(), fh_clients: [client(), rosa()], fh_quote_items: ITEMS })
    await page.goto('/quotes/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const name = page.getByRole('combobox', { name: 'Customer' })
    await expect(name).toBeVisible({ timeout: 30_000 })
    // Nothing to start from until a customer is picked.
    await expect(page.getByRole('button', { name: /Start from the last quote/ })).toHaveCount(0)

    let taps = 0
    let typed = 0
    await name.fill('Dana'); typed += 4
    await page.getByRole('option', { name: /Dana Whitfield/ }).click(); taps += 1
    const start = page.getByRole('button', { name: /Start from the last quote/ })
    await expect(start).toBeVisible()
    await expect(start).toContainText('Driveway replacement')
    expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await look(page, 'flows-sales-14-offered', info)
    await start.click(); taps += 1

    await expect(page).toHaveURL(/\/quotes\/(?!q-1)[0-9a-f-]{36}$/, { timeout: 30_000 })
    const id = page.url().split('/').pop()!
    await expect(chip(page)).toHaveText('Draft')
    await expect(page.getByRole('heading', { level: 1, name: 'Driveway replacement' })).toBeVisible()
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    const copy = w.T.fh_quotes.find((q) => q.id === id)!
    expect(copy).toMatchObject({
      status: 'draft', client_id: 'cl-dana', title: 'Driveway replacement', job_type: 'Concrete', job_id: null, sent_at: null,
      scope_text: 'Tear out and repour the driveway.', exclusions_text: 'Permits.', terms_text: '30% deposit, balance at completion.'
    })
    const copied = w.T.fh_quote_items.filter((i) => i.quote_id === id)
    expect(copied.map((i) => [i.description, i.qty, i.rate])).toEqual(ITEMS.map((i) => [i.description, i.qty, i.rate]))
    // The last quote is as it was, and nothing went to the customer.
    expect(w.T.fh_quotes.find((q) => q.id === 'q-1')).toMatchObject({ status: 'approved', job_id: 'c-job1' })
    expect(w.sends).toHaveLength(0)
    // From the New quote form to a full draft: two taps and four letters.
    expect(taps).toBe(2)
    expect(typed).toBe(4)
  })

  test('what is typed on the form wins over the last quote', async ({ context, page }, info) => {
    await phone(page, info)
    const w = await world(context, { fh_quotes: book(), fh_clients: [client()], fh_quote_items: ITEMS })
    await page.goto('/quotes/new?client=cl-dana', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Dana Whitfield', { timeout: 30_000 })
    await page.getByLabel('Title').fill('Second driveway')
    await page.getByRole('button', { name: /Start from the last quote/ }).click()
    await expect(page).toHaveURL(/\/quotes\/(?!q-1)[0-9a-f-]{36}$/, { timeout: 30_000 })
    const id = page.url().split('/').pop()!
    expect(w.T.fh_quotes.find((q) => q.id === id)).toMatchObject({ title: 'Second driveway', scope_text: 'Tear out and repour the driveway.' })
  })

  // Review of flows-sales-14: the row kept 20 px above and below itself,
  // where the form keeps 12 px from one field to the next label, so it
  // floated apart from the customer it is for.
  test('the row keeps the form\'s own room above and below it', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: book(), fh_clients: [client()], fh_quote_items: ITEMS })
    await page.goto('/quotes/new?client=cl-dana', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Dana Whitfield', { timeout: 30_000 })
    const start = page.getByRole('list', { name: 'Start from' })
    await expect(start).toBeVisible()
    const room = (above: ReturnType<Page['locator']>, below: ReturnType<Page['locator']>) => Promise.all([above.boundingBox(), below.boundingBox()])
      .then(([a, b]) => Math.round(b!.y - (a!.y + a!.height)))
    const label = (name: string) => page.locator('label.fhc-field__label', { hasText: new RegExp(`^${name}$`) })
    const plain = await room(page.getByLabel('Title', { exact: true }), label('Job type'))
    expect(plain).toBeGreaterThanOrEqual(12)
    expect(await room(page.locator('.fhc-field__helper', { hasText: 'Saves to Dana Whitfield.' }), start), 'above the row').toBe(plain)
    expect(await room(start, label('Title')), 'below the row').toBe(plain)
    await look(page, 'flows-sales-14-room', info)
  })

  test('a customer with no quote yet is offered nothing to start from', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: book(), fh_clients: [client(), rosa()], fh_quote_items: ITEMS })
    await page.goto('/quotes/new?client=cl-rosa', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Rosa Delgado', { timeout: 30_000 })
    await page.waitForTimeout(800)
    await expect(page.getByRole('button', { name: /Start from the last quote/ })).toHaveCount(0)
  })
})

test.describe('flows-sales-m7: a customer who asked for changes can be called or texted from the quote', () => {
  const asked = (over: Row = {}) => quote({
    status: 'changes_requested', sent_at: iso(NOW - 3 * DAY), updated_at: iso(NOW - 2 * HOUR),
    change_request_note: 'Can you split out the pump truck?', change_requested_at: iso(NOW - 2 * HOUR), ...over
  })

  test('the changes panel has Call and Text for the number on file', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [asked()], fh_clients: [client()], fh_quote_items: ITEMS })
    await catchHandoffs(context)
    await openQuote(page)
    const panel = page.getByRole('region', { name: 'Customer requested changes' })
    await expect(panel).toContainText('Can you split out the pump truck?', { timeout: 30_000 })
    const call = panel.getByRole('link', { name: 'Call Dana' })
    const text = panel.getByRole('link', { name: 'Text Dana' })
    await expect(call).toHaveAttribute('href', 'tel:6155550142')
    await expect(text).toHaveAttribute('href', 'sms:6155550142')
    for (const target of [call, text]) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    // Both sit on the first screen, with what the customer asked.
    expect((await text.boundingBox())!.y + 44).toBeLessThanOrEqual(844)
    await look(page, 'flows-sales-m7-day', info)
    // A tap hands the number to the phone; nothing is sent from here.
    await call.click()
    await expect.poll(() => handoffs(page)).toEqual(['tel:6155550142'])
  })

  // Review of flows-sales-m7: the buttons read "Call Christoph..." at 390
  // and "Call Chris..." at 320, grew to 56 px, and a company read "Call
  // Oak". The panel is about this customer already: the buttons say Call
  // and Text on one line, and a screen reader hears the whole name.
  test('a long name or a company never cuts Call and Text short, at 320 or 390', async ({ context, page }, info) => {
    test.skip(!isPhone(info), 'Phone layout')
    for (const name of ['Christopher Vanderberg', 'Oak Hollow Facilities']) {
      await page.goto('about:blank')
      await world(context, { fh_quotes: [asked()], fh_clients: [client({ name })], fh_quote_items: ITEMS })
      for (const [width, height] of [[320, 640], [390, 844]]) {
        await page.setViewportSize({ width, height })
        await openQuote(page)
        const panel = page.getByRole('region', { name: 'Customer requested changes' })
        for (const [verb, href] of [['Call', 'tel:6155550142'], ['Text', 'sms:6155550142']]) {
          const link = panel.locator(`a[href="${href}"]`)
          await expect(link, `${name} at ${width}`).toBeVisible({ timeout: 30_000 })
          const label = await link.locator('.fhc-btn__text').evaluate((el) => {
            const range = document.createRange()
            range.selectNodeContents(el)
            const tops = new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top)))
            return { lines: tops.size, fits: el.scrollWidth <= el.clientWidth }
          })
          expect(label, `${verb}, ${name} at ${width}`).toEqual({ lines: 1, fits: true })
          // One line keeps the button at its own control height (48 now, 44
          // once the design lane's control height lands), never taller.
          const box = await link.evaluate((el) => ({ height: Math.round(el.getBoundingClientRect().height), min: Math.round(parseFloat(getComputedStyle(el).minHeight)) }))
          expect(box.height, `${verb}, ${name} at ${width}`).toBeGreaterThanOrEqual(44)
          expect(box.height, `${verb}, ${name} at ${width}`).toBe(box.min)
          await expect(link).toHaveText(verb)
          await expect(panel.getByRole('link', { name: `${verb} ${name}`, exact: true })).toHaveAttribute('href', href)
        }
        if (name.startsWith('Christopher')) await look(page, `flows-sales-m7-long-name-${width}`, info)
      }
    }
  })

  test('no phone on file: no Call or Text, and the panel says to contact the customer', async ({ context, page }) => {
    await world(context, { fh_quotes: [asked({ change_request_note: null })], fh_clients: [client({ phone: null })], fh_quote_items: ITEMS })
    await openQuote(page)
    const panel = page.getByRole('region', { name: 'Customer requested changes' })
    await expect(panel).toContainText('No written feedback came with this request.', { timeout: 30_000 })
    await expect(panel.getByRole('link')).toHaveCount(0)
  })

  test('Call and Text read in Night', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [asked()], fh_clients: [client()], fh_quote_items: ITEMS }, 'night')
    await openQuote(page)
    const panel = page.getByRole('region', { name: 'Customer requested changes' })
    const text = panel.getByRole('link', { name: 'Text Dana' })
    await expect(text).toBeVisible({ timeout: 30_000 })
    await look(page, 'flows-sales-m7-night', info)
    expect(await contrastOf(text)).toBeGreaterThanOrEqual(4.5)
  })
})

test.describe('native-feel-r1: inside the app the quote\'s Share and PDF rows say they open the share sheet', () => {
  /** Plays the app: the shell's own bootstrap, and a stand in for its message bridge. */
  async function asTheApp(context: BrowserContext) {
    await context.addInitScript(() => {
      (window as unknown as { ReactNativeWebView: { postMessage: (text: string) => void } }).ReactNativeWebView = { postMessage() {} }
    })
    await context.addInitScript(bootstrapScript({ platform: 'ios', version: '1.1.0', features: [...SHELL_FEATURES] }))
  }
  // The section is Share or download in a browser. Inside the app the
  // native-feel-13 fix of the auth lane names it Share, so either is found.
  const shareList = (page: Page) => page.getByRole('list', { name: /^Share( or download)?$/ })
  const row = (page: Page, name: RegExp) => shareList(page).getByRole('button', { name })

  test('in the app both rows say what they do there', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await asTheApp(context)
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(row(page, /^Share a link/)).toContainText("Opens your phone's share sheet.")
    await expect(row(page, /^Share the PDF/)).toContainText("Opens your phone's share sheet")
    const said = await shareList(page).innerText()
    expect(said).not.toMatch(/\bcop(y|ies)\b|download|this device|new tab/i)
    await row(page, /^Share the PDF/).scrollIntoViewIfNeeded()
    await look(page, 'native-feel-r1-app', info)
  })

  test('a browser keeps Copy and Download, as they do there', async ({ context, page }, info) => {
    await phone(page, info)
    await world(context, { fh_quotes: [quote()], fh_clients: [client()], fh_quote_items: ITEMS })
    await openQuote(page)
    await expect(lines(page).getByText('Pump truck')).toBeVisible()
    await expect(row(page, /^Copy a share link/)).toContainText('Makes a customer link.')
    await expect(row(page, /^Download the PDF/)).toContainText('Saves a copy to this device.')
    await expect(shareList(page)).not.toContainText('share sheet')
  })
})
