import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { restResponse } from '../../scripts/qa-mock.mjs'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'
import { goInApp } from './helpers/doubleTap.ts'
import { dueOnSend } from '../../src/lib/invoiceTerms.ts'

// Making and sending an invoice, from the UI and UX audit of December 2026.
// Each test names the finding it pins. The people and companies are made
// up. Every send is stubbed: nothing leaves the machine.

const PHONE = { width: 390, height: 844 }
// Tuesday 1 December 2026, noon in Central time.
const NOW = new Date('2026-12-01T18:00:00Z')
const DAY = 86_400_000
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString()
const USER = 'qa-user-1'

const CLIENTS = [
  { id: 'cl-tuttle', name: 'Graham and Lena Tuttle', phone: '918-555-0188', email: 'lena.tuttle@example.com', address: '57 Ridgecrest Ct, Jenks, OK' },
  { id: 'cl-kessler', name: 'Kessler Farm Supply', phone: '918-555-0163', email: 'orders@kesslerfarm.example.com', address: '9800 E 71st St, Tulsa, OK' },
  { id: 'cl-oak', name: 'Oak Hollow Community Church', phone: '918-555-0124', email: 'facilities@oakhollow.example.org', address: '3300 S Memorial Dr, Tulsa, OK' },
  { id: 'cl-brennan', name: 'Colin Brennan', phone: '918-555-0151', email: 'colin.brennan@example.com', address: '19 Sandstone Pl, Owasso, OK' }
]
const client = (id: string) => CLIENTS.find((c) => c.id === id)!

function job(partial: { id: string; client_id: string } & Record<string, unknown>) {
  const c = client(partial.client_id)
  return {
    user_id: USER, org_id: 'org-1', stage: 'job', name: c.name, phone: c.phone, email: c.email, address: c.address,
    notes: null, scope_text: null, terms_text: null, milestones: [], created_at: at(-30), updated_at: at(-1),
    proposal_status: 'approved', follow_up_on: null, completed_at: null, invoice_no: null, cost: null,
    job_type: 'Concrete', referred_by: null, fh_clients: c, ...partial
  }
}

function invoice(partial: { id: string; client_id: string } & Record<string, unknown>) {
  return {
    user_id: USER, org_id: 'org-1', description: null, notes: null, status: 'sent', sequence_number: 1,
    issued_at: at(-5), due_at: at(9), created_at: at(-5), updated_at: at(-1), fh_clients: client(partial.client_id), ...partial
  }
}

const JOBS = [
  job({ id: 'c-tuttle', client_id: 'cl-tuttle', job_title: 'Stamped patio and front walk', amount: 12900 }),
  job({ id: 'c-kessler', client_id: 'cl-kessler', job_title: 'Shop slab, 40 by 60 with thickened edges', amount: 31800 }),
  job({ id: 'c-oak', client_id: 'cl-oak', job_title: 'Parking lot patch and curb repair', amount: 46200 }),
  job({ id: 'c-brennan', client_id: 'cl-brennan', job_title: 'Storm damage reroof, 28 squares', amount: 17850 })
]

