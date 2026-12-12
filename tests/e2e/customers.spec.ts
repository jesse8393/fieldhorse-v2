// Customers in the redesign (PHASE9_PLAN.md Task 14, D57): the pop ups the
// Customers list and the customer page opened are screens. Reviewing
// duplicates is /clients/merge, a customer's statement is
// /clients/:id/statement (also where Money's Who owes you goes), and
// deleting a customer confirms with a second tap on the same button.
// Nothing here mounts a dialog.
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { isReadOnlyRpc } from './helpers/readRpc.ts'
import { contrastOf, textContrastAgainst } from './helpers/contrast.ts'
import { USER } from '../../scripts/qa-mock.mjs'
import { goInApp, holdPosts, postsTo } from './helpers/doubleTap.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'
import { NOW as FORMATS_NOW, TABLES as FORMATS_TABLES } from './helpers/formatsSeed.ts'

const NOW = Date.now()
const DAY = 86400000
const iso = (ms: number) => new Date(ms).toISOString()

// Two records for the same person: the same phone, different spellings.
const JEFF = { id: 'cl-1', user_id: USER.id, name: 'Jeff Roy', company_name: null, phone: '555-0101', email: 'jeff@roy.com', address: '412 Burkitt Station Rd', created_at: iso(NOW - 60 * DAY) }
const JEFF_AGAIN = { id: 'cl-dup', user_id: USER.id, name: 'Jeffrey Roy', company_name: null, phone: '(555) 010-1', email: null, address: null, created_at: iso(NOW - 3 * DAY) }

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

/** Every write the page sends to the mocked database: "METHOD table". */
function watchWrites(page: Page): string[] {
  const writes: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (!['PATCH', 'DELETE', 'POST'].includes(req.method()) || !url.pathname.includes('/rest/v1/')) return
    // The bell's reminder read is a POST that changes nothing.
    if (isReadOnlyRpc(url)) return
    writes.push(`${req.method()} ${url.pathname.split('/rest/v1/')[1]}`)
  })
  return writes
}

