// The lead list and the lead screen (PHASE9_PLAN Task 9, SPEC D53, D55,
// D57, D60, D65). A lead lives on fh_leads and points at a client. Its
// screen shows who and what, Call, Text, Email and Directions, notes saved in
// place, the two buttons Schedule visit and Quote this, the next
// estimate visit, Mark lost with a second tap and the notes left on the
// old contact row under Earlier notes. The mock (scripts/qa-mock.mjs) has
// two open leads, l-lead1 and l-lead2, on the one client cl-1.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { isReadOnlyRpc } from './helpers/readRpc.ts'

const NOW = '2026-10-08T15:00:00.000Z'
const USER = 'qa-user-1'
const CLIENT = { id: 'cl-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.com', address: '412 Burkitt Station Rd' }

function lead(partial: Record<string, unknown>) {
  return {
    user_id: USER, client_id: 'cl-1', status: 'open', notes: null, last_contact: null, quote_id: null,
    follow_up_on: null, origin_contact_id: null, job_type: null, referred_by: null, source: null,
    created_at: NOW, updated_at: NOW, fh_clients: CLIENT, ...partial
  }
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

/** Records every PATCH the page sends to fh_leads, as "<id>=<json body>". */
async function recordLeadPatches(page: Page): Promise<string[]> {
  const seen: string[] = []
  await page.route(/\/rest\/v1\/fh_leads\?/, async (route) => {
    const req = route.request()
    if (req.method() === 'PATCH') {
      const id = new URL(req.url()).searchParams.get('id') ?? ''
      seen.push(`${id}=${req.postData() ?? ''}`)
    }
    await route.fallback()
  })
  return seen
}

test.describe('the lead screen', () => {
  test('a lead shows Schedule visit and Quote this', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/leads/l-lead1')

    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Vintage Burkitt Station Drainage')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:555-0101')
    await expect(page.getByRole('link', { name: 'Text' })).toHaveAttribute('href', 'sms:555-0101')
    await expect(page.getByRole('link', { name: 'Directions' })).toHaveAttribute('href', /412%20Burkitt%20Station%20Rd/)
    await expect(page.getByRole('link', { name: 'Schedule visit' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Quote this' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mark lost' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible()
    // No sheet, drawer or dialog anywhere (D57).
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('Schedule visit opens the new event screen with the lead filled', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/leads/l-lead1')
    await page.getByRole('link', { name: 'Schedule visit' }).click()
    await expect(page).toHaveURL(/\/schedule\/new\?lead=l-lead1$/, { timeout: 30_000 })
    // The screen is prefilled from the lead (D60): the title reads Estimate,
    // the lead is the linked record and the customer's address is the
    // where line, never their name (flows-sales-10). No sheet anywhere.
    await expect(page.getByRole('heading', { name: 'Schedule visit' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByLabel('Title')).toHaveValue('Quote visit')
    const linkedRecord = page.getByRole('combobox', { name: 'Link to', exact: true })
    await expect(linkedRecord).toHaveValue('Jeff Roy')
    await linkedRecord.click()
    await expect(page.getByRole('option').filter({ hasText: 'Vintage Burkitt Station Drainage' })).toHaveAttribute('aria-selected', 'true')
    await linkedRecord.press('Escape')
    await expect(page.getByLabel('Where')).toHaveValue('412 Burkitt Station Rd')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('back from Schedule visit, the lead reads its next visit again (DATA-13)', async ({ context, page }) => {
    await signIn(context)
    let visitReads = 0
    page.on('request', (req) => { if (req.method() === 'GET' && /\/rest\/v1\/fh_schedule\?.*lead_id=eq\.l-lead1/.test(req.url())) visitReads++ })
    await open(page, '/leads/l-lead1')
    await expect.poll(() => visitReads).toBe(1)
    await page.getByRole('link', { name: 'Schedule visit' }).click()
    await expect(page).toHaveURL(/\/schedule\/new\?lead=l-lead1$/, { timeout: 30_000 })
    await expect(page.getByRole('heading', { name: 'Schedule visit' })).toBeVisible({ timeout: 30_000 })
    await page.goBack()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/)
    await expect.poll(() => visitReads, { timeout: 5000 }).toBe(2)
  })

  test('Quote this links the lead it came from', async ({ context, page }) => {
    // One client with two open leads (the mock's cl-1 has l-lead1 and
    // l-lead2). Quote this on the second must never touch the first.
    await signIn(context)
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lead2')
    await expect(page.getByText('Retaining wall + pad')).toBeVisible({ timeout: 30_000 })
    await page.getByRole('link', { name: 'Quote this' }).click()
    await expect(page).toHaveURL(/\/quotes\/new\?lead=l-lead2$/, { timeout: 30_000 })
    // Task 8 builds /quotes/new; its save marks l-lead2 quoted (D60). Every
    // fh_leads write this flow sends names l-lead2 and never l-lead1.
    await page.waitForTimeout(500)
    expect(patches.filter((p) => p.startsWith('eq.l-lead1'))).toEqual([])
    for (const p of patches) expect(p.startsWith('eq.l-lead2=')).toBe(true)
  })

  test('a lost lead shows no buttons', async ({ context, page }) => {
    await signIn(context, {
      tables: { fh_leads: [lead({ id: 'l-lost', title: 'Fence footing', status: 'lost' })] }
    })
    await open(page, '/leads/l-lost')
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Lost', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Schedule visit' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Quote this' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /mark lost/i })).toHaveCount(0)
  })

  test('Mark lost takes a second tap and then writes the lead lost', async ({ context, page }) => {
    await signIn(context)
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lead1')
    const markLost = page.getByRole('button', { name: 'Mark lost' })
    await markLost.click()
    // No dialog: the same button asks again (D57).
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const again = page.getByRole('button', { name: 'Tap again to mark lost' })
    await expect(again).toBeVisible()
    expect(patches).toEqual([])
    // A confirm is a second, separate tap: one this soon after arming is
    // the rest of a double tap and does nothing (S04, OPS-02).
    await page.waitForTimeout(600)
    await again.click()
    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0].startsWith('eq.l-lead1=')).toBe(true)
    expect(JSON.parse(patches[0].slice('eq.l-lead1='.length))).toMatchObject({ status: 'lost' })
    await expect(page.getByText('Lost', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Quote this' })).toHaveCount(0)
  })

  test('a double tap on Mark lost does not mark the lead lost (S04)', async ({ context, page }) => {
    await signIn(context)
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lead1')
    await page.getByRole('button', { name: 'Mark lost' }).dblclick()
    await page.waitForTimeout(500)
    expect(patches).toEqual([])
    await expect(page.getByRole('button', { name: 'Tap again to mark lost' })).toBeVisible()
  })

  test('notes save in place on blur', async ({ context, page }) => {
    await signIn(context)
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lead1')
    const notes = page.getByLabel('Notes')
    await expect(notes).toBeVisible({ timeout: 30_000 })
    await notes.fill('Wants the trench before the rain.')
    await notes.blur()
    await expect.poll(() => patches.length).toBe(1)
    expect(JSON.parse(patches[0].slice('eq.l-lead1='.length))).toMatchObject({ notes: 'Wants the trench before the rain.' })
    // The header's status says the note is saved, or on its way; with
    // everything saved it draws nothing and only a screen reader hears it.
    await expect(page.locator('.fhl-head').getByRole('status')).toHaveText(/Everything is saved|Syncing|Offline/)
    // Leaving the field unchanged writes nothing more.
    await notes.focus()
    await notes.blur()
    await page.waitForTimeout(300)
    expect(patches.length).toBe(1)
  })

  test("notes typed and left with the phone's Back are saved (DATA-14)", async ({ context, page }) => {
    await signIn(context)
    const patches = await recordLeadPatches(page)
    await open(page, '/leads')
    await page.getByText('Vintage Burkitt Station Drainage').first().click()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/)
    const notes = page.getByLabel('Notes')
    await expect(notes).toBeVisible({ timeout: 30_000 })
    await notes.fill('Gate code 4411, dog in the yard.')
    // System Back: the field is never blurred by the app's own button.
    await page.goBack()
    await expect.poll(() => patches.length, { timeout: 5000 }).toBe(1)
    expect(JSON.parse(patches[0].slice('eq.l-lead1='.length))).toMatchObject({ notes: 'Gate code 4411, dog in the yard.' })
  })

  test('notes are saved at once when the app is hidden or closed (DATA-14)', async ({ context, page }) => {
    await signIn(context)
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lead1')
    const notes = page.getByLabel('Notes')
    await expect(notes).toBeVisible({ timeout: 30_000 })
    await notes.fill('Call after 5.')
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await expect.poll(() => patches.length, { timeout: 400 }).toBe(1)
    expect(JSON.parse(patches[0].slice('eq.l-lead1='.length))).toMatchObject({ notes: 'Call after 5.' })
  })

  test('the next estimate visit and the earlier notes show', async ({ context, page }) => {
    await signIn(context, {
      tables: {
        fh_schedule: [
          { id: 's-est', user_id: USER, lead_id: 'l-lead1', contact_id: null, title: 'Estimate', description: null, start_at: '2026-10-10T14:00:00.000Z', end_at: '2026-10-10T15:00:00.000Z', created_at: NOW },
          { id: 's-old', user_id: USER, lead_id: 'l-lead1', contact_id: null, title: 'Estimate', description: null, start_at: '2026-10-01T14:00:00.000Z', end_at: '2026-10-01T15:00:00.000Z', created_at: NOW }
        ],
        fh_notes: [
          { id: 'n-old', user_id: USER, contact_id: 'c-lead1', lead_id: null, text: 'Called twice, left a message.', category: 'note', created_at: '2026-09-20T12:00:00.000Z' },
          { id: 'n-new', user_id: USER, contact_id: null, lead_id: 'l-lead1', text: 'Gate code is 4412.', category: 'note', created_at: '2026-10-05T12:00:00.000Z' },
          { id: 'n-other', user_id: USER, contact_id: 'c-job1', lead_id: null, text: 'Inspector confirmed Friday.', category: 'note', created_at: NOW }
        ]
      }
    })
    await page.clock.setFixedTime(new Date(NOW))
    await open(page, '/leads/l-lead1')
    const visit = page.getByRole('region', { name: 'Next visit' })
    await expect(visit).toBeVisible({ timeout: 30_000 })
    await expect(visit).toContainText('Sat, Oct 10')
    const earlier = page.getByRole('region', { name: 'Earlier notes' })
    await expect(earlier).toContainText('Gate code is 4412.')
    await expect(earlier).toContainText('Called twice, left a message.')
    await expect(earlier).not.toContainText('Inspector confirmed Friday.')
  })

  test('an old lead link still lands on the new lead', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/leads/c-lead1')
    await expect(page).toHaveURL(/\/leads\/l-lead1$/, { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible()
  })
})

test.describe('the leads list', () => {
  // PERF-10: a long list draws 40 rows and Load more adds the next 40.
  test('a long leads list draws 40 rows and Load more brings the rest', async ({ context, page }) => {
    const leads = Array.from({ length: 60 }, (_, i) => lead({ id: `l-long-${i}`, title: `Retaining wall ${i}`, created_at: new Date(Date.UTC(2026, 9, 1, 12, i)).toISOString() }))
    await signIn(context, { tables: { fh_leads: leads } })
    await open(page, '/leads')
    const rows = page.getByRole('list', { name: 'Leads' }).getByRole('listitem')
    await expect(rows).toHaveCount(40, { timeout: 30_000 })
    await expect(page.getByText('Showing 40 of 60 leads.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Load more leads', exact: true }).click()
    await expect(rows).toHaveCount(60)
  })

  test('lists every open lead, soonest follow up first, with an estimate chip', async ({ context, page }) => {
    await signIn(context, {
      tables: {
        fh_leads: [
          lead({ id: 'l-a', title: 'Patio tear out', follow_up_on: null, created_at: '2026-10-01T12:00:00.000Z' }),
          lead({ id: 'l-b', title: 'Garage slab', follow_up_on: '2026-10-12', created_at: '2026-09-01T12:00:00.000Z' }),
          lead({ id: 'l-c', title: 'Sidewalk repair', follow_up_on: '2026-10-09', created_at: '2026-09-15T12:00:00.000Z' }),
          lead({ id: 'l-gone', title: 'Lost footing', status: 'lost' })
        ],
        fh_schedule: [
          { id: 's-est', user_id: USER, lead_id: 'l-b', contact_id: null, title: 'Estimate', description: null, start_at: '2026-10-10T14:00:00.000Z', end_at: '2026-10-10T15:00:00.000Z', created_at: NOW }
        ]
      }
    })
    await page.clock.setFixedTime(new Date(NOW))
    await open(page, '/leads')
    await expect(page.getByRole('heading', { level: 1, name: 'Leads' })).toBeVisible({ timeout: 30_000 })
    const rows = page.getByRole('list', { name: 'Leads' }).getByRole('listitem')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toContainText('Sidewalk repair')
    await expect(rows.nth(1)).toContainText('Garage slab')
    await expect(rows.nth(1)).toContainText('Visit booked')
    await expect(rows.nth(2)).toContainText('Patio tear out')
    await expect(page.getByText('Lost footing')).toHaveCount(0)
    await rows.nth(0).getByRole('link').click()
    await expect(page).toHaveURL(/\/leads\/l-c$/)
  })

  test('the Jobs screen tabs read the new tables', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'The tabs are the phone Jobs list')
    await signIn(context)
    await open(page, '/work?stage=leads')
    await expect(page.getByRole('tab', { name: /^Leads\b/ })).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 })
    await expect(page.getByRole('link', { name: /Vintage Burkitt Station Drainage/ })).toHaveAttribute('href', '/leads/l-lead1')
    await expect(page.getByRole('link', { name: /Retaining wall \+ pad/ })).toHaveAttribute('href', '/leads/l-lead2')
    await page.getByRole('tab', { name: /^Quotes\b/ }).click()
    await expect(page.getByRole('link', { name: /Parking lot repour/ })).toHaveAttribute('href', '/quotes/q-quote')
    await expect(page.getByRole('link', { name: /Kitchen renovation/ })).toHaveAttribute('href', '/quotes/q-change')
  })
})

/** Every write the page sends: "METHOD table body". */
function watchWrites(page: Page): string[] {
  const writes: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (!['PATCH', 'DELETE', 'POST'].includes(req.method()) || !url.pathname.includes('/rest/v1/')) return
    // The header bell reads open reminders through an RPC, which is a POST
    // that changes nothing. It is a read, so it is not counted as a write.
    if (isReadOnlyRpc(url)) return
    writes.push(`${req.method()} ${url.pathname.split('/rest/v1/')[1]} ${req.postData() ?? ''}`)
  })
  return writes
}

