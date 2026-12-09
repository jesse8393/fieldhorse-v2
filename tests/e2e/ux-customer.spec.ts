// The pages a customer opens from a link (/p/:token), as the UI and UX
// audit of December 2026 found them and as they should be: the contractor
// first, the total and a way to say yes on the first screen, an Approve
// button that always answers, a clear next step after yes, and a loading
// and a dead link state that say what is going on.
//
// The page is public, so none of these tests sign in. /api/public-link is
// routed to a payload and the approve and request changes endpoints are
// spies, so nothing is ever sent except by a tap the test makes. Any other
// /api request, or any request to a Supabase host, is recorded as stray.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { contrastOf } from './helpers/contrast.ts'

const PHONE = { width: 390, height: 844 }
const LETTER_TEMPLATES = ['classic', 'slate', 'mint', 'editorial'] as const

type Overrides = {
  contact?: Record<string, unknown>
  company?: Record<string, unknown>
  items?: Array<Record<string, unknown>>
  payments?: Array<Record<string, unknown>>
  more?: Record<string, unknown>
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

function proposalPayload({ contact = {}, company = {}, items = ITEMS, payments = [], more = {} }: Overrides = {}) {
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
    updated_at: '2026-11-28T12:00:00.000Z',
    ...more
  }
}

type Payload = Record<string, unknown>

type Spies = {
  /** Set to make every read of the link fail once an approval has been recorded. */
  downAfterApprove: boolean
  approve: Array<Record<string, unknown>>
  coApprove: Array<Record<string, unknown>>
  requestChanges: Array<Record<string, unknown>>
  stray: string[]
  setPayload: (next: Payload) => void
  /** Each read of the link answers this instead of the payload from now on. */
  setFailure: (failure: { status: number; body: Record<string, unknown> } | null) => void
}

// Serves /api/public-link?token=t1 after `delayMs` and records everything else.
async function mockPortal(context: BrowserContext, initial: Payload, { delayMs = 0 } = {}): Promise<Spies> {
  let current = initial
  let failure: { status: number; body: Record<string, unknown> } | null = null
  const spies: Spies = {
    downAfterApprove: false,
    approve: [],
    coApprove: [],
    requestChanges: [],
    stray: [],
    setPayload: (next) => { current = next },
    setFailure: (next) => { failure = next }
  }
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
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
      await route.fulfill({
        status: failure ? failure.status : 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'no-store' },
        body: JSON.stringify(failure ? failure.body : current)
      })
    }
  )
  await context.route('**/api/public-link-approve', async (route) => {
    const body = route.request().postDataJSON()
    spies.approve.push(body)
    // What the server does: the proposal is approved from now on.
    const was = current as { contact: Record<string, unknown> }
    current = { ...current, contact: { ...was.contact, proposal_status: 'approved' } }
    if (spies.downAfterApprove) failure = { status: 503, body: { ok: false, error: 'read_failed', message: 'We could not load this document just now. Please try again.' } }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, signed_by: body.signature_name, approved_at: '2026-12-01T14:00:00.000Z' })
    })
  })
  await context.route('**/api/public-co-approve', async (route) => {
    const body = route.request().postDataJSON()
    spies.coApprove.push(body)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, signed_by: body.signature_name, approved_at: '2026-12-01T14:00:00.000Z' })
    })
  })
  await context.route('**/api/public-link-request-changes', async (route) => {
    const body = route.request().postDataJSON()
    spies.requestChanges.push(body)
    const was = current as { contact: Record<string, unknown> }
    current = {
      ...current,
      contact: {
        ...was.contact,
        proposal_status: 'changes_requested',
        quote_change_request_note: body.request_text,
        quote_change_requested_at: '2026-12-01T14:00:00.000Z'
      }
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, requested_by: body.requester_name, requested_at: '2026-12-01T14:00:00.000Z' })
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

test.beforeEach(async ({ context }) => {
  await setThemeMode(context, 'day')
})

/* ---- craft-wide-m1: the approval panel is as wide as the document ---- */

for (const size of [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 820, height: 1180 }]) {
  test(`on the phone first quote page the approval panel stays in the quote's column at ${size.width} px (craft-wide-m1)`, async ({ page, context }) => {
    await page.setViewportSize(size)
    await mockPortal(context, proposalPayload({ company: { estimate_template: 'fieldhorse' } }))
    await openQuote(page)

    const approve = page.getByRole('button', { name: 'Approve this quote' })
    await approve.scrollIntoViewIfNeeded()
    const button = (await approve.boundingBox())!
    const lines = (await page.locator('.fhp-lines').first().boundingBox())!
    expect(button.width, 'the Approve button is no wider than the quote column').toBeLessThanOrEqual(560)
    expect(Math.abs(button.x - lines.x), 'its left edge lines up with the lines above it').toBeLessThanOrEqual(24)
    const name = (await page.getByLabel('Your full name').boundingBox())!
    expect(name.width).toBeLessThanOrEqual(560)
  })
}

/* ---- first-impression-3 and flows-sales-m1: the first screen of a quote ---- */

for (const template of [...LETTER_TEMPLATES, 'fieldhorse']) {
  test(`the ${template} quote shows who it is from, the job, the total and a way to say yes on a phone's first screen (first-impression-3, flows-sales-m1)`, async ({ page, context }) => {
    await page.setViewportSize(PHONE)
    const spies = await mockPortal(context, proposalPayload({ company: { estimate_template: template } }))
    await openQuote(page)

    // One control on the first screen that leads to the approval card.
    const jump = page.getByRole('link', { name: 'Review and approve' })
    await expect(jump).toBeVisible()
    const jumpBox = (await jump.boundingBox())!
    expect(jumpBox.y + jumpBox.height, 'Review and approve sits on the first screen').toBeLessThanOrEqual(PHONE.height)
    expect(jumpBox.height, 'and is a full size phone target').toBeGreaterThanOrEqual(44)

    // The contractor, the job, the total and the deposit in dollars, before any scrolling.
    const firstScreen = await page.evaluate((fold) => {
      const seen: Array<{ text: string; size: number }> = []
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement
        const text = (node.textContent || '').trim()
        if (!parent || !text) continue
        const box = parent.getBoundingClientRect()
        if (box.height === 0 || box.bottom > fold || box.top < 0) continue
        if (getComputedStyle(parent).visibility === 'hidden') continue
        seen.push({ text, size: parseFloat(getComputedStyle(parent).fontSize) })
      }
      return seen
    }, PHONE.height)
    const sizeOf = (wanted: string) => Math.max(0, ...firstScreen.filter((s) => s.text.includes(wanted)).map((s) => s.size))
    expect(sizeOf('Oak and Stone Builders'), 'the contractor is named on the first screen').toBeGreaterThan(0)
    expect(sizeOf('Deck rebuild'), 'the job is named on the first screen').toBeGreaterThan(0)
    expect(sizeOf('$20,458.00'), 'the total is on the first screen in at least 24 px type').toBeGreaterThanOrEqual(24)
    expect(sizeOf('$10,229.00'), 'the deposit is stated in dollars on the first screen').toBeGreaterThan(0)

    // A jump inside the page: the approval card comes into view, nothing opens over the page and nothing posts.
    await jump.click()
    await expect(page.getByLabel('Your full name')).toBeInViewport()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(new URL(page.url()).pathname).toBe('/p/t1')
    // Once the card is in view the jump has nothing left to do.
    await expect(jump).toBeHidden()
    expect(spies.approve).toHaveLength(0)
    expect(spies.stray).toEqual([])
  })
}

test('Review and approve is offered only while the quote can be approved (flows-sales-m1)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, proposalPayload({ contact: { proposal_status: 'approved' } }))
  await openQuote(page)
  const jump = page.getByRole('link', { name: 'Review and approve' })
  await expect(jump).toHaveCount(0)

  for (const contact of [
    { proposal_status: 'changes_requested', quote_change_request_note: 'Can the stairs move to the left side?', quote_change_requested_at: '2026-12-01T14:00:00.000Z' },
    { quote_expires_at: '2026-10-05' },
    { stage: 'lost' },
    { proposal_status: 'rejected' }
  ]) {
    spies.setPayload(proposalPayload({ contact }))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByText('$20,458.00').first()).toBeVisible()
    await expect(jump, JSON.stringify(contact)).toHaveCount(0)
  }
})