test.describe('duplicates are reviewed on a screen', () => {
  test('the banner opens /clients/merge, and merging takes a second tap', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [JEFF, JEFF_AGAIN] } })
    const writes = watchWrites(page)
    await open(page, '/clients')
    // The banner opens a screen, so it is a link (D57).
    await page.getByRole('link', { name: /duplicate/i }).first().click()
    await expect(page).toHaveURL(/\/clients\/merge$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: 'Merge duplicates' })).toBeVisible()

    // One cluster, the oldest record kept by default.
    await expect(page.getByText('1 cluster to review', { exact: false })).toBeVisible()
    const kept = page.getByRole('button', { name: /^Jeff Roy/ })
    await expect(kept).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /^Jeffrey Roy/ })).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByText('1 duplicate will be deleted.', { exact: false })).toBeVisible()

    // The first tap only arms the button; nothing is written.
    await page.getByRole('button', { name: 'Merge cluster' }).click()
    const again = page.getByRole('button', { name: 'Tap again to merge' })
    await expect(again).toBeVisible()
    await page.waitForTimeout(300)
    expect(writes).toEqual([])

    // The second tap merges: the duplicate is deleted and the cluster is done.
    await page.waitForTimeout(600) // a second tap within 500 ms is ignored (OPS-02)
    await again.click()
    await expect.poll(() => writes.some((w) => w.startsWith('DELETE fh_clients'))).toBe(true)
    await expect(page.getByText('All clean.')).toBeVisible()

    // Back returns to the list.
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/clients$/)
  })

  test("merging moves the duplicate's leads, quotes and invoices, and never deletes it while they are still there", async ({ context, page }) => {
    // The mock does not apply writes, so the moved rows still read as the
    // duplicate's afterwards: exactly the case where the delete must stop.
    await signIn(context, {
      tables: {
        fh_clients: [JEFF, JEFF_AGAIN],
        fh_leads: [{ id: 'lead-dup', user_id: USER.id, client_id: 'cl-dup', title: 'Back patio', status: 'open', created_at: iso(NOW - DAY) }],
        fh_quotes: [{ id: 'q-dup', user_id: USER.id, client_id: 'cl-dup', title: 'Driveway', status: 'approved', amount: 12000, created_at: iso(NOW - DAY) }],
        fh_invoices: [{ id: 'inv-dup', user_id: USER.id, client_id: 'cl-dup', contact_id: null, amount: 500, status: 'sent', created_at: iso(NOW - DAY) }]
      }
    })
    // The mock's database merge would move them in one call, so this
    // company has not installed it yet and the app moves them itself.
    await context.route('**/rest/v1/rpc/fh_merge_client_into', (route) => route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'Could not find the function public.fh_merge_client_into(p_duplicates, p_survivor) in the schema cache' } }))
    const writes = watchWrites(page)
    await open(page, '/clients/merge')
    await expect(page.getByText('Leads, quotes, jobs, invoices and notes move to the kept customer.', { exact: false })).toBeVisible()
    await page.getByRole('button', { name: 'Merge cluster' }).click()
    await page.waitForTimeout(600) // a second tap within 500 ms is ignored (OPS-02)
    await page.getByRole('button', { name: 'Tap again to merge' }).click()

    await expect(page.getByText(/still has leads, quotes and invoices that could not be moved, so it was not deleted/)).toBeVisible()
    for (const table of ['fh_leads', 'fh_quotes', 'fh_invoices', 'fh_contacts']) {
      expect(writes.some((w) => w.startsWith(`PATCH ${table}`)), table).toBe(true)
    }
    expect(writes.some((w) => w.startsWith('DELETE fh_clients'))).toBe(false)
  })

  // With the database merge installed, one call moves the duplicate's
  // leads, quotes and invoices, the check finds nothing left on it, and it
  // is deleted. The app's own moves still run after it and find nothing.
  test('merging uses the database merge when the company has it', async ({ context, page }) => {
    await signIn(context, {
      tables: {
        fh_clients: [JEFF, JEFF_AGAIN],
        fh_leads: [{ id: 'lead-dup', user_id: USER.id, client_id: 'cl-dup', title: 'Back patio', status: 'open', created_at: iso(NOW - DAY) }],
        fh_quotes: [{ id: 'q-dup', user_id: USER.id, client_id: 'cl-dup', title: 'Driveway', status: 'approved', amount: 12000, created_at: iso(NOW - DAY) }],
        fh_invoices: [{ id: 'inv-dup', user_id: USER.id, client_id: 'cl-dup', contact_id: null, amount: 500, status: 'sent', created_at: iso(NOW - DAY) }]
      }
    })
    const merges: Record<string, unknown>[] = []
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/rest/v1/rpc/fh_merge_client_into')) merges.push(req.postDataJSON())
    })
    const writes = watchWrites(page)
    await open(page, '/clients/merge')
    await page.getByRole('button', { name: 'Merge cluster' }).click()
    await page.waitForTimeout(600) // a second tap within 500 ms is ignored (OPS-02)
    await page.getByRole('button', { name: 'Tap again to merge' }).click()

    await expect(page.getByText('All clean.')).toBeVisible()
    expect(merges).toEqual([{ p_survivor: 'cl-1', p_duplicates: ['cl-dup'] }])
    expect(writes.filter((w) => w.startsWith('DELETE fh_clients'))).toHaveLength(1)
    await expect(page.getByText(/could not be moved/)).toHaveCount(0)
  })

  test('a failed clients read says so instead of "All clean" (S23)', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [JEFF, JEFF_AGAIN] } })
    await page.route(/\/rest\/v1\/fh_clients\?/, (route) => route.request().method() === 'GET'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'upstream connect error' }) })
      : route.fallback())
    await open(page, '/clients/merge')
    await expect(page.getByText("Couldn't load your customers", { exact: false })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('All clean.')).toHaveCount(0)
    await expect(page.getByText(/Nice cleanup/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Try again|Retry/ })).toBeVisible()
  })

  test('an unticked record is kept apart without a second tap, and stays unflagged', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [JEFF, JEFF_AGAIN] } })
    const writes = watchWrites(page)
    await open(page, '/clients/merge')
    await page.getByRole('checkbox', { name: /Merge Jeffrey Roy into the record you keep/ }).click()
    await expect(page.getByText("Nothing will be deleted.", { exact: false })).toBeVisible()
    await page.getByRole('button', { name: 'Keep separate' }).click()
    await expect(page.getByText('All clean.')).toBeVisible()
    expect(writes).toEqual([])

    // Remembered on this device: the list no longer flags them.
    await open(page, '/clients')
    await expect(page.getByText('Jeff Roy', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: /duplicate/i })).toHaveCount(0)
  })
})

test.describe('phone search (S14)', () => {
  const MMC = { id: 'cl-mmc', user_id: USER.id, name: 'MMC Properties', company_name: null, phone: '615.555.0199', email: null, address: null, created_at: iso(NOW - 9 * DAY) }

  test('Customers finds a phone typed in any format', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [JEFF, MMC] } })
    await open(page, '/clients')
    // The phone layout and the desktop table both say "Search customers".
    const search = page.getByLabel(/^Search customers$/)
    await expect(search).toBeVisible({ timeout: 30_000 })
    for (const typed of ['6155550199', '615-555-0199', '(615) 555-0199']) {
      await search.fill(typed)
      await expect(page.getByText('MMC Properties').first()).toBeVisible()
      await expect(page.getByText('No customers match', { exact: false })).toHaveCount(0)
    }
  })

  test('the client field suggests a client by its phone in any format', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [JEFF, MMC] } })
    await open(page, '/jobs/new')
    await page.getByLabel('Customer', { exact: true }).fill('(615) 555-0199')
    await expect(page.getByRole('option', { name: /MMC Properties/ })).toBeVisible()
  })
})

