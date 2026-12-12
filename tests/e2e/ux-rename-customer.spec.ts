// The rename pass (owner call, 2026-12-02): the person or company the work
// is for is a Customer (docs/design/naming.md). Every screen that names
// them, on the phone and on the desktop, in its filled, empty, error and
// confirm states, says customer: never client, relationship, the book of
// business, or "8 accounts on file". Routes and code keep client
// (/clients, fh_clients, client_id), and the glossary's Keep cases stay:
// "client side" and "email client".
//
// One helper reads what a person reads on the page: the visible text, every
// aria-label, title, placeholder and alt, and the document title.
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { USER } from '../../scripts/qa-mock.mjs'

// "Account" only where it counts customers: "8 accounts on file", "Loading
// your accounts". The person's own account (Delete my account) stays.
const OLD = /\b(clients?|relationships?|book of business)\b|\b(\d+|no) accounts?\b|\byour accounts\b|\baccounts? on file\b/i
const KEEP = /\b(client side|email client)\b/i

/** Every string a person reads on the page, the attribute named first. */
async function readable(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    for (const line of document.body.innerText.split('\n')) if (line.trim()) out.push(line.trim())
    for (const el of document.querySelectorAll('[aria-label],[title],[placeholder],[alt]')) {
      for (const name of ['aria-label', 'title', 'placeholder', 'alt']) {
        const value = el.getAttribute(name)
        if (value) out.push(`${name}: ${value}`)
      }
    }
    out.push(`document.title: ${document.title}`)
    return out
  })
}

/** Fails on any old word for a customer on the page as it is now. */
async function expectCustomerWords(page: Page, where: string) {
  const old = [...new Set((await readable(page)).filter((s) => OLD.test(s) && !KEEP.test(s)))]
  expect(old, `${where} calls a customer something else`).toEqual([])
}

const isPhone = (testInfo: TestInfo) => testInfo.project.name.startsWith('mobile')
const NOW = Date.now()
const DAY = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString()
const day = (ms: number) => iso(ms).slice(0, 10)

// Eight invented customers. Priya Raman owes nothing, the Tuttles owe on an
// invoice and have no email on file, and Hillside Dental Group has no
// records at all.
const CUSTOMERS = [
  ['cl-avery', 'Marisol Avery', '918-555-0117', 'marisol.avery@example.com'],
  ['cl-kessler', 'Kessler Farm Supply', '918-555-0163', 'orders@kessler.example.com'],
  ['cl-tuttle', 'Graham and Lena Tuttle', '918-555-0188', null],
  ['cl-oak', 'Oak Hollow Community Church', '918-555-0124', 'facilities@oakhollow.example.org'],
  ['cl-raman', 'Priya Raman', '918-555-0179', 'priya.raman@example.com'],
  ['cl-hill', 'Hillside Dental Group', '918-555-0136', 'office@hillside.example.com'],
  ['cl-brennan', 'Colin Brennan', '918-555-0151', 'colin.brennan@example.com'],
  ['cl-north', 'Northgate Self Storage', '918-555-0195', 'manager@northgate.example.com']
].map(([id, name, phone, email], i) => ({
  id: id as string, user_id: USER.id, name: name as string, phone, email, address: `${100 + i} Willow Bend Dr, Tulsa, OK`, company_name: null,
  created_at: iso(NOW - 90 * DAY), last_activity_at: iso(NOW - (i + 1) * DAY)
}))
const customer = (id: string) => CUSTOMERS.find((c) => c.id === id)!