test('on a laptop the summary and the approval card are as wide as the letter and line up with it (first-impression-3, craft-wide-m1)', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockPortal(context, proposalPayload())
  await openQuote(page)

  const letter = (await page.locator('.fh-doc-shell').boundingBox())!
  const summary = (await page.getByRole('region', { name: 'Summary' }).boundingBox())!
  expect(Math.abs(summary.x - letter.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(summary.width - letter.width)).toBeLessThanOrEqual(1)

  const jump = page.getByRole('link', { name: 'Review and approve' })
  await expect(jump).toBeVisible()
  expect((await jump.boundingBox())!.width, 'the jump is a button, not a bar across the card').toBeLessThanOrEqual(360)
  await jump.click()
  const approve = page.getByRole('button', { name: 'Approve & notify contractor' })
  await expect(approve).toBeInViewport()
  // Since wave 2 the card sits in the letter right after the totals
  // (first-impression-3), so it lines up with the letter's text column: the
  // line items table above it.
  const card = (await page.locator('#approve').boundingBox())!
  const column = (await page.locator('.fh-doc-shell table.fh-doc-items').first().boundingBox())!
  expect(Math.abs(card.x - column.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(card.width - column.width)).toBeLessThanOrEqual(1)
  // Inside the wide card the form keeps to a readable column: no field,
  // button or consent line runs the width of the letter.
  for (const control of [approve, page.getByLabel('Your full name'), page.getByLabel('Note for the contractor (optional)'), page.locator('label').filter({ has: page.getByRole('checkbox') })]) {
    expect((await control.boundingBox())!.width).toBeLessThanOrEqual(560)
  }
})

test('on an iPad the approval form and the request form keep to a readable column (craft-wide-m1)', async ({ page, context }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await mockPortal(context, proposalPayload())
  await openQuote(page)
  await page.getByRole('link', { name: 'Review and approve' }).click()
  const name = page.getByLabel('Your full name')
  await expect(name).toBeInViewport()
  expect((await name.boundingBox())!.width).toBeLessThanOrEqual(560)
  expect((await page.getByRole('button', { name: 'Approve & notify contractor' }).boundingBox())!.width).toBeLessThanOrEqual(560)
  await page.getByRole('button', { name: 'Request changes' }).click()
  expect((await page.getByLabel('Changes needed').boundingBox())!.width).toBeLessThanOrEqual(560)
  // Nothing is cut off or pushed past the card.
  const card = (await page.locator('#approve').boundingBox())!
  const send = (await page.getByRole('button', { name: 'Send request' }).boundingBox())!
  expect(send.x + send.width).toBeLessThanOrEqual(card.x + card.width - 12)
})

test('a seven figure total stays whole on one line in the summary of a narrow phone (first-impression-3)', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await mockPortal(context, proposalPayload({
    contact: { amount: 1234567.89 },
    items: [{ id: 'big', section: 'Build', description: 'Custom home, turnkey', qty: 1, rate: 1234567.89, amount: 1234567.89, is_optional: false, is_excluded: false, sort_order: 1 }]
  }))
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })
  const summary = page.getByRole('region', { name: 'Summary' })
  const total = summary.getByText('$1,234,567.89', { exact: true })
  await expect(total).toBeVisible()
  const box = (await total.boundingBox())!
  const card = (await summary.boundingBox())!
  expect(box.height, 'one line').toBeLessThanOrEqual(44)
  expect(box.x + box.width, 'inside the card').toBeLessThanOrEqual(card.x + card.width - 12)
  expect(await total.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'not clipped').toBe(true)
  // Review and approve is still on this small first screen.
  const jump = (await page.getByRole('link', { name: 'Review and approve' }).boundingBox())!
  expect(jump.y + jump.height).toBeLessThanOrEqual(568)
})

test('a customer who has just approved or asked is not offered Review and approve again, even when the page cannot read the link (flows-sales-m1)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, proposalPayload())
  await openQuote(page)
  const jump = page.getByRole('link', { name: 'Review and approve' })
  await jump.click()
  await page.getByRole('checkbox', { name: /I have the authority/ }).check()
  // The approval is recorded, then the link stops answering.
  spies.downAfterApprove = true
  await page.getByRole('button', { name: 'Approve & notify contractor' }).click()
  await expect.poll(() => spies.approve.length).toBe(1)
  await expect(page.getByText('Thanks, Dana.')).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(page.getByRole('region', { name: 'Summary' })).toBeInViewport()
  await expect(jump).toHaveCount(0)
})

/* ---- first-impression-2: after yes, what is due, how to pay and what comes next ---- */

const PAY_LINK = 'https://pay.example.com/oakstone'

for (const template of LETTER_TEMPLATES) {
  test(`an approved ${template} quote states the deposit and offers the pay link on the first screen and under the letter (first-impression-2)`, async ({ page, context }) => {
    await page.setViewportSize(PHONE)
    const spies = await mockPortal(context, proposalPayload({
      contact: { proposal_status: 'approved' },
      company: { estimate_template: template, payment_link: PAY_LINK }
    }))
    await openQuote(page)

    const pay = page.getByRole('link', { name: 'Pay deposit $10,229.00' })
    await expect(pay).toHaveCount(2)
    for (const link of await pay.all()) await expect(link).toHaveAttribute('href', PAY_LINK)
    const top = (await pay.first().boundingBox())!
    expect(top.y + top.height, 'the pay link is on the first screen').toBeLessThanOrEqual(PHONE.height)
    expect(top.height).toBeGreaterThanOrEqual(44)
    await expect(page.getByRole('region', { name: 'Summary' }).getByText('Approved', { exact: true })).toBeVisible()

    // Under the letter: the deposit in dollars, the way to pay it and what comes next.
    const after = page.getByRole('region', { name: 'Approved' })
    await expect(after.getByText('Deposit due now: $10,229.00.')).toBeVisible()
    await expect(after.getByRole('link', { name: 'Pay deposit $10,229.00' })).toBeVisible()
    await expect(after.getByRole('list', { name: 'What happens next' }).getByRole('listitem')).toHaveText([
      'You pay the deposit.',
      'Oak and Stone Builders sends you a start date.',
      'You pay 40% at material delivery and 10% at completion.'
    ])
    await expect(after.getByRole('link', { name: 'Call Oak and Stone Builders' })).toHaveAttribute('href', 'tel:6155550100')
    expect(spies.stray).toEqual([])
  })
}

test('an approved quote with no pay link gives the contractor\'s payment details, or says who will send them, with a number to call (first-impression-2)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, proposalPayload({ contact: { proposal_status: 'approved' } }))
  await openQuote(page)

  // Neither a link nor details in Settings: who will send them, and a call link.
  const summary = page.getByRole('region', { name: 'Summary' })
  const after = page.getByRole('region', { name: 'Approved' })
  await expect(page.getByRole('link', { name: /^Pay / })).toHaveCount(0)
  await expect(summary.getByText('Oak and Stone Builders will send payment details.')).toBeVisible()
  await expect(after.getByText('Oak and Stone Builders will send payment details.')).toBeVisible()
  const call = summary.getByRole('link', { name: 'Call Oak and Stone Builders' })
  await expect(call).toHaveAttribute('href', 'tel:6155550100')
  const callBox = (await call.boundingBox())!
  expect(callBox.height).toBeGreaterThanOrEqual(44)
  expect(callBox.y + callBox.height).toBeLessThanOrEqual(PHONE.height)

  // Payment details from Settings are printed as written.
  spies.setPayload(proposalPayload({
    contact: { proposal_status: 'approved' },
    company: { payment_instructions: 'Zelle to 615 555 0100, or a check made out to Oak and Stone Builders.' }
  }))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(summary.getByText('Zelle to 615 555 0100, or a check made out to Oak and Stone Builders.')).toBeVisible()
  await expect(after.getByText('Zelle to 615 555 0100, or a check made out to Oak and Stone Builders.')).toBeVisible()
  await expect(page.getByText('will send payment details')).toHaveCount(0)
})

test('an approved quote never states a deposit the contractor\'s own terms do not name (first-impression-2)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await mockPortal(context, proposalPayload({
    contact: { proposal_status: 'approved', terms_text: 'Half at rough in, the rest at the final walkthrough.' },
    company: { payment_link: PAY_LINK }
  }))
  await openQuote(page)

  await expect(page.getByText('$10,229.00')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Pay deposit/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Make a payment' })).toHaveCount(2)
  await expect(page.getByRole('region', { name: 'Approved' }).getByText('Payment follows the payment terms above.')).toBeVisible()
})