test('a customer row on the phone has Call (S20)', async ({ context, page, isMobile }) => {
  test.skip(!isMobile, 'The desktop table is a separate component.')
  await signIn(context)
  await open(page, '/clients')
  const call = page.getByRole('link', { name: 'Call Jeff Roy' })
  await expect(call).toBeVisible({ timeout: 30_000 })
  await expect(call).toHaveAttribute('href', 'tel:555-0101')
  const box = await call.boundingBox()
  expect(box && box.width >= 44 && box.height >= 44).toBe(true)
})

test.describe('the customer page', () => {
  // flows-ops-23: the statement lists each open invoice, not a balance per property.
  test('the statement is a screen with the open invoices', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/clients/cl-1')
    await page.getByRole('button', { name: /^Statement/ }).first().click()
    await expect(page).toHaveURL(/\/clients\/cl-1\/statement$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: /^Statement for/ })).toBeVisible()
    await expect(page.getByText('Total due')).toBeVisible()
    await expect(page.getByRole('list', { name: 'Open invoices' }).getByRole('listitem').first()).toBeVisible()
    // One gold button: Email statement.
    const gold = page.locator('.fhc-btn--primary')
    await expect(gold).toHaveCount(1)
    await expect(gold).toHaveAccessibleName('Email statement')
    await expect(page.getByRole('button', { name: 'Download' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copy share link' })).toBeVisible()

    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/clients\/cl-1$/)
  })

  // Audit 2026-11-16 (S05, M-13): Total due is what is owed on sent
  // invoices; a job with nothing invoiced is listed apart, outside it.
  test('the statement totals what is owed on sent invoices and keeps the unbilled contract apart', async ({ context, page }) => {
    const job = (id: string, title: string, amount: number) => ({ id, user_id: USER.id, client_id: 'cl-1', name: 'Jeff Roy', job_title: title, stage: 'job', amount, created_at: iso(NOW - 30 * DAY), updated_at: iso(NOW - DAY) })
    const bill = (id: string, contact: string | null, seq: number, amount: number, status: string, title = `Draw ${seq}`) => ({ id, user_id: USER.id, client_id: 'cl-1', contact_id: contact, sequence_number: seq, title, amount, status, due_at: iso(NOW + 10 * DAY).slice(0, 10), created_at: iso(NOW - 20 * DAY + seq), updated_at: iso(NOW - DAY) })
    await signIn(context, {
      tables: {
        fh_clients: [JEFF],
        fh_contacts: [job('j-drive', 'Driveway', 12800), job('j-garage', 'Garage slab', 33100)],
        fh_invoices: [
          bill('i-1', 'j-drive', 1, 6400, 'paid'),
          bill('i-2', 'j-drive', 2, 6400, 'sent'),
          bill('i-d', null, 1, 500.25, 'sent', 'Sealing')
        ],
        fh_payments: [{ id: 'p-1', user_id: USER.id, contact_id: 'j-drive', invoice_id: 'i-1', amount: 6400, paid_on: iso(NOW - 10 * DAY).slice(0, 10), created_at: iso(NOW - 10 * DAY) }],
        fh_change_orders: []
      }
    })
    const posted: Array<Record<string, unknown>> = []
    // The PDF upload the email step makes first.
    await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"Key":"job-files/statement.pdf"}' }))
    await context.route('**/api/send-statement', async (route) => {
      posted.push(route.request().postDataJSON())
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
    })
    await open(page, '/clients/cl-1/statement')

    // One row per sent invoice still owed on (flows-ops-23): the driveway's
    // Draw 2 and the Sealing bill to the client directly.
    const owed = page.getByRole('list', { name: 'Open invoices' })
    await expect(owed.getByRole('listitem')).toHaveCount(2)
    await expect(owed.getByText('Driveway')).toBeVisible()
    await expect(owed.getByText('Sealing')).toBeVisible()
    await expect(page.locator('.fhcs-total__amount')).toHaveText('$6,900.25')
    const apart = page.getByRole('region', { name: 'Not invoiced yet' })
    await expect(apart.getByText('Garage slab')).toBeVisible()
    await expect(apart.getByText('$33,100.00', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Email statement' }).click()
    // Every send to a customer asks for a second tap that names the address (flows-ops-x2).
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: /^Tap again to email/ }).click()
    await expect.poll(() => posted.length).toBe(1)
    expect(posted[0].total_due).toBe(6900.25)
  })

  test('Money opens the same statement screen from Who owes you', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/invoices?panel=statements')
    await page.getByRole('button', { name: /^Statement for/ }).first().click()
    await expect(page).toHaveURL(/\/clients\/cl-1\/statement$/)
    await expect(page.getByRole('heading', { level: 1, name: /^Statement for/ })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  // Phase 9, Task 15 (D53): a client's records are four kinds, each with
  // its own screen. The mock client has two leads, two quotes, four jobs
  // and two invoices.
  test("a client's Projects tab groups its four kinds", async ({ context, page }) => {
    await signIn(context)
    await open(page, '/clients/cl-1')
    // The phone draws the tabs as tabs, the desktop build as plain buttons.
    const projectsTab = page.getByRole('tab', { name: 'Projects' }).or(page.getByRole('button', { name: 'Projects', exact: true }))
    await projectsTab.click()

    for (const [heading, count] of [['Leads', 2], ['Quotes', 2], ['Jobs', 4], ['Invoices', 2]] as const) {
      const group = page.getByRole('region', { name: new RegExp(`^${heading}`) })
      await expect(group.getByRole('heading', { level: 3 })).toContainText(heading)
      await expect(group.getByRole('listitem')).toHaveCount(count)
    }
    const leads = page.getByRole('region', { name: /^Leads/ })
    await expect(leads.getByRole('button', { name: /Vintage Burkitt Station Drainage/ })).toBeVisible()
    await expect(page.getByRole('region', { name: /^Quotes/ }).getByRole('button', { name: /Parking lot repour/ })).toContainText('Sent')
    await expect(page.getByRole('region', { name: /^Invoices/ }).getByRole('button', { name: /Progress draw 1/ })).toBeVisible()

    // Each row opens its own record.
    await leads.getByRole('button', { name: /Vintage Burkitt Station Drainage/ }).click()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/)
    await page.goBack()
    await projectsTab.click()
    await page.getByRole('region', { name: /^Quotes/ }).getByRole('button', { name: /Parking lot repour/ }).click()
    await expect(page).toHaveURL(/\/quotes\/q-quote$/)
    await page.goBack()
    await projectsTab.click()
    await page.getByRole('region', { name: /^Invoices/ }).getByRole('button', { name: /Progress draw 1/ }).click()
    await expect(page).toHaveURL(/\/invoices\/inv1$/)
  })

  test('a client billed directly shows what it was billed and what it owes (M-13)', async ({ context, page }) => {
    const DIRECT = { id: 'cl-direct', user_id: USER.id, name: 'Dana Whitfield', company_name: null, phone: '615-555-0144', email: null, address: null, created_at: iso(NOW - 30 * DAY) }
    await signIn(context, {
      tables: {
        fh_clients: [DIRECT],
        fh_invoices: [
          { id: 'inv-a', user_id: USER.id, client_id: 'cl-direct', contact_id: null, title: 'Gutter repair', amount: 800, status: 'paid', sequence_number: 1, issued_at: iso(NOW - 40 * DAY), due_at: iso(NOW - 30 * DAY), created_at: iso(NOW - 40 * DAY), updated_at: iso(NOW - 30 * DAY) },
          { id: 'inv-b', user_id: USER.id, client_id: 'cl-direct', contact_id: null, title: 'Fence post', amount: 500, status: 'sent', sequence_number: 2, issued_at: iso(NOW - 25 * DAY), due_at: iso(NOW - 20 * DAY), created_at: iso(NOW - 25 * DAY), updated_at: iso(NOW - 25 * DAY) }
        ],
        fh_payments: [{ id: 'pay-a', user_id: USER.id, contact_id: null, invoice_id: 'inv-a', amount: 800, method: 'check', paid_on: iso(NOW - 30 * DAY).slice(0, 10), created_at: iso(NOW - 30 * DAY) }]
      }
    })
    await open(page, '/clients/cl-direct')
    // Phone: "Lifetime $1,300.00", "Balance $500.00". Desktop: "$1,300.00
    // Lifetime value", "$500.00 Balance". Both read $0 before, and a rounded
    // "$1.3K" until formats-4. What is left on the contracts is called
    // Balance, as on every money screen (flows-ops-8); it was "Contract
    // balance" here and "Remaining contract value" on a desktop.
    const main = page.locator('main')
    await expect(main).toContainText(/Lifetime\s*\$1,300\.00|\$1,300\.00\s*Lifetime value/, { timeout: 30_000 })
    await expect(main).toContainText(/Balance\s*\$500\.00|\$500\.00\s*Balance/)
  })

  test('Map opens the map app for this device, not Apple Maps on Android (S25)', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/clients/cl-1')
    const map = page.getByRole('link', { name: 'Map' }).first()
    await expect(map).toBeVisible({ timeout: 30_000 })
    const href = await map.getAttribute('href')
    expect(href).toContain(encodeURIComponent('412 Burkitt Station Rd').slice(0, 10))
    // Pixel 7 is Android; desktop Chrome is not an Apple device either.
    expect(href).not.toContain('maps.apple.com')
  })

  test('Back on the client page returns where the person came from (S19)', async ({ context, page }) => {
    // From a lead on to its client's page. Add phone on the lead used to go
    // there; it now opens the phone field on the lead itself
    // (flows-sales-7), and Open the customer makes the step.
    const noPhone = { ...JEFF, phone: null }
    await signIn(context, {
      tables: {
        fh_clients: [noPhone],
        fh_leads: [{
          id: 'l-lead1', user_id: USER.id, client_id: 'cl-1', status: 'open', title: 'Back patio', notes: null, job_type: null,
          source: null, referred_by: null, follow_up_on: null, last_contact: null, quote_id: null, origin_contact_id: null,
          created_at: iso(NOW - DAY), updated_at: iso(NOW - DAY), fh_clients: noPhone
        }]
      }
    })
    await open(page, '/leads/l-lead1')
    await page.getByRole('link', { name: 'Open the customer' }).click({ timeout: 30_000 })
    await expect(page).toHaveURL(/\/clients\/cl-1/)
    // The loading page has a Back with the same name: wait for the loaded page.
    await expect(page.getByRole('button', { name: 'Back to customers' }).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.fhc-recload')).toHaveCount(0, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Back to customers' }).click()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/)
  })

  test('Back on a client page opened directly goes to Customers (S19)', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/clients/cl-1')
    await page.getByRole('button', { name: 'Back to customers' }).click()
    await expect(page).toHaveURL(/\/clients$/)
  })

  test('the New button on the client page names what it opens (S24)', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'The desktop client page is a separate component.')
    await signIn(context)
    await open(page, '/clients/cl-1')
    const create = page.getByRole('button', { name: 'New lead, quote, job or invoice' })
    await expect(create).toBeVisible({ timeout: 30_000 })
    await create.click()
    await expect(page).toHaveURL(/\/new\?client=cl-1$/)
  })

  test('a customer with leads, quotes or invoices is not deleted, and the page says what to do instead', async ({ context, page }) => {
    await signIn(context)
    const writes = watchWrites(page)
    await open(page, '/clients/cl-1')
    await page.getByRole('button', { name: /^Delete( customer)?$/ }).click()
    await expect(page.getByText(/Jeff Roy has \d+ leads?, \d+ quotes? and \d+ invoices?/)).toBeVisible()
    await expect(page.getByText(/Merge this customer into the right one to keep them/)).toBeVisible()
    // Not armed: a second tap cannot delete.
    await expect(page.getByRole('button', { name: 'Tap again to delete' })).toHaveCount(0)
    await page.getByRole('button', { name: /^Delete( customer)?$/ }).click()
    await page.waitForTimeout(500)
    expect(writes.filter((w) => w.startsWith('DELETE'))).toEqual([])
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('deleting a customer takes a second tap on the same button', async ({ context, page }) => {
    // A customer with no leads, quotes or invoices (those would be lost).
    await signIn(context, { tables: { fh_leads: [], fh_quotes: [], fh_invoices: [] } })
    const writes = watchWrites(page)
    await open(page, '/clients/cl-1')
    const del = page.getByRole('button', { name: /^Delete( customer)?$/ })
    await expect(del).toBeVisible()
    await del.click()
    const again = page.getByRole('button', { name: 'Tap again to delete' })
    await expect(again).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.waitForTimeout(300)
    expect(writes).toEqual([])

    // A tap anywhere else puts the button back and nothing is written. It
    // no longer goes back on a clock (a11y-1).
    await page.locator('#fh-main h1').first().click()
    await expect(del).toBeVisible()
    expect(writes).toEqual([])

    await del.click()
    await page.waitForTimeout(600) // a second tap within 500 ms is ignored (OPS-02)
    await page.getByRole('button', { name: 'Tap again to delete' }).click()
    await expect.poll(() => writes.filter((w) => w.startsWith('DELETE fh_clients')).length).toBe(1)
  })
})