const job = (id: string, clientId: string, stage: string, title: string, amount: number) => {
  const c = customer(clientId)
  return {
    id, user_id: USER.id, client_id: clientId, name: c.name, phone: c.phone, email: c.email, address: c.address, client_name: c.name, fh_clients: c,
    stage, job_title: title, job_type: 'Concrete', amount, notes: null, scope_text: null, milestones: [], proposal_status: 'approved',
    follow_up_on: null, completed_at: null, invoice_no: null, cost: null, referred_by: null, created_at: iso(NOW - 30 * DAY), updated_at: iso(NOW - 2 * DAY)
  }
}
const JOBS = [
  job('c-avery', 'cl-avery', 'job', 'Driveway tear out and repour', 18450),
  job('c-kessler', 'cl-kessler', 'job', 'Shop slab, 40 by 60', 31800),
  job('c-tuttle', 'cl-tuttle', 'invoice', 'Stamped patio and front walk', 12900),
  job('c-oak', 'cl-oak', 'job', 'Parking lot patch and curb repair', 46200),
  job('c-brennan', 'cl-brennan', 'job', 'Storm damage reroof', 17850),
  job('c-north', 'cl-north', 'closed', 'Metal roof coating', 22400)
]
const quote = (id: string, clientId: string | null, title: string, amount: number, status: string) => ({
  id, user_id: USER.id, client_id: clientId, fh_clients: clientId ? customer(clientId) : null, title, job_type: 'Roofing', amount, status,
  sent_at: status === 'draft' ? null : iso(NOW - 2 * DAY), expires_at: day(NOW + 28 * DAY), created_at: iso(NOW - 4 * DAY), updated_at: iso(NOW - 2 * DAY),
  scope_text: 'Tear off one layer of shingles and install 30 year architectural shingles.', terms_text: null, exclusions_text: null,
  origin_contact_id: null, lead_id: null, job_id: null, change_request_note: null, change_requested_at: null, approved_version_id: null
})
const QUOTES = [
  quote('q-raman', 'cl-raman', 'Architectural shingle reroof', 21640, 'sent'),
  quote('q-walkin', null, 'Gutter guards, front of house', 1850, 'draft')
]
const invoice = (id: string, clientId: string, contactId: string, title: string, amount: number, status: string, seq: number, issuedDaysAgo: number) => ({
  id, user_id: USER.id, client_id: clientId, contact_id: contactId, fh_clients: customer(clientId), title, amount, status, sequence_number: seq,
  issued_at: iso(NOW - issuedDaysAgo * DAY), due_at: day(NOW - (issuedDaysAgo - 14) * DAY), description: null, notes: null,
  created_at: iso(NOW - issuedDaysAgo * DAY), updated_at: iso(NOW - DAY)
})
const INVOICES = [
  invoice('inv-tuttle-1', 'cl-tuttle', 'c-tuttle', 'Deposit', 3870, 'paid', 1041, 34),
  invoice('inv-tuttle-2', 'cl-tuttle', 'c-tuttle', 'Final balance', 9030, 'sent', 1052, 5),
  invoice('inv-north-1', 'cl-north', 'c-north', 'Roof coating, building C', 22400, 'paid', 1038, 16)
]
const PAYMENTS = [
  { id: 'p-1', user_id: USER.id, contact_id: 'c-tuttle', invoice_id: 'inv-tuttle-1', amount: 3870, method: 'check', reference: '2291', kind: null, paid_on: day(NOW - 31 * DAY), created_at: iso(NOW - 31 * DAY) },
  { id: 'p-3', user_id: USER.id, contact_id: 'c-north', invoice_id: 'inv-north-1', amount: 22400, method: 'transfer', reference: null, kind: null, paid_on: day(NOW - DAY), created_at: iso(NOW - DAY) }
]
const BOOK = {
  fh_clients: CUSTOMERS,
  fh_contacts: JOBS,
  fh_leads: [],
  fh_quotes: QUOTES,
  fh_quote_items: [],
  fh_invoices: INVOICES,
  fh_payments: PAYMENTS,
  fh_change_orders: [],
  fh_notes: [],
  fh_job_files: [],
  fh_schedule: []
}
// A second Marisol Avery, added later with the same phone: a duplicate.
const DUPLICATE = { ...customer('cl-avery'), id: 'cl-avery-2', email: null, created_at: iso(NOW - 3 * DAY), last_activity_at: null }

async function open(page: Page, path: string, ready: (page: Page) => ReturnType<Page['getByText']>) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(ready(page).first()).toBeVisible({ timeout: 30_000 })
}

async function signedIn(context: BrowserContext, tables: Record<string, object[]> = BOOK) {
  await signIn(context, { tables })
}