test.describe('New lead keeps what was typed (DATA-08, S06)', () => {
  test('a changed phone and address for a picked client are written to that client', async ({ context, page }) => {
    await signIn(context)
    const writes = watchWrites(page)
    await open(page, '/leads/new')
    await page.getByLabel('Name').fill('Jeff')
    await page.locator('.fhnew-client__pick').first().click()
    await expect(page.getByLabel('Phone')).toHaveValue('555-0101')
    await page.getByLabel('Phone').fill('615-555-7777')
    await page.getByLabel('Address').fill('88 New Site Ln, Smyrna')
    await page.getByRole('button', { name: 'Save lead' }).click()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/, { timeout: 30_000 })
    const patch = writes.find((w) => w.startsWith('PATCH fh_clients'))
    expect(patch).toBeTruthy()
    expect(patch).toContain('615-555-7777')
    expect(patch).toContain('88 New Site Ln, Smyrna')
    expect(writes.some((w) => w.startsWith('POST fh_leads'))).toBe(true)
  })

  test('a phone that belongs to another client is shown, and the person chooses', async ({ context, page }) => {
    await signIn(context)
    const writes = watchWrites(page)
    await open(page, '/leads/new')
    await page.getByLabel('Name').fill('Bob Smith')
    await page.getByLabel('Phone').fill('(555) 010-1')
    await page.getByRole('button', { name: 'Save lead' }).click()
    await expect(page.getByText('(555) 010-1 belongs to Jeff Roy.')).toBeVisible()
    await page.waitForTimeout(300)
    expect(writes.filter((w) => w.startsWith('POST'))).toEqual([])
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.getByRole('button', { name: 'Save as a new customer' }).click()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/, { timeout: 30_000 })
    const created = writes.find((w) => w.startsWith('POST fh_clients'))
    expect(created).toContain('Bob Smith')
    expect(writes.some((w) => w.startsWith('POST fh_leads'))).toBe(true)
  })

  test('a known name with a new phone is not filed under that client without asking', async ({ context, page }) => {
    await signIn(context)
    const writes = watchWrites(page)
    await open(page, '/leads/new')
    await page.getByLabel('Name').fill('Jeff Roy')
    await page.getByLabel('Phone').fill('615-555-7777')
    await page.getByRole('button', { name: 'Save lead' }).click()
    await expect(page.getByText(/Jeff Roy is already a customer, with a different phone/)).toBeVisible()
    expect(writes.filter((w) => w.startsWith('POST'))).toEqual([])
    await page.getByRole('button', { name: 'Save to Jeff Roy' }).click()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/, { timeout: 30_000 })
    expect(writes.find((w) => w.startsWith('PATCH fh_clients'))).toContain('615-555-7777')
    expect(writes.some((w) => w.startsWith('POST fh_clients'))).toBe(false)
  })
})