// D19: the desktop Customers table sorts names without regard to case,
// keeps its sort while you search, and says the year of an old touch.
test.describe('the desktop Customers table', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop table')

  const client = (id: string, name: string, touchedDaysAgo: number) => ({
    id, user_id: USER.id, name, company_name: null, phone: null, email: null, address: null,
    created_at: iso(NOW - 400 * DAY), last_activity_at: iso(NOW - touchedDaysAgo * DAY)
  })

  // A new company has no clients. The table used to say "No clients
  // match", which reads as a filter hiding records. It now says what a
  // client is and offers the first one; "No clients match" is kept for a
  // search that hides rows.
  test('an empty book explains what a client is and offers the first one', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [] } })
    await open(page, '/clients')
    const main = page.locator('#fh-main')
    await expect(main.getByText('No customers yet.', { exact: true })).toBeVisible()
    await expect(main.getByText('A customer is the person you work for. Bills get sent to them, jobs roll up to them.', { exact: true })).toBeVisible()
    await expect(main).not.toContainText('No customers match')
    await expect(main.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    await main.getByRole('button', { name: 'Add your first customer', exact: true }).click()
    await expect(page).toHaveURL(/\/clients\/new/)
  })

  test('a search that hides every client says nothing matches', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [client('c-z', 'Zed Builders', 2)] } })
    await open(page, '/clients')
    await page.getByRole('textbox', { name: 'Search customers' }).fill('qqq')
    await expect(page.locator('#fh-main')).toContainText('No customers match.')
    await expect(page.getByText('No customers yet.', { exact: true })).toHaveCount(0)
  })

  test('an empty sub list explains what a sub is and offers the first one', async ({ context, page }) => {
    await signIn(context, { tables: { fh_subs: [] } })
    await open(page, '/subs')
    const main = page.locator('#fh-main')
    await expect(main.getByText('No subs yet.', { exact: true })).toBeVisible()
    await expect(main).not.toContainText('No vendors match')
    await main.getByRole('button', { name: 'Add your first sub', exact: true }).click()
    await expect(page).toHaveURL(/\/subs\/new$/)
  })

  test('sorts by name ignoring case, keeps the sort while searching, and shows the year of an old touch', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [client('c-z', 'Zed Builders', 2), client('c-a', 'alpha Concrete', 3), client('c-b', 'Bravo Paving', 395)] } })
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, '/clients')
    const names = page.locator('.fh-build-table__row.is-clients strong')
    await expect(names).toHaveCount(3)
    await page.getByRole('button', { name: 'Customer', exact: true }).click()
    await expect(names).toHaveText(['alpha Concrete', 'Bravo Paving', 'Zed Builders'])

    await page.getByRole('textbox', { name: 'Search customers' }).fill('r')
    await expect(page).toHaveURL(/[?&]q=r\b/)
    // The column header says how it is sorted (a11y-11).
    await expect(page.getByRole('columnheader', { name: 'Customer', exact: true })).toHaveAttribute('aria-sort', 'ascending')
    await expect(names).toHaveText(['alpha Concrete', 'Bravo Paving', 'Zed Builders'])

    const old = page.locator('.fh-build-table__row.is-clients').filter({ hasText: 'Bravo Paving' }).locator('.fh-build-rel').first()
    await expect(old).toContainText(String(new Date(NOW - 395 * DAY).getFullYear()))
  })
})