test('approving a classic quote lands on what is due and how to pay it, and the signature line carries the name and date (first-impression-2)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await page.clock.setFixedTime(new Date('2026-12-01T15:00:00.000Z'))
  const spies = await mockPortal(context, proposalPayload({ company: { payment_link: PAY_LINK } }))
  await openQuote(page)

  await page.getByRole('link', { name: 'Review and approve' }).click()
  await page.getByRole('checkbox', { name: /I have the authority/ }).check()
  await page.getByRole('button', { name: 'Approve & notify contractor' }).click()
  await expect.poll(() => spies.approve.length).toBe(1)

  // Where the approval card was: the approval, the deposit and the way to pay it.
  const after = page.getByRole('region', { name: 'Approved' })
  await expect(after.getByText('Approved by Dana Whitfield on December 1.')).toBeVisible()
  await expect(after.getByText('Deposit due now: $10,229.00.')).toBeVisible()
  await expect(after.getByRole('link', { name: 'Pay deposit $10,229.00' })).toBeInViewport()
  // The paper signature line is no longer blank above an online approval.
  const acceptance = page.locator('.fh-doc-signatures')
  await expect(acceptance.getByText('Dana Whitfield', { exact: true })).toBeVisible()
  await expect(acceptance.getByText(/Date: Dec 1, 2026/)).toBeVisible()
  await expect(page.getByText('Customer: Dana Whitfield')).toHaveCount(0)
})

test('a reopened approved quote from a quote record names who approved and when (first-impression-2)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await page.clock.setFixedTime(new Date('2026-12-03T15:00:00.000Z'))
  for (const template of LETTER_TEMPLATES) {
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await mockPortal(context, proposalPayload({
      contact: { proposal_status: 'approved', approved_by_name: 'Dana Whitfield', approved_at: '2026-12-01T14:00:00.000Z' },
      company: { estimate_template: template },
      more: { quote_id: 'q-portal', status: 'approved' }
    }))
    await openQuote(page)
    await expect(page.getByRole('region', { name: 'Summary' }).getByText('Approved by Dana Whitfield on December 1.'), template).toBeVisible()
    await expect(page.getByRole('region', { name: 'Approved' }).getByText('Approved by Dana Whitfield on December 1.'), template).toBeVisible()
    // The signature line shows the typed name and the date, never a blank line.
    await expect(page.getByText(/Approved electronically via secure link/), template).toBeVisible()
    await expect(page.getByText(/Date: (Dec 1, 2026|12\/01\/2026)/).first(), template).toBeVisible()
  }
})

/* ---- first-impression-4 and states-m5: what the customer sees while the link loads ---- */

test('while a customer link loads the page has the shape of a document and says so (states-m5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  // Every layout shift the page makes, from the first paint on.
  await context.addInitScript(() => {
    const w = window as unknown as { __shift: number }
    w.__shift = 0
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) {
        if (!entry.hadRecentInput) w.__shift += entry.value
      }
    }).observe({ type: 'layout-shift', buffered: true })
  })
  await mockPortal(context, proposalPayload(), { delayMs: 3000 })
  // The page's own read of the link starts only once its code has mounted,
  // so from then on the loading sheet is the page's and is not swapped out.
  const reading = page.waitForRequest((request) => request.url().includes('/api/public-link'))
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })

  // Announced, in words, well before the answer comes.
  const status = page.getByRole('status')
  await expect(status).toBeVisible({ timeout: 2500 })
  await expect(status).toContainText('Loading your document')
  await expect(page.getByText('Loading…')).toHaveCount(0)
  expect(await page.title(), 'the tab names no app').not.toMatch(/fieldhorse/i)
  await reading

  // The shape of a letter: a sheet nearly as wide as the phone, with a
  // letterhead, a total and line rows drawn as placeholders. Measured in one
  // read, so a sheet React replaces between two reads cannot be half measured.
  await expect.poll(() => page.evaluate(() => {
    const sheet = document.querySelector('[role=status] .pdl__paper')?.getBoundingClientRect()
    const ground = document.querySelector('main')?.getBoundingClientRect()
    if (!sheet || !ground) return null
    return {
      fillsThePage: sheet.width >= ground.width - 25,
      tallAsALetter: sheet.height >= 400,
      enoughBars: document.querySelectorAll('[role=status] .pdl__bar').length >= 8
    }
  }), { message: 'a sheet that fills the page but for its 12 px margins, at least 400 px tall, with 8 or more placeholder rows' })
    .toEqual({ fillsThePage: true, tallAsALetter: true, enoughBars: true })

  // The document lands without throwing the page about.
  await expect(page.getByText('$20,458.00').first()).toBeVisible()
  await expect(status).toHaveCount(0)
  const shift = await page.evaluate(() => (window as unknown as { __shift: number }).__shift)
  expect(shift, 'layout shift while loading and landing').toBeLessThan(0.1)
})

for (const mode of ['day', 'night'] as const) {
  test(`in ${mode} a customer link never opens on the app's own brand screen while its code loads (first-impression-4)`, async ({ page, context }) => {
    await page.setViewportSize(PHONE)
    await setThemeMode(context, mode)
    await mockPortal(context, proposalPayload(), { delayMs: 200 })
    // The page's own code arrives late, as it does on a slow phone.
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await context.route('**/src/screens/PublicDoc.tsx*', async (route) => {
      await held
      await route.continue()
    })
    // Everything the customer could read, sampled until the quote shows.
    await context.addInitScript(() => {
      const w = window as unknown as { __seen: string[] }
      w.__seen = []
      setInterval(() => {
        const text = (document.body?.innerText || '').trim().slice(0, 300)
        if (text && !w.__seen.includes(text)) w.__seen.push(text)
      }, 30)
    })
    await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })

    // While the code is on its way: a light, neutral page that says it is loading.
    const status = page.getByRole('status')
    await expect(status).toContainText('Loading your document')
    await expect(page.getByText(/fieldhorse/i)).toHaveCount(0)
    const ground = await page.locator('main').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(ground, 'the cream ground of the contractor\'s page, in Day and in Night').toBe('rgb(242, 237, 228)')
    await expect(status.locator('.pdl__paper')).toBeVisible()

    release()
    await expect(page.getByText('$20,458.00').first()).toBeVisible()
    const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen)
    expect(seen.filter((text) => /field\s?horse/i.test(text)), 'the app is never named on the way to the quote').toEqual([])
    expect(seen.some((text) => text.includes('Loading your document'))).toBe(true)
  })
}

/* ---- first-impression-13, forms-8, a11y-6: Approve always answers ---- */

const APPROVE_LABEL = { classic: 'Approve & notify contractor', fieldhorse: 'Approve this quote' } as const