test.describe('the Customers screens say customer', () => {
  test('the list', async ({ context, page }, testInfo) => {
    await signedIn(context)
    await open(page, '/clients', (p) => p.getByText('Marisol Avery'))
    if (isPhone(testInfo)) {
      // The phone list on the kit counts in its All tab and under its rows
      // (craft-phone-6); it prints no "on file" line any more.
      await expect(page.getByRole('tab', { name: /^All\b/ })).toContainText('8')
      await expectCustomerWords(page, 'The Customers list')
      await expect(page.getByText('Showing 8 of 8 customers.')).toBeVisible()
    } else {
      await expect(page.getByText(/8 \w+ on file/).first()).toBeVisible()
      await expectCustomerWords(page, 'The Customers list')
      await expect(page.getByText('8 customers on file').first()).toBeVisible()
    }
    await expect(page).toHaveTitle(/^Customers\b/)
  })

  test('the list with one customer counts one', async ({ context, page }) => {
    await signedIn(context, { ...BOOK, fh_clients: [customer('cl-avery')] })
    await open(page, '/clients', (p) => p.getByText('Marisol Avery'))
    await expectCustomerWords(page, 'The Customers list with one customer')
    await expect(page.getByText(/^Showing 1 of 1 customers?\.$/)).toHaveText('Showing 1 of 1 customer.')
  })

  test('the desktop list with no customers yet', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo), 'The phone empty state already says customer')
    await signedIn(context, { ...BOOK, fh_clients: [], fh_contacts: [], fh_quotes: [], fh_invoices: [], fh_payments: [] })
    await open(page, '/clients', (p) => p.getByText(/^No (clients|customers) yet\.$/))
    await expectCustomerWords(page, 'The empty Customers list')
    await expect(page.getByText('No customers yet.')).toBeVisible()
  })

  test('a new customer, and one that is already on file', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/clients/new', (p) => p.getByLabel('Name'))
    await expectCustomerWords(page, 'New customer')
    await expect(page.getByRole('heading', { name: 'New customer' })).toBeVisible()
    await page.getByLabel('Name').fill('Marisol Avery')
    await page.getByRole('button', { name: 'Save customer' }).click()
    await expect(page.getByText(/is already a customer\./)).toBeVisible()
    await expectCustomerWords(page, 'New customer, a match on file')
    await expect(page.getByRole('button', { name: 'Save a new customer' })).toBeVisible()
  })

  test('a customer page, and the second tap to delete one with no records', async ({ context, page }, testInfo) => {
    await signedIn(context)
    await open(page, '/clients/cl-tuttle', (p) => p.getByRole('heading', { name: 'Graham and Lena Tuttle' }))
    await expectCustomerWords(page, 'A customer page')
    await open(page, '/clients/cl-hill', (p) => p.getByRole('heading', { name: 'Hillside Dental Group' }))
    await expectCustomerWords(page, 'A customer page with no records')
    await page.getByRole('button', { name: isPhone(testInfo) ? 'Delete customer' : 'Delete', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Tap again to delete' })).toBeVisible()
    await expectCustomerWords(page, 'A customer page, delete armed')
  })

  test('a customer that is not there', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/clients/cl-gone', (p) => p.getByText(/not here any more|could not|couldn't/i))
    await expectCustomerWords(page, 'A customer that is not there')
  })

  test('merging duplicates', async ({ context, page }) => {
    await signedIn(context, { ...BOOK, fh_clients: [...CUSTOMERS, DUPLICATE] })
    await open(page, '/clients/merge', (p) => p.getByText('2 duplicates, matched on phone'))
    await expectCustomerWords(page, 'Merge duplicates')
    await expect(page.getByText(/Untick anyone who is a different customer/)).toBeVisible()
    await expect(page.getByText(/move to the kept customer\./)).toBeVisible()
  })

  // The page still loading and the page loaded both say "Back to customers"
  // now, so both must go to the same place: where the person came from.
  test('Back on a customer page that is still loading returns where the person came from (S19)', async ({ context, page }) => {
    const lead = {
      id: 'l-avery', user_id: USER.id, client_id: 'cl-avery', status: 'open', title: 'Back patio', notes: null, job_type: null, source: null,
      referred_by: null, follow_up_on: null, last_contact: null, quote_id: null, origin_contact_id: null,
      created_at: iso(NOW - DAY), updated_at: iso(NOW - DAY), fh_clients: customer('cl-avery')
    }
    await signedIn(context, { ...BOOK, fh_leads: [lead] })
    let slow = false
    await context.route('**/rest/v1/**', async (route) => {
      if (slow) await new Promise((resolve) => setTimeout(resolve, 5000))
      await route.fallback()
    })
    await open(page, '/leads/l-avery', (p) => p.getByRole('link', { name: 'Open the customer' }))
    slow = true
    await page.getByRole('link', { name: 'Open the customer' }).click()
    await expect(page).toHaveURL(/\/clients\/cl-avery$/)
    const loading = page.locator('.fhc-recload')
    await expect(loading).toBeVisible()
    await loading.getByRole('button', { name: 'Back to customers' }).click()
    await expect(page).toHaveURL(/\/leads\/l-avery$/)
  })

  test('a statement with nothing owed, and one for a customer with no email', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/clients/cl-raman/statement', (p) => p.getByText(/^Nothing outstanding for this/))
    await expectCustomerWords(page, 'A statement with nothing owed')
    await expect(page.getByText(/^Nothing outstanding for this customer right now\./)).toBeVisible()
    await open(page, '/clients/cl-tuttle/statement', (p) => p.getByRole('button', { name: 'Email statement' }))
    await expectCustomerWords(page, 'A statement for a customer with no email')
    await expect(page.getByRole('button', { name: 'Email statement' })).toHaveAttribute('title', 'No customer email on file')
  })
})