// A11Y-02 and A11Y-03: the Customers search box has an edge a field needs
// (3 to 1) and its placeholder reads as text (4.5 to 1), by day and at
// night, on a phone and on a desktop.
for (const mode of ['day', 'night'] as const) {
  test(`the customer search box edge and placeholder can be seen in ${mode} mode`, async ({ context, page, isMobile }) => {
    await signIn(context, { mode })
    await open(page, '/clients')
    const search = page.getByRole('textbox', { name: 'Search customers' })
    await expect(search).toBeVisible()
    const box = isMobile ? search : page.locator('.fh-build-search').filter({ has: search })
    await expect.poll(() => contrastOf(box, 'border')).toBeGreaterThanOrEqual(3)
    await expect.poll(() => contrastOf(search, 'placeholder')).toBeGreaterThanOrEqual(4.5)
  })
}

// A11Y-04: the counts on the desktop Customers filter pills read as text
// (4.5 to 1), never dimmed with opacity, by day and at night.
for (const mode of ['day', 'night'] as const) {
  test(`the customer filter counts are readable in ${mode} mode`, async ({ context, page, isMobile }) => {
    test.skip(isMobile, 'Desktop filter pills')
    await signIn(context, { mode })
    await open(page, '/clients')
    const counts = page.locator('.fh-build-pill__count')
    await expect(counts.first()).toBeVisible()
    const n = await counts.count()
    for (let i = 0; i < n; i++) await expect.poll(() => contrastOf(counts.nth(i))).toBeGreaterThanOrEqual(4.5)
  })
}