for (const template of ['classic', 'fieldhorse'] as const) {
  for (const mode of ['day', 'night'] as const) {
    test(`on the ${template} quote in ${mode} a press on Approve with something missing says what, moves focus there and posts nothing (first-impression-13, forms-8, a11y-6)`, async ({ page, context }) => {
      await page.setViewportSize(PHONE)
      await setThemeMode(context, mode)
      const spies = await mockPortal(context, proposalPayload({ company: { estimate_template: template } }))
      await openQuote(page)

      const approve = page.getByRole('button', { name: APPROVE_LABEL[template] })
      const name = page.getByLabel('Your full name')
      const box = page.getByRole('checkbox', { name: /I have the authority/ })
      // The classic page fills in the customer's name; the phone first page asks for it.
      if (template === 'fieldhorse') await name.fill('Dana Whitfield')
      await expect(name).toHaveValue('Dana Whitfield')

      // Never a dead grey button.
      await approve.scrollIntoViewIfNeeded()
      await expect(approve).toBeEnabled()
      await expect(approve).not.toHaveAttribute('aria-disabled', 'true')
      expect(await approve.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')

      // The box is not ticked: the press says so beside the box, and nothing posts.
      await approve.click()
      const missing = page.getByRole('alert').filter({ hasText: 'Tick the box to confirm you agree.' })
      await expect(missing).toBeVisible()
      await expect(box).toBeFocused()
      await expect(box).toHaveAttribute('aria-invalid', 'true')
      const describedBy = await box.getAttribute('aria-describedby')
      expect(describedBy, 'the message is tied to the box').toBeTruthy()
      await expect(page.locator(`[id="${describedBy}"]`)).toContainText('Tick the box to confirm you agree.')
      expect(await contrastOf(missing), 'the message is readable').toBeGreaterThanOrEqual(4.5)
      expect(spies.approve).toHaveLength(0)

      // Ticking it takes the message away.
      await box.check()
      await expect(missing).toHaveCount(0)
      await expect(box).not.toHaveAttribute('aria-invalid', 'true')

      // No name: the press says so on the name field and moves focus there.
      await name.fill('')
      await approve.click()
      await expect(page.getByText('Type your full name.')).toBeVisible()
      await expect(name).toBeFocused()
      await expect(name).toHaveAttribute('aria-invalid', 'true')
      expect(spies.approve).toHaveLength(0)

      // With both in place the same button approves.
      await name.fill('Dana Whitfield')
      await approve.click()
      await expect.poll(() => spies.approve.length).toBe(1)
      expect(spies.approve[0]).toMatchObject({ signature_name: 'Dana Whitfield' })
      expect(spies.stray).toEqual([])
    })
  }

  test(`on the ${template} quote the keyboard reaches Approve, and the consent box is a full size, readable control (a11y-6, first-impression-13)`, async ({ page, context }) => {
    await page.setViewportSize(PHONE)
    await mockPortal(context, proposalPayload({ company: { estimate_template: template } }))
    await openQuote(page)

    const name = page.getByLabel('Your full name')
    const box = page.getByRole('checkbox', { name: /I have the authority/ })
    await name.focus()
    await page.keyboard.press('Tab')
    // The phone first card's note has no (optional) since forms-16 (979b28a); the classic letter's own form keeps it.
    await expect(page.getByLabel(template === 'classic' ? 'Note for the contractor (optional)' : 'Note for the contractor', { exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(box).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: APPROVE_LABEL[template] })).toBeFocused()

    await expect(box).toHaveAttribute('aria-required', 'true')
    const size = (await box.boundingBox())!
    expect(Math.min(size.width, size.height), 'the box itself is at least 24 px').toBeGreaterThanOrEqual(24)
    const label = page.locator('label').filter({ has: box })
    expect((await label.boundingBox())!.height, 'the whole row is a 44 px target').toBeGreaterThanOrEqual(44)
    expect(await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), 'the sentence is at least 14 px').toBeGreaterThanOrEqual(14)
    expect(await contrastOf(label)).toBeGreaterThanOrEqual(4.5)

    // No example name that reads like a filled in value, and no sentence about typing a name that is already there.
    await expect(page.getByPlaceholder('Jane Homeowner')).toHaveCount(0)
    await expect(page.getByText(/Typing your full name below approves/)).toHaveCount(0)
  })

  test(`on the ${template} quote Send request answers a press the same way (forms-8, a11y-6)`, async ({ page, context }) => {
    await page.setViewportSize(PHONE)
    const spies = await mockPortal(context, proposalPayload({ company: { estimate_template: template } }))
    await openQuote(page)

    await page.getByRole('button', { name: template === 'classic' ? 'Request changes' : /Ask .* a question first/ }).click()
    const send = page.getByRole('button', { name: 'Send request' })
    const what = page.getByLabel('Changes needed')
    await expect(page.getByPlaceholder('Jane Homeowner')).toHaveCount(0)
    await expect(send).toBeEnabled()
    await page.getByLabel('Your full name').fill('Dana Whitfield')
    await send.click()
    await expect(page.getByText('Say what you would like changed.')).toBeVisible()
    await expect(what).toBeFocused()
    await expect(what).toHaveAttribute('aria-invalid', 'true')
    expect(spies.requestChanges).toHaveLength(0)

    await what.fill('Can the stairs move to the left side?')
    await page.getByLabel('Your full name').fill('')
    await send.click()
    await expect(page.getByText('Type your full name.')).toBeVisible()
    await expect(page.getByLabel('Your full name')).toBeFocused()
    expect(spies.requestChanges).toHaveLength(0)

    await page.getByLabel('Your full name').fill('Dana Whitfield')
    await send.click()
    await expect.poll(() => spies.requestChanges.length).toBe(1)
  })
}

test('on a change order a press on Approve with the box unticked says so and posts nothing (first-impression-13)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, {
    ok: true,
    kind: 'change_order',
    change_order_id: 'co-1',
    contact: { id: 'job-co-0001', name: 'Dana Whitfield', address: '1150 Cherry Blossom Ln', job_title: 'Deck rebuild', stage: 'job', amount: 20458 },
    company: { name: 'Oak and Stone Builders', phone: '615 555 0100', email: 'office@oakandstone.example', logo_url: null, estimate_template: 'classic' },
    items: [],
    payments: [],
    changeOrders: [{ id: 'co-1', sequence_number: 1, title: 'Wider stairs', description: 'Stairs widened to 6 ft.', amount: 850, status: 'sent', updated_at: '2026-11-30T15:00:00.000Z' }],
    insurance: null,
    invoices: [],
    photos: []
  })
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })
  const approve = page.getByRole('button', { name: 'Approve & notify contractor' })
  await expect(approve).toBeEnabled()
  await approve.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Tick the box to confirm you agree.' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /I have the authority/ })).toBeFocused()
  expect(spies.coApprove).toHaveLength(0)
  await page.getByRole('checkbox', { name: /I have the authority/ }).check()
  await approve.click()
  await expect.poll(() => spies.coApprove.length).toBe(1)
})

/* ---- first-impression-16: the license and insured line from Settings ---- */

for (const template of LETTER_TEMPLATES) {
  test(`the ${template} quote prints the contractor's license number and insured line (first-impression-16)`, async ({ page, context }) => {
    await page.setViewportSize(PHONE)
    const spies = await mockPortal(context, proposalPayload({ company: { estimate_template: template } }))
    await openQuote(page)
    const letter = page.locator('article')
    await expect(letter.getByText('Licensed and insured, license TN 74211')).toBeVisible()

    // Only the parts that are filled in.
    spies.setPayload(proposalPayload({ company: { estimate_template: template, insured_text: '' } }))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(letter.getByText('License TN 74211')).toBeVisible()
    spies.setPayload(proposalPayload({ company: { estimate_template: template, insured_text: '', license_number: '' } }))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByText('$20,458.00').first()).toBeVisible()
    await expect(page.getByText(/licen|insured/i)).toHaveCount(0)
  })
}

/* ---- first-impression-25 and flows-sales-m6: wording on the customer's pages ---- */

test('the approval card asks the customer, by first name, and the status reads from their side (first-impression-25, flows-sales-m6)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, proposalPayload())
  await openQuote(page)

  // A question to the customer about the job, not "Ready to start Dana Whitfield?".
  await expect(page.getByRole('heading', { name: 'Ready to start, Dana?' })).toBeVisible()
  await expect(page.getByText('Ready to start Dana Whitfield?')).toHaveCount(0)
  // The chip on the letter is the customer's view, never the contractor's word Sent.
  const letter = page.locator('article')
  await expect(letter.getByText('Awaiting your approval', { exact: true })).toBeVisible()
  await expect(page.getByText('Sent', { exact: true })).toHaveCount(0)

  // After asking for changes the chip says so at once, without a reload.
  await page.getByRole('button', { name: 'Request changes' }).click()
  await page.getByLabel('Changes needed').fill('Can the stairs move to the left side?')
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect.poll(() => spies.requestChanges.length).toBe(1)
  // The chip in the letterhead; the approval card inside the letter says it too.
  await expect(letter.locator('header').getByText('Changes requested', { exact: true })).toBeVisible()
  await expect(page.getByText('Awaiting your approval', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Summary' }).getByText('Changes requested', { exact: true })).toBeVisible()
  // The confirmation the customer just got stays where it was.
  await expect(page.getByRole('heading', { name: 'Your feedback is with the contractor.' })).toBeVisible()

  // Approved reads Approved.
  spies.setPayload(proposalPayload({ contact: { proposal_status: 'approved' } }))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(letter.getByText('Approved', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Awaiting your approval', { exact: true })).toHaveCount(0)
})

test('a company is not greeted by a first name it does not have (flows-sales-m6)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await mockPortal(context, proposalPayload({ contact: { name: 'Whitfield Properties' } }))
  await openQuote(page)
  await expect(page.getByRole('heading', { name: 'Ready to start?' })).toBeVisible()
})

test('an invoice with a payment link is headed by what the button pays (first-impression-25)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await mockPortal(context, {
    ok: true,
    kind: 'invoice',
    change_order_id: null,
    contact: { id: 'job-1', name: 'Dana Whitfield', address: '1150 Cherry Blossom Ln, La Vergne, TN', phone: '615 555 0142', email: 'dana@example.com', job_title: 'Deck rebuild', stage: 'job', amount: 20458, created_at: '2026-11-16T12:00:00.000Z' },
    company: { name: 'Oak and Stone Builders', phone: '615 555 0100', email: 'office@oakandstone.example', logo_url: null, estimate_template: 'classic', payment_link: PAY_LINK, payment_instructions: '' },
    items: [],
    payments: [],
    changeOrders: [],
    insurance: null,
    invoices: [{ id: 'inv-1', contact_id: 'job-1', sequence_number: 1, title: 'Deposit', amount: 10229, status: 'sent', issued_at: '2026-11-20T12:00:00.000Z', due_at: '2099-12-10', description: null }],
    photos: []
  })
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('link', { name: 'Pay $10,229.00 now' })).toBeVisible()
  // The button pays this invoice, $10,229.00; the balance on the job is $20,458.00.
  await expect(page.getByText('Pay this invoice', { exact: true })).toBeVisible()
  await expect(page.getByText('Pay your balance')).toHaveCount(0)
})