test.describe('every form with a customer field says customer', () => {
  test('the New menu', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/new', (p) => p.getByText(/^Bill a job or a/))
    await expectCustomerWords(page, 'The New menu')
    await expect(page.getByText('Bill a job or a customer.')).toBeVisible()
    await expect(page.getByText('A person or company you work for.')).toBeVisible()
  })

  test('a new job: the field, a new name, and the field left empty', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/jobs/new', (p) => p.getByRole('button', { name: 'Save job' }))
    await expectCustomerWords(page, 'New job')
    await page.getByRole('button', { name: 'Save job' }).click()
    await expect(page.getByText(/^Enter a (client|customer)\.$/)).toBeVisible()
    await expectCustomerWords(page, 'New job, saved with no customer')
    await expect(page.getByText('Enter a customer.')).toBeVisible()
    await page.getByLabel('Customer', { exact: true }).fill('Dana Whitfield')
    await expect(page.getByText(/^Checks for an existing/)).toBeVisible()
    await expectCustomerWords(page, 'New job, a new name typed')
  })

  test('a new quote and a new invoice', async ({ context, page }) => {
    await signedIn(context)
    for (const [path, save] of [['/quotes/new', 'Save quote'], ['/invoices/new', 'Save invoice']]) {
      await open(page, path, (p) => p.getByRole('button', { name: save }))
      await expectCustomerWords(page, path)
      await expect(page.getByLabel('Customer', { exact: true })).toBeVisible()
    }
  })

  test('editing a job linked to a customer, and the job menu', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/jobs/c-avery?edit=1', (p) => p.getByRole('combobox', { name: 'Customer', exact: true }))
    await expectCustomerWords(page, 'Editing a job')
    await expect(page.getByText(/^Saves to /)).toBeVisible()
    await open(page, '/jobs/c-avery/more', (p) => p.getByText(/^Open the (client|customer)$/))
    await expectCustomerWords(page, 'The job menu')
    await expect(page.getByText('Open the customer')).toBeVisible()
  })

  test('a quote, and a quote with no customer', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/quotes/q-raman', (p) => p.getByText(/^Makes a job with this/))
    await expectCustomerWords(page, 'A sent quote')
    await open(page, '/quotes', (p) => p.getByText('Gutter guards, front of house'))
    await expectCustomerWords(page, 'The quotes list')
    await expect(page.getByText('No customer').first()).toBeVisible()
    await open(page, '/quotes/q-walkin', (p) => p.getByRole('heading', { name: 'Gutter guards, front of house' }))
    await expectCustomerWords(page, 'A quote with no customer')
    await expect(page.getByText('No customer').first()).toBeVisible()
  })
})

