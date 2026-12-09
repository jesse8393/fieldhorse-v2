// The customer's quote page (/p/:token) and the quote email, as the UI and
// UX rescore of December 2026 left them (wave 2, lane portal): the money
// copy on the first screen never asks for a payment the page cannot take,
// the contractor's logo leads, Approve sits right after the totals, focus
// lands on the result after an approval, and the quote email carries the
// contractor's brand and an optional note.
//
// The page is public, so none of these tests sign in. /api/public-link is
// routed to a payload and the approve endpoint is a spy, so nothing is
// ever sent except by a tap the test makes. Any other /api request, or any
// request to a Supabase host, is recorded as stray.
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { restResponse } from '../../scripts/qa-mock.mjs'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }
const LETTER_TEMPLATES = ['classic', 'slate', 'mint', 'editorial'] as const
const PAY_LINK = 'https://pay.example.com/oakstone'

type Overrides = {
  contact?: Record<string, unknown>
  company?: Record<string, unknown>
  items?: Array<Record<string, unknown>>
  payments?: Array<Record<string, unknown>>
}

// $20,458.00 of base lines, so the default schedule's deposit is $10,229.00.
const ITEMS = [
  { id: 'i1', section: 'Demolition', description: 'Remove existing deck, footings and haul off', qty: 1, rate: 1850, amount: 1850, is_optional: false, is_excluded: false, sort_order: 1 },
  { id: 'i2', section: 'Framing', description: 'Pressure treated frame, 14 by 20 ft, 6x6 posts on concrete piers', qty: 280, unit: 'sq ft', rate: 22, amount: 6160, is_optional: false, is_excluded: false, sort_order: 2 },
  { id: 'i3', section: 'Decking', description: 'Composite decking, hidden fasteners, picture frame border', qty: 280, unit: 'sq ft', rate: 26.5, amount: 7420, is_optional: false, is_excluded: false, sort_order: 3 },
  { id: 'i4', section: 'Railing', description: 'Aluminum railing with cable infill, 46 linear ft', qty: 46, unit: 'ft', rate: 78, amount: 3588, is_optional: false, is_excluded: false, sort_order: 4 },
  { id: 'i5', section: 'Stairs', description: 'Box stairs to grade with lighting', qty: 1, rate: 1440, amount: 1440, is_optional: false, is_excluded: false, sort_order: 5 },
  { id: 'i6', section: 'Options', description: 'Pergola over dining area', qty: 1, rate: 4950, amount: 4950, is_optional: true, is_excluded: false, sort_order: 6 }
]

function proposalPayload({ contact = {}, company = {}, items = ITEMS, payments = [] }: Overrides = {}) {
  return {
    ok: true,
    kind: 'proposal',
    contact: {
      id: 'c-portal',
      name: 'Dana Whitfield',
      address: '1150 Cherry Blossom Ln, La Vergne, TN',
      phone: '615 555 0101',
      email: 'dana@example.com',
      job_title: 'Deck rebuild',
      stage: 'quote',
      proposal_status: 'sent',
      amount: 20458,
      created_at: '2026-11-25T12:00:00.000Z',
      quote_sent_at: '2026-11-28T12:00:00.000Z',
      quote_expires_at: '2099-12-28',
      scope_text: 'Remove the existing deck and build a new 14 by 20 ft composite deck with aluminum railing and box stairs.',
      terms_text: '',
      ...contact
    },
    company: {
      name: 'Oak and Stone Builders',
      phone: '615 555 0100',
      email: 'office@oakandstone.example',
      insured_text: 'Licensed and insured',
      license_number: 'TN 74211',
      logo_url: null,
      estimate_template: 'classic',
      payment_link: '',
      payment_instructions: '',
      ...company
    },
    items,
    payments,
    changeOrders: [] as Array<Record<string, unknown>>,
    insurance: null,
    invoices: [] as Array<Record<string, unknown>>,
    photos: [],
    updated_at: '2026-11-28T12:00:00.000Z'
  }
}

type Payload = ReturnType<typeof proposalPayload>

type Spies = {
  approve: Array<Record<string, unknown>>
  stray: string[]
  setPayload: (next: Payload) => void
}