/* ---- nav-copy-m5: an expired or wrong link ---- */

test('an expired link says what happened, who to ask and how to reach them (nav-copy-m5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, proposalPayload())
  spies.setFailure({ status: 404, body: { ok: false, error: 'expired', message: 'This link has expired.', company: { name: 'Oak and Stone Builders', phone: '615 555 0100' } } })
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })

  await expect(page.getByRole('heading', { level: 1, name: 'This link has expired.' })).toBeVisible()
  await expect(page.getByText('Ask Oak and Stone Builders for a new one.')).toBeVisible()
  const call = page.getByRole('link', { name: 'Call Oak and Stone Builders' })
  await expect(call).toHaveAttribute('href', 'tel:6155550100')
  expect((await call.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  // A sentence, not a one word label, and a tab that says what this is.
  await expect(page.getByText('Unavailable', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expect.poll(() => page.title()).toBe('Link expired')
  expect(spies.stray).toEqual([])
})

test('a wrong or removed link says to ask the sender for a new one (nav-copy-m5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, proposalPayload())
  spies.setFailure({ status: 404, body: { ok: false, error: 'not_found', message: 'This link is no longer available.' } })
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })

  await expect(page.getByRole('heading', { level: 1, name: 'This link is no longer available.' })).toBeVisible()
  await expect(page.getByText('Ask the company that sent it for a new one.')).toBeVisible()
  await expect(page.getByText('Unavailable', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /^Call / })).toHaveCount(0)
  await expect.poll(() => page.title()).toBe('Link not available')
  expect(await page.title()).not.toMatch(/fieldhorse/i)
})

test('a link the sender turned off reads as no longer available, in plain words (nav-copy-m5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, proposalPayload())
  // The server's own words for this are "revoked by the sender".
  spies.setFailure({ status: 404, body: { ok: false, error: 'revoked', message: 'This link has been revoked by the sender.', company: { name: 'Oak and Stone Builders', phone: '615 555 0100' } } })
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })

  await expect(page.getByRole('heading', { level: 1, name: 'This link is no longer available.' })).toBeVisible()
  await expect(page.getByText('Ask Oak and Stone Builders for a new one.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Call Oak and Stone Builders' })).toHaveAttribute('href', 'tel:6155550100')
  await expect(page.getByText(/revoke/i)).toHaveCount(0)
  await expect.poll(() => page.title()).toBe('Link not available')
})

/* ---- Part 2: the invoice, the statement, the change order and a copy to keep ---- */

const COMPANY = {
  name: 'Oak and Stone Builders', phone: '615 555 0100', email: 'office@oakandstone.example', logo_url: null,
  estimate_template: 'classic', payment_link: '', payment_instructions: ''
}

const DEPOSIT_INVOICE = {
  id: 'inv-1', contact_id: 'job-1', sequence_number: 1, title: 'Deposit', amount: 10229, status: 'sent',
  issued_at: '2026-11-20T12:00:00.000Z', due_at: '2099-12-10', description: null
}

// An invoice link for the $10,229.00 deposit on a $20,458.00 deck, from a
// company with no payment link and no payment details (a new company's
// default), unless `company` says otherwise.
function invoicePayload({ company = {}, invoices = [DEPOSIT_INVOICE], payments = [] }: {
  company?: Record<string, unknown>
  invoices?: Array<Record<string, unknown>>
  payments?: Array<Record<string, unknown>>
} = {}): Payload {
  return {
    ok: true,
    kind: 'invoice',
    change_order_id: null,
    contact: {
      id: 'job-1', name: 'Dana Whitfield', address: '1150 Cherry Blossom Ln, La Vergne, TN', phone: '615 555 0142',
      email: 'dana@example.com', job_title: 'Deck rebuild', stage: 'job', amount: 20458, created_at: '2026-11-16T12:00:00.000Z'
    },
    company: { ...COMPANY, ...company },
    items: [],
    payments,
    changeOrders: [],
    insurance: null,
    invoices,
    photos: []
  }
}

// A statement for two jobs: the deck deposit, due December 10, and the
// fence repair, three weeks past due since November 10.
function statementPayload({ company = {} }: { company?: Record<string, unknown> } = {}): Payload {
  return {
    ok: true,
    kind: 'statement',
    client: { id: 'cl-1', name: 'Dana Whitfield', company_name: null, email: 'dana@example.com', address: '1150 Cherry Blossom Ln' },
    company: { ...COMPANY, ...company },
    jobs: [
      { id: 'job-1', name: 'Dana Whitfield', job_title: 'Deck rebuild', stage: 'job', amount: 20458, created_at: '2026-11-01T00:00:00.000Z' },
      { id: 'job-2', name: 'Dana Whitfield', job_title: 'Fence repair', stage: 'job', amount: 1850.5, created_at: '2026-10-20T00:00:00.000Z' }
    ],
    invoices: [
      { ...DEPOSIT_INVOICE, client_id: 'cl-1', due_at: '2026-12-10', amount_due: 10229 },
      { id: 'inv-2', contact_id: 'job-2', client_id: 'cl-1', sequence_number: 1, title: 'Fence repair', amount: 1850.5, status: 'overdue', issued_at: '2026-10-27T12:00:00.000Z', due_at: '2026-11-10', amount_due: 1850.5 }
    ],
    payments: [],
    changeOrders: []
  }
}

// A sent change order of $4,950.00 on the $20,458.00 deck.
function changeOrderPayload({ co = {}, company = {} }: { co?: Record<string, unknown>; company?: Record<string, unknown> } = {}): Payload {
  return {
    ok: true,
    kind: 'change_order',
    change_order_id: 'co-1',
    contact: { id: 'job-1', name: 'Dana Whitfield', address: '1150 Cherry Blossom Ln, La Vergne, TN', job_title: 'Deck rebuild', stage: 'job', amount: 20458 },
    company: { ...COMPANY, ...company },
    items: [],
    payments: [],
    changeOrders: [{ id: 'co-1', sequence_number: 1, title: 'Pergola over dining area', description: 'Cedar pergola, 10 by 12 ft, over the dining end of the deck.', amount: 4950, status: 'sent', updated_at: '2026-11-30T15:00:00.000Z', ...co }],
    insurance: null,
    invoices: [],
    photos: []
  }
}

async function openDoc(page: Page, text: string) {
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText(text).first()).toBeVisible()
}

/* ---- first-impression-5: an invoice always says how to pay ---- */

test('an invoice from a company with no payment link says to call or text them to pay, on the first screen and under How to pay (first-impression-5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, invoicePayload())
  await openDoc(page, 'Billed to')

  // On the first screen: who to call or text to pay, with a way to do it.
  const pay = page.getByRole('region', { name: 'Pay this invoice' })
  await expect(pay.getByText('To pay, call or text Oak and Stone Builders at (615) 555-0100.')).toBeVisible()
  const call = pay.getByRole('link', { name: 'Call (615) 555-0100' })
  await expect(call).toHaveAttribute('href', 'tel:6155550100')
  await expect(pay.getByRole('link', { name: 'Text (615) 555-0100' })).toHaveAttribute('href', 'sms:6155550100')
  const box = (await call.boundingBox())!
  expect(box.y + box.height, 'the way to pay is on the first screen').toBeLessThanOrEqual(PHONE.height)
  expect(box.height).toBeGreaterThanOrEqual(44)

  // In the letter, How to pay says the same, never "remit payment" with no way to do it.
  const how = page.getByRole('region', { name: 'How to pay' })
  await expect(how.getByText(/To pay, call or text Oak and Stone Builders at/)).toBeVisible()
  await expect(how.getByRole('link', { name: '(615) 555-0100' })).toHaveAttribute('href', 'tel:6155550100')
  await expect(page.getByText(/remit payment/)).toHaveCount(0)
  expect(spies.stray).toEqual([])
})