const INVOICES = [
  invoice({ id: 'inv-tuttle-1', client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Deposit', amount: 3870, status: 'paid', sequence_number: 1041, issued_at: at(-34), due_at: at(-27), created_at: at(-34) }),
  invoice({ id: 'inv-tuttle-2', client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Final balance', amount: 9030, sequence_number: 1052 }),
  invoice({ id: 'inv-kessler-1', client_id: 'cl-kessler', contact_id: 'c-kessler', title: 'Deposit, shop slab', amount: 9540, sequence_number: 1053, issued_at: at(-3), due_at: at(11), created_at: at(-3) }),
  invoice({ id: 'inv-oak-1', client_id: 'cl-oak', contact_id: 'c-oak', title: 'Mobilization and materials', amount: 13860, sequence_number: 1049, issued_at: at(-19), due_at: at(-4), created_at: at(-19) }),
  invoice({ id: 'inv-brennan-1', client_id: 'cl-brennan', contact_id: 'c-brennan', title: 'Insurance first check', amount: 8925, status: 'draft', sequence_number: 1054, issued_at: null, due_at: at(13), created_at: at(-1) })
]

const PAYMENTS = [
  { id: 'p-1', user_id: USER, org_id: 'org-1', contact_id: 'c-tuttle', invoice_id: 'inv-tuttle-1', amount: 3870, method: 'check', reference: '2291', kind: 'deposit', paid_on: at(-31).slice(0, 10), created_at: at(-31) }
]

function tables(over: Record<string, object[]> = {}) {
  return {
    fh_contacts: JOBS,
    fh_clients: CLIENTS.map((c) => ({ ...c, user_id: USER, company_name: null, created_at: at(-90) })),
    fh_invoices: INVOICES,
    fh_payments: PAYMENTS,
    fh_change_orders: [],
    fh_quotes: [],
    fh_leads: [],
    fh_schedule: [],
    fh_notes: [],
    ...over
  }
}

type Send = { invoice_id: string; recipient_email: string }

/** Answers the PDF upload and the send function, and keeps what was asked. */
async function stubSends(context: BrowserContext) {
  await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/qa-invoice.pdf' } }))
  const sends: Send[] = []
  await context.route('**/api/send-invoice', async (route) => {
    sends.push(route.request().postDataJSON())
    await route.fulfill({ status: 200, json: { ok: true } })
  })
  return sends
}

async function phone(page: Page) {
  await page.setViewportSize(PHONE)
  await page.clock.setFixedTime(NOW)
}

const onPhone = (name: string) => name.startsWith('mobile')

// A backend that keeps what it is told, as the real one does: reads of
// fh_invoices come from this list, and the send stub marks the invoice
// the way netlify/functions/send-invoice.js does: a draft is marked sent
// with its term counted from the send (dueOnSend), and an invoice that was
// already out is marked reminded.
async function keepInvoices(context: BrowserContext, rows: Array<Record<string, unknown>>) {
  const invoices = rows.map((row) => ({ ...row }))
  await context.route('**/rest/v1/fh_invoices*', async (route) => {
    const request = route.request()
    if (request.method() !== 'GET' && request.method() !== 'HEAD') return route.fallback()
    const response = restResponse(request.url(), { method: request.method(), headers: request.headers(), tables: { fh_invoices: invoices } })
    await route.fulfill({ status: response.status, body: response.body, contentType: 'application/json', headers: response.headers })
  })
  await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/qa-invoice.pdf' } }))
  const sends: Send[] = []
  await context.route('**/api/send-invoice', async (route) => {
    const body = route.request().postDataJSON()
    sends.push(body)
    const row = invoices.find((i) => i.id === body.invoice_id)!
    const reminder = ['sent', 'overdue', 'viewed'].includes(String(row.status))
    const dueAt = row.status === 'draft' ? dueOnSend(row as { created_at?: string; due_at?: string }, NOW.toISOString()) : null
    if (row.status !== 'paid') Object.assign(row, { status: 'sent', issued_at: row.issued_at || NOW.toISOString(), ...(dueAt ? { due_at: dueAt } : {}) })
    if (reminder) row.last_reminded_at = NOW.toISOString()
    row.updated_at = NOW.toISOString()
    await route.fulfill({ status: 200, json: { ok: true, sent_at: NOW.toISOString(), reminder } })
  })
  return sends
}

// flows-ops-4: in a job's Invoices list each row ended in a strip of icons
// with no words, and one tap on the paper plane emailed the customer at
// once. Every control now says what it does, and the email goes out only
// on a second tap, after the button has shown the address it will go to.
test.describe('flows-ops-4: a job invoice row never emails on one tap', () => {
  test('job invoice badges and actions stay clear of each other', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: tables() })
    const mobile = onPhone(testInfo.project.name)
    if (mobile) await phone(page)
    else await page.clock.setFixedTime(NOW)
    await page.goto('/jobs/c-tuttle?tab=draws', { waitUntil: 'domcontentloaded' })
    const rows = page.locator('.fh-draws-row')
    await expect(rows).toHaveCount(2, { timeout: 30_000 })
    await expect(rows.getByText('Paid', { exact: true })).toBeVisible()
    await expect(rows.getByRole('link', { name: /^Edit/ })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    for (const width of mobile ? [320, 360, 390] : [1280]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(rows.locator('.fh-draws-row__status')).toHaveCount(2)
      const overlaps = await rows.evaluateAll(list => list.flatMap(row => {
        const targets = Array.from(row.querySelectorAll('.fh-draws-row__status, a, button'))
        const boxes = targets.map(el => ({ label: el.textContent, box: el.getBoundingClientRect() }))
        return boxes.flatMap(({ label, box }, i) => boxes.slice(i + 1)
          .filter(({ box: b }) => box.left < b.right && b.left < box.right && box.top < b.bottom && b.top < box.bottom)
          .map(other => `${label} overlaps ${other.label}`))
      }))
      expect(overlaps, `Invoice actions at ${width}px`).toEqual([])
    }
  })

  test('every control in a row has words, and Email asks for a second tap with the address', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: tables() })
    const sends = await stubSends(context)
    // 390 by 844 on the phone project, the desktop window on the other.
    if (onPhone(testInfo.project.name)) await phone(page)
    else await page.clock.setFixedTime(NOW)
    await page.goto('/jobs/c-tuttle?tab=draws', { waitUntil: 'domcontentloaded' })
    const rows = page.locator('.fh-draws-row')
    await expect(rows).toHaveCount(2, { timeout: 30_000 })

    // Every button and link in every row shows text a person can read.
    const wordless = await rows.evaluateAll((list) => list.flatMap((row) =>
      Array.from(row.querySelectorAll<HTMLElement>('button, a'))
        .filter((control) => control.innerText.trim().length < 2)
        .map((control) => control.getAttribute('aria-label') || control.outerHTML.slice(0, 80))
    ))
    expect(wordless, 'controls with no visible words').toEqual([])

    // Each one is a full size target.
    const small = await rows.evaluateAll((list) => list.flatMap((row) =>
      Array.from(row.querySelectorAll<HTMLElement>('button, a'))
        .map((control) => ({ name: control.innerText.trim(), box: control.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 44 || box.width < 44)
        .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`)
    ))
    expect(small, 'controls under 44 px').toEqual([])

    // One tap on Email on the invoice that is already sent: nothing goes.
    const sent = rows.filter({ hasText: 'Final balance' })
    await sent.getByRole('button', { name: /^Email/ }).click()
    const armed = sent.getByRole('button', { name: 'Tap again to email lena.tuttle@example.com' })
    await expect(armed).toBeVisible()
    await page.waitForTimeout(900)
    expect(sends, 'one tap sends nothing').toHaveLength(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // The second tap on the same control sends it there.
    await armed.click()
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
    expect(sends[0].invoice_id).toBe('inv-tuttle-2')
    expect(sends[0].recipient_email).toBe('lena.tuttle@example.com')
  })

  // After review: the armed Email looked exactly like a resting one, the
  // same white fill and grey outline, so "this sends on the next tap" did
  // not stand out. An armed button now carries a 2 px coloured edge and a
  // tint, in Day and Night.
  for (const mode of ['day', 'night'] as const) {
    test(`an armed Email looks armed in ${mode}`, async ({ context, page }, testInfo) => {
      test.skip(!onPhone(testInfo.project.name), 'phone layout')
      await signIn(context, { mode, tables: tables() })
      await stubSends(context)
      await phone(page)
      await page.goto('/jobs/c-tuttle?tab=draws', { waitUntil: 'domcontentloaded' })
      const sent = page.locator('.fh-draws-row').filter({ hasText: 'Final balance' })
      const email = sent.getByRole('button', { name: /^Email/ })
      await expect(email).toBeVisible({ timeout: 30_000 })
      const look = (locator: typeof email) => locator.evaluate((el) => {
        const cs = getComputedStyle(el)
        return { edge: cs.borderTopWidth, fill: cs.backgroundColor }
      })
      const resting = await look(email)
      expect(resting.edge).toBe('1px')
      await email.click()
      const armed = sent.getByRole('button', { name: /^Tap again to email/ })
      await expect(armed).toBeVisible()
      const now = await look(armed)
      expect(now.edge, 'an armed button has a heavier edge').toBe('2px')
      expect(now.fill, 'and a fill of its own').not.toBe(resting.fill)
      expect(await contrastOf(armed, 'border'), 'its edge reads at 3 to 1').toBeGreaterThanOrEqual(3)
      expect(await contrastOf(armed), 'its words read at 4.5 to 1').toBeGreaterThanOrEqual(4.5)
      // The resting PDF beside it keeps the quiet look.
      expect((await look(sent.getByRole('button', { name: /^PDF/ }))).edge).toBe('1px')
    })
  }

  test('a fast double tap on Email sends nothing, and the wait wears off', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    const sends = await stubSends(context)
    await phone(page)
    await page.goto('/jobs/c-tuttle?tab=draws', { waitUntil: 'domcontentloaded' })
    const sent = page.locator('.fh-draws-row').filter({ hasText: 'Final balance' })
    const email = sent.getByRole('button', { name: /^(Email|Tap again to email)/ })
    await expect(email).toBeVisible({ timeout: 30_000 })
    await email.dblclick()
    await page.waitForTimeout(900)
    expect(sends, 'a double tap sends nothing').toHaveLength(0)
    // The double tap leaves it armed, with the address on it.
    await expect(sent.getByRole('button', { name: 'Tap again to email lena.tuttle@example.com' })).toBeVisible()
    // A tap anywhere else puts it back to resting and sends nothing. It no
    // longer goes back on a clock (a11y-1).
    await page.locator('#fh-main h1').first().click()
    await expect(sent.getByRole('button', { name: /^Tap again to email/ })).toHaveCount(0)
    await expect(sent.getByRole('button', { name: /^Email/ })).toBeVisible()
    expect(sends).toHaveLength(0)
  })
})

// flows-ops-3: New invoice opened with no Due chosen, saved due_at null, and
// an invoice with no due date was never shown as overdue. A new invoice now
// starts on a term (on receipt, or the one used last on this device), shows
// the day that makes it due, and always saves a due date.
test.describe('flows-ops-3: a new invoice always has a due date', () => {
  async function openNew(page: Page, jobId = 'c-kessler') {
    await page.goto(`/invoices/new?job=${jobId}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue(/.+/, { timeout: 30_000 })
    await expect(page.getByLabel('Amount')).toHaveValue(/\d/, { timeout: 30_000 })
  }
  const dueChips = (page: Page) => page.getByRole('group', { name: 'Due' }).getByRole('button')
  const pressed = (page: Page) => page.getByRole('group', { name: 'Due' }).locator('button[aria-pressed="true"]')

  function invoicePosts(page: Page) {
    const posts: Array<{ due_at: string | null }> = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/rest/v1/fh_invoices')) posts.push(request.postDataJSON())
    })
    return posts
  }

  test('Due starts on receipt, shows the day, and Save sends a due date', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    await phone(page)
    const posts = invoicePosts(page)
    await openNew(page)
    await expect(dueChips(page)).toHaveCount(4)
    await expect(pressed(page)).toHaveCount(1)
    await expect(pressed(page)).toHaveText('On receipt')
    await expect(page.getByText('Due today, Dec 1.', { exact: true })).toBeVisible()

    // Tapping the chosen term again does not clear it.
    await pressed(page).click()
    await expect(pressed(page)).toHaveCount(1)
    await expect(pressed(page)).toHaveText('On receipt')

    await page.getByRole('button', { name: 'Save invoice' }).click()
    await expect.poll(() => posts.length, { timeout: 30_000 }).toBe(1)
    expect(posts[0].due_at, 'the saved invoice has a due date').toBeTruthy()
    expect(new Date(posts[0].due_at!).toLocaleDateString('en-US', { timeZone: 'America/Chicago' })).toBe('12/1/2026')
  })

  test('the term used last on this device starts the next invoice', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    await phone(page)
    const posts = invoicePosts(page)
    await openNew(page)
    await dueChips(page).filter({ hasText: '14 days' }).click()
    await expect(pressed(page)).toHaveText('14 days')
    await expect(page.getByText('Due Dec 15.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Save invoice' }).click()
    await expect.poll(() => posts.length, { timeout: 30_000 }).toBe(1)
    expect(new Date(posts[0].due_at!).toLocaleDateString('en-US', { timeZone: 'America/Chicago' })).toBe('12/15/2026')
    await expect(page).toHaveURL(/\/invoices\/inv-/, { timeout: 30_000 })

    await openNew(page, 'c-oak')
    await expect(pressed(page)).toHaveCount(1)
    await expect(pressed(page)).toHaveText('14 days')
  })

  // After review: the job's Invoices list showed the stored status, so an
  // invoice 4 days past due read Sent there while its own screen, Money and
  // Today said overdue; a draft showed a due day that may pass before it
  // is sent. The list now reads each invoice the way its own screen does.
  test("the job's Invoices list says overdue, and a draft says its term", async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    await phone(page)
    await page.goto('/jobs/c-oak?tab=draws', { waitUntil: 'domcontentloaded' })
    const late = page.locator('.fh-draws-row').filter({ hasText: 'Mobilization and materials' })
    await expect(late.getByText('4 days overdue', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(late.getByText('Sent', { exact: true })).toHaveCount(0)
    expect(await contrastOf(late.getByText('4 days overdue', { exact: true }))).toBeGreaterThanOrEqual(4.5)

    await page.goto('/jobs/c-brennan?tab=draws', { waitUntil: 'domcontentloaded' })
    const draft = page.locator('.fh-draws-row').filter({ hasText: 'Insurance first check' })
    await expect(draft.getByText('Due 14 days after it is sent', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(draft.getByText('Draft', { exact: true })).toBeVisible()
    await nothingRunsOffTheSide(page, '/jobs/c-brennan?tab=draws')
  })

  test('an old invoice sent with no due date reads as overdue on its own screen', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const old = invoice({ id: 'inv-old', client_id: 'cl-oak', contact_id: 'c-oak', title: 'Mobilization and materials', amount: 13860, sequence_number: 1049, issued_at: at(-60), due_at: null, created_at: at(-60) })
    await signIn(context, { tables: tables({ fh_invoices: [old] }) })
    await phone(page)
    await page.goto('/invoices/inv-old', { waitUntil: 'domcontentloaded' })
    const hero = page.locator('.fhinv-hero')
    await expect(hero.getByText('60 days overdue', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(hero.getByText('Sent Oct 2, due on receipt', { exact: true })).toBeVisible()
    // Money lists it under Overdue, and Today asks about it.
    await page.goto('/invoices', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('region', { name: 'Overdue' }).getByRole('link', { name: /Oak Hollow Community Church/ }).first()).toBeVisible({ timeout: 30_000 })
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Oak Hollow Community Church invoice is 60 days overdue')).toBeVisible({ timeout: 30_000 })
  })

  // After review: the due date counted from the day the draft was saved,
  // so a draft saved On receipt and sent two days later arrived two days
  // overdue and Today chased it at once. A draft says its term, and the
  // term counts from the day it goes out.
  test('a draft saved On receipt two days ago is due the day it goes out', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const draft = invoice({ id: 'inv-kessler-2', client_id: 'cl-kessler', contact_id: 'c-kessler', title: 'Progress draw', amount: 6000, status: 'draft', sequence_number: 1055, issued_at: null, created_at: at(-2), due_at: at(-2) })
    const rows = [...INVOICES, draft]
    await signIn(context, { tables: tables({ fh_invoices: rows }) })
    const sends = await keepInvoices(context, rows)
    await phone(page)
    await page.goto('/invoices/inv-kessler-2', { waitUntil: 'domcontentloaded' })
    const hero = page.locator('.fhinv-hero')
    // Before it goes out, the term, not a day that has already passed.
    await expect(hero.getByText('Due on receipt', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(hero).not.toContainText('Nov 29')

    await page.getByRole('button', { name: 'Send invoice', exact: true }).click()
    // Every send to a customer asks for a second tap that names the address (flows-ops-x2).
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: /^Tap again to email/ }).click()
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
    await expect(hero.getByText('Sent Dec 1, due Dec 1', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(hero.locator('.fhc-chip')).toHaveText('Sent')
    await expect(hero).not.toContainText(/overdue/)
    // Today does not chase it.
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Oak Hollow Community Church invoice is 4 days overdue')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/Kessler Farm Supply invoice is .* overdue/)).toHaveCount(0)
  })
})

// flows-ops-12 and craft-phone-18: the invoice screen stacked seven full
// width buttons under a text box. Collect payment was the gold one even on
// a draft that had never been sent, and the customer's address was not on
// the screen until after the email had gone. The screen now follows the
// quote screen: one filled button for the likely next step (Send on a
// draft, Collect payment once sent, none once paid), the rest as a list of
// rows, the address printed before any tap, and Void at the bottom.
test.describe('flows-ops-12 and craft-phone-18: the invoice screen has one main button and a tidy list', () => {
  async function openInvoice(page: Page, id: string) {
    await page.goto(`/invoices/${id}`, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('.fhinv-actions')).toBeVisible({ timeout: 30_000 })
  }
  const screen = (page: Page) => page.locator('.fhinv')
  // The words on every filled (gold) button on the screen.
  const filled = (page: Page) => screen(page).locator('.fhc-btn--primary').allInnerTexts()
  // Every control on the screen in reading order, by its words.
  const controls = (page: Page) => screen(page).evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>('a, button, textarea, input'))
      .filter((el) => el.getBoundingClientRect().height > 0)
      .map((el) => (el.querySelector('.fhc-row__title')?.textContent || el.getAttribute('aria-label') || el.innerText || el.tagName).trim().split('\n')[0]))
  const topOf = async (page: Page, locator: ReturnType<Page['locator']>) => (await locator.boundingBox())!.y

  test('a draft leads with Send and names the address before any tap', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: tables() })
    const sends = await stubSends(context)
    // 390 by 844 on the phone project, the desktop window on the other.
    if (onPhone(testInfo.project.name)) await phone(page)
    else await page.clock.setFixedTime(NOW)
    await openInvoice(page, 'inv-brennan-1')

    expect(await filled(page), 'the one filled button').toEqual(['Send invoice'])
    await expect(page.locator('.fhinv-hero').getByText('Sends to colin.brennan@example.com', { exact: true })).toBeVisible()
    // Collect payment is still one tap away, as a row.
    const collect = page.locator('.fhinv-actions').getByRole('link', { name: 'Collect payment', exact: true })
    await expect(collect).toHaveAttribute('href', '/invoices/inv-brennan-1/payment')
    await expect(collect).not.toHaveClass(/fhc-btn/)
    expect(sends).toHaveLength(0)

    await page.getByRole('button', { name: 'Send invoice', exact: true }).click()
    // Every send to a customer asks for a second tap that names the address (flows-ops-x2).
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: /^Tap again to email/ }).click()
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
    expect(sends[0].recipient_email).toBe('colin.brennan@example.com')
  })

  test('a draft with no email says so and points at the client instead of sending', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const noEmail = { ...client('cl-brennan'), email: null }
    const jobs = JOBS.map((j) => j.id === 'c-brennan' ? { ...j, email: null, fh_clients: noEmail } : j)
    const invoices = INVOICES.map((i) => i.id === 'inv-brennan-1' ? { ...i, fh_clients: noEmail } : i)
    const clients = CLIENTS.map((c) => ({ ...(c.id === 'cl-brennan' ? noEmail : c), user_id: USER, company_name: null, created_at: at(-90) }))
    await signIn(context, { tables: tables({ fh_contacts: jobs, fh_invoices: invoices, fh_clients: clients }) })
    const sends = await stubSends(context)
    await phone(page)
    await openInvoice(page, 'inv-brennan-1')
    const hero = page.locator('.fhinv-hero')
    await expect(hero.getByText('No email on file.')).toBeVisible()
    const add = hero.getByRole('link', { name: 'Add an email' })
    await expect(add).toHaveAttribute('href', '/clients/cl-brennan')
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const send = page.getByRole('button', { name: 'Send invoice', exact: true })
    await expect(send).toBeDisabled()
    await expect(send).toHaveAccessibleDescription(/No email on file/)
    await send.click({ force: true })
    await page.waitForTimeout(500)
    expect(sends).toHaveLength(0)
  })

  test('a sent invoice leads with Collect payment, lists the rest as rows, and ends with Void', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: tables() })
    if (onPhone(testInfo.project.name)) await phone(page)
    else await page.clock.setFixedTime(NOW)
    await openInvoice(page, 'inv-oak-1')

    expect(await filled(page), 'the one filled button').toEqual(['Collect payment'])
    // No stack of outlined buttons: everything else is a row or sits apart.
    await expect(screen(page).locator('.fhc-btn--secondary')).toHaveCount(0)
    await expect(page.locator('.fhinv-hero').getByText('Sends to facilities@oakhollow.example.org', { exact: true })).toBeVisible()

    const rows = page.locator('.fhinv-actions .fhc-row__title')
    await expect(rows).toHaveText(['Resend', 'Remind', 'PDF', 'Share link', 'Open job'])
    // Each row is a full size target and names itself by its title.
    for (const name of ['Resend', 'PDF', 'Share link']) {
      const row = page.locator('.fhinv-actions').getByRole('button', { name, exact: true })
      expect((await row.boundingBox())!.height, `${name} row height`).toBeGreaterThanOrEqual(44)
    }
    await expect(page.locator('.fhinv-actions').getByRole('button', { name: 'Resend', exact: true })).toHaveAccessibleDescription(/facilities@oakhollow\.example\.org/)

    // Collect payment sits above the description, within reach of a thumb.
    const collect = page.locator('.fhinv-actions').getByRole('link', { name: 'Collect payment', exact: true })
    const description = page.getByLabel('Description, shows on the invoice')
    expect(await topOf(page, collect)).toBeLessThan(await topOf(page, description))
    expect(await topOf(page, collect), 'Collect payment is on the first screen').toBeLessThan(page.viewportSize()!.height - 150)

    // Void is the last control on the screen.
    const order = await controls(page)
    expect(order[order.length - 1]).toBe('Void')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('a paid invoice has nothing loud', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    await phone(page)
    await openInvoice(page, 'inv-tuttle-1')
    expect(await filled(page)).toEqual([])
    await expect(page.locator('.fhinv-actions .fhc-row__title')).toHaveText(['PDF', 'Share link', 'Open job'])
    await expect(page.getByRole('button', { name: 'Void', exact: true })).toHaveCount(0)
    await expect(page.locator('.fhinv-hero').getByText(/Sends to/)).toHaveCount(0)
  })

  for (const mode of ['day', 'night'] as const) {
    test(`the address and the rows read clearly in ${mode}`, async ({ context, page }, testInfo) => {
      test.skip(!onPhone(testInfo.project.name), 'phone layout')
      await signIn(context, { mode, tables: tables() })
      await phone(page)
      await openInvoice(page, 'inv-oak-1')
      expect(await contrastOf(page.locator('.fhinv-hero__to')), 'address line').toBeGreaterThanOrEqual(4.5)
      expect(await contrastOf(page.locator('.fhinv-actions .fhc-row__title').first()), 'row title').toBeGreaterThanOrEqual(4.5)
      expect(await contrastOf(page.locator('.fhinv-actions .fhc-row__sub').first()), 'row subline').toBeGreaterThanOrEqual(4.5)
      expect(await contrastOf(page.locator('.fhinv-actions .fhinv-chevron').first()), 'chevron').toBeGreaterThanOrEqual(3)
      await nothingRunsOffTheSide(page, `/invoices/inv-oak-1 in ${mode}`)
    })
  }

  // The statement's email, the other send flows-ops-12 names: the address
  // is on the screen before Email statement is tapped.
  test('a statement names the address before Email statement is tapped', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    const posts: string[] = []
    await context.route('**/api/send-statement', async (route) => {
      posts.push(route.request().postData() || '')
      await route.fulfill({ status: 200, json: { ok: true } })
    })
    await phone(page)
    await page.goto('/clients/cl-oak/statement', { waitUntil: 'domcontentloaded' })
    const send = page.getByRole('button', { name: 'Email statement' })
    await expect(send).toBeVisible({ timeout: 30_000 })
    const line = page.getByText('Sends to facilities@oakhollow.example.org', { exact: true })
    await expect(line).toBeVisible()
    // Right above the button it describes.
    expect((await line.boundingBox())!.y).toBeLessThan((await send.boundingBox())!.y)
    await expect(send).toHaveAccessibleDescription(/facilities@oakhollow\.example\.org/)
    expect(await contrastOf(line)).toBeGreaterThanOrEqual(4.5)
    expect(posts).toHaveLength(0)
    await nothingRunsOffTheSide(page, '/clients/cl-oak/statement')
  })

  test('a statement for a client with no email says so and links to the client', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const clients = CLIENTS.map((c) => ({ ...c, email: c.id === 'cl-oak' ? null : c.email, user_id: USER, company_name: null, created_at: at(-90) }))
    await signIn(context, { tables: tables({ fh_clients: clients }) })
    await phone(page)
    await page.goto('/clients/cl-oak/statement', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Email statement' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('No email on file.')).toBeVisible()
    const add = page.locator('.fhcs').getByRole('link', { name: 'Add an email' })
    await expect(add).toHaveAttribute('href', '/clients/cl-oak')
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  })

  test('the rows fit a 320 px phone', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    await page.setViewportSize({ width: 320, height: 568 })
    await page.clock.setFixedTime(NOW)
    await openInvoice(page, 'inv-oak-1')
    await nothingRunsOffTheSide(page, '/invoices/inv-oak-1 at 320 px')
  })
})