// Serves /api/public-link?token=t1 and records everything else.
async function mockPortal(context: BrowserContext, initial: Payload): Promise<Spies> {
  let current = initial
  const spies: Spies = { approve: [], stray: [], setPayload: (next) => { current = next } }
  // Registered first, so every specific route below wins over it.
  await context.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    spies.stray.push(route.request().url())
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' })
  })
  await context.route(/supabase\.co/, async (route) => {
    spies.stray.push(route.request().url())
    await route.abort()
  })
  await context.route(
    (url) => url.pathname === '/api/public-link' && url.searchParams.get('token') === 't1',
    async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(current) })
    }
  )
  await context.route('**/api/public-link-approve', async (route) => {
    const body = route.request().postDataJSON()
    spies.approve.push(body)
    // What the server does: the proposal is approved from now on.
    current = { ...current, contact: { ...current.contact, proposal_status: 'approved' } }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, signed_by: body.signature_name, approved_at: '2026-12-01T14:00:00.000Z' })
    })
  })
  return spies
}

async function setThemeMode(context: BrowserContext, mode: 'day' | 'night') {
  await context.addInitScript((m) => {
    try { localStorage.setItem('fh:theme-mode', m) } catch { /* private window */ }
  }, mode)
}

// Opens the link and waits for the quote's total to be on the page.
async function openQuote(page: Page) {
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('$20,458.00').first()).toBeVisible()
}

// A phone test runs once, on the phone project; a laptop test on the desktop one.
function onlyOn(testInfo: TestInfo, project: 'mobile-chrome' | 'desktop-chrome') {
  test.skip(testInfo.project.name !== project, `runs on ${project} only`)
}

// The words of an element and everything in it, as one line.
const words = (text: string) => text.replace(/\s+/g, ' ').trim()

test.beforeEach(async ({ context }) => {
  await setThemeMode(context, 'day')
})

/* ---- flows-sales-r1 and first-impression-r1: no Pay now without a way to pay ---- */

const PAY_NOW = /\bPay \$[\d,.]+ now\b/

for (const template of LETTER_TEMPLATES) {
  test(`the ${template} summary card never asks to pay now before approval, and says how the deposit is paid (flows-sales-r1, first-impression-r1)`, async ({ page, context }, testInfo) => {
    onlyOn(testInfo, 'mobile-chrome')
    await page.setViewportSize(PHONE)
    const spies = await mockPortal(context, proposalPayload({ company: { estimate_template: template } }))
    await openQuote(page)

    const summary = page.getByRole('region', { name: 'Summary' })
    await expect(summary.getByText('Deposit $10,229.00 due when you approve. Oak and Stone Builders will send payment details.', { exact: true })).toBeVisible()
    expect(words(await page.locator('body').innerText())).not.toMatch(PAY_NOW)

    // With a payment link the deposit is paid after approving, through the
    // button that appears then; no pay control shows before it.
    spies.setPayload(proposalPayload({ company: { estimate_template: template, payment_link: PAY_LINK } }))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(summary.getByText('Deposit $10,229.00, paid after you approve.', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: /^Pay / })).toHaveCount(0)
    expect(words(await page.locator('body').innerText())).not.toMatch(PAY_NOW)
    expect(spies.stray).toEqual([])
  })
}

test('the flows-sales quote: 30 percent of $11,925.00 reads as due at approval, with who sends the details (flows-sales-r1)', async ({ page, context }, testInfo) => {
  onlyOn(testInfo, 'mobile-chrome')
  await page.setViewportSize(PHONE)
  await mockPortal(context, proposalPayload({
    contact: { terms_text: '30% deposit, balance due on completion.', amount: 11925 },
    company: { name: 'Parker Construction Company' },
    items: [{ id: 'd1', section: 'Driveway', description: 'Driveway replacement, 4 in slab', qty: 1, rate: 11925, amount: 11925, is_optional: false, is_excluded: false, sort_order: 1 }]
  }))
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })
  const summary = page.getByRole('region', { name: 'Summary' })
  await expect(summary.getByText('$11,925.00', { exact: true })).toBeVisible()
  const note = summary.getByText('Deposit $3,577.50 due when you approve. Parker Construction Company will send payment details.', { exact: true })
  await expect(note).toBeInViewport()
})