test('an invoice gives the contractor\'s own payment details, and an email address when there is no phone (first-impression-5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, invoicePayload({ company: { payment_instructions: 'Zelle to pay@oakandstone.example, or a check to 22 Mill St.' } }))
  await openDoc(page, 'Billed to')
  const pay = page.getByRole('region', { name: 'Pay this invoice' })
  await expect(pay.getByText('Zelle to pay@oakandstone.example, or a check to 22 Mill St.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'How to pay' }).getByText('Zelle to pay@oakandstone.example, or a check to 22 Mill St.')).toBeVisible()
  // Still a number to ask about it.
  await expect(pay.getByRole('link', { name: 'Call (615) 555-0100' })).toBeVisible()

  spies.setPayload(invoicePayload({ company: { phone: '' } }))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Billed to')).toBeVisible()
  const byEmail = page.getByRole('region', { name: 'Pay this invoice' })
  await expect(byEmail.getByText('To pay, email Oak and Stone Builders at office@oakandstone.example.')).toBeVisible()
  await expect(byEmail.getByRole('link', { name: 'Email office@oakandstone.example' })).toHaveAttribute('href', 'mailto:office@oakandstone.example')
})

test('a paid invoice says when it was paid and never asks for payment (first-impression-5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await mockPortal(context, invoicePayload({
    invoices: [{ ...DEPOSIT_INVOICE, status: 'paid' }],
    payments: [
      { id: 'pay-1', contact_id: 'job-1', invoice_id: 'inv-1', amount: 5000, paid_on: '2026-11-18', method: 'check', kind: 'deposit' },
      { id: 'pay-2', contact_id: 'job-1', invoice_id: 'inv-1', amount: 5229, paid_on: '2026-11-22', method: 'zelle', kind: 'deposit' }
    ]
  }))
  await openDoc(page, 'Billed to')
  await expect(page.getByText('Paid in full on November 22, 2026. Thank you.')).toBeVisible()
  // The day it was paid is on the first screen too, beside Paid in full.
  await expect(page.getByTestId('invoice-amount-due')).toHaveText('Paid in full')
  const paidOnLine = page.getByTestId('invoice-paid-on')
  await expect(paidOnLine).toHaveText('on November 22, 2026')
  const box = (await paidOnLine.boundingBox())!
  expect(box.y + box.height, 'on the first screen').toBeLessThanOrEqual(PHONE.height)
  await expect(page.getByRole('heading', { name: 'How to pay' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Pay this invoice' })).toHaveCount(0)
  await expect(page.getByText(/remit payment|To pay, /)).toHaveCount(0)
  await expect(page.getByRole('link', { name: /^(Pay|Call|Text) / })).toHaveCount(0)
})

for (const width of [320, 390]) {
  test(`at ${width} px a phone number on the invoice never breaks across two lines (first-impression-5)`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 844 })
    await mockPortal(context, invoicePayload())
    await openDoc(page, 'Billed to')
    const phones = page.locator('article a[href^="tel:"]')
    expect(await phones.count(), 'the letterhead, the footer and How to pay').toBeGreaterThanOrEqual(3)
    // One line box per number: the words around it wrap, the number does not.
    const lines = await phones.evaluateAll((links) => links.map((link) => {
      const range = document.createRange()
      range.selectNodeContents(link)
      const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)))
      return `${link.textContent}: ${tops.size}`
    }))
    expect(lines).toEqual(lines.map((line) => line.replace(/\d+$/, '1')))
  })
}

test('a paid invoice never borrows the date another invoice was paid (first-impression-5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  // The deposit was paid on November 18; the second draw is marked paid with
  // no payment recorded against it.
  await mockPortal(context, invoicePayload({
    invoices: [
      { ...DEPOSIT_INVOICE, status: 'paid' },
      { ...DEPOSIT_INVOICE, id: 'inv-2', sequence_number: 2, title: 'Framing draw', amount: 6000, status: 'paid', issued_at: '2026-11-24T12:00:00.000Z' }
    ],
    payments: [{ id: 'pay-1', contact_id: 'job-1', invoice_id: 'inv-1', amount: 10229, paid_on: '2026-11-18', method: 'check', kind: 'deposit' }]
  }))
  await openDoc(page, 'Billed to')
  await expect(page.getByRole('heading', { level: 1, name: /^Invoice OSB-JOB1-02 / })).toHaveCount(1)
  await expect(page.getByText('Paid in full. Thank you.', { exact: true })).toBeVisible()
  await expect(page.getByText('Paid in full on November 18, 2026. Thank you.')).toHaveCount(0)
  await expect(page.getByTestId('invoice-paid-on')).toHaveCount(0)
})

test('a statement from a company with no payment link says to call or text them to pay (first-impression-5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await mockPortal(context, statementPayload())
  await openDoc(page, 'Statement for')
  const pay = page.getByRole('region', { name: 'Pay your balance' })
  await expect(pay.getByText('To pay, call or text Oak and Stone Builders at (615) 555-0100.')).toBeVisible()
  await expect(pay.getByRole('link', { name: 'Call (615) 555-0100' })).toHaveAttribute('href', 'tel:6155550100')
})

/* ---- a11y-9: the invoice page's headings, progress bar and contact links ---- */

for (const size of [PHONE, { width: 1440, height: 900 }]) {
  test(`at ${size.width} px the invoice has one main heading, real section headings, a named progress bar and tappable phone and email (a11y-9)`, async ({ page, context }) => {
    await page.setViewportSize(size)
    await mockPortal(context, invoicePayload({
      company: { payment_link: PAY_LINK },
      payments: [{ id: 'pay-1', contact_id: 'job-1', invoice_id: 'inv-1', amount: 3000, paid_on: '2026-11-22', method: 'check', kind: 'deposit' }]
    }))
    await openDoc(page, 'Billed to')

    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Invoice OSB-JOB1-01 from Oak and Stone Builders')
    for (const name of ['Billed to', 'Billed this invoice', 'Billing schedule', 'Contract position', 'Payment history', 'How to pay']) {
      await expect(page.getByRole('heading', { level: 2, name, exact: true }), name).toHaveCount(1)
    }
    await expect(page.getByRole('article', { name: 'Invoice OSB-JOB1-01' })).toBeVisible()

    const bar = page.getByRole('progressbar', { name: 'Paid toward the contract' })
    await expect(bar).toHaveAttribute('aria-valuetext', '$3,000.00 of $20,458.00 paid')

    // The contractor's phone and email can be tapped, in the letterhead and at the foot.
    const letter = page.getByRole('article')
    const phones = letter.getByRole('link', { name: '(615) 555-0100' })
    await expect(phones).toHaveCount(2)
    for (const link of await phones.all()) {
      await expect(link).toHaveAttribute('href', 'tel:6155550100')
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    const emails = letter.getByRole('link', { name: 'office@oakandstone.example' })
    await expect(emails).toHaveCount(2)
    for (const link of await emails.all()) {
      await expect(link).toHaveAttribute('href', 'mailto:office@oakandstone.example')
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    // And the customer's own number on the bill is a plain line, not a link to themselves.
    await expect(letter.getByRole('link', { name: '(615) 555-0142' })).toHaveCount(0)

    // No text under 12 px.
    const small = await page.evaluate(() => [...document.querySelectorAll('main *')]
      .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12)
      .map((el) => `${el.textContent!.trim().slice(0, 30)} ${getComputedStyle(el).fontSize}`))
    expect(small).toEqual([])
  })
}

/* ---- a11y-2: the keyboard focus ring on the customer's cream page ---- */

// The focus ring of the focused element against what it is drawn on: the
// ring sits outside the control (outline-offset), so on its parent's ground.
async function focusRing(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const rgba = (css: string) => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    let ground = [255, 255, 255]
    const chain: Element[] = []
    for (let node = el.parentElement; node; node = node.parentElement) chain.unshift(node)
    for (const node of chain) {
      const [r, g, b, a] = rgba(getComputedStyle(node).backgroundColor)
      if (a > 0) ground = [r, g, b].map((c, i) => c * a + ground[i] * (1 - a))
    }
    const style = getComputedStyle(el)
    const [r, g, b, a] = rgba(style.outlineColor)
    const ring = [r, g, b].map((c, i) => c * a + ground[i] * (1 - a))
    const lum = (c: number[]) => c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    const [x, y] = [lum(ring), lum(ground)]
    return {
      name: (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 40),
      width: parseFloat(style.outlineWidth),
      style: style.outlineStyle,
      contrast: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
    }
  })
}

for (const size of [PHONE, { width: 1440, height: 900 }]) {
  test(`at ${size.width} px in Night every control on the customer's invoice shows a focus ring that can be seen (a11y-2)`, async ({ page, context }) => {
    await setThemeMode(context, 'night')
    await page.setViewportSize(size)
    await mockPortal(context, invoicePayload({ company: { payment_link: PAY_LINK } }))
    await openDoc(page, 'Billed to')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // The first stops: Print or save as PDF, Pay, then the contractor's phone and email.
    const seen: string[] = []
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      const ring = await focusRing(page)
      seen.push(ring.name)
      expect(ring.style, `${ring.name} has a ring`).not.toBe('none')
      expect(ring.width, `${ring.name} ring width`).toBeGreaterThanOrEqual(2)
      expect(ring.contrast, `${ring.name} ring against the card it sits on`).toBeGreaterThanOrEqual(3)
    }
    expect(seen).toContain('Pay $10,229.00 now')
    expect(seen).toContain('(615) 555-0100')
  })
}

