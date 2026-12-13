// The rename pass, lane Quote (owner call 2, 2026-12-02; docs/design/naming.md).
// The priced document a customer approves is a Quote everywhere a person
// reads it. The app also called it an Estimate, a Proposal and a Bid, often
// two names on one screen. Each test opens a screen where one of those words
// stood, on a phone and on a desktop, checks the new words are there, and
// reads everything a person reads: the page text, every aria-label, title,
// placeholder and alt, the values typed into fields for them, and the tab
// title. None of it may name the document Estimate, Proposal or Bid.
//
// Kept, as the glossary keeps them: estimate meaning an approximation
// (Mileage estimate, estimated hours), and the stored words a company or a
// customer typed themselves. Nothing here sends anything: every table is the
// mock's (scripts/qa-mock.mjs) and the customer page is served from this file.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn, type SignInOptions } from './helpers/signIn.ts'

const NOW = Date.now()
const DAY = 86400e3
const iso = (ms: number) => new Date(ms).toISOString()

// Estimate, Proposal or Bid, in any case and number.
const OLD_WORD = /\b(estimates?|proposals?|bids?)\b/gi
// Kept (glossary): estimate as an approximation, bid as a verb, and the
// title a company typed on a record (the mock's lost Culvert bid).
const KEEP = [/\bmileage estimate\b/gi, /\brough estimate\b/gi, /\byou bid often\b/gi, /\bCulvert bid\b/g]

/** Every string a person can read on the page now. */
async function readable(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [document.title, document.body.innerText]
    for (const el of Array.from(document.querySelectorAll('[aria-label], [title], [placeholder], [alt]'))) {
      for (const name of ['aria-label', 'title', 'placeholder', 'alt']) {
        const value = el.getAttribute(name)
        if (value) out.push(value)
      }
    }
    for (const el of Array.from(document.querySelectorAll('input, textarea'))) {
      const field = el as HTMLInputElement
      if (field.type !== 'hidden' && field.value) out.push(field.value)
    }
    return out
  })
}

/** The old names in one reading, each with the words around it. */
function oldWords(reading: string[]): string[] {
  const hits: string[] = []
  for (const raw of reading) {
    const text = KEEP.reduce((s, keep) => s.replace(keep, ''), raw)
    for (const m of text.matchAll(OLD_WORD)) {
      const at = m.index ?? 0
      hits.push(text.slice(Math.max(0, at - 40), at + m[0].length + 40).replace(/\s+/g, ' ').trim())
    }
  }
  return [...new Set(hits)]
}

/**
 * Reads the screen once it shows `shows` (words only the finished screen
 * has), then fails with every place that same reading still names the
 * document the old way, and fails too if the words never came. A loading
 * frame or a blank page never shows them, so it cannot pass. `typed` is
 * what the test typed into a field itself, left out of the reading.
 */
async function readsQuote(page: Page, where: string, shows: RegExp, { typed }: { typed?: string } = {}) {
  // Let late reads (profile, lines, counts) land before the page is read.
  await page.waitForLoadState('networkidle').catch(() => {})
  let reading: string[] = []
  const showed = await expect.poll(async () => {
    reading = (await readable(page)).filter((text) => text !== typed)
    return reading.some((text) => shows.test(text))
  }, { timeout: 10_000 }).toBe(true).then(() => true, () => false)
  expect(oldWords(reading), `${where} still says Estimate, Proposal or Bid`).toEqual([])
  expect(showed, `${where} never showed ${shows}`).toBe(true)
}