// A11Y-05: New client on the desktop Customers screen reads at 4.5 to 1 on
// both ends of its copper gradient, by day and at night.
for (const mode of ['day', 'night'] as const) {
  test(`New client is readable in ${mode} mode`, async ({ context, page, isMobile }) => {
    test.skip(isMobile, 'Desktop Customers header')
    await signIn(context, { mode })
    await open(page, '/clients')
    const button = page.getByRole('button', { name: 'New customer', exact: true })
    await expect(button).toBeVisible()
    await expect.poll(() => textContrastAgainst(button, ['var(--v3-primary-hot)', 'var(--v3-primary)'])).toBeGreaterThanOrEqual(4.5)
  })
}

// Email statement kept its busy state on the statement screen. Leave it
// while the email is still going out and come back, and the button was
// free again: one more tap emailed the statement twice. The send is now
// kept app wide, so the statement is busy until it lands.
test('leaving the statement while it emails and coming back does not email it twice', async ({ context, page }) => {
  await signIn(context)
  await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"Key":"job-files/statement.pdf"}' }))
  const sends = postsTo(context, '/api/send-statement')
  await holdPosts(context, '**/api/send-statement', 6000, () => ({ status: 200, json: { ok: true } }))
  await open(page, '/clients/cl-1/statement')
  const email = page.getByRole('button', { name: 'Email statement' })
  await expect(email).toBeEnabled({ timeout: 30_000 })
  await email.click()
  // Every send to a customer asks for a second tap that names the address (flows-ops-x2).
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: /^Tap again to email/ }).click()
  await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
  await goInApp(page, '/clients/cl-1')
  await page.waitForTimeout(800)
  await goInApp(page, '/clients/cl-1/statement')
  const again = page.getByRole('button', { name: 'Email statement' })
  await expect(again).toBeVisible({ timeout: 30_000 })
  // Once the screen has read what it needs, the button takes a tap or says it is busy.
  await expect.poll(async () => await again.isEnabled() || await again.getAttribute('aria-busy') === 'true', { timeout: 30_000 }).toBe(true)
  const busy = await again.getAttribute('aria-busy')
  await again.click({ force: true })
  await page.waitForTimeout(1500)
  expect(sends.length, 'one statement, one email').toBe(1)
  expect(busy, 'Email statement shows the email going out').toBe('true')
})

