import { expect, test } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'
const client = { id: 'client-finance', user_id: 'qa-user-1', org_id: 'org-1', name: 'Rosa Ledger', email: 'rosa@example.test', phone: '6155550101' }
const job = { id: 'job-finance', client_id: client.id, user_id: 'qa-user-1', org_id: 'org-1', name: client.name, email: client.email, job_title: 'Foundation repair', stage: 'job', amount: 10000, created_at: '2026-08-01T12:00:00Z', updated_at: '2026-10-01T12:00:00Z', fh_clients: client }
const invoice = (id: string, amount: number, status = 'sent') => ({ id, user_id: 'qa-user-1', org_id: 'org-1', client_id: client.id, contact_id: job.id, title: 'Progress draw', description: 'Foundation installment', amount, status, sequence_number: 1, due_at: '2026-10-20', created_at: '2026-10-01T12:00:00Z', updated_at: '2026-10-01T12:00:00Z', fh_clients: client })
const tables = { fh_clients: [client], fh_contacts: [job], fh_invoices: [invoice('issued-finance', 3000), invoice('draft-finance', 2000, 'draft')], fh_payments: [], fh_change_orders: [], fh_quotes: [], fh_leads: [], fh_schedule: [{ id: 'visit-finance', org_id: 'org-1', user_id: 'qa-user-1', contact_id: job.id, start_at: '2026-10-26T15:00:00Z', end_at: '2026-10-26T17:00:00Z', title: 'Foundation visit' }] }

test('payment entry creates a secure intent ID when native randomUUID is unavailable', async ({ context, page }) => {
  await context.addInitScript(() => Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true }))
  const ids: string[] = []
  let recorded: Record<string, unknown> | undefined
  await context.route('**/rest/v1/fh_payments*', async route => {
    if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON()
      recorded = Array.isArray(payload) ? payload[0] : payload
      ids.push(String(recorded!.id))
    }
    return route.fallback()
  })
  await page.goto('/invoices/issued-finance/payment')
  await expect(page.getByRole('heading', { level: 1, name: 'Collect payment' })).toBeVisible()
  await page.getByLabel('Amount', { exact: true }).fill('50')
  // Method and Kind are rows of chips (forms-20); Kind opens with Change.
  await page.getByRole('group', { name: 'Method' }).getByRole('button', { name: 'Cash', exact: true }).click()
  await page.getByRole('button', { name: /^Change kind/ }).click()
  await page.getByRole('group', { name: 'Kind' }).getByRole('button', { name: 'Deposit', exact: true }).click()
  await expect(page.getByLabel('Check number', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Record $50.00', exact: true }).click()
  await expect.poll(() => ids.length).toBe(1)
  expect(ids[0]).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  expect(recorded).toMatchObject({ method: 'cash', kind: 'deposit', amount: 50 })
})
test.beforeEach(async ({ context, page }) => { await signIn(context, { tables }); await page.clock.setFixedTime(new Date('2026-10-27T17:00:00Z')) })