// flows-ops-9: a job had two ways to make an invoice with different words,
// fields and defaults: Invoice this (the New invoice screen) and Add draw
// (a form inside the Invoices tab that could also mark an invoice sent
// without sending it). The tab's button now opens the same New invoice
// screen, and the tab calls the record an invoice, as every other screen
// does.
test.describe('flows-ops-9: a job has one way to make an invoice', () => {
  test('the Invoices tab opens New invoice for the job and holds no form', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: tables() })
    if (onPhone(testInfo.project.name)) await phone(page)
    else await page.clock.setFixedTime(NOW)
    await page.goto('/jobs/c-kessler?tab=draws', { waitUntil: 'domcontentloaded' })
    const tab = page.locator('.fh-draws')
    await expect(tab.locator('.fh-draws-row')).toHaveCount(1, { timeout: 30_000 })

    // One word for the record, the one the rest of the app uses.
    await expect(tab).not.toContainText(/draw/i)
    await expect(tab.getByText('Invoices', { exact: false }).first()).toBeVisible()
    // No form lives in the tab.
    await expect(tab.locator('input, textarea, select')).toHaveCount(0)
    await expect(tab.getByRole('button', { name: /add draw/i })).toHaveCount(0)

    const create = tab.getByRole('link', { name: 'New invoice' })
    await expect(create).toHaveAttribute('href', '/invoices/new?job=c-kessler')
    expect((await create.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await create.click()
    await expect(page).toHaveURL(/\/invoices\/new\?job=c-kessler$/)
    await expect(page.getByRole('heading', { level: 1, name: 'New invoice' })).toBeVisible()
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Kessler Farm Supply', { timeout: 30_000 })
    // The same defaults Invoice this gives: what is left to invoice, and a due date.
    await expect(page.getByLabel('Amount')).toHaveValue('22,260.00')
    await expect(page.getByRole('group', { name: 'Due' }).locator('button[aria-pressed="true"]')).toHaveCount(1)
  })

  // After review: only the create half was one screen. Edit on a row still
  // opened a second form inside the tab, with 42 px inputs, a Due field cut
  // off at the card's edge on a phone, and Draft, Sent and Overdue chips
  // that marked an invoice sent without sending it. Edit now opens the
  // invoice's own edit screen, and a paid invoice offers no Edit, as on its
  // own screen.
  test('Edit on a row opens the invoice edit screen, and the tab never holds a form', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: tables() })
    if (onPhone(testInfo.project.name)) await phone(page)
    else await page.clock.setFixedTime(NOW)
    await page.goto('/jobs/c-tuttle?tab=draws', { waitUntil: 'domcontentloaded' })
    const tab = page.locator('.fh-draws')
    await expect(tab.locator('.fh-draws-row')).toHaveCount(2, { timeout: 30_000 })
    // The paid deposit keeps its amount and status: nothing to edit here.
    const paid = tab.locator('.fh-draws-row').filter({ hasText: 'Deposit' })
    await expect(paid.getByRole('link', { name: /^Edit/ })).toHaveCount(0)
    await expect(paid.getByRole('button', { name: /^Edit/ })).toHaveCount(0)

    const edit = tab.locator('.fh-draws-row').filter({ hasText: 'Final balance' }).getByRole('link', { name: 'Edit Final balance' })
    await expect(edit).toHaveAttribute('href', '/invoices/inv-tuttle-2/edit')
    expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await edit.click()
    await expect(page).toHaveURL(/\/invoices\/inv-tuttle-2\/edit$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Edit invoice' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByLabel('Amount')).toHaveValue('9,030.00', { timeout: 30_000 })
    // No status picker: an invoice becomes sent only by being sent.
    for (const name of ['Draft', 'Sent', 'Overdue']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    await nothingRunsOffTheSide(page, '/invoices/inv-tuttle-2/edit')

    await page.goBack()
    await expect(tab.locator('.fh-draws-row')).toHaveCount(2, { timeout: 30_000 })
    await expect(tab.locator('input, textarea, select')).toHaveCount(0)
  })

  test('Invoice this on the job opens the very same screen', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'the phone job page carries Invoice this in its action bar')
    await signIn(context, { tables: tables() })
    await phone(page)
    await page.goto('/jobs/c-kessler', { waitUntil: 'domcontentloaded' })
    const cta = page.getByRole('button', { name: 'Invoice this' }).or(page.getByRole('link', { name: 'Invoice this' })).first()
    await expect(cta).toBeVisible({ timeout: 30_000 })
    await cta.click()
    await expect(page).toHaveURL(/\/invoices\/new\?job=c-kessler$/)
    await expect(page.getByLabel('Amount')).toHaveValue('22,260.00', { timeout: 30_000 })
  })
})