// formats-4: one customer's money reads to the cent, the figure Money and
// the statement show, never "$12K" or "$11K".
test('the customer page and Customers show a customer\'s money to the cent', async ({ context, page }) => {
  await signIn(context, { tables: FORMATS_TABLES })
  await page.clock.setFixedTime(FORMATS_NOW)
  await open(page, '/clients/cl-h')
  await expect(page.getByText(/\$12,345\.50/).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/\$11,345\.00/).first()).toBeVisible()
  expect(await page.locator('main').innerText()).not.toMatch(/\$\d+(\.\d)?K\b/)
  await nothingRunsOffTheSide(page, 'customer page')
  // The longer figures sit side by side without drawing over each other.
  // Measure the drawn text, not the box: a number wider than its column
  // spills past a box clipped to the column.
  const drawn = (text: string) => page.getByText(text, { exact: true }).first().evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = range.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
  const lifetime = await drawn('$12,345.50')
  const balance = await drawn('$11,345.00')
  const apart = lifetime.x + lifetime.width <= balance.x || balance.x + balance.width <= lifetime.x ||
    lifetime.y + lifetime.height <= balance.y || balance.y + balance.height <= lifetime.y
  expect(apart, 'Lifetime and Balance do not overlap').toBe(true)
  await open(page, '/clients')
  await expect(page.getByText(/\$11,345\.00/).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  expect(await page.locator('main').innerText()).not.toMatch(/\$\d+(\.\d)?K\b/)
  await nothingRunsOffTheSide(page, 'Customers')
})

// formats-5: the Statement button on the customer page names the total the
// statement it opens shows: what is owed on sent invoices, not the contract
// less what was paid.
test('the Statement button names the total the statement shows', async ({ context, page, isMobile }) => {
  test.skip(!isMobile, 'the phone customer page names the total on its Statement button')
  await signIn(context, { tables: FORMATS_TABLES })
  await page.clock.setFixedTime(FORMATS_NOW)
  await open(page, '/clients/cl-h')
  const button = page.getByRole('button', { name: /^Statement · / })
  await expect(button).toHaveText(/Statement · \$3,114\.67 across 1 property/, { timeout: 30_000 })
  await button.click()
  await expect(page).toHaveURL(/\/clients\/cl-h\/statement$/)
  await expect(page.locator('.fhcs-total__amount')).toHaveText('$3,114.67')
})

// formats-5: the Statement control stays one tap away while its total is
// still loading or could not be read, and for a customer whose only balance
// is work not yet invoiced. It names a figure only once the read is in.
test('the Statement control stays one tap away without its total', async ({ context, page, isMobile }) => {
  await signIn(context, { tables: { ...FORMATS_TABLES, fh_invoices: [], fh_payments: [] } })
  await page.clock.setFixedTime(FORMATS_NOW)
  // The statement's own read of invoices fails; the rest of the page loads.
  await page.route(/\/rest\/v1\/fh_invoices\?.*status=neq\.void/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"down"}' }))
  await open(page, '/clients/cl-h')
  const control = isMobile
    ? page.getByRole('button', { name: /^Statement/ })
    : page.locator('.fh-build-tabs__cta').filter({ hasText: /Statement/ })
  await expect(control.first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: /^Statement · \$/ })).toHaveCount(0)
  await control.first().click()
  await expect(page).toHaveURL(/\/clients\/cl-h\/statement$/)
})