test.describe('Reports, search and the policy pages say customer', () => {
  test('Reports names the top customers', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/analytics', (p) => p.getByText(/^Top (clients|customers)\b/))
    await expectCustomerWords(page, 'Reports')
    await expect(page.getByText(/^Top customers\b/).first()).toBeVisible()
  })

  test('search groups customers under Customers', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/search?q=avery', (p) => p.getByText('Marisol Avery'))
    await expectCustomerWords(page, 'Search')
    await expect(page.getByRole('heading', { name: 'Customers', exact: true })).toBeVisible()
  })

  test('the privacy policy and the terms', async ({ context, page }) => {
    await signedIn(context)
    for (const path of ['/privacy', '/terms']) {
      await open(page, path, (p) => p.getByText(/you put into the Service|you create in the app/))
      await expectCustomerWords(page, path)
    }
  })
})

// A visit three days ago on Marisol Avery's driveway, and none after it:
// the job is behind schedule.
const PAST_VISIT = {
  id: 's-avery', user_id: USER.id, contact_id: 'c-avery', title: 'Form and pour', description: null,
  start_at: iso(NOW - 3 * DAY), end_at: iso(NOW - 3 * DAY + 4 * 3_600_000), created_at: iso(NOW - 5 * DAY)
}
// Agent drafts held for the owner: one stopped at the daily text limit, one
// for a customer the owner took over, saved with no name.
const agentRun = (id: string, clientId: string, error: string, body: string, client: object | null) => ({
  id, client_id: clientId, status: 'proposed', conversation_id: null, created_at: iso(NOW - 3_600_000), error,
  fh_agents: { name: 'Lead qualifier' }, proposal: { body, channel: 'sms', actions: [] }, fh_clients: client
})
const HELD = [
  agentRun('run-kessler', 'cl-kessler', 'daily agent text ceiling reached', 'Thursday at 2:30 works. We will call you then.',
    { name: 'Kessler Farm Supply', company_name: null, address: '101 Willow Bend Dr, Tulsa, OK' }),
  agentRun('run-unnamed', 'cl-unnamed', 'owner is handling this client', 'Checking in on the patio quote.', null)
]
// Quote lines for the approval: two base lines, $4,300.
const quoteLine = (id: string, description: string, amount: number, sort: number) => ({
  id, user_id: USER.id, quote_id: 'q-raman', contact_id: null, section: null, description, qty: 1, unit: null, rate: amount, amount,
  notes: null, is_optional: false, is_excluded: false, sort_order: sort, created_at: iso(NOW - 4 * DAY), updated_at: iso(NOW - 4 * DAY)
})