async function open(context: BrowserContext, page: Page, path: string, options: SignInOptions = {}) {
  await signIn(context, options)
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

// ---- Invented records -------------------------------------------------------

const CLIENT = { id: 'cl-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.com', address: '412 Burkitt Station Rd' }

function quote(over: Record<string, unknown> = {}) {
  return {
    id: 'q-quote', user_id: 'qa-user-1', client_id: 'cl-1', origin_contact_id: null, lead_id: null, job_id: null,
    title: 'Parking lot repour', amount: 3150, status: 'sent', sent_at: iso(NOW - DAY), expires_at: null,
    scope_text: null, terms_text: null, exclusions_text: null, job_type: null, change_request_note: null,
    change_requested_at: null, approved_version_id: null, created_at: iso(NOW - 3 * DAY), updated_at: iso(NOW - 2 * DAY),
    fh_clients: CLIENT, ...over
  }
}

function item(id: string, quoteId: string, description: string, amount: number, sort: number) {
  return {
    id, user_id: 'qa-user-1', quote_id: quoteId, contact_id: null, section: null, description, qty: 1, unit: null,
    rate: amount, amount, notes: null, is_optional: false, is_excluded: false, sort_order: sort,
    created_at: iso(NOW - 2 * DAY), updated_at: iso(NOW - 2 * DAY)
  }
}

const ITEMS = ['q-quote', 'q-draft'].flatMap((q) => [
  item(`${q}-1`, q, 'Excavate and grade', 2200, 0),
  item(`${q}-2`, q, 'Pump truck', 950, 1)
])

const PROFILE = {
  user_id: 'qa-user-1', full_name: 'Jesse Parker', company_name: 'Parker Construction Company', onboarded_at: iso(NOW - 90 * DAY),
  logo_url: null, services: ['Concrete'], company_email: 'office@parker.co', brand_accent_hex: null,
  preferences: { quote_follow_up: { enabled: true, days: 3 } }
}

const TEMPLATE = {
  id: 'tpl-1', user_id: 'qa-user-1', name: 'Driveway replacement', description: 'Tear out and repour a residential driveway',
  job_type: 'concrete', total_low: 8100, total_high: 8100, created_at: iso(NOW - 30 * DAY), updated_at: iso(NOW - DAY),
  line_items: [
    { name: 'Remove and haul off old driveway', qty: 600, unit: 'sq ft', rate_low: 2.5, rate_high: 2.5 },
    { name: '4 in concrete, broom finish', qty: 600, unit: 'sq ft', rate_low: 8.5, rate_high: 8.5 }
  ]
}

// ---- The quote builder (/bid) ------------------------------------------------

test.describe('the quote builder', () => {
  test('is named Quote builder in the menu, the heading and the tab, with Builder and Generate quote', async ({ context, page }) => {
    await open(context, page, '/bid', { tables: { fh_estimate_templates: [] } })
    await expect(page.getByRole('heading', { level: 1, name: 'Quote builder', exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page).toHaveTitle(/^Quote builder/)
    const views = page.getByRole('navigation', { name: 'Quote builder views' })
    await expect(views.getByRole('link')).toHaveText(['All quotes', 'Builder', 'Templates', 'New quote'])
    await expect(page.getByRole('button', { name: 'Generate quote' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Quote scope' })).toBeVisible()
    await readsQuote(page, 'The empty builder', /Generate quote/)
  })

  // The owner dropped the eyebrow that repeated its heading on Notes (Field
  // notes over Notes). Here one repeated Quote builder over Quote builder.
  test('names itself once at the top', async ({ context, page }) => {
    await open(context, page, '/bid', { tables: { fh_estimate_templates: [] } })
    const header = page.locator('.fh-bid-workspace__header')
    await expect(header.getByRole('heading', { level: 1, name: 'Quote builder', exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(header.getByText('Quote builder', { exact: true })).toHaveCount(1)
  })

  test('a template loaded into the builder reads as a quote', async ({ context, page }) => {
    await open(context, page, '/bid?view=templates', { tables: { fh_estimate_templates: [TEMPLATE] } })
    await page.locator('main').getByRole('button', { name: 'Load' }).click()
    const card = page.locator('.fh-bid-workspace__result')
    await expect(card.getByRole('button', { name: /Push to quote/ })).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'The builder with a result', /Push to quote/)
  })

  test('All quotes lists them, and says so when there are none', async ({ context, page }) => {
    await open(context, page, '/bid?view=quotes', { tables: { fh_quotes: [quote()] } })
    await expect(page.getByRole('list', { name: 'All quotes' }).getByRole('listitem')).toHaveCount(1, { timeout: 30_000 })
    await readsQuote(page, 'All quotes', /Parking lot repour/)
    await signIn(context, { tables: { fh_quotes: [] } })
    await page.goto('/bid?view=quotes', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { name: 'No quotes yet' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('link', { name: 'Open quote builder' })).toBeVisible()
    await readsQuote(page, 'All quotes, empty', /Open quote builder/)
  })

  test('Templates with none saved', async ({ context, page }) => {
    await open(context, page, '/bid?view=templates', { tables: { fh_estimate_templates: [] } })
    await expect(page.getByRole('heading', { name: 'No templates yet' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('link', { name: 'Build a quote' })).toBeVisible()
    await readsQuote(page, 'Templates, empty', /Build a quote/)
  })

  test('the workspace menu offers it as Quote builder', async ({ context, page }) => {
    await open(context, page, '/workspace')
    await expect(page.getByRole('button', { name: 'Quote builder', exact: true }).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'The workspace menu', /Quote builder/)
  })

  test('search finds it as Quote builder', async ({ context, page }) => {
    await open(context, page, '/search?q=quote')
    await expect(page.getByText('Quote builder', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'Search for quote', /Quote builder/)
  })

  // Someone who still thinks of it as an estimate finds it under its new
  // name. The word they typed is theirs, so it is left out of the reading.
  test('search for estimate finds it as Quote builder', async ({ context, page }) => {
    await open(context, page, '/search?q=estimate')
    await expect(page.getByText('Quote builder', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'Search for estimate', /Quote builder/, { typed: 'estimate' })
  })

  test('Generate quote and Copy say quote in their toasts', async ({ context, page }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await open(context, page, '/bid', { tables: { fh_estimate_templates: [] } })
    // The model's answer, as the /api/claude proxy returns it. Nothing leaves the browser.
    await page.route('**/api/claude', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ summary: 'Driveway replacement', total_low: 8100, total_high: 8100, line_items: TEMPLATE.line_items }) }] })
    }))
    await page.getByRole('textbox', { name: 'Quote scope' }).fill('Tear out and repour a 600 sq ft driveway')
    await page.getByRole('button', { name: 'Generate quote' }).click()
    await expect(page.getByText('Quote ready', { exact: true })).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'The builder after Generate quote', /Quote ready/)
    await page.getByRole('button', { name: 'Copy', exact: true }).click()
    await expect(page.getByText('Quote copied', { exact: true })).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'The builder after Copy', /Ready to paste into a quote/)
  })
})

// ---- The quote screens -------------------------------------------------------

test.describe('the quote screens', () => {
  const tables = { fh_quotes: [quote(), quote({ id: 'q-draft', title: 'Patio slab', status: 'draft', sent_at: null })], fh_quote_items: ITEMS, fh_clients: [CLIENT] }

  test('the quotes list', async ({ context, page }) => {
    await open(context, page, '/quotes', { tables })
    await expect(page.getByRole('heading', { level: 1, name: 'Quotes' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('searchbox', { name: 'Search quotes' })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Quotes' }).getByRole('listitem')).toHaveCount(2)
    await readsQuote(page, 'The quotes list', /Patio slab/)
  })

  for (const id of ['q-quote', 'q-draft']) {
    test(`a ${id === 'q-draft' ? 'draft' : 'sent'} quote`, async ({ context, page }) => {
      await open(context, page, `/quotes/${id}`, { tables })
      await expect(page.locator('.fhqt-page').getByText('Excavate and grade').first()).toBeVisible({ timeout: 30_000 })
      await readsQuote(page, `The ${id} screen`, /Excavate and grade/)
    })
  }

  for (const template of ['fieldhorse', 'classic', 'slate', 'mint', 'editorial']) {
    test(`the quote preview in the ${template} design names the quote`, async ({ context, page }) => {
      await open(context, page, '/quotes/q-quote/preview', { tables: { ...tables, profiles: [{ ...PROFILE, estimate_template: template }] } })
      await expect(page.getByRole('heading', { level: 1, name: 'Quote preview' })).toBeVisible({ timeout: 30_000 })
      await expect(page).toHaveTitle(/^Quote preview/)
      const doc = page.getByRole('group', { name: 'Quote preview' })
      await expect(doc.getByText('Excavate and grade').first()).toBeVisible({ timeout: 30_000 })
      await expect(doc).toContainText(/QUOTE|Quote/)
      await readsQuote(page, `The ${template} preview`, /Excavate and grade/)
    })
  }

  // The editorial letter's narrow meta column broke the label in two
  // (Quote, then #) and the number after its year at 1440.
  test('the editorial preview never breaks Quote # or the number on a wide screen', async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chrome', 'the letter stacks its columns on a phone')
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(context, page, '/quotes/q-quote/preview', { tables: { ...tables, profiles: [{ ...PROFILE, estimate_template: 'editorial' }] } })
    const label = page.getByRole('group', { name: 'Quote preview' }).getByText('Quote #', { exact: true })
    await expect(label).toBeVisible({ timeout: 30_000 })
    // The lines each one's text is laid out on.
    const lines = await label.evaluate((el) => [el, el.nextElementSibling!].map((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getClientRects().length
    }))
    expect(lines, 'lines of Quote # and of the number').toEqual([1, 1])
  })
})

// ---- The job page, where the quote it came from still speaks ------------------

test.describe('the job page', () => {
  test('the quote follow up card asks to review the quote', async ({ context, page }) => {
    await open(context, page, '/jobs/c-job1?action=quote_followup')
    await expect(page.getByText(/Review the quote before calling or messaging/).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'The quote follow up card', /Review the quote before/)
  })

  test('Activity says when the quote was sent', async ({ context, page }) => {
    // A job whose quote went out half an hour ago, so it sits near the top of Activity.
    const job = {
      id: 'c-job1', user_id: 'qa-user-1', client_id: 'cl-1', stage: 'job', name: 'Plumbing Bellevue', job_title: 'Slab + trench',
      amount: 33100, phone: '555-0101', email: 'x@y.com', address: '412 Burkitt Station Rd', notes: null, scope_text: null,
      milestones: [], proposal_status: 'approved', follow_up_on: null, completed_at: null, invoice_no: null, client_name: CLIENT.name,
      quote_sent_at: iso(NOW - 1800e3), quote_expires_at: iso(NOW + 20 * DAY), created_at: iso(NOW - 30 * DAY),
      updated_at: iso(NOW - DAY), fh_clients: CLIENT
    }
    await open(context, page, '/jobs/c-job1', { tables: { fh_contacts: [job] } })
    await expect(page.getByText(/^Quote sent to\b/).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'Activity on the job', /Quote sent to/)
  })
})

// ---- The quick guide on writing a quote (/learn) -------------------------------

test.describe('the quick guides', () => {
  test('the quote guide says quote', async ({ page }) => {
    await page.goto('/learn?guide=quote', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 2, name: 'Build a quote', exact: true })).toBeVisible({ timeout: 30_000 })
    const steps = page.locator('.fh-guide-steps li')
    await expect(steps).toHaveCount(3)
    await expect(steps.nth(0)).toContainText('Save quote')
    await expect(steps.nth(1)).toContainText('Add line')
    await expect(steps.nth(2)).toContainText('Preview the quote')
    await readsQuote(page, 'The quote guide', /Preview the quote/)
  })
})

// ---- Leads, and the visit booked to price one --------------------------------

test.describe('a lead', () => {
  test('with nothing booked offers Schedule visit', async ({ context, page }) => {
    await open(context, page, '/leads/l-lead1')
    await expect(page.getByRole('link', { name: 'Schedule visit' }).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'A lead with nothing booked', /Schedule visit/)
  })

  test('Schedule visit opens the visit screen under that name, titled Quote visit', async ({ context, page }) => {
    await open(context, page, '/leads/l-lead1')
    await page.getByRole('link', { name: 'Schedule visit' }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: 'Schedule visit' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Quote visit')
    await readsQuote(page, 'Schedule visit', /^Quote visit$/)
  })

  test('with a visit booked shows the next visit, and the list says Visit booked', async ({ context, page }) => {
    // A visit saved before the rename keeps its stored title.
    const booked = {
      id: 's-quote-visit', user_id: 'qa-user-1', contact_id: null, lead_id: 'l-lead1', quote_id: null, title: 'Estimate',
      description: null, start_at: iso(NOW + 2 * DAY), end_at: iso(NOW + 2 * DAY + 3600e3), created_at: iso(NOW - DAY)
    }
    await open(context, page, '/leads/l-lead1', { tables: { fh_schedule: [booked] } })
    await expect(page.getByRole('region', { name: 'Next visit' })).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'A lead with a visit booked', /Next visit/)
    await page.goto('/leads', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByText('Visit booked').first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'The leads list', /Visit booked/)
  })

  test('an agent asking to book the visit names it a quote visit', async ({ context, page }) => {
    const run = {
      id: 'run-visit', client_id: 'cl-1', conversation_id: null, status: 'proposed', created_at: iso(NOW - 3600e3),
      error: 'time not offered', fh_agents: { name: 'Lead qualifier' },
      proposal: {
        body: 'Would Wednesday at 10 work for us to come look at the driveway?', channel: 'sms', actions: [],
        refused_booking: { booking_type_key: 'free_estimate', start: iso(NOW + 2 * DAY), reason: 'time not offered' }
      },
      fh_clients: { name: 'Jeff Roy', company_name: null, address: '412 Burkitt Station Rd' }
    }
    await open(context, page, '/waiting', {
      tables: { fh_org_settings: [{ engine_enabled: true, owner_alert_phone: '+16155550142' }], fh_agent_runs: [run], fh_client_tags: [] }
    })
    await expect(page.getByText(/quote visit/i).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'Waits for you', /quote visit/i)
  })
})

// ---- Settings ---------------------------------------------------------------

test.describe('settings', () => {
  test('Documents names the Quote template and quote design', async ({ context, page }) => {
    await open(context, page, '/settings?section=documents')
    await expect(page.getByText('Quote template', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'Settings, Documents', /Quote template/)
  })

  test('Rates', async ({ context, page }) => {
    await open(context, page, '/settings?section=rates')
    await expect(page.getByText(/quote builder/i).first()).toBeVisible({ timeout: 30_000 })
    await readsQuote(page, 'Settings, Rates', /quote builder/i)
  })
})

// ---- The customer page (/p/:token) --------------------------------------------

const PAGE_ITEMS = [
  { id: 'i1', section: 'Site', description: 'Excavate and grade, 1,100 sq ft', qty: 1, rate: 2200, amount: 2200, is_optional: false, is_excluded: false, sort_order: 1 },
  { id: 'i2', section: 'Concrete', description: '4 in slab, broom finish', qty: 1, rate: 9350, amount: 9350, is_optional: false, is_excluded: false, sort_order: 2 },
  { id: 'i3', section: 'Finish', description: 'Stamped ashlar pattern', qty: 1, rate: 4950, amount: 4950, is_optional: true, is_excluded: false, sort_order: 3 },
  { id: 'i4', section: 'Site', description: 'Fence removal', qty: 1, rate: 700, amount: 700, is_optional: false, is_excluded: true, sort_order: 4 }
]

function customerQuote(template: string, status: string, contact: Record<string, unknown> = {}) {
  return {
    ok: true,
    kind: 'proposal',
    quote_id: 'q-portal',
    status,
    contact: {
      id: 'q-portal', name: 'Marco Castellanos', address: '1150 Cherry Blossom Ln, La Vergne', phone: '615 555 0101',
      email: 'marco@example.com', job_title: 'Pool deck pour', stage: 'quote', proposal_status: status, amount: 11550,
      created_at: '2026-10-01T12:00:00.000Z', quote_sent_at: '2026-10-02T12:00:00.000Z', terms_text: '',
      ...(status === 'changes_requested' ? { quote_change_request_note: 'Please price the steps separately.', quote_change_requested_at: '2026-10-03T12:00:00.000Z' } : {}),
      ...contact
    },
    company: {
      name: 'Parker Construction', phone: '615 555 0100', email: 'office@parker.co', insured_text: 'Licensed and insured',
      license_number: '', logo_url: null, estimate_template: template, payment_link: ''
    },
    items: PAGE_ITEMS, payments: [], changeOrders: [], insurance: null, invoices: [], photos: []
  }
}

async function openCustomerPage(context: BrowserContext, page: Page, payload: unknown) {
  await context.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await context.route(/supabase\.co/, (route) => route.abort())
  await context.route((url) => url.pathname === '/api/public-link', (route) => route.fulfill({
    status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(payload)
  }))
  await page.goto('/p/t1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByText('Excavate and grade, 1,100 sq ft').first()).toBeVisible({ timeout: 30_000 })
}

test.describe('the customer page', () => {
  test('in the Fieldhorse design asks to Approve this quote and states the approved quote total', async ({ context, page }) => {
    await openCustomerPage(context, page, customerQuote('fieldhorse', 'sent'))
    await expect(page.getByRole('button', { name: 'Approve this quote' }).first()).toBeAttached()
    await expect(page.getByText(/The approved quote total is/).first()).toBeAttached()
    await readsQuote(page, 'The customer page, Fieldhorse design', /Approve this quote/)
  })

  for (const template of ['classic', 'slate', 'mint', 'editorial']) {
    test(`in the ${template} design reads QUOTE`, async ({ context, page }) => {
      await openCustomerPage(context, page, customerQuote(template, 'sent'))
      // Written Quote and set in capitals by the design, or QUOTE outright.
      const mark = page.getByText(/^quote\b/i).first()
      await expect(mark).toBeVisible()
      expect(await mark.innerText()).toMatch(/^QUOTE/)
      await readsQuote(page, `The customer page, ${template} design`, /QUOTE/)
    })
  }

  // The Fieldhorse design said quote after approval before the rename too,
  // so only the letter designs are read here.
  test('after approval, in the classic design, says Quote approved', async ({ context, page }) => {
    await openCustomerPage(context, page, customerQuote('classic', 'approved', { approved_at: '2026-10-05T12:00:00.000Z', approved_by_name: 'Marco Castellanos' }))
    await expect(page.getByText('Quote approved', { exact: true }).first()).toBeVisible()
    await readsQuote(page, 'The approved customer page, classic design', /Quote approved/)
  })

  // Past its valid until date, and closed by the contractor (the job was
  // marked lost) before the customer approved.
  test('past its date, in the classic design, says the quote has expired', async ({ context, page }) => {
    await openCustomerPage(context, page, customerQuote('classic', 'sent', { quote_expires_at: iso(NOW - 10 * DAY).slice(0, 10) }))
    await expect(page.getByText(/This quote has expired\./).first()).toBeVisible()
    await expect(page.getByLabel('This quote has expired', { exact: true })).toBeVisible()
    await readsQuote(page, 'The expired customer page, classic design', /This quote has expired/)
  })

  test('closed, in the classic design, says the quote is not open', async ({ context, page }) => {
    await openCustomerPage(context, page, customerQuote('classic', 'sent', { stage: 'lost' }))
    await expect(page.getByText(/This quote is not open for approval\./).first()).toBeVisible()
    await expect(page.getByLabel('This quote is not open', { exact: true })).toBeVisible()
    await readsQuote(page, 'The closed customer page, classic design', /This quote is not open/)
  })

  for (const template of ['fieldhorse', 'classic']) {
    test(`waiting on a revised quote, in the ${template} design`, async ({ context, page }) => {
      await openCustomerPage(context, page, customerQuote(template, 'changes_requested'))
      await expect(page.getByText(/revised quote/).first()).toBeVisible()
      await readsQuote(page, `The customer page waiting on changes, ${template} design`, /revised quote/)
    })
  }
})

// ---- Pages anyone can open ---------------------------------------------------

test.describe('the public pages', () => {
  for (const path of ['/', '/privacy', '/terms']) {
    test(`${path} says quote`, async ({ page }) => {
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.getByText(/quotes?\b/i).first()).toBeVisible({ timeout: 30_000 })
      await readsQuote(page, path, /quotes?\b/i)
    })
  }
})