for (const linked of [false, true]) {
  test(`after approval ${linked ? 'with' : 'without'} a payment link the summary card and the card under the letter agree (flows-sales-r1, first-impression-r1)`, async ({ page, context }, testInfo) => {
    onlyOn(testInfo, 'mobile-chrome')
    await page.setViewportSize(PHONE)
    const spies = await mockPortal(context, proposalPayload({ company: linked ? { payment_link: PAY_LINK } : {} }))
    await openQuote(page)
    await page.getByRole('link', { name: 'Review and approve' }).click()
    await page.getByRole('checkbox', { name: /I have the authority/ }).check()
    await page.getByRole('button', { name: 'Approve & notify contractor' }).click()
    await expect.poll(() => spies.approve.length).toBe(1)

    const summary = page.getByRole('region', { name: 'Summary' })
    const after = page.getByRole('region', { name: 'Approved' })
    await expect(after.getByText('Deposit due now: $10,229.00.', { exact: true })).toBeVisible()
    await expect(summary.getByText('Deposit due now: $10,229.00.', { exact: true })).toBeVisible()
    if (linked) {
      await expect(summary.getByRole('link', { name: 'Pay deposit $10,229.00' })).toHaveAttribute('href', PAY_LINK)
      await expect(after.getByRole('link', { name: 'Pay deposit $10,229.00' })).toHaveAttribute('href', PAY_LINK)
    } else {
      await expect(page.getByRole('link', { name: /^Pay / })).toHaveCount(0)
      await expect(summary.getByText('Oak and Stone Builders will send payment details.', { exact: true })).toBeVisible()
      await expect(after.getByText('Oak and Stone Builders will send payment details.', { exact: true })).toBeVisible()
    }
    expect(words(await page.locator('body').innerText())).not.toMatch(PAY_NOW)
  })
}

test('on a laptop the summary card says the same before approval (first-impression-r1)', async ({ page, context }, testInfo) => {
  onlyOn(testInfo, 'desktop-chrome')
  await page.setViewportSize(DESKTOP)
  await mockPortal(context, proposalPayload())
  await openQuote(page)
  const summary = page.getByRole('region', { name: 'Summary' })
  await expect(summary.getByText('Deposit $10,229.00 due when you approve. Oak and Stone Builders will send payment details.', { exact: true })).toBeInViewport()
  expect(words(await page.locator('body').innerText())).not.toMatch(PAY_NOW)
})

/* ---- first-impression-x2: the contractor's logo leads, the letter does not repeat the card ---- */

const LOGO_URL = 'https://files.example.test/oak-and-stone-logo.svg'
const LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80"><rect width="240" height="80" fill="#1d4d3a"/><text x="20" y="52" font-size="36" fill="#fff" font-family="Arial">OAK STONE</text></svg>'

async function serveLogo(context: BrowserContext) {
  await context.route(LOGO_URL, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: LOGO_SVG }))
}

// What the letter shows above its first priced line: the visible words and
// whether an image is drawn there.
async function letterTop(page: Page) {
  return page.evaluate(() => {
    const letter = document.querySelector('.pd-quote article') as HTMLElement
    const first = [...letter.querySelectorAll('td, div, span')].find((el) => el.textContent?.trim() === 'Remove existing deck, footings and haul off') as HTMLElement
    const fold = first.getBoundingClientRect().top
    const shown = (el: Element) => {
      const box = el.getBoundingClientRect()
      return box.width > 0 && box.height > 0 && box.bottom <= fold && getComputedStyle(el).visibility !== 'hidden'
    }
    const texts: string[] = []
    const walker = document.createTreeWalker(letter, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      const text = (node.textContent || '').trim()
      if (parent && text && shown(parent)) texts.push(text)
    }
    const images = [...letter.querySelectorAll('img')].filter(shown).length
    // A monogram tile stands in for a logo on the letter themes.
    const marks = [...letter.querySelectorAll('.fh-doc-mark')].filter(shown).length
    return { text: texts.join(' | '), images, marks }
  })
}