test('the Statement control shows for work not yet invoiced', async ({ context, page, isMobile }) => {
  await signIn(context, { tables: { ...FORMATS_TABLES, fh_invoices: [], fh_payments: [] } })
  await page.clock.setFixedTime(FORMATS_NOW)
  await open(page, '/clients/cl-h')
  const control = isMobile
    ? page.getByRole('button', { name: /^Statement/ })
    : page.locator('.fh-build-tabs__cta').filter({ hasText: /Statement/ })
  await expect(control.first()).toBeVisible({ timeout: 30_000 })
  await control.first().click()
  await expect(page).toHaveURL(/\/clients\/cl-h\/statement$/)
})

// formats-14: the Customers export writes each customer's last activity as
// the local day the app shows, not the UTC day, which is already tomorrow
// after 6 pm Central.
test('the Customers export writes the local day of the last activity', async ({ context, page, isMobile }) => {
  test.skip(isMobile, 'the export is on the desktop Customers table')
  // Mon Nov 16, 7:30 pm Central, which is Nov 17 in UTC.
  const evening = '2026-11-17T01:30:00Z'
  await signIn(context, { tables: {
    fh_clients: [{ ...JEFF, created_at: evening, updated_at: evening, last_activity_at: evening }],
    fh_contacts: [{ id: 'j-csv', user_id: USER.id, client_id: 'cl-1', name: 'Jeff Roy', job_title: 'Driveway', stage: 'job', amount: 1000, created_at: evening, updated_at: evening }],
    fh_invoices: [], fh_payments: [], fh_leads: [], fh_quotes: []
  } })
  await page.clock.setFixedTime(new Date('2026-11-17T02:00:00Z'))
  await open(page, '/clients')
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.getByRole('button', { name: /Export CSV/ }).click()
  ])
  const csv = readFileSync(await download.path(), 'utf8')
  const row = csv.split(/\r?\n/).find((line) => line.startsWith('Jeff Roy'))!
  expect(row).toContain('2026-11-16')
  expect(row).not.toContain('2026-11-17')
})

// formats-10: the customer's phone reads "(615) 555-0101" on every tab of
// the customer page and on the job, the way the phone page prints it.
test('the customer page and the job print the phone formatted', async ({ context, page, isMobile }) => {
  await signIn(context, { tables: FORMATS_TABLES })
  await page.clock.setFixedTime(FORMATS_NOW)
  await open(page, '/clients/cl-h?tab=projects')
  if (isMobile) await page.goto('/clients/cl-h', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText(/\(615\) 555-0101/).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  expect(await page.locator('main').innerText()).not.toContain('6155550101')
  await page.goto('/jobs/c-h', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { name: 'Driveway replacement' }).first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500)
  expect(await page.locator('main').innerText()).not.toContain('6155550101')
})

// Finding lost-work-12: a customer being edited keeps what was typed through
// a reload, opened from the Edit control or from a link.
test('a customer being edited keeps the typed notes through a reload', async ({ context, page }) => {
  const words = 'Saw cut joints at 10 ft, broom finish, no curing compound'
  await signIn(context)
  await open(page, '/clients/cl-1?edit=contact')
  const notes = () => page.getByRole('textbox', { name: 'Notes', exact: true })
  await expect(notes()).toBeVisible({ timeout: 30_000 })
  await notes().fill(words)
  await page.reload()
  await expect(notes()).toHaveValue(words)
  await expect(page.getByText('Unsaved changes restored')).toBeVisible()
})

// Review of lost-work-12: the customer edit opens again only for changes
// that still match the customer as saved.
test('a customer edit left with changes opens again, and a stale one does not', async ({ context, page }) => {
  const words = 'Gate code 4411, dog in the yard'
  await signIn(context)
  await open(page, '/clients/cl-1?edit=contact')
  const notes = () => page.getByRole('textbox', { name: 'Notes', exact: true })
  await expect(notes()).toBeVisible({ timeout: 30_000 })
  await notes().fill(words)
  await page.waitForTimeout(600)
  await open(page, '/clients/cl-1')
  await expect(notes()).toHaveValue(words, { timeout: 30_000 })
  await expect(page.getByText('Unsaved changes restored')).toBeVisible()
  // The customer was saved differently on another device since. Leave the
  // screen first, so it writes nothing more.
  await page.waitForTimeout(600)
  await page.goto('about:blank')
  await page.goto('/')
  await page.evaluate(() => {
    const key = 'fh:draft:edit:client:cl-1'
    const entry = JSON.parse(localStorage.getItem(key) || '{}')
    localStorage.setItem(key, JSON.stringify({ ...entry, base: { ...entry.base, name: 'A name saved elsewhere' } }))
  })
  await open(page, '/clients/cl-1')
  await expect(page.getByRole('button', { name: 'Back to customers' }).first()).toBeVisible({ timeout: 30_000 })
  // The loading page has a Back with the same name: check the loaded page.
  await expect(page.locator('.fhc-recload')).toHaveCount(0, { timeout: 30_000 })
  await page.waitForTimeout(500)
  await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0)
  await expect(notes()).toHaveCount(0)
})
