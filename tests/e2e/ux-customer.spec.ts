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