for (const template of LETTER_TEMPLATES) {
  for (const mode of ['day', 'night'] as const) {
    test(`the ${template} summary card leads with the logo and the letter under it does not repeat the card, ${mode} (first-impression-x2)`, async ({ page, context }, testInfo) => {
      onlyOn(testInfo, 'mobile-chrome')
      test.skip(mode === 'night' && template !== 'classic', 'Night once, on the default template')
      await setThemeMode(context, mode)
      await page.setViewportSize(PHONE)
      await serveLogo(context)
      await mockPortal(context, proposalPayload({ company: { estimate_template: template, logo_url: LOGO_URL } }))
      await openQuote(page)

      const summary = page.getByRole('region', { name: 'Summary' })
      const logo = summary.getByRole('img', { name: 'Oak and Stone Builders' })
      await expect(logo).toBeVisible()
      await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
      // The logo leads the card, in place of the name in text.
      const logoBox = (await logo.boundingBox())!
      const job = (await summary.getByRole('heading', { level: 1, name: 'Deck rebuild' }).boundingBox())!
      const card = (await summary.boundingBox())!
      expect(logoBox.y, 'the logo is the first thing in the card').toBeLessThan(job.y)
      expect(logoBox.y - card.y).toBeLessThanOrEqual(24)
      expect(logoBox.height).toBeGreaterThanOrEqual(32)
      await expect(summary.getByText('Oak and Stone Builders', { exact: true })).toHaveCount(0)

      // Under it, the letter goes straight to the quote: no second logo, and
      // the job and the total are not printed again above the lines.
      const top = await letterTop(page)
      expect(top.images, top.text).toBe(0)
      expect(top.marks, top.text).toBe(0)
      expect(top.text).not.toContain('Deck rebuild')
      expect(top.text).not.toContain('$20,458')
      if (template === 'classic' || template === 'mint') expect(top.text).not.toContain('Oak and Stone Builders')
    })
  }
}

test('a logo that does not load gives way to the company name in the card (first-impression-x2)', async ({ page, context }, testInfo) => {
  onlyOn(testInfo, 'mobile-chrome')
  await page.setViewportSize(PHONE)
  await context.route(LOGO_URL, (route) => route.fulfill({ status: 404, body: '' }))
  await mockPortal(context, proposalPayload({ company: { logo_url: LOGO_URL } }))
  await openQuote(page)
  const summary = page.getByRole('region', { name: 'Summary' })
  await expect(summary.getByText('Oak and Stone Builders', { exact: true })).toBeVisible()
})

test('the printed copy keeps the whole letterhead (first-impression-x2)', async ({ page, context }, testInfo) => {
  onlyOn(testInfo, 'desktop-chrome')
  await serveLogo(context)
  await mockPortal(context, proposalPayload({ company: { logo_url: LOGO_URL } }))
  await openQuote(page)
  await page.emulateMedia({ media: 'print' })
  const letter = page.locator('.pd-quote article')
  await expect(letter.getByText('Oak and Stone Builders', { exact: true }).first()).toBeVisible()
  await expect(letter.getByRole('heading', { name: 'Deck rebuild' })).toBeVisible()
  await expect(letter.locator('img').first()).toBeVisible()
})

/* ---- a11y-x3: after Approve, focus lands on the result heading ---- */

for (const template of ['classic', 'fieldhorse'] as const) {
  for (const mode of ['day', 'night'] as const) {
    test(`after approving the ${template} quote with the keyboard, focus is on the result heading, ${mode} (a11y-x3)`, async ({ page, context }, testInfo) => {
      onlyOn(testInfo, 'mobile-chrome')
      await setThemeMode(context, mode)
      await page.setViewportSize(PHONE)
      const spies = await mockPortal(context, proposalPayload({ company: { estimate_template: template, payment_link: PAY_LINK } }))
      await openQuote(page)
      if (template === 'fieldhorse') await page.getByLabel('Your full name').fill('Dana Whitfield')
      await page.getByRole('checkbox', { name: /I have the authority/ }).check()
      const approve = page.getByRole('button', { name: template === 'classic' ? 'Approve & notify contractor' : 'Approve this quote' })
      await approve.focus()
      await page.keyboard.press('Enter')
      await expect.poll(() => spies.approve.length).toBe(1)

      const focused = page.locator(':focus')
      await expect(focused).toHaveText(/^Approved by Dana Whitfield on /)
      expect(await focused.evaluate((el) => [el.tagName, el.getAttribute('tabindex')])).toEqual(['H2', '-1'])
      await expect(focused).toBeInViewport()
      // The next Tab goes on from the result, not from the top of the page.
      await page.keyboard.press('Tab')
      await expect(page.locator(':focus')).toHaveText('Pay deposit $10,229.00')
    })
  }
}