test('in Night the focus ring shows on the classic quote and its approval form too (a11y-2)', async ({ page, context }) => {
  await setThemeMode(context, 'night')
  await page.setViewportSize(PHONE)
  await mockPortal(context, proposalPayload())
  await openQuote(page)
  await page.getByLabel('Your full name').focus()
  for (let i = 0; i < 4; i++) {
    const ring = await focusRing(page)
    expect(ring.contrast, `${ring.name} ring`).toBeGreaterThanOrEqual(3)
    await page.keyboard.press('Tab')
  }
})

/* ---- first-impression-15: a copy to keep, and a printout that is the document ---- */

const KEEP = 'Print or save as PDF'

// Counts the print dialogs a page opens, without opening one.
async function countPrints(context: BrowserContext) {
  await context.addInitScript(() => {
    (window as unknown as { __prints: number }).__prints = 0
    window.print = () => { (window as unknown as { __prints: number }).__prints += 1 }
  })
}
const prints = (page: Page) => page.evaluate(() => (window as unknown as { __prints: number }).__prints)

// `title` is what Save as PDF names the file: the document's kind and
// number first, so a quote, an invoice and a change order for one job
// never share a name.
const KEEP_PAGES: Array<{ name: string; payload: () => Payload; ready: string; title: RegExp }> = [
  { name: 'classic quote', payload: () => proposalPayload(), ready: '$20,458.00', title: /^Quote OSB-2026-[A-Z0-9]{4}, Deck rebuild, Oak and Stone Builders$/ },
  { name: 'phone first quote', payload: () => proposalPayload({ company: { estimate_template: 'fieldhorse' } }), ready: '$20,458.00', title: /^Quote OSB-2026-[A-Z0-9]{4}, Deck rebuild, Oak and Stone Builders$/ },
  { name: 'invoice', payload: () => invoicePayload({ company: { payment_link: PAY_LINK } }), ready: 'Billed to', title: /^Invoice OSB-JOB1-01, Oak and Stone Builders$/ },
  { name: 'change order', payload: () => changeOrderPayload(), ready: 'Pergola over dining area', title: /^Change order 1, Deck rebuild, Oak and Stone Builders$/ }
]

for (const doc of KEEP_PAGES) {
  test(`the ${doc.name} offers a way to keep a copy on its first screen (first-impression-15)`, async ({ page, context }) => {
    await page.setViewportSize(PHONE)
    await countPrints(context)
    await mockPortal(context, doc.payload())
    await openDoc(page, doc.ready)
    const keep = page.getByRole('button', { name: KEEP })
    await expect(keep).toHaveCount(1)
    const box = (await keep.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.y + box.height, 'on the first screen').toBeLessThanOrEqual(PHONE.height)
    await keep.click()
    await expect.poll(() => prints(page)).toBe(1)
    await expect(page).toHaveTitle(doc.title)
  })
}

test('a saved statement is named for the statement and the contractor (first-impression-15)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await mockPortal(context, statementPayload())
  await openDoc(page, 'Statement for')
  await expect(page).toHaveTitle(/^Statement, Oak and Stone Builders, [A-Z][a-z]+ \d{1,2}, \d{4}$/)
})

test('a printed classic quote is the letter alone: no approval form, no page buttons, a white page (first-impression-15)', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockPortal(context, proposalPayload())
  await openQuote(page)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('article')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve & notify contractor' })).toBeHidden()
  await expect(page.getByLabel('Your full name')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Request changes' })).toBeHidden()
  await expect(page.getByRole('button', { name: KEEP })).toBeHidden()
  await expect(page.getByRole('link', { name: 'Review and approve' })).toBeHidden()
  const ground = await page.locator('main').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(ground).toBe('rgb(255, 255, 255)')
})

test('a printed invoice and change order leave out the pay card and the approval form (first-impression-15)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, invoicePayload({ company: { payment_link: PAY_LINK } }))
  await openDoc(page, 'Billed to')
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('article')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Pay $10,229.00 now' })).toBeHidden()
  await expect(page.getByRole('button', { name: KEEP })).toBeHidden()

  spies.setPayload(changeOrderPayload())
  await page.emulateMedia({ media: 'screen' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Pergola over dining area')).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByText('Pergola over dining area')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve & notify contractor' })).toBeHidden()
  await expect(page.getByRole('button', { name: KEEP })).toBeHidden()
})

test('a printed phone first quote leaves out the approval form and keeps a readable page (first-impression-15)', async ({ page, context }) => {
  await setThemeMode(context, 'night')
  await page.setViewportSize(PHONE)
  await mockPortal(context, proposalPayload({ company: { estimate_template: 'fieldhorse' } }))
  await openQuote(page)
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('button', { name: 'Approve this quote' })).toBeHidden()
  await expect(page.getByRole('button', { name: KEEP })).toBeHidden()
  await expect(page.getByRole('link', { name: 'Review and approve' })).toBeHidden()
  // Its dark grounds print as they look, so its light words are never lost on white paper.
  const adjust = await page.locator('main').evaluate((el) => getComputedStyle(el).printColorAdjust)
  expect(adjust).toBe('exact')
  // Even from a phone in Night, the copy is a white page with dark words,
  // not a page of black ink; only the onyx header keeps its dark ground.
  const look = await page.evaluate(() => ({
    ground: getComputedStyle(document.querySelector('main')!).backgroundColor,
    page: getComputedStyle(document.querySelector('.fhp')!).backgroundColor,
    head: getComputedStyle(document.querySelector('.fhp-head')!).backgroundColor
  }))
  expect(look).toEqual({ ground: 'rgb(255, 255, 255)', page: 'rgb(255, 255, 255)', head: 'rgb(20, 20, 20)' })
  expect(await contrastOf(page.locator('.fhp-total__amount')), 'the total, dark on white').toBeGreaterThanOrEqual(4.5)
  expect(await contrastOf(page.locator('.fhp-steps li').first()), 'the steps, dark on white').toBeGreaterThanOrEqual(4.5)
  expect(await contrastOf(page.locator('.fhp-brand__name')), 'the company name, light on onyx').toBeGreaterThanOrEqual(4.5)
})

for (const mode of ['day', 'night'] as const) {
  test(`a printed phone first quote in ${mode} carries the scope, the payment terms and the warranty, with Full details closed (first-impression-15)`, async ({ page, context }) => {
    await setThemeMode(context, mode)
    await page.setViewportSize(PHONE)
    await mockPortal(context, proposalPayload({
      contact: { terms_text: 'Half down, half at the walkthrough.' },
      company: { estimate_template: 'fieldhorse', warranty_default: 'One year on workmanship.' }
    }))
    await openQuote(page)
    // Closed on screen, as the page opens.
    await expect(page.getByText('Half down, half at the walkthrough.')).toBeHidden()

    await page.emulateMedia({ media: 'print' })
    for (const title of ['Scope of work', 'Payment terms', 'Warranty']) {
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    }
    await expect(page.getByText('Remove the existing deck and build a new 14 by 20 ft composite deck', { exact: false })).toBeVisible()
    await expect(page.getByText('Half down, half at the walkthrough.')).toBeVisible()
    await expect(page.getByText('One year on workmanship.')).toBeVisible()
    // Nothing to tap on paper.
    await expect(page.getByRole('button', { name: /Full details|Hide details/ })).toBeHidden()
    await expect(page.getByRole('button', { name: /Ask about this/ })).toBeHidden()

    // Back on screen it is closed again until the customer opens it.
    await page.emulateMedia({ media: 'screen' })
    await expect(page.getByText('Half down, half at the walkthrough.')).toBeHidden()
    await page.getByRole('button', { name: 'Full details' }).click()
    await expect(page.getByText('Half down, half at the walkthrough.')).toBeVisible()
  })
}

test('a printed phone first quote with no lines still carries its terms (first-impression-15)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  await mockPortal(context, proposalPayload({
    items: [],
    contact: { amount: 20458, terms_text: 'Half down, half at the walkthrough.' },
    company: { estimate_template: 'fieldhorse' }
  }))
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'Full details' })).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByText('Half down, half at the walkthrough.')).toBeVisible()
  await expect(page.getByRole('button', { name: /Full details|Hide details/ })).toBeHidden()
})