test.describe('New lead takes an email (S19)', () => {
  test('a new caller is saved with the email typed', async ({ context, page }) => {
    await signIn(context)
    const writes = watchWrites(page)
    await open(page, '/leads/new')
    await page.getByLabel('Name').fill('Ann Lee')
    await page.getByLabel('Email').fill('ann@leehomes.com')
    await page.getByRole('button', { name: 'Save lead' }).click()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/, { timeout: 30_000 })
    expect(writes.find((w) => w.startsWith('POST fh_clients'))).toContain('ann@leehomes.com')
  })

  test('a changed email for a picked client is written to that client', async ({ context, page }) => {
    await signIn(context)
    const writes = watchWrites(page)
    await open(page, '/leads/new')
    await page.getByLabel('Name').fill('Jeff')
    await page.locator('.fhnew-client__pick').first().click()
    await expect(page.getByLabel('Email')).toHaveValue('jeff@roy.com')
    await page.getByLabel('Email').fill('jeff@roybuilds.com')
    await page.getByRole('button', { name: 'Save lead' }).click()
    await expect(page).toHaveURL(/\/leads\/l-lead1$/, { timeout: 30_000 })
    expect(writes.find((w) => w.startsWith('PATCH fh_clients'))).toContain('jeff@roybuilds.com')
  })

  test('an email that is not one is refused', async ({ context, page }) => {
    await signIn(context)
    const writes = watchWrites(page)
    await open(page, '/leads/new')
    await page.getByLabel('Name').fill('Ann Lee')
    await page.getByLabel('Email').fill('ann@@lee')
    await page.getByRole('button', { name: 'Save lead' }).click()
    await expect(page.getByText('Enter an email like name@example.com.')).toBeVisible()
    expect(writes.filter((w) => w.startsWith('POST'))).toEqual([])
  })
})