test('when the page cannot read the link again after approving, focus is on the thank you (a11y-x3)', async ({ page, context }, testInfo) => {
  onlyOn(testInfo, 'mobile-chrome')
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, proposalPayload())
  // Every read after the approval fails.
  await context.route('**/api/public-link-approve', async (route) => {
    spies.approve.push(route.request().postDataJSON())
    await context.route((url) => url.pathname === '/api/public-link', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, signed_by: 'Dana Whitfield', approved_at: '2026-12-01T14:00:00.000Z' }) })
  })
  await openQuote(page)
  await page.getByRole('checkbox', { name: /I have the authority/ }).check()
  await page.getByRole('button', { name: 'Approve & notify contractor' }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => spies.approve.length).toBe(1)
  const focused = page.locator(':focus')
  await expect(focused).toHaveText('Thanks, Dana.')
  expect(await focused.evaluate((el) => el.tagName)).toBe('H2')
})

/* ---- first-impression-3: Approve sits right after the totals on every template ---- */

for (const template of LETTER_TEMPLATES) {
  test(`on the ${template} quote the approve form follows the totals, before the terms (first-impression-3)`, async ({ page, context }, testInfo) => {
    onlyOn(testInfo, 'mobile-chrome')
    await page.setViewportSize(PHONE)
    const spies = await mockPortal(context, proposalPayload({ company: { estimate_template: template } }))
    await openQuote(page)

    const y = (selector: string) => page.evaluate((s) => {
      const el = document.evaluate(s, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue as Element | null
      return el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : null
    }, selector)
    // The total row of the letter: the last $20,458.00 above the approve form.
    const approveY = (await y("//button[normalize-space()='Approve & notify contractor']"))!
    const totalY = await page.evaluate((limit) => {
      const ys: number[] = []
      const walker = document.createTreeWalker(document.querySelector('.pd-quote article')!, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if ((node.textContent || '').trim() !== '$20,458.00') continue
        const top = Math.round(node.parentElement!.getBoundingClientRect().top + window.scrollY)
        if (top < limit) ys.push(top)
      }
      return Math.max(...ys)
    }, approveY)
    const termsY = (await y("//*[normalize-space()='Payment terms' or normalize-space()='PAYMENT TERMS']"))!
    expect(approveY, 'Approve comes after the totals').toBeGreaterThan(totalY)
    expect(approveY - totalY, 'and right after them, not screens below').toBeLessThanOrEqual(760)
    expect(approveY, 'before the payment terms and the signature lines').toBeLessThan(termsY)
    // The form is part of the page: nothing opens over it.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // Review and approve still lands on it.
    await page.getByRole('link', { name: 'Review and approve' }).click()
    await expect(page.getByRole('button', { name: 'Approve & notify contractor' })).toBeInViewport()
    expect(spies.stray).toEqual([])
  })
}

test('the approval consent names this quote, since its terms follow the form (first-impression-3)', async ({ page, context }, testInfo) => {
  onlyOn(testInfo, 'mobile-chrome')
  await page.setViewportSize(PHONE)
  await mockPortal(context, proposalPayload())
  await openQuote(page)
  const form = page.locator('#approve')
  await expect(form).not.toContainText('shown above')
  await expect(form).not.toContainText('terms above')
  await expect(form.getByRole('checkbox', { name: /I agree to the scope and terms of this quote/ })).toBeVisible()
})

/* ---- first-impression-22: a note on the Preview goes into the quote email ---- */

type Row = Record<string, any>
const NOW = Date.now()
const DAY = 24 * 3600e3
const iso = (ms: number) => new Date(ms).toISOString()

// An invented customer and a draft quote with two priced lines.
const QUOTE_TABLES = (): Record<string, Row[]> => ({
  fh_clients: [{ id: 'cl-dana', user_id: 'qa-user-1', org_id: 'org-1', name: 'Dana Whitfield', company_name: null, phone: '(615) 555-0142', email: 'dana@whitfield.example', address: '18 Larkspur Ln', notes: null, created_at: iso(NOW - 60 * DAY) }],
  fh_quotes: [{
    id: 'q-1', user_id: 'qa-user-1', org_id: 'org-1', client_id: 'cl-dana', origin_contact_id: null, lead_id: null, job_id: null,
    title: 'Driveway replacement', amount: 3150, status: 'draft', sent_at: null, expires_at: null, scope_text: null, terms_text: null,
    exclusions_text: null, job_type: null, change_request_note: null, change_requested_at: null, approved_version_id: null,
    created_at: iso(NOW - 3 * DAY), updated_at: iso(NOW - 2 * DAY)
  }],
  fh_quote_items: [
    { id: 'qi1', user_id: 'qa-user-1', org_id: 'org-1', quote_id: 'q-1', contact_id: null, section: null, description: 'Excavate and grade', qty: 1100, unit: 'sq ft', rate: 2, amount: 2200, notes: null, is_optional: false, is_excluded: false, sort_order: 0, created_at: iso(NOW - 2 * DAY), updated_at: iso(NOW - 2 * DAY) },
    { id: 'qi2', user_id: 'qa-user-1', org_id: 'org-1', quote_id: 'q-1', contact_id: null, section: null, description: 'Pump truck', qty: 1, unit: 'day', rate: 950, amount: 950, notes: null, is_optional: false, is_excluded: false, sort_order: 1, created_at: iso(NOW - 2 * DAY), updated_at: iso(NOW - 2 * DAY) }
  ],
  fh_public_links: []
})

/** Signs in, answers the quote tables from memory and records every send; nothing is ever sent. */
async function quoteWorld(context: BrowserContext) {
  const T = QUOTE_TABLES()
  await signIn(context, { mode: 'day' })
  const sends: Row[] = []
  const link = () => { for (const q of T.fh_quotes) q.fh_clients = T.fh_clients.find((c) => c.id === q.client_id) ?? null }
  await context.route((url) => Object.keys(T).some((name) => url.pathname.endsWith(`/rest/v1/${name}`)), async (route) => {
    const req = route.request()
    const method = req.method().toUpperCase()
    link()
    if (method === 'GET' || method === 'HEAD') {
      const r = restResponse(req.url(), { method, headers: req.headers(), tables: T })
      return route.fulfill({ status: r.status, contentType: 'application/json', body: r.body, headers: r.headers })
    }
    const table = new URL(req.url()).pathname.split('/rest/v1/')[1]
    let body: any = null
    try { body = req.postDataJSON() } catch { body = null }
    if (method === 'PATCH') for (const row of T[table]) Object.assign(row, body, { updated_at: new Date().toISOString() })
    if (method === 'POST') for (const given of Array.isArray(body) ? body : [body]) T[table].push({ ...given, id: given?.id ?? `${table}-${T[table].length + 1}` })
    const prefer = req.headers().prefer || ''
    if (!/return=representation/.test(prefer)) return route.fulfill({ status: method === 'POST' ? 201 : 204, body: '' })
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(T[table]) })
  })
  await context.route('**/api/send-quote', (route) => {
    const body = route.request().postDataJSON() ?? {}
    sends.push(body)
    const q = T.fh_quotes.find((row) => row.id === body.quote_id)
    if (q) { q.status = 'sent'; q.sent_at = new Date().toISOString() }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  await context.route('**/storage/v1/object/**', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ Key: 'job-files/qa.pdf' }) }) : route.fallback())
  return { sends }
}