test.describe('the rest of the app says customer', () => {
  test('Today, with a job behind schedule', async ({ context, page }) => {
    await signedIn(context, { ...BOOK, fh_schedule: [PAST_VISIT] })
    await open(page, '/', (p) => p.getByText('Marisol Avery is behind schedule'))
    await expectCustomerWords(page, 'Today')
    await expect(page.getByText('Set a new date and tell the customer.').first()).toBeVisible()
  })

  test('Waits for you: a draft held at the daily limit, and one for a customer the owner took over', async ({ context, page }) => {
    await signedIn(context, {
      ...BOOK,
      fh_clients: [...CUSTOMERS, { id: 'cl-unnamed', user_id: USER.id, name: null }],
      fh_org_settings: [{ engine_enabled: true, owner_alert_phone: '+19185550100' }],
      fh_agent_runs: HELD,
      fh_client_tags: []
    })
    await open(page, '/waiting', (p) => p.getByRole('heading', { level: 2, name: 'Kessler Farm Supply' }))
    await expectCustomerWords(page, 'Waits for you')
    await expect(page.getByText('This customer hit the daily limit on agent texts.')).toBeVisible()
    await expect(page.getByText('You took this customer over.')).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Customer', exact: true })).toBeVisible()
  })

  test('Settings, removing sample data', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/settings?section=account', (p) => p.getByText(/^Clears the example/))
    await expectCustomerWords(page, 'Settings')
    await expect(page.getByText(/^Clears the example customers, jobs, and activity/)).toBeVisible()
  })

  test('a new lead with a name already on file', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/leads/new', (p) => p.getByRole('button', { name: 'Save lead' }))
    await expectCustomerWords(page, 'New lead')
    await page.getByLabel('Name').fill('Marisol Avery')
    await page.getByLabel('Phone').fill('918-555-0999')
    await page.getByRole('button', { name: 'Save lead' }).click()
    await expect(page.getByText(/^Marisol Avery is already a/)).toBeVisible()
    await expectCustomerWords(page, 'New lead, a name on file')
    await expect(page.getByRole('button', { name: 'Save as a new customer' })).toBeVisible()
  })

  test('a job: its selections, a change order the customer approved, and its activity', async ({ context, page }) => {
    const sent = { ...JOBS[0], quote_sent_at: iso(NOW - 40 * DAY), quote_expires_at: day(NOW - 10 * DAY) }
    await signedIn(context, { ...BOOK, fh_contacts: [sent, ...JOBS.slice(1)] })
    await open(page, '/jobs/c-avery?tab=selections', (p) => p.getByText(/^No selections yet\./))
    await expectCustomerWords(page, 'A job, Selections')
    await expect(page.getByText(/every finish the customer needs to pick/)).toBeVisible()
    await open(page, '/jobs/c-avery?tab=change_orders', (p) => p.getByRole('heading', { name: 'Driveway tear out and repour' }))
    await page.getByRole('button', { name: /^(Add|New)( change order)?$/ }).first().click()
    await page.getByRole('button', { name: 'Approved', exact: true }).click()
    await expect(page.getByPlaceholder(/ name$/)).toBeVisible()
    await expectCustomerWords(page, 'A job, a change order approved')
    await expect(page.getByPlaceholder('Customer name')).toBeVisible()
    await open(page, '/jobs/c-avery', (p) => p.getByText(/ sent to (client|customer)$/))
    await expectCustomerWords(page, 'A job, its activity')
  })

  test('a job billed to no one by name, and a closeout for a customer with no email', async ({ context, page }) => {
    // A job saved with no name and no customer, with an open bill, and the
    // closed Northgate job with its closeout on file but no email.
    const nameless = { ...JOBS[0], id: 'c-nameless', client_id: null, fh_clients: null, name: null, client_name: null, email: null, phone: null }
    const bill = { ...INVOICES[1], id: 'inv-nameless', client_id: null, contact_id: 'c-nameless', fh_clients: null, title: 'Progress draw 1', amount: 6000, sequence_number: 1070 }
    const noEmail = { ...JOBS[5], email: null, fh_clients: { ...customer('cl-north'), email: null } }
    const closeout = {
      id: 'co-north', user_id: USER.id, contact_id: 'c-north', warranty_months: 12, warranty_start_date: day(NOW - 10 * DAY),
      signoff_method: 'verbal', signoff_name: 'Ray Ostrander', notes: 'Walkthrough done.', final_amount: 22400, created_at: iso(NOW - 10 * DAY)
    }
    await signedIn(context, {
      ...BOOK,
      fh_contacts: [...JOBS.slice(0, 5), noEmail, nameless],
      fh_invoices: [...INVOICES, bill],
      fh_closeouts: [closeout]
    })
    await open(page, '/jobs/c-nameless?tab=financials', (p) => p.getByText(/^Unnamed (client|customer)$/))
    await expectCustomerWords(page, 'A job with no name, its money')
    await expect(page.getByText('Unnamed customer', { exact: true })).toBeVisible()
    await open(page, '/jobs/c-north/complete', (p) => p.getByRole('button', { name: 'Send certificate' }))
    await page.getByRole('button', { name: 'Send certificate' }).click()
    await expect(page.getByText(/^Add a (client|customer) email first$/)).toBeVisible()
    await expectCustomerWords(page, 'A closeout with no email')
  })

  test('a message to a customer with no email or phone on file', async ({ context, page }) => {
    const unreachable = { ...JOBS[2], email: null, phone: null, fh_clients: { ...customer('cl-tuttle'), phone: null } }
    await signedIn(context, { ...BOOK, fh_contacts: [JOBS[0], JOBS[1], unreachable, ...JOBS.slice(3)] })
    await open(page, '/compose?contact=c-tuttle&channel=email', (p) => p.getByRole('combobox', { name: 'Contact', exact: true }))
    await expect(page.getByRole('combobox', { name: 'Contact', exact: true })).toHaveValue('Graham and Lena Tuttle')
    await page.getByRole('button', { name: 'Write manually' }).click()
    await expect(page.getByRole('button', { name: 'Send email' })).toBeVisible()
    await expectCustomerWords(page, 'A message by email')
    await expect(page.locator('[title="Add a customer email first"]')).toHaveCount(1)
    await page.getByRole('button', { name: 'SMS channel', exact: true }).click()
    await expect(page.locator('[title$=" phone first"]')).toHaveCount(1)
    await expectCustomerWords(page, 'A message by text')
    await page.getByRole('button', { name: 'Voicemail channel', exact: true }).click()
    await expectCustomerWords(page, 'A voicemail script')
    await expect(page.locator('[title="Copy the script and call the customer to read it aloud."]')).toHaveCount(1)
  })

  test('the quote builder names who the quote is for', async ({ context, page }) => {
    await signedIn(context)
    await page.route('**/api/claude', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({
        summary: 'Driveway tear out and repour', total_low: 15000, total_high: 18000,
        line_items: [{ trade: 'Concrete', description: 'Tear out and haul off', qty: 1, unit: 'job', rate_low: 4000, rate_high: 5000 },
          { trade: 'Concrete', description: 'Form and pour 4 inch slab', qty: 1, unit: 'job', rate_low: 11000, rate_high: 13000 }]
      }) }] })
    }))
    await open(page, '/bid?view=builder', (p) => p.getByRole('textbox', { name: 'Quote scope' }))
    await page.getByRole('textbox', { name: 'Quote scope' }).fill('Tear out a 24 by 30 driveway and pour a new 4 inch slab.')
    await page.getByRole('button', { name: /^Generate quote$/ }).click()
    await expect(page.getByPlaceholder(/ name$/)).toBeVisible({ timeout: 30_000 })
    await expectCustomerWords(page, 'The quote builder')
    await expect(page.getByRole('combobox', { name: 'Customer for the quote' })).toBeVisible()
  })

  test('an invoice billed straight to a customer', async ({ context, page }) => {
    const direct = { ...INVOICES[1], id: 'inv-direct', contact_id: null, title: 'Gate repair', sequence_number: 1060 }
    await signedIn(context, { ...BOOK, fh_invoices: [...INVOICES, direct] })
    await open(page, '/invoices/inv-direct', (p) => p.getByText('Gate repair'))
    await expectCustomerWords(page, 'An invoice with no job')
    await expect(page.getByText('Open customer', { exact: true })).toBeVisible()
  })

  test('the delivery review on a customer page says what it covers', async ({ context, page }) => {
    await signedIn(context)
    await open(page, '/clients/cl-avery', (p) => p.getByText('What this review covers'))
    await page.getByText('What this review covers').click()
    await expect(page.getByText(/activity does not measure delivery health\./)).toBeVisible()
    await expectCustomerWords(page, 'The delivery review')
  })

  test('approving a quote for a customer saved with no name leaves a notification that says customer', async ({ context, page }) => {
    const nameless = { ...customer('cl-raman'), name: null }
    const quoteRow = { ...QUOTES[0], fh_clients: nameless }
    await signedIn(context, {
      ...BOOK,
      fh_clients: CUSTOMERS.map((c) => c.id === 'cl-raman' ? nameless : c),
      fh_quotes: [quoteRow, QUOTES[1]],
      fh_quote_items: [quoteLine('qi-1', 'Tear off and haul away', 1800, 0), quoteLine('qi-2', 'Architectural shingles, installed', 2500, 1)]
    })
    // The approval saves a version and reads it back; the notification it
    // writes is kept here and is the one the list then shows.
    const written: Record<string, unknown>[] = []
    await context.route((url) => url.pathname.endsWith('/rest/v1/rpc/fn_approve_quote_version'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'qv-1' }]) }))
    await context.route((url) => url.pathname.endsWith('/rest/v1/fh_quote_versions'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'qv-1', version_number: 1, approved_at: iso(NOW) }) }))
    await context.route((url) => url.pathname.endsWith('/rest/v1/fh_notifications'), (route) => {
      const req = route.request()
      if (req.method() === 'POST') {
        const body = req.postDataJSON()
        for (const row of Array.isArray(body) ? body : [body]) {
          written.push({ id: `nt-${written.length + 1}`, actor_user_id: null, read_at: null, created_at: iso(NOW), ...row })
        }
        return route.fulfill({ status: 201, contentType: 'application/json', body: '' })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(written) })
    })
    await open(page, '/quotes/q-raman/approve', (p) => p.getByRole('heading', { name: 'Lock the approved quote.' }))
    await page.getByLabel('Approved by').fill('Priya Raman')
    const approve = page.getByRole('button', { name: 'Approve quote', exact: true })
    await expect(approve).toBeEnabled({ timeout: 30_000 })
    await approve.click()
    await expect.poll(() => written.length, { timeout: 30_000 }).toBe(1)
    const notice = written[0] as { title: string; body: string }
    expect([notice.title, notice.body].filter((s) => OLD.test(s) && !KEEP.test(s)), 'The approval notification calls a customer something else').toEqual([])
    await open(page, '/notifications', (p) => p.getByText(notice.title))
    await expectCustomerWords(page, 'Notifications')
    await expect(page.getByText(/^Customer signed off via /)).toBeVisible()
  })
})