test('billing categories open exact contributing records', async ({ page }, testInfo) => {
  await page.goto('/invoices')
  const summary = page.getByRole('region', { name: 'Billing reconciliation', exact: true })
  await expect(summary.getByRole('link')).toHaveCount(0)
  await summary.locator('summary').click()
  await expect(summary.getByRole('link', { name: 'Due on invoices $3,000.00' })).toBeVisible()
  await summary.getByRole('link', { name: 'Due on invoices $3,000.00' }).click()
  const ledger = page.getByRole('region', { name: 'Contributing billing records' })
  await expect(ledger.getByText('$3,000.00', { exact: true }).first()).toBeVisible()
  await expect(ledger.locator('a[href="/invoices/issued-finance"]')).toBeVisible()
  await expect(ledger.locator('a[href="/invoices/draft-finance"]')).toHaveCount(0)
  await ledger.getByRole('link', { name: 'Draft invoice value', exact: true }).click()
  await expect(ledger.locator('a[href="/invoices/draft-finance"]')).toBeVisible()
  await expect(ledger.getByText('$2,000.00', { exact: true }).first()).toBeVisible()
  await nothingRunsOffTheSide(page, 'billing reconciliation')
  await page.screenshot({ path: testInfo.outputPath('reconciliation.png'), fullPage: true })
  await page.getByRole('button', { name: 'Back to Money', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Money', exact: true, level: 1 })).toBeVisible()
})

test('new job invoice prefills unreserved scope instead of unpaid contract', async ({ page }) => {
  await page.goto(`/invoices/new?job=${job.id}`)
  await expect(page.getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue('5,000.00')
})

test('customer overview reconciles schedule and invoice blockers', async ({ page }) => {
  await page.goto(`/clients/${client.id}`)
  const review = page.getByRole('region', { name: 'Delivery and billing review' })
  await expect(review.getByText('Schedule needs review', { exact: true })).toBeVisible()
  await expect(review.getByText('Overdue invoice', { exact: true })).toBeVisible()
  await expect(review.locator('a[href="/invoices/issued-finance"]')).toContainText('$3,000.00')
  await nothingRunsOffTheSide(page, 'customer blocker review')
})

// PERF-06: the review works from this customer's own invoices, payments
// and change orders, which the customer screen has already read, never
// from the whole company's billing.
test('the customer review reads only this customer\'s billing', async ({ page }) => {
  const companyWide: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    const table = url.pathname.split('/rest/v1/')[1]
    if (!['fh_invoices', 'fh_payments', 'fh_change_orders'].includes(table)) return
    const scopedToRecords = ['client_id', 'contact_id', 'invoice_id', 'id'].some(key => url.searchParams.has(key))
    // A read through this customer's jobs or invoices counts as theirs when
    // the job or invoice is an inner join filtered by the customer, so a row
    // on anyone else's work never comes back. The mock ignores embedded
    // filters, so this checks the shape of the query.
    const select = url.searchParams.get('select') || ''
    const throughTheirRecords = ['fh_contacts', 'fh_invoices'].some(joined =>
      url.searchParams.has(`${joined}.client_id`) && new RegExp(`\\b${joined}(?:![a-z_]+)*!inner\\(`).test(select))
    if (!scopedToRecords && !throughTheirRecords) companyWide.push(`${table}${url.search}`)
  })
  await page.goto(`/clients/${client.id}`)
  const review = page.getByRole('region', { name: 'Delivery and billing review' })
  await expect(review.locator('a[href="/invoices/issued-finance"]')).toContainText('$3,000.00')
  expect(companyWide).toEqual([])
})

test('customer context stays factual and its actions open working destinations', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'Desktop customer context')
  await page.goto(`/clients/${client.id}`)
  // The latest activity is the job's own last change (flows-sales-21), not
  // a blank: Rosa's job was last updated on October 1.
  await expect(page.getByText('Last touch Oct 1', { exact: true })).toBeVisible()
  await expect(page.getByText('Cooling', { exact: true })).toHaveCount(0)
  // What is left on the contracts, in the money screens' word (flows-ops-8).
  await expect(page.locator('.fh-build-mini').filter({ hasText: /^\$[\d,.]+\s*Balance$/ })).toHaveCount(1)

  const context = page.getByRole('complementary', { name: 'Customer context' })
  await context.getByRole('button', { name: 'Review contract balance', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Projects', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('region', { name: /^Jobs / }).getByRole('button', { name: /Foundation repair/ })).toBeVisible()
  await context.getByRole('link', { name: /Foundation repair/ }).click()
  await expect(page).toHaveURL(new RegExp(`/jobs/${job.id}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Foundation repair', exact: true })).toBeVisible()
})

test('follow up counts exclude customers without a usable activity date', async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'Desktop customer summary')
  // A customer's last touch is the latest of their records (flows-sales-21),
  // so the one gone quiet has had nothing, the job included, since
  // September 1, and the one with no usable date has no date on the job
  // either. Rosa Ledger's job changed on October 1.
  const stale = { ...client, id: 'client-stale', name: 'Dated activity', last_activity_at: '2026-09-01T12:00:00Z' }
  const undated = { ...client, id: 'client-undated', name: 'Undated work', last_activity_at: null }
  await signIn(context, { tables: { ...tables, fh_clients: [client, stale, undated], fh_contacts: [
    job,
    { ...job, id: 'job-stale', client_id: stale.id, updated_at: '2026-09-01T12:00:00Z', fh_clients: stale },
    { ...job, id: 'job-undated', client_id: undated.id, created_at: null, updated_at: null, fh_clients: undated }
  ] } })
  await page.goto('/clients')
  const followUps = page.locator('.fh-build-rail-card').filter({ hasText: 'Needs follow up' })
  await expect(followUps.locator('strong')).toHaveText('1')
  // Each customer is a table row whose name is its link (a11y-11).
  await expect(page.getByRole('row', { name: /^Rosa Ledger Active/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /^Dated activity Cooling/ })).toBeVisible()
})

test('phone customer summaries remain separate and filters stay usable at 320 pixels', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone customer directory')
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto('/clients')
  const totals = page.getByRole('region', { name: 'Customer totals' })
  await expect(totals).toBeVisible()
  // Inspect every summary independently: document overflow alone misses overlapping text.
  const boxes = await totals.locator('strong').evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect()
    return { left: r.left, right: r.right, scroll: node.scrollWidth, width: node.clientWidth }
  }))
  expect(boxes).toHaveLength(2)
  expect(boxes[0].right).toBeLessThanOrEqual(boxes[1].left)
  for (const box of boxes) expect(box.scroll).toBeLessThanOrEqual(box.width + 1)
  // Each customer row is a link to the customer (craft-phone-6).
  const row = page.getByRole('link', { name: /^Rosa Ledger/ })
  // A customer's balance reads to the cent (formats-4).
  await expect(row.getByText('Contract balance $10,000.00', { exact: true })).toBeVisible()
  const create = page.getByRole('button', { name: 'New customer', exact: true })
  // The header slides in for 0.22 s. Mid slide a transformed box reads a
  // hair under its size (43.99999 for 44), so read it once it settles.
  await expect.poll(async () => (await create.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await nothingRunsOffTheSide(page, 'phone customer directory')
  // Rosa's job changed on October 1, within 30 days, so she is recent: her
  // last touch is the latest of her records, not a blank (flows-sales-21).
  // The views are the kit's Tabs (craft-phone-6).
  await page.getByRole('tab', { name: /^Recent/ }).click()
  await expect(page.getByRole('tab', { name: /^Recent/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/[?&]filter=recent\b/)
  await expect(row).toBeVisible()
  await page.getByRole('tab', { name: /^Active/ }).click()
  await expect(page).toHaveURL(/[?&]filter=active\b/)
  await expect(row).toBeVisible()
  await page.getByRole('tab', { name: /^All/ }).click()
  await expect(row).toBeVisible()
  await create.click()
  await expect(page).toHaveURL(/\/clients\/new$/)
})

test('similar drafts require review before a send begins', async ({ context, page }) => {
  await signIn(context, { tables: { ...tables, fh_invoices: [invoice('draft-finance', 2000, 'draft'), invoice('similar-finance', 2000, 'draft')] } })
  let sends = 0
  await page.route('**/api/send-invoice', async route => { sends++; await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }) })
  await page.goto('/invoices/draft-finance')
  const review = page.getByRole('region', { name: 'Billing review' })
  await expect(review.locator('a[href="/invoices/similar-finance"]')).toBeVisible()
  await page.getByRole('button', { name: 'Send invoice', exact: true }).click()
  await expect(page.getByText('Review similar invoices', { exact: true })).toBeVisible()
  expect(sends).toBe(0)
  await expect(review.getByRole('checkbox')).not.toBeChecked()
})

// M-16: Generate from terms follows the deposit the approved terms name.
test('Generate from terms makes the deposit the terms name', async ({ context, page }) => {
  const job = {
    id: 'c-terms', stage: 'job', name: 'Marco', job_title: 'Patio', amount: 10000, terms_text: '25% deposit due at signing. Balance due on completion.',
    user_id: 'qa-user-1', client_id: null, phone: null, email: 'm@x.com', address: '1 Elm St',
    created_at: '2026-09-23T15:00:00.000Z', updated_at: '2026-10-09T15:00:00.000Z', completed_at: null,
    proposal_status: 'approved', milestones: [], follow_up_on: null, notes: null, scope_text: null
  }
  await signIn(context, { tables: { fh_contacts: [job], fh_invoices: [], fh_payments: [], fh_change_orders: [] } })
  const inserted: number[] = []
  page.on('request', (r) => {
    if (r.method() !== 'POST' || !r.url().includes('/rest/v1/fh_invoices')) return
    const body = r.postDataJSON()
    for (const row of Array.isArray(body) ? body : [body]) inserted.push(Number(row.amount))
  })
  await page.goto('/jobs/c-terms?tab=draws', { waitUntil: 'domcontentloaded' })
  const generate = page.getByRole('button', { name: 'Generate from terms' })
  await expect(generate).toBeVisible({ timeout: 30_000 })
  await generate.click()
  await expect.poll(() => inserted.length).toBe(2)
  expect(inserted).toEqual([2500, 7500])
})

// A receipt keeps its ID after reloading. A retry after a lost
// answer, with the check number added, updates that payment instead of
// recording a second one.
for (const screen of ['job', 'invoice'] as const) {
  test(`${screen === 'job' ? 'a job' : 'an invoice'} payment retried after a change keeps its id`, async ({ context, page }) => {
    const job = {
      id: 'c-retry', stage: 'job', name: 'Marco', job_title: 'Patio', amount: 10000,
      user_id: 'qa-user-1', client_id: null, phone: null, email: 'm@x.com', address: '1 Elm St',
      created_at: '2026-09-23T15:00:00.000Z', updated_at: '2026-10-09T15:00:00.000Z', completed_at: null,
      proposal_status: 'approved', milestones: [], follow_up_on: null, notes: null, scope_text: null
    }
    const inv = { id: 'inv-r', org_id: 'org-1', contact_id: 'c-retry', client_id: null, user_id: 'qa-user-1', sequence_number: 1, title: 'Deposit', amount: 5000, status: 'sent', issued_at: '2026-10-10T15:00:00.000Z', due_at: '2026-10-24T15:00:00.000Z', notes: null, description: null, created_at: '2026-10-10T15:00:00.000Z', updated_at: '2026-10-10T15:00:00.000Z' }
    await signIn(context, { tables: { fh_contacts: [job], fh_invoices: [inv], fh_payments: [], fh_change_orders: [] } })
    const posts: { id: string; reference: string | null; prefer: string }[] = []
    await context.route('**/rest/v1/fh_payments*', async (route) => {
      const req = route.request()
      if (req.method() !== 'POST') return route.fallback()
      const body = req.postDataJSON()
      posts.push({ id: body.id, reference: body.reference ?? null, prefer: req.headers().prefer || '' })
      // The first save reaches the server but its answer is lost.
      if (posts.length === 1) return route.abort('connectionreset')
      return route.fulfill({ status: 201, json: [] })
    })
    await page.goto(screen === 'job' ? '/jobs/c-retry/payment' : '/invoices/inv-r/payment', { waitUntil: 'domcontentloaded' })
    const amount = page.getByLabel('Amount')
    await expect(amount).toBeVisible({ timeout: 30_000 })
    await amount.fill('500')
    await page.getByRole('button', { name: /^record/i }).click()
    await expect.poll(() => posts.length).toBe(1)
    await page.reload()
    await expect(page.getByText(/Payment unconfirmed/)).toBeVisible()
    await expect(amount).toHaveValue('500.00')
    await page.getByLabel('Check number').fill('1042')
    await page.getByRole('button', { name: /^record/i }).click()
    await expect.poll(() => posts.length).toBe(2)
    expect(posts[1].id).toBe(posts[0].id)
    expect(posts[1].reference).toBe('1042')
    expect(posts[1].prefer).toContain('merge-duplicates')
  })
}

test('receipt found after a lost answer cannot be posted twice', async ({ context, page }) => {
  let writes = 0
  let receipt: Record<string, unknown> | undefined
  await context.route('**/rest/v1/fh_payments*', async route => {
    if (route.request().method() === 'POST') {
      writes++
      const payload = route.request().postDataJSON()
      receipt = Array.isArray(payload) ? payload[0] : payload
      return route.abort('connectionreset')
    }
    if (receipt && route.request().method() === 'GET') return route.fulfill({ json: [receipt] })
    return route.fallback()
  })
  await page.goto('/invoices/issued-finance/payment')
  await page.getByLabel('Amount').fill('200')
  await page.getByRole('button', { name: /^record/i }).click()
  await expect.poll(() => writes).toBe(1)
  await page.reload()
  await expect(page.getByText(/Payment already recorded/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^record/i })).toBeDisabled()
  await page.getByRole('button', { name: 'Start another payment' }).click()
  await expect(page.getByText(/Payment already recorded/)).toHaveCount(0)
  expect(writes).toBe(1)
})

// DATA-19: Generate from terms writes its draws in one request, and after a
// failed request it reads the draws again before a retry is offered, so a
// retry never adds a second deposit.
test('Generate from terms writes its draws in one request and re-reads after a failure', async ({ context, page }) => {
  const job = {
    id: 'c-gen', stage: 'job', name: 'Marco', job_title: 'Patio', amount: 10000, terms_text: null,
    user_id: 'qa-user-1', client_id: null, phone: null, email: 'm@x.com', address: '1 Elm St',
    created_at: '2026-09-23T15:00:00.000Z', updated_at: '2026-10-09T15:00:00.000Z', completed_at: null,
    proposal_status: 'approved', milestones: [], follow_up_on: null, notes: null, scope_text: null
  }
  await signIn(context, { tables: { fh_contacts: [job], fh_invoices: [], fh_payments: [], fh_change_orders: [] } })
  const events: string[] = []
  await context.route('**/rest/v1/fh_invoices*', async (route) => {
    const req = route.request()
    if (req.method() === 'POST') {
      const body = req.postDataJSON()
      events.push(`POST ${Array.isArray(body) ? body.length : 1}`)
      return route.abort('connectionreset')
    }
    if (req.method() === 'GET' && req.url().includes('contact_id=eq.c-gen')) events.push('GET')
    return route.fallback()
  })
  await page.goto('/jobs/c-gen?tab=draws', { waitUntil: 'domcontentloaded' })
  const generate = page.getByRole('button', { name: 'Generate from terms' })
  await expect(generate).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => events.includes('GET')).toBe(true)
  // The page reads the draws more than once as it opens. Let those reads
  // land before counting, so a late one is not taken for the read after
  // the failed write.
  let seen = -1
  await expect.poll(() => { const same = events.length === seen; seen = events.length; return same }, { intervals: [700] }).toBe(true)
  const before = events.length
  await generate.click()
  await expect.poll(() => events.slice(before).filter((e) => e.startsWith('POST')).length).toBe(1)
  expect(events.slice(before).find((e) => e.startsWith('POST'))).toBe('POST 3')
  // The draws are read again after the failed write.
  await expect.poll(() => events.slice(before).indexOf('GET') > events.slice(before).indexOf('POST 3')).toBe(true)
})