async function openPreview(page: Page) {
  await page.goto('/quotes/q-1/preview', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('group', { name: 'Quote preview' }).getByText('Excavate and grade').first()).toBeVisible({ timeout: 30_000 })
}

for (const mode of ['day', 'night'] as const) {
  test(`the Preview takes an optional note before Send and carries it into the email, ${mode} (first-impression-22)`, async ({ page, context }, testInfo) => {
    onlyOn(testInfo, 'mobile-chrome')
    await setThemeMode(context, mode)
    await page.setViewportSize(PHONE)
    const { sends } = await quoteWorld(context)
    await openPreview(page)

    const note = page.getByLabel('Note for the customer (optional)')
    const send = page.getByRole('button', { name: 'Send for approval' })
    await expect(note).toBeVisible()
    // The note comes before the button that sends it.
    expect((await note.boundingBox())!.y).toBeLessThan((await send.boundingBox())!.y)
    await note.fill('Thanks for walking the driveway with me.\nWe can start the week of the 14th.')
    await send.click()
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
    expect(sends[0].sender_message).toBe('Thanks for walking the driveway with me.\nWe can start the week of the 14th.')
  })
}

test('with no note typed the email goes out with its own words, and no empty note is posted (first-impression-22)', async ({ page, context }, testInfo) => {
  onlyOn(testInfo, 'mobile-chrome')
  await page.setViewportSize(PHONE)
  const { sends } = await quoteWorld(context)
  await openPreview(page)
  await page.getByLabel('Note for the customer (optional)').fill('   ')
  await page.getByRole('button', { name: 'Send for approval' }).click()
  await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
  expect(sends[0]).not.toHaveProperty('sender_message')
})