// The quote page a customer opens from a link, in every letter template.
test('the quote page a customer opens signs for the customer', async ({ context, page }) => {
  await context.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }))
  await context.route(/supabase\.co/, (route) => route.abort())
  let template = 'classic'
  await context.route((url) => url.pathname === '/api/public-link' && url.searchParams.get('token') === 't1', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'Cache-Control': 'no-store' },
    body: JSON.stringify({
      ok: true,
      kind: 'proposal',
      contact: {
        id: 'c-portal', name: 'Dana Whitfield', address: '1150 Cherry Blossom Ln, La Vergne, TN', phone: '615 555 0101', email: 'dana@example.com',
        job_title: 'Deck rebuild', stage: 'quote', proposal_status: 'sent', amount: 7420, created_at: '2026-11-25T12:00:00.000Z',
        quote_sent_at: '2026-11-28T12:00:00.000Z', quote_expires_at: '2099-12-28', scope_text: 'A new composite deck.', terms_text: ''
      },
      company: {
        name: 'Oak and Stone Builders', phone: '615 555 0100', email: 'office@oakandstone.example', insured_text: 'Licensed and insured',
        license_number: 'TN 74211', logo_url: null, estimate_template: template, payment_link: '', payment_instructions: ''
      },
      items: [{ id: 'i1', section: 'Decking', description: 'Composite decking, hidden fasteners', qty: 280, unit: 'sq ft', rate: 26.5, amount: 7420, is_optional: false, is_excluded: false, sort_order: 1 }],
      payments: [], changeOrders: [], insurance: null, invoices: [], photos: [], updated_at: '2026-11-28T12:00:00.000Z'
    })
  }))
  for (const each of ['classic', 'slate', 'mint', 'editorial']) {
    template = each
    await page.goto('/p/t1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByText('$7,420.00').first()).toBeVisible({ timeout: 30_000 })
    await expectCustomerWords(page, `The ${each} quote page`)
  }
  await expect(page.getByText(/^Customer signature$/i).first()).toBeVisible()
})