// flows-ops-14: New invoice offered only the full balance not yet invoiced,
// so a deposit or a draw had to be worked out and typed. Chips under the
// amount now fill a share of the contract or the balance, never more than
// what is left to invoice, and name the invoice to match.
test.describe('flows-ops-14: the amount field offers the useful amounts', () => {
  const quick = (page: Page) => page.getByRole('group', { name: 'Quick amounts' })
  async function openNew(page: Page, jobId: string) {
    await page.goto(`/invoices/new?job=${jobId}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue(/.+/, { timeout: 30_000 })
    await expect(quick(page)).toBeVisible({ timeout: 30_000 })
  }

  test('a share of the contract or the balance is one tap', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    await phone(page)
    // Kessler: a $31,800.00 contract with $9,540.00 invoiced.
    await openNew(page, 'c-kessler')
    const amount = page.getByLabel('Amount')
    const description = page.getByLabel('Description')
    await expect(quick(page).getByRole('button')).toHaveText(['10%', '25%', '50%', 'Balance'])
    await expect(page.getByText('$22,260.00 of the $31,800.00 contract is not invoiced yet.', { exact: true })).toBeVisible()

    // It opens on the balance, named as the last bill of the job. The
    // Amount is at rest, so it reads as money (forms-6); a chip fills it
    // without focusing it, so it stays at rest.
    await expect(amount).toHaveValue('22,260.00')
    await expect(quick(page).locator('button[aria-pressed="true"]')).toHaveText('Balance')
    await expect(description).toHaveValue('Final balance')

    await quick(page).getByRole('button', { name: '25%' }).click()
    await expect(amount).toHaveValue('7,950.00')
    await expect(description).toHaveValue('Draw 2')
    await expect(quick(page).locator('button[aria-pressed="true"]')).toHaveText('25%')

    await quick(page).getByRole('button', { name: '50%' }).click()
    await expect(amount).toHaveValue('15,900.00')
    await quick(page).getByRole('button', { name: '10%' }).click()
    await expect(amount).toHaveValue('3,180.00')
    await quick(page).getByRole('button', { name: 'Balance' }).click()
    await expect(amount).toHaveValue('22,260.00')
    await expect(description).toHaveValue('Final balance')

    // A typed amount belongs to no chip, and typed words are kept.
    await amount.fill('1234.56')
    await expect(quick(page).locator('button[aria-pressed="true"]')).toHaveCount(0)
    await description.fill('North wall footing')
    await quick(page).getByRole('button', { name: '25%' }).click()
    await expect(amount).toHaveValue('7,950.00')
    await expect(description).toHaveValue('North wall footing')

    // Every chip is a full size target.
    for (const box of await quick(page).getByRole('button').evaluateAll((list) => list.map((b) => b.getBoundingClientRect().height))) {
      expect(box).toBeGreaterThanOrEqual(44)
    }
    await nothingRunsOffTheSide(page, '/invoices/new?job=c-kessler')
  })

  test('no chip fills more than what is left to invoice', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    // A $10,000.00 contract with $7,000.00 invoiced: half would be too much.
    const nearlyDone = job({ id: 'c-near', client_id: 'cl-oak', job_title: 'Curb repair', amount: 10000 })
    const billed = invoice({ id: 'inv-near-1', client_id: 'cl-oak', contact_id: 'c-near', title: 'Deposit', amount: 7000, status: 'paid' })
    await signIn(context, { tables: tables({ fh_contacts: [...JOBS, nearlyDone], fh_invoices: [...INVOICES, billed] }) })
    await phone(page)
    await openNew(page, 'c-near')
    await expect(quick(page).getByRole('button')).toHaveText(['10%', '25%', 'Balance'])
    await quick(page).getByRole('button', { name: 'Balance' }).click()
    await expect(page.getByLabel('Amount')).toHaveValue('3,000.00')
  })

  test('a job that is fully invoiced offers none', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    await phone(page)
    await page.goto('/invoices/new?job=c-tuttle', { waitUntil: 'domcontentloaded' })
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Graham and Lena Tuttle', { timeout: 30_000 })
    await expect(quick(page)).toHaveCount(0)
    await expect(page.getByLabel('Amount')).toHaveValue('')
  })
})

// flows-sales-m3: a quote whose terms ask for a deposit became a job, and
// the job's first invoice opened with the whole contract. It now opens on
// the deposit the customer was shown, named Deposit.
test.describe('flows-sales-m3: the first invoice of a job offers the deposit from its quote', () => {
  const quick = (page: Page) => page.getByRole('group', { name: 'Quick amounts' })
  const driveway = job({ id: 'c-drive', client_id: 'cl-brennan', job_title: 'Concrete driveway', amount: 11925, terms_text: '30% deposit, balance due on completion.' })

  test('it opens on the deposit, named Deposit, with the full balance one tap away', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables({ fh_contacts: [...JOBS, driveway] }) })
    await phone(page)
    await page.goto('/invoices/new?job=c-drive', { waitUntil: 'domcontentloaded' })
    await expect(quick(page)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByLabel('Amount')).toHaveValue('3,577.50')
    await expect(page.getByLabel('Description')).toHaveValue('Deposit')
    await expect(quick(page).getByRole('button')).toHaveText(['Deposit', '10%', '25%', '50%', 'Balance'])
    await expect(quick(page).locator('button[aria-pressed="true"]')).toHaveText('Deposit')
    await expect(page.getByText('The payment terms ask for a $3,577.50 deposit. Nothing on the $11,925.00 contract is invoiced yet.', { exact: true })).toBeVisible()

    await quick(page).getByRole('button', { name: 'Balance' }).click()
    await expect(page.getByLabel('Amount')).toHaveValue('11,925.00')
    await expect(page.getByLabel('Description')).toHaveValue('Concrete driveway')
    await nothingRunsOffTheSide(page, '/invoices/new?job=c-drive')
  })

  test('once the deposit is invoiced the next invoice opens on the balance', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const deposit = invoice({ id: 'inv-drive-1', client_id: 'cl-brennan', contact_id: 'c-drive', title: 'Deposit', amount: 3577.5 })
    await signIn(context, { tables: tables({ fh_contacts: [...JOBS, driveway], fh_invoices: [...INVOICES, deposit] }) })
    await phone(page)
    await page.goto('/invoices/new?job=c-drive', { waitUntil: 'domcontentloaded' })
    await expect(quick(page)).toBeVisible({ timeout: 30_000 })
    await expect(quick(page).getByRole('button', { name: 'Deposit' })).toHaveCount(0)
    await expect(page.getByLabel('Amount')).toHaveValue('8,347.50')
    await expect(page.getByLabel('Description')).toHaveValue('Final balance')
  })

  test('a job that did not come from a quote and has no terms is offered no deposit', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const plain = job({ id: 'c-plain', client_id: 'cl-oak', job_title: 'Sidewalk patch', amount: 8000 })
    await signIn(context, { tables: tables({ fh_contacts: [...JOBS, plain] }) })
    await phone(page)
    await page.goto('/invoices/new?job=c-plain', { waitUntil: 'domcontentloaded' })
    await expect(quick(page)).toBeVisible({ timeout: 30_000 })
    await expect(quick(page).getByRole('button')).toHaveText(['10%', '25%', '50%', 'Balance'])
    await expect(page.getByLabel('Amount')).toHaveValue('8,000.00')
    await expect(page.getByLabel('Description')).toHaveValue('Sidewalk patch')
  })

  test('a quote with no written terms was shown the default half, so its job offers that', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const walk = job({ id: 'c-walk', client_id: 'cl-oak', job_title: 'Front walk', amount: 8000 })
    const quote = { id: 'q-walk', user_id: USER, org_id: 'org-1', client_id: 'cl-oak', title: 'Front walk', amount: 8000, status: 'approved', job_id: 'c-walk', terms_text: null, scope_text: null, exclusions_text: null, job_type: null, sent_at: at(-12), expires_at: null, change_request_note: null, change_requested_at: null, approved_version_id: null, lead_id: null, origin_contact_id: null, created_at: at(-20), updated_at: at(-10), fh_clients: client('cl-oak') }
    await signIn(context, { tables: tables({ fh_contacts: [...JOBS, walk], fh_quotes: [quote] }) })
    await phone(page)
    await page.goto('/invoices/new?job=c-walk', { waitUntil: 'domcontentloaded' })
    await expect(quick(page)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByLabel('Amount')).toHaveValue('4,000.00')
    await expect(page.getByLabel('Description')).toHaveValue('Deposit')
    await expect(quick(page).getByRole('button')).toHaveText(['Deposit', '10%', '25%', 'Balance'])
  })
})

// flows-ops-11: sending a reminder left no mark. The invoice, the job's
// list and Money read exactly as before, so the owner could not tell who
// had already been chased. The send function now records when an invoice
// that is already out is emailed again, and the screens say so.
test.describe('flows-ops-11: a reminder leaves a mark', () => {
  test('after Send reminder the invoice, the reminder screen, the job list and Money say it was reminded', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    const sends = await keepInvoices(context, INVOICES)
    await phone(page)

    // Before: nothing says reminded.
    await page.goto('/invoices/inv-oak-1', { waitUntil: 'domcontentloaded' })
    const hero = page.locator('.fhinv-hero')
    await expect(hero.getByText('Sent Nov 12, due Nov 27', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.fhinv')).not.toContainText(/reminded/i)

    await page.locator('.fhinv-actions').getByRole('link', { name: 'Remind', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Send a reminder' })).toBeVisible()
    await expect(page.locator('.fhinv-facts')).not.toContainText(/reminded/i)
    await page.getByRole('button', { name: 'Send reminder' }).click()
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)

    // Back on the invoice, the status line carries the mark.
    await expect(page).toHaveURL(/\/invoices\/inv-oak-1$/, { timeout: 30_000 })
    await expect(hero.getByText('Sent Nov 12, due Nov 27, reminded today', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.fhinv-actions').getByRole('link', { name: 'Remind', exact: true })).toHaveAccessibleDescription(/Last reminded today/)

    // The reminder screen says when the last one went, before another is sent.
    await page.locator('.fhinv-actions').getByRole('link', { name: 'Remind', exact: true }).click()
    const facts = page.locator('.fhinv-facts')
    await expect(facts.getByText('Last reminded', { exact: true })).toBeVisible()
    await expect(facts.getByText('Today', { exact: true })).toBeVisible()

    // The job's Invoices list and Money's Overdue list say so too.
    await page.goto('/jobs/c-oak?tab=draws', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('.fh-draws-row').filter({ hasText: 'Mobilization and materials' }).getByText('Reminded Dec 1', { exact: true })).toBeVisible({ timeout: 30_000 })
    await page.goto('/invoices', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('region', { name: 'Overdue' }).getByText(/reminded Dec 1/).first()).toBeVisible({ timeout: 30_000 })

    // Today keeps the debt on its list, says it was reminded, and offers Remind again.
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Oak Hollow Community Church invoice is 4 days overdue')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('$13,860.00, due Nov 27, reminded today', { exact: true })).toBeVisible()
    const again = page.getByRole('link', { name: /^Remind again, Oak Hollow Community Church/ })
    await expect(again).toHaveAttribute('href', '/invoices/inv-oak-1/remind')
    expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  })

  // The path the finding names, inside the app with no reload: Today,
  // Remind, Send reminder, and back on Today the row already says so. The
  // send refreshed only the invoice, so Today kept its old row for up to
  // 30 seconds.
  test('back on Today after Send reminder, the row says it was reminded without a reload', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    const sends = await keepInvoices(context, INVOICES)
    await phone(page)
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Oak Hollow Community Church invoice is 4 days overdue')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('$13,860.00, due Nov 27', { exact: true })).toBeVisible()
    await page.getByRole('link', { name: /^Remind, Oak Hollow Community Church/ }).click()
    await page.getByRole('button', { name: 'Send reminder' }).click()
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
    await expect(page).toHaveURL(/:\d+\/$/, { timeout: 30_000 })
    await expect(page.getByText('$13,860.00, due Nov 27, reminded today', { exact: true })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('link', { name: /^Remind again, Oak Hollow Community Church/ })).toBeVisible()
  })

  test('an invoice reminded last week says which day', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const reminded = INVOICES.map((i) => i.id === 'inv-oak-1' ? { ...i, last_reminded_at: at(-3) } : i)
    await signIn(context, { tables: tables({ fh_invoices: reminded }) })
    await phone(page)
    await page.goto('/invoices/inv-oak-1', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('.fhinv-hero').getByText('Sent Nov 12, due Nov 27, reminded Nov 28', { exact: true })).toBeVisible({ timeout: 30_000 })
    await nothingRunsOffTheSide(page, '/invoices/inv-oak-1 with a reminder')
  })

  test('a first send is not called a reminder', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: tables() })
    const sends = await keepInvoices(context, INVOICES)
    await phone(page)
    await page.goto('/invoices/inv-brennan-1', { waitUntil: 'domcontentloaded' })
    // A draft made yesterday due in 14 days: its term counts from the send.
    await expect(page.locator('.fhinv-hero').getByText('Due 14 days after it is sent', { exact: true })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Send invoice', exact: true }).click()
    // Every send to a customer asks for a second tap that names the address (flows-ops-x2).
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: /^Tap again to email/ }).click()
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
    await expect(page.locator('.fhinv-hero').getByText(/^Sent Dec 1, due Dec 15$/)).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.fhinv-hero')).not.toContainText(/reminded/i)
  })
})

// ---- Part 2: recording a payment ----

type Write = { table: string; verb: string; query: URLSearchParams; body: unknown }

/**
 * A backend that keeps what it is told, as the real one does: every REST
 * table answers from rows this test holds, so a payment saved on one
 * screen shows on the next, and Undo can take it back. Registered after
 * signIn, so it answers before the plain mock.
 */
async function keepTables(context: BrowserContext, seed: Record<string, object[]>) {
  const state: Record<string, Array<Record<string, unknown>>> = {}
  for (const [name, rows] of Object.entries(seed)) state[name] = rows.map((row) => ({ org_id: 'org-1', ...row }))
  const writes: Write[] = []
  await context.route((u) => u.hostname === 'qa-mock.supabase.co' && u.pathname.startsWith('/rest/v1/') && !u.pathname.includes('/rpc/'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const table = url.pathname.split('/rest/v1/')[1]
    if (!(table in state)) return route.fallback()
    const verb = request.method().toUpperCase()
    const headers = request.headers()
    if (verb === 'GET' || verb === 'HEAD') {
      const response = restResponse(request.url(), { method: verb, headers, tables: state })
      return route.fulfill({ status: response.status, body: response.body, contentType: 'application/json', headers: response.headers })
    }
    let body: unknown = null
    try { body = request.postDataJSON() } catch { /* a delete has none */ }
    writes.push({ table, verb, query: url.searchParams, body })
    const filters = new URLSearchParams(url.search)
    for (const key of ['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']) filters.delete(key)
    // Rows the filters pick, through the plain mock's own reading of them.
    const picked = () => {
      const response = restResponse(`${url.origin}${url.pathname}?${filters}`, { method: 'GET', headers: {}, tables: state })
      const ids = new Set((JSON.parse(response.body) as Array<{ id: string }>).map((row) => row.id))
      return state[table].filter((row) => ids.has(String(row.id)))
    }
    let out: Array<Record<string, unknown>> = []
    if (verb === 'POST') {
      for (const row of (Array.isArray(body) ? body : [body]) as Array<Record<string, unknown>>) {
        const existing = state[table].find((r) => r.id === row.id)
        if (existing) Object.assign(existing, row)
        else state[table].push({ org_id: 'org-1', created_at: NOW.toISOString(), ...row })
        out.push(existing ?? state[table][state[table].length - 1])
      }
    } else if (verb === 'PATCH') {
      out = picked()
      for (const row of out) Object.assign(row, body)
    } else if (verb === 'DELETE') {
      out = picked()
      state[table] = state[table].filter((row) => !out.includes(row))
    }
    if ((headers.accept || '').includes('vnd.pgrst.object')) {
      if (out.length !== 1) return route.fulfill({ status: 406, json: { code: 'PGRST116', message: 'no rows' } })
      return route.fulfill({ status: 200, json: out[0] })
    }
    return route.fulfill({ status: 200, json: out })
  })
  return { state, writes, of: (table: string, verb: string) => writes.filter((w) => w.table === table && w.verb === verb) }
}

const payingTables = () => tables({ fh_notifications: [] })

// forms-20 and forms-8: the payment form had two names and two rules. From
// a job it was Log payment, its check number hint was 1234 and an empty
// amount said "Enter an amount above zero."; from an invoice it was
// Collect payment, the hint was Optional and an empty amount just greyed
// the button with no word why. Both doors now open one form.
test.describe('forms-20 and forms-8: one payment form with one set of rules', () => {
  test('from a job and from an invoice it has the same title, fields and empty amount rule', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    await phone(page)
    const seen: Array<{ fields: string[]; placeholder: string | null }> = []
    for (const path of ['/jobs/c-kessler/payment', '/invoices/inv-kessler-1/payment']) {
      await page.goto(path, { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('heading', { level: 1, name: 'Collect payment' }), path).toBeVisible({ timeout: 30_000 })
      const amount = page.getByLabel('Amount', { exact: true })
      await expect(amount).not.toHaveValue('')
      const fields = await page.locator('form').first().evaluate((form) =>
        Array.from(form.querySelectorAll('label.fhc-field__label, legend, .fhpay-kind__label')).map((el) => (el.textContent || '').trim()))
      seen.push({ fields: fields.filter((f) => ['Amount', 'Method', 'Check number', 'Kind', 'Paid on'].includes(f)), placeholder: await page.getByLabel('Check number').getAttribute('placeholder') })

      // Method is five chips, so Cash or Check is one tap.
      const method = page.getByRole('group', { name: 'Method' })
      await expect(method.getByRole('button')).toHaveText(['Cash', 'Check', 'Card', 'ACH', 'Other'])

      // An empty amount keeps the button live and says what to do, on the field.
      await amount.fill('')
      const record = page.getByRole('button', { name: 'Record payment', exact: true })
      await expect(record, `${path}: the button stays live`).toBeEnabled()
      await record.click()
      await expect(amount).toHaveAttribute('aria-invalid', 'true')
      await expect(amount).toHaveAccessibleDescription('Enter an amount above zero.')
      await expect(amount).toBeFocused()
      await expect(page.getByText('Enter an amount above zero.', { exact: true })).toBeVisible()
    }
    expect(seen[0].fields, 'the same fields from both doors').toEqual(['Amount', 'Method', 'Check number', 'Paid on', 'Kind'])
    expect(seen[1]).toEqual(seen[0])
    expect(live.of('fh_payments', 'POST'), 'nothing was saved').toHaveLength(0)
  })

  test('a void invoice says why it takes no payment instead of greying the button', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const voided = INVOICES.map((i) => i.id === 'inv-oak-1' ? { ...i, status: 'void' } : i)
    await signIn(context, { tables: tables({ fh_invoices: voided }) })
    const live = await keepTables(context, tables({ fh_invoices: voided, fh_notifications: [] }))
    await phone(page)
    await page.goto('/invoices/inv-oak-1/payment', { waitUntil: 'domcontentloaded' })
    const record = page.getByRole('button', { name: /^Record/ })
    await expect(record).toBeEnabled({ timeout: 30_000 })
    await page.getByLabel('Amount', { exact: true }).fill('100')
    await record.click()
    await expect(page.getByLabel('Amount', { exact: true })).toHaveAccessibleDescription('This invoice is void, so it cannot take a payment.')
    expect(live.of('fh_payments', 'POST')).toHaveLength(0)
  })
})

// After review: the one payment form had grown (Kind chips on two rows, a
// note under them, the Payment for list and a three line lede), and Record
// had slid behind the phone's tab bar on the invoice door and below the
// fold on the job door, at 390 by 844 and on a 1440 by 900 desktop. The
// form is tightened so Record is on the first screen from both doors.
test.describe('the payment form keeps Record on the first screen', () => {
  const record = (page: Page) => page.locator('.fhnew-save .fhc-btn--primary')
  // True when a tap at the middle of the button lands on the button.
  const tappable = (page: Page) => record(page).evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return !!hit && el.contains(hit)
  })

  for (const path of ['/invoices/inv-kessler-1/payment', '/jobs/c-kessler/payment']) {
    test(`at 390 by 844 Record is clear of the tab bar on ${path}`, async ({ context, page }, testInfo) => {
      test.skip(!onPhone(testInfo.project.name), 'phone layout')
      await signIn(context, { tables: payingTables() })
      await phone(page)
      await page.goto(path, { waitUntil: 'domcontentloaded' })
      await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('9,540.00', { timeout: 30_000 })
      await expect(record(page)).toHaveText('Record $9,540.00')
      const button = (await record(page).boundingBox())!
      const dock = (await page.locator('.fhs-dock').boundingBox())!
      expect(button.y + button.height, 'Record ends above the tab bar').toBeLessThanOrEqual(dock.y)
      expect(await tappable(page), 'a tap on Record lands on Record').toBe(true)
    })
  }

  test('at 1440 by 900 Record is in view on the job door', async ({ context, page }, testInfo) => {
    test.skip(onPhone(testInfo.project.name), 'desktop layout')
    await signIn(context, { tables: payingTables() })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.clock.setFixedTime(NOW)
    await page.goto('/jobs/c-kessler/payment', { waitUntil: 'domcontentloaded' })
    await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('9,540.00', { timeout: 30_000 })
    const button = (await record(page).boundingBox())!
    expect(button.y + button.height, 'Record ends inside the window').toBeLessThanOrEqual(900)
    expect(await tappable(page)).toBe(true)
  })
})

// flows-ops-13: every payment started on Check and Other. A cash or card
// payment cost two extra taps each time, and left alone every payment was
// filed as Other, even on an invoice named Deposit or Final balance. The
// form now starts on the method used last on this phone, and Kind follows
// the invoice's name.
test.describe('flows-ops-13: the payment form remembers the method and follows the invoice', () => {
  const pressed = (page: Page, group: string) => page.getByRole('group', { name: group }).locator('button[aria-pressed="true"]')
  // Kind is one line until Change opens its chips.
  const kind = (page: Page) => page.locator('.fhpay-kind__value')

  test('Kind follows the invoice, and the method used last starts the next payment', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    await phone(page)

    // A deposit invoice starts on Deposit, a final balance on Final.
    await page.goto('/invoices/inv-tuttle-2/payment', { waitUntil: 'domcontentloaded' })
    await expect(kind(page)).toHaveText('Final', { timeout: 30_000 })
    await expect(pressed(page, 'Method')).toHaveText('Check')
    await page.goto('/invoices/inv-kessler-1/payment', { waitUntil: 'domcontentloaded' })
    await expect(kind(page)).toHaveText('Deposit', { timeout: 30_000 })
    await expect(page.getByRole('group', { name: 'Kind' })).toContainText('Kind Deposit, from the invoice name')

    // Cash is one tap, and it is what the next payment starts on.
    await page.getByRole('group', { name: 'Method' }).getByRole('button', { name: 'Cash', exact: true }).click()
    await page.getByRole('button', { name: 'Record $9,540.00', exact: true }).click()
    await expect.poll(() => live.of('fh_payments', 'POST').length, { timeout: 30_000 }).toBe(1)
    expect(live.of('fh_payments', 'POST')[0].body).toMatchObject({ method: 'cash', kind: 'deposit', invoice_id: 'inv-kessler-1' })
    await expect(page).toHaveURL(/\/invoices\/inv-kessler-1$/, { timeout: 30_000 })

    await page.goto('/invoices/inv-tuttle-2/payment', { waitUntil: 'domcontentloaded' })
    await expect(pressed(page, 'Method')).toHaveText('Cash', { timeout: 30_000 })
    await expect(kind(page)).toHaveText('Final')
    // From a job too: the method is the phone's, not the screen's.
    await page.goto('/jobs/c-oak/payment', { waitUntil: 'domcontentloaded' })
    await expect(pressed(page, 'Method')).toHaveText('Cash', { timeout: 30_000 })
  })

  test('an invoice whose name says nothing about its kind starts on Other', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    await phone(page)
    await page.goto('/invoices/inv-oak-1/payment', { waitUntil: 'domcontentloaded' })
    await expect(kind(page)).toHaveText('Other', { timeout: 30_000 })
    await expect(page.getByRole('group', { name: 'Kind' })).not.toContainText('from the invoice name')
  })

  test('Change opens the Kind chips in place, on the one chosen', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    await phone(page)
    await page.goto('/invoices/inv-kessler-1/payment', { waitUntil: 'domcontentloaded' })
    const change = page.getByRole('button', { name: 'Change kind, now Deposit' })
    await expect(change).toBeVisible({ timeout: 30_000 })
    expect((await change.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await change.click()
    await expect(pressed(page, 'Kind')).toHaveText('Deposit')
    await expect(pressed(page, 'Kind')).toBeFocused()
    await expect(page.getByRole('group', { name: 'Kind' })).toContainText('Set from the invoice name.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('group', { name: 'Kind' }).getByRole('button', { name: 'Progress', exact: true }).click()
    await page.getByRole('button', { name: 'Record $9,540.00', exact: true }).click()
    await expect.poll(() => live.of('fh_payments', 'POST').length, { timeout: 30_000 }).toBe(1)
    expect(live.of('fh_payments', 'POST')[0].body).toMatchObject({ kind: 'progress' })
  })
})

// flows-ops-m5: Log payment on a job offered the whole $31,800.00
// contract although only the $9,540.00 deposit had been billed, and the
// payment it saved was tied to no invoice, so the deposit's screen said no
// payment was linked to it. The job's payment form now starts on the
// invoice that is waiting and saves the payment against it; the whole
// balance is one tap away.
test.describe('flows-ops-m5: a job payment pays the invoice that is waiting', () => {
  const choice = (page: Page, name: RegExp) => page.getByRole('group', { name: 'Payment for' }).getByRole('button', { name })

  test('it starts on the open invoice, saves against it, and the invoice lists it', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    await phone(page)
    await page.goto('/jobs/c-kessler/payment', { waitUntil: 'domcontentloaded' })
    await expect(choice(page, /^Deposit, shop slab \$9,540\.00$/)).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
    await expect(choice(page, /^Whole job balance \$31,800\.00$/)).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('9,540.00')
    await expect(page.getByText('$9,540.00 still owed on this invoice.', { exact: true })).toBeVisible()
    await expect(page.locator('.fhpay-kind__value')).toHaveText('Deposit')

    await page.getByRole('button', { name: 'Record $9,540.00', exact: true }).click()
    await expect.poll(() => live.of('fh_payments', 'POST').length, { timeout: 30_000 }).toBe(1)
    expect(live.of('fh_payments', 'POST')[0].body).toMatchObject({ contact_id: 'c-kessler', invoice_id: 'inv-kessler-1', amount: 9540 })
    await expect(page).toHaveURL(/\/jobs\/c-kessler$/, { timeout: 30_000 })

    // The deposit's own screen lists the payment.
    await page.goto('/invoices/inv-kessler-1', { waitUntil: 'domcontentloaded' })
    const payments = page.getByRole('region', { name: 'Payments' })
    await expect(payments.getByText('$9,540.00', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(payments).not.toContainText('No payment is linked')
  })

  test('the whole job balance is one tap and pays the job', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    await phone(page)
    await page.goto('/jobs/c-kessler/payment', { waitUntil: 'domcontentloaded' })
    await choice(page, /^Whole job balance/).click()
    await expect(choice(page, /^Whole job balance/)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('31,800.00')
    await expect(page.getByText('$31,800.00 still owed on this job.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Record $31,800.00', exact: true }).click()
    await expect.poll(() => live.of('fh_payments', 'POST').length, { timeout: 30_000 }).toBe(1)
    expect(live.of('fh_payments', 'POST')[0].body).toMatchObject({ contact_id: 'c-kessler', invoice_id: null, amount: 31800 })
  })

  // After review: the chosen row was told apart only by a 5 per cent tint
  // and bold type, hard to see in Night. It now carries a check in ink.
  for (const mode of ['day', 'night'] as const) {
    test(`the chosen row is marked clearly in ${mode}`, async ({ context, page }, testInfo) => {
      test.skip(!onPhone(testInfo.project.name), 'phone layout')
      await signIn(context, { mode, tables: payingTables() })
      await phone(page)
      await page.goto('/jobs/c-kessler/payment', { waitUntil: 'domcontentloaded' })
      const chosen = choice(page, /^Deposit, shop slab/)
      await expect(chosen).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
      const mark = chosen.locator('svg')
      await expect(mark).toBeVisible()
      expect(await contrastOf(mark), 'the check against its row').toBeGreaterThanOrEqual(3)
      await expect(choice(page, /^Whole job balance/).locator('svg')).toHaveCount(0)
      // The mark follows the choice.
      await choice(page, /^Whole job balance/).click()
      await expect(choice(page, /^Whole job balance/).locator('svg')).toBeVisible()
      await expect(chosen.locator('svg')).toHaveCount(0)
    })
  }

  // After review: the form took its amount and Kind from the job's invoices
  // as this phone last read them. With the deposit paid from another phone
  // since, it opened on "Deposit, shop slab" at $9,540.00 and, once the
  // fresh list arrived, saved a second deposit against the job. It now
  // reads the job and its invoices again each time it opens.
  test('opened again after the deposit was paid elsewhere, it starts on what is owed now', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    await phone(page)
    await page.goto('/jobs/c-kessler/payment', { waitUntil: 'domcontentloaded' })
    await expect(choice(page, /^Deposit, shop slab/)).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })

    // Another phone records the deposit.
    live.state.fh_payments.push({ id: 'p-other-phone', user_id: USER, org_id: 'org-1', contact_id: 'c-kessler', invoice_id: 'inv-kessler-1', amount: 9540, method: 'check', reference: '4410', kind: 'deposit', paid_on: '2026-12-01', created_at: NOW.toISOString() })
    live.state.fh_invoices.find((r) => r.id === 'inv-kessler-1')!.status = 'paid'

    // Back to the job and into Log payment again, inside the app, well
    // within the time this phone keeps what it read.
    await goInApp(page, '/jobs/c-kessler')
    await expect(page).toHaveURL(/\/jobs\/c-kessler$/)
    await page.waitForTimeout(500)
    await goInApp(page, '/jobs/c-kessler/payment')
    const amount = page.getByLabel('Amount', { exact: true })
    await expect(amount).toHaveValue('22,260.00', { timeout: 15_000 })
    await expect(page.getByRole('group', { name: 'Payment for' })).toHaveCount(0)
    await expect(page.getByText('$22,260.00 still owed on this job.', { exact: true })).toBeVisible()
    await expect(page.locator('.fhpay-kind__value')).toHaveText('Other')
    await page.getByRole('button', { name: 'Record $22,260.00', exact: true }).click()
    await expect.poll(() => live.of('fh_payments', 'POST').length, { timeout: 30_000 }).toBe(1)
    expect(live.of('fh_payments', 'POST')[0].body).toMatchObject({ amount: 22260, invoice_id: null, kind: 'other' })
  })

  test('a job with no invoice waiting starts on its balance, as before', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    await phone(page)
    // Its only invoice is a draft that has not gone out.
    await page.goto('/jobs/c-brennan/payment', { waitUntil: 'domcontentloaded' })
    await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('17,850.00', { timeout: 30_000 })
    await expect(page.getByRole('group', { name: 'Payment for' })).toHaveCount(0)
    await expect(page.getByText('$17,850.00 still owed on this job.', { exact: true })).toBeVisible()
  })
})

// flows-ops-m3: one extra zero, $95,400.00 typed for a $9,540.00 deposit,
// was saved on a single tap. It marked the invoice paid and closed the
// job, the only warning was a grey line, and the toast had no Undo. An
// amount over what is owed now asks for a second tap and says by how
// much, and the toast after a save offers Undo, which takes the payment
// back and reopens what it settled.
test.describe('flows-ops-m3: an extra zero is caught, and a payment can be taken back', () => {
  test('an amount over what is owed says by how much and records only on a second tap', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    await phone(page)
    await page.goto('/invoices/inv-kessler-1/payment', { waitUntil: 'domcontentloaded' })
    const amount = page.getByLabel('Amount', { exact: true })
    await expect(amount).toHaveValue('9,540.00', { timeout: 30_000 })
    await amount.fill('95400')
    const warning = page.getByText('$85,860.00 more than the $9,540.00 still owed on this invoice.', { exact: true })
    await expect(warning).toBeVisible()
    expect(await contrastOf(warning), 'the warning reads clearly').toBeGreaterThanOrEqual(4.5)

    // A fast double tap is not a decision.
    await page.getByRole('button', { name: 'Record $95,400.00', exact: true }).dblclick()
    await page.waitForTimeout(900)
    expect(live.of('fh_payments', 'POST'), 'a double tap records nothing').toHaveLength(0)
    const again = page.getByRole('button', { name: 'Tap again to record $95,400.00', exact: true })
    await expect(again).toBeVisible()

    // Changing the amount starts over.
    await amount.fill('9540')
    await expect(page.getByRole('button', { name: 'Record $9,540.00', exact: true })).toBeVisible()
    await amount.fill('95400')
    await page.getByRole('button', { name: 'Record $95,400.00', exact: true }).click()
    await page.waitForTimeout(700)
    expect(live.of('fh_payments', 'POST'), 'one tap records nothing').toHaveLength(0)
    await again.click()
    await expect.poll(() => live.of('fh_payments', 'POST').length, { timeout: 30_000 }).toBe(1)
    expect(live.of('fh_payments', 'POST')[0].body).toMatchObject({ amount: 95400, invoice_id: 'inv-kessler-1' })
  })

  test('Undo after a save takes the payment back and reopens the invoice and the job', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    await phone(page)
    await page.goto('/invoices/inv-kessler-1/payment', { waitUntil: 'domcontentloaded' })
    const amount = page.getByLabel('Amount', { exact: true })
    await expect(amount).toHaveValue('9,540.00', { timeout: 30_000 })
    await amount.fill('95400')
    await page.getByRole('button', { name: 'Record $95,400.00', exact: true }).click()
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: 'Tap again to record $95,400.00', exact: true }).click()
    await expect(page).toHaveURL(/\/invoices\/inv-kessler-1$/, { timeout: 30_000 })
    const paymentId = String((live.of('fh_payments', 'POST')[0].body as { id: string }).id)

    // The mistake went all the way through: the invoice is paid, the job closed.
    const row = (table: string, id: string) => live.state[table].find((r) => r.id === id)!
    await expect.poll(() => row('fh_invoices', 'inv-kessler-1').status).toBe('paid')
    await expect.poll(() => row('fh_contacts', 'c-kessler').stage).toBe('closed')

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Payment recorded' })
    await expect(toast).toContainText('$95,400.00')
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => live.of('fh_payments', 'DELETE').length, { timeout: 30_000 }).toBe(1)
    expect(live.state.fh_payments.some((p) => p.id === paymentId), 'the payment is gone').toBe(false)
    await expect.poll(() => row('fh_invoices', 'inv-kessler-1').status).toBe('sent')
    await expect.poll(() => row('fh_contacts', 'c-kessler').stage).toBe('job')
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Payment taken back' })).toContainText('The invoice is owed again. The job is open again.')
    // The invoice on screen reads as owed again.
    await expect(page.locator('.fhinv-hero').getByText('$9,540.00', { exact: true })).toBeVisible({ timeout: 30_000 })
  })

  test('Undo on an invoice with no job takes the payment back and the invoice is owed again', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const solo = invoice({ id: 'inv-solo', client_id: 'cl-brennan', contact_id: null, title: 'Gutter guards', amount: 1200, sequence_number: 1060 })
    const seed = tables({ fh_invoices: [...INVOICES, solo], fh_notifications: [] })
    await signIn(context, { tables: seed })
    const live = await keepTables(context, seed)
    await phone(page)
    await page.goto('/invoices/inv-solo/payment', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Record $1,200.00', exact: true }).click()
    await expect(page).toHaveURL(/\/invoices\/inv-solo$/, { timeout: 30_000 })
    await expect.poll(() => live.state.fh_invoices.find((r) => r.id === 'inv-solo')!.status).toBe('paid')
    await page.locator('[data-sonner-toast]').filter({ hasText: 'Payment recorded' }).getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => live.state.fh_payments.filter((p) => p.invoice_id === 'inv-solo').length, { timeout: 30_000 }).toBe(0)
    await expect.poll(() => live.state.fh_invoices.find((r) => r.id === 'inv-solo')!.status).toBe('sent')
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Payment taken back' })).toContainText('The invoice is owed again.')
  })

  // After review: on an invoice with no job, Undo in the toast was the
  // only way back. Once the toast was closed, no control anywhere removed
  // the payment. Each row of the invoice's Payments list now has Delete,
  // which asks for a second tap on itself.
  test('a payment on an invoice with no job can be deleted from its Payments list', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    const solo = invoice({ id: 'inv-solo', client_id: 'cl-brennan', contact_id: null, title: 'Gutter guards', amount: 1200, sequence_number: 1060 })
    const seed = tables({ fh_invoices: [...INVOICES, solo], fh_notifications: [] })
    await signIn(context, { tables: seed })
    const live = await keepTables(context, seed)
    await phone(page)
    await page.goto('/invoices/inv-solo/payment', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Record $1,200.00', exact: true }).click()
    await expect(page).toHaveURL(/\/invoices\/inv-solo$/, { timeout: 30_000 })
    await expect.poll(() => live.state.fh_invoices.find((r) => r.id === 'inv-solo')!.status).toBe('paid')
    // The toast is closed, so its Undo is gone.
    await page.locator('[data-sonner-toast]').filter({ hasText: 'Payment recorded' }).getByRole('button', { name: 'Close toast' }).click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Payment recorded' })).toHaveCount(0)

    const payments = page.getByRole('region', { name: 'Payments' })
    const del = payments.getByRole('button', { name: 'Delete the $1,200.00 payment' })
    await expect(del).toBeVisible({ timeout: 30_000 })
    await del.click()
    await page.waitForTimeout(700)
    expect(live.of('fh_payments', 'DELETE'), 'one tap deletes nothing').toHaveLength(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await payments.getByRole('button', { name: 'Tap again to delete the $1,200.00 payment' }).click()
    await expect.poll(() => live.state.fh_payments.filter((p) => p.invoice_id === 'inv-solo').length, { timeout: 30_000 }).toBe(0)
    await expect.poll(() => live.state.fh_invoices.find((r) => r.id === 'inv-solo')!.status).toBe('sent')
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Payment deleted' })).toContainText('The invoice is owed again.')
    await expect(page.locator('.fhinv-hero__amount')).toHaveText('$1,200.00', { timeout: 30_000 })
    await expect(payments).toContainText('No payments on this invoice yet')
  })
})

// states-18 (the invoice's part): Void confirms with a second tap, and on
// a slow connection that tap must show it is working and take no third
// tap as another void. Voiding only changes the invoice's status, so it
// can be put back honestly: the toast now offers Undo, which returns the
// invoice to the status it had.
test.describe('states-18: voiding an invoice shows it is working and can be undone', () => {
  test('the confirming tap is busy at once on a slow save and a third tap sends nothing', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    // Every invoice write takes 2.5 seconds.
    await context.route('**/rest/v1/fh_invoices*', async (route) => {
      if (route.request().method() === 'PATCH') await new Promise((r) => setTimeout(r, 2_500))
      return route.fallback()
    })
    // The real clock: Void tells a decision from a double tap by the time between taps.
    await page.setViewportSize(PHONE)
    await page.goto('/invoices/inv-oak-1', { waitUntil: 'domcontentloaded' })
    const danger = page.locator('.fhinv-danger button')
    await expect(danger).toHaveText('Void', { timeout: 30_000 })
    await danger.click()
    await expect(danger).toHaveText('Tap again to void')
    await page.waitForTimeout(700)
    await danger.click()
    await page.waitForTimeout(300)
    await expect(danger, 'busy within 300 ms of the confirming tap').toHaveAttribute('aria-busy', 'true')
    await danger.click({ force: true })
    await expect.poll(() => live.state.fh_invoices.find((r) => r.id === 'inv-oak-1')!.status, { timeout: 30_000 }).toBe('void')
    const voids = live.of('fh_invoices', 'PATCH').filter((w) => (w.body as { status?: string }).status === 'void')
    expect(voids, 'one void, however many taps').toHaveLength(1)
  })

  test('Undo after Void puts the invoice back as it was', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    // The real clock: Void tells a decision from a double tap by the time between taps.
    await page.setViewportSize(PHONE)
    await page.goto('/invoices/inv-oak-1', { waitUntil: 'domcontentloaded' })
    const danger = page.locator('.fhinv-danger button')
    await expect(danger).toHaveText('Void', { timeout: 30_000 })
    await danger.click()
    await page.waitForTimeout(700)
    await danger.click()
    const invoiceRow = () => live.state.fh_invoices.find((r) => r.id === 'inv-oak-1')!
    await expect.poll(() => invoiceRow().status, { timeout: 30_000 }).toBe('void')
    await expect(page.locator('.fhinv-hero__amount')).toHaveText('Void', { timeout: 30_000 })

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Invoice voided' })
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => invoiceRow().status, { timeout: 30_000 }).toBe('sent')
    // Only a void is undone: the write asks for the invoice still void.
    const back = live.of('fh_invoices', 'PATCH').at(-1)!
    expect(back.body).toEqual({ status: 'sent' })
    expect(back.query.getAll('status')).toEqual(['eq.void'])
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Invoice restored' })).toBeVisible()
    await expect(page.locator('.fhinv-danger button')).toHaveText('Void', { timeout: 30_000 })
    await expect(page.locator('.fhinv-hero__amount')).toHaveText('$13,860.00')
  })

  // After review: the job's Invoices list voids too, and its toast had no
  // Undo while the invoice screen's did.
  test('Undo after Void on the job\'s Invoices list puts the invoice back', async ({ context, page }, testInfo) => {
    test.skip(!onPhone(testInfo.project.name), 'phone layout')
    await signIn(context, { tables: payingTables() })
    const live = await keepTables(context, payingTables())
    // The real clock: the second tap is told from a double tap by the time between taps.
    await page.setViewportSize(PHONE)
    await page.goto('/jobs/c-oak?tab=draws', { waitUntil: 'domcontentloaded' })
    const row = page.locator('.fh-draws-row').filter({ hasText: 'Mobilization and materials' })
    const title = row.getByText('Mobilization and materials', { exact: true })
    await row.getByRole('button', { name: /^Void/ }).click()
    await page.waitForTimeout(700)
    await row.getByRole('button', { name: 'Tap again to void' }).click()
    const invoiceRow = () => live.state.fh_invoices.find((r) => r.id === 'inv-oak-1')!
    await expect.poll(() => invoiceRow().status, { timeout: 30_000 }).toBe('void')
    await expect(title).toHaveCSS('text-decoration-line', 'line-through', { timeout: 30_000 })

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Invoice voided' })
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => invoiceRow().status, { timeout: 30_000 }).toBe('sent')
    // Only a void is undone: the write asks for the invoice still void.
    const back = live.of('fh_invoices', 'PATCH').at(-1)!
    expect(back.body).toEqual({ status: 'sent' })
    expect(back.query.getAll('status')).toEqual(['eq.void'])
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Invoice restored' })).toBeVisible()
    await expect(title).toHaveCSS('text-decoration-line', 'none', { timeout: 30_000 })
    await expect(row.getByRole('button', { name: /^Void/ })).toBeVisible()
  })
})