test('on a 320 px phone the phone first header keeps the company name and its trust line readable beside Call and Print (first-impression-15)', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await mockPortal(context, proposalPayload({ company: { estimate_template: 'fieldhorse' } }))
  await openQuote(page)
  const lines = (box: { height: number }, lineHeight: number) => Math.round(box.height / lineHeight)
  const name = (await page.locator('.fhp-brand__name').boundingBox())!
  const trust = (await page.locator('.fhp-brand__trust').boundingBox())!
  expect(lines(name, 24), 'the company name, in lines').toBe(1)
  expect(lines(trust, 18), 'the license and insured line, in lines').toBeLessThanOrEqual(2)
  // Both round buttons keep their 44 px and sit on the monogram's row.
  const mark = (await page.locator('.fhp-brand > :first-child').boundingBox())!
  for (const name of ['Call Oak and Stone Builders', KEEP]) {
    const button = (await page.getByRole(name === KEEP ? 'button' : 'link', { name }).boundingBox())!
    expect(button.height).toBeGreaterThanOrEqual(44)
    expect(Math.abs((button.y + button.height / 2) - (mark.y + mark.height / 2)), `${name} on the monogram's row`).toBeLessThanOrEqual(4)
    expect(button.x + button.width).toBeLessThanOrEqual(320)
  }
})

/* ---- first-impression-23: a change order can be asked about, or turned down ---- */

test('opening the question form puts focus in it, and Back puts it on the button that opened it (first-impression-23)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, changeOrderPayload())
  await openDoc(page, 'Pergola over dining area')
  await page.getByRole('button', { name: 'Ask a question or say no' }).click()
  await expect(page.getByLabel('Your message')).toBeFocused()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Ask a question or say no' })).toBeFocused()

  // The classic quote's Request changes does the same.
  spies.setPayload(proposalPayload())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Request changes' }).click()
  await expect(page.getByLabel('Changes needed')).toBeFocused()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Request changes' })).toBeFocused()
})

test('a change order lets the customer ask a question or say no, and call the contractor (first-impression-23)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, changeOrderPayload())
  await openDoc(page, 'Pergola over dining area')

  // The contractor's number is a link to call.
  const call = page.getByRole('link', { name: '(615) 555-0100' }).first()
  await expect(call).toHaveAttribute('href', 'tel:6155550100')
  expect((await call.boundingBox())!.height).toBeGreaterThanOrEqual(44)

  const ask = page.getByRole('button', { name: 'Ask a question or say no' })
  await expect(ask).toBeVisible()
  expect((await ask.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await ask.click()
  await expect(page.getByRole('heading', { name: 'Ask a question or say no' })).toBeVisible()

  // Nothing typed: it says what is missing and sends nothing.
  const send = page.getByRole('button', { name: 'Send message' })
  await send.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Type your question or answer.' })).toBeVisible()
  expect(spies.requestChanges).toHaveLength(0)

  // A two letter No is an answer too.
  await page.getByLabel('Your message').fill('No')
  await send.click()
  await expect.poll(() => spies.requestChanges.length).toBe(1)
  expect(spies.requestChanges[0]).toMatchObject({ request_text: 'No' })
  await page.getByRole('button', { name: 'Back to the change order' }).click()
  await page.getByRole('button', { name: 'Ask a question or say no' }).click()
  spies.requestChanges.length = 0

  await page.getByLabel('Your message').fill('No thanks, we would rather leave the dining end open.')
  await send.click()
  await expect.poll(() => spies.requestChanges.length).toBe(1)
  expect(spies.requestChanges[0]).toMatchObject({ token: 't1', requester_name: 'Dana Whitfield', request_text: 'No thanks, we would rather leave the dining end open.' })
  expect(spies.coApprove).toHaveLength(0)
  await expect(page.getByRole('heading', { name: 'Your message is with Oak and Stone Builders.' })).toBeVisible()

  // The change is still the customer's to approve.
  await page.getByRole('button', { name: 'Back to the change order' }).click()
  await expect(page.getByRole('button', { name: 'Approve & notify contractor' })).toBeVisible()
  expect(spies.stray).toEqual([])
})

/* ---- first-impression-m5: one typeface across a contractor's documents ---- */

const firstFamily = (css: string) => css.split(',')[0].replace(/['"]/g, '').trim()

test('the change order and the statement are set in the typeface of the quote and the invoice (first-impression-m5)', async ({ page, context }) => {
  await page.setViewportSize(PHONE)
  const spies = await mockPortal(context, invoicePayload())
  await openDoc(page, 'Billed to')
  const family = (locator: ReturnType<Page['locator']>) => locator.evaluate((el) => getComputedStyle(el).fontFamily)
  const invoiceFamily = firstFamily(await family(page.getByRole('article').getByText('Oak and Stone Builders', { exact: true }).first()))
  expect(invoiceFamily).toBe('Manrope')

  spies.setPayload(changeOrderPayload())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Pergola over dining area')).toBeVisible()
  for (const text of ['Oak and Stone Builders', '#1', '$25,408.00', '+$4,950.00']) {
    const el = page.getByText(text, { exact: true }).first()
    expect(firstFamily(await family(el)), text).toBe(invoiceFamily)
    expect(await el.evaluate((e) => getComputedStyle(e).fontVariantNumeric), text).toContain(text.startsWith('Oak') ? '' : 'tabular-nums')
  }

  spies.setPayload(statementPayload())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Statement for')).toBeVisible()
  for (const el of [page.getByText('Oak and Stone Builders', { exact: true }).first(), page.getByTestId('statement-total-due'), page.getByText('$1,850.50', { exact: true }).first()]) {
    expect(firstFamily(await family(el))).toBe(invoiceFamily)
  }
  await expect(page.getByTestId('statement-total-due')).toHaveCSS('font-variant-numeric', 'tabular-nums')
})

/* ---- first-impression-m6: a statement lists each invoice, its due date and whether it is late ---- */

test('a statement lists each open invoice with its number and due date, and marks the one past due (first-impression-m6)', async ({ page, context }) => {
  await page.clock.install({ time: new Date('2026-12-02T10:00:00-06:00') })
  await page.setViewportSize(PHONE)
  await mockPortal(context, statementPayload())
  await openDoc(page, 'Statement for')

  // Under each job, its open invoices: the number, what it is for when the
  // job's name does not say it, and when it is due.
  const deck = page.getByRole('list', { name: 'Invoices for Deck rebuild' }).getByRole('listitem')
  await expect(deck).toHaveCount(1)
  await expect(deck).toHaveText(/^OSB-JOB1-01, Deposit, due December 10, 2026/)
  await expect(deck).not.toContainText('past due')
  const fence = page.getByRole('list', { name: 'Invoices for Fence repair' }).getByRole('listitem')
  await expect(fence).toHaveCount(1)
  await expect(fence).toHaveText(/^OSB-JOB2-01, past due since November 10, 2026/)
  await expect(fence.getByText(/past due/)).toHaveCSS('color', 'rgb(192, 57, 43)')
  // The total due is unchanged.
  await expect(page.getByTestId('statement-total-due')).toHaveText('$12,079.50')
})

/* ---- a11y-19: the company's initials on the phone first quote ---- */

for (const mode of ['day', 'night'] as const) {
  test(`in ${mode} the company's initials on the phone first quote read at 4.5 to 1 on their tile (a11y-19)`, async ({ page, context }) => {
    await setThemeMode(context, mode)
    await page.setViewportSize(PHONE)
    await mockPortal(context, proposalPayload({ company: { estimate_template: 'fieldhorse', logo_url: null } }))
    await openQuote(page)
    const tile = page.locator('.fhp-brand .fhc-monogram')
    await expect(tile).toHaveText('OA')
    const png = (await tile.screenshot()).toString('base64')
    // The colour of the glyphs as painted: the commonest colour inside the
    // tile (away from its edge) that is not the tile itself. Computed styles
    // cannot say it when the text is clipped to a background.
    const ratio = await page.evaluate(async (b64) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const { data, width, height } = ctx.getImageData(0, 0, img.width, img.height)
      const counts = new Map<string, number>()
      const inset = Math.ceil(width * 0.15)
      for (let y = inset; y < height - inset; y++) {
        for (let x = inset; x < width - inset; x++) {
          const i = (y * width + x) * 4
          const key = `${data[i]},${data[i + 1]},${data[i + 2]}`
          counts.set(key, (counts.get(key) || 0) + 1)
        }
      }
      const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k.split(',').map(Number))
      const lum = (c: number[]) => c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
      const contrast = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
      const ground = ranked[0]
      const glyph = ranked.find((c) => contrast(c, ground) > 1.5)!
      return contrast(glyph, ground)
    }, png)
    expect(ratio).toBeGreaterThanOrEqual(4.5)
  })
}