test.describe('a lead can be kept up to date (S13)', () => {
  // The mock does not keep writes, so these check what is sent.
  const lastPatch = (patches: string[], id = 'l-lead1') => JSON.parse(patches[patches.length - 1].slice(`eq.${id}=`.length))

  test('a lost lead can be reopened', async ({ context, page }) => {
    await signIn(context, { tables: { fh_leads: [lead({ id: 'l-lost', status: 'lost', title: 'Old patio' })] } })
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lost')
    await page.getByRole('button', { name: 'Reopen' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(lastPatch(patches, 'l-lost')).toMatchObject({ status: 'open' })
  })

  test('the follow up can be marked done, which clears it from Today', async ({ context, page }) => {
    await signIn(context)
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lead1')
    await page.getByRole('button', { name: 'Follow up done' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(lastPatch(patches)).toMatchObject({ follow_up_on: null })
    expect(lastPatch(patches).last_contact).toBeTruthy()
  })

  test('the follow up can be moved to another day', async ({ context, page }) => {
    // The mock's lead follows up ten days before today, which on Dec 11,
    // 2026 was the very day picked below, so nothing changed and nothing
    // was sent. The lead here follows up on a day of its own.
    await signIn(context, { tables: { fh_leads: [lead({ id: 'l-lead1', title: 'Vintage Burkitt Station Drainage', follow_up_on: '2026-11-20' })] } })
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lead1')
    await page.getByLabel('Follow up on').fill('2026-12-01')
    await expect.poll(() => patches.length).toBe(1)
    expect(lastPatch(patches)).toMatchObject({ follow_up_on: '2026-12-01' })
  })

  test('what they need, the job type and the source can be edited in place', async ({ context, page }) => {
    await signIn(context)
    const patches = await recordLeadPatches(page)
    await open(page, '/leads/l-lead1')
    await page.getByRole('button', { name: 'Edit details' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('textbox', { name: 'What they need' }).fill('French drain and regrade')
    await page.getByLabel('Job type').selectOption({ label: 'Renovation' })
    await page.getByLabel('Source').selectOption({ label: 'Referral' })
    await page.getByRole('button', { name: 'Save details' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(lastPatch(patches)).toMatchObject({ title: 'French drain and regrade', job_type: 'Renovation', source: 'Referral' })
    await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible()
  })
})

// Finding lost-work-10: notes the server refused to save are kept on the
// device, come back and are tried again.
const TYPED = 'Saw cut joints at 10 ft, broom finish, no curing compound'

test.describe('typed words on the lead screen', () => {
  const WORDS = TYPED

  test('notes the server refused come back when the lead is opened again, and are tried again', async ({ context, page }) => {
    await signIn(context)
    const refused: string[] = []
    await page.route(/\/rest\/v1\/fh_leads\?/, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      refused.push(route.request().postData() ?? '')
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: '57014', message: 'canceling statement due to statement timeout', details: null, hint: null }) })
    })
    await open(page, '/leads')
    await page.getByText('Vintage Burkitt Station Drainage').first().click()
    const notes = page.getByLabel('Notes')
    await expect(notes).toBeVisible({ timeout: 30_000 })
    await notes.fill(WORDS)
    await page.getByRole('button', { name: 'Back' }).first().click()
    await expect.poll(() => refused.length).toBeGreaterThan(0)
    await page.getByText('Vintage Burkitt Station Drainage').first().click()
    await expect(page.getByLabel('Notes')).toHaveValue(WORDS)
    await expect(page.getByText('Unsaved changes restored')).toBeVisible()
    const tries = refused.length
    await expect.poll(() => refused.length, { timeout: 8000 }).toBeGreaterThan(tries)
  })
})

// Finding lost-work-12: lead details being edited are kept on the device.
test.describe('lead details being edited', () => {
  const WORDS = TYPED

  test('lead details being edited stay open with what was typed through a reload', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/leads/l-lead1')
    await page.getByRole('button', { name: 'Edit details' }).click()
    await page.getByRole('textbox', { name: 'What they need' }).fill(WORDS)
    await page.reload()
    await expect(page.getByRole('textbox', { name: 'What they need' })).toHaveValue(WORDS)
  })
})
