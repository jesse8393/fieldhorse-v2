// The Jobs screen on a phone (docs/design/2026-10-redesign/SPEC.md,
// section 9.3, decision D3): text tabs with counts, grouped hairline
// rows, Lost behind the filter sheet, and no money for field roles.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { seedDemoData } from '../../src/lib/demoSeed.ts'

async function openJobs(page: Page, path = '/work') {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
}

test.describe('jobs on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Jobs screen')

  test('jobs title and tabs', async ({ context, page }) => {
    await signIn(context)
    await openJobs(page)
    const tabs = page.getByRole('tablist', { name: 'Job stages' })
    for (const label of ['All', 'Leads', 'Quotes', 'Jobs', 'Done']) {
      await expect(tabs.getByRole('tab', { name: new RegExp(`^${label}\\b`) })).toBeVisible()
    }
    await expect(tabs.getByRole('tab', { name: /^All\b/ })).toHaveAttribute('aria-selected', 'true')
    // An owner sees amounts with cents, on rows and group totals.
    await expect(page.getByText('$45,900.00 in progress', { exact: true })).toBeVisible()
    await expect(page.getByText('$33,100.00', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New lead', exact: true })).toBeVisible()
    await expect(page.locator('.fh-deal-card')).toHaveCount(0)
    await expect(page.locator('.fh-fab')).toHaveCount(0)
  })

  test('job actions fit beside the title and search focuses the field', async ({ context, page }) => {
    await signIn(context)
    await openJobs(page)
    const title = page.getByRole('heading', { name: 'Jobs', level: 1 })
    const newJob = page.getByRole('link', { name: 'New job', exact: true })
    const newLead = page.getByRole('button', { name: 'New lead', exact: true })
    const search = page.getByRole('searchbox', { name: 'Search jobs' })
    const trigger = page.getByRole('button', { name: 'Search jobs' })
    await expect(newJob).toBeVisible()
    await expect(newLead).toBeVisible()
    await expect(search).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 })
      const [heading, job, lead, field, icon] = await Promise.all(
        [title, newJob, newLead, search, trigger].map((item) => item.evaluate((node) => node.getBoundingClientRect().toJSON()))
      )
      const filter = await page.getByRole('switch', { name: 'Show lost jobs' }).boundingBox()
      const sort = await page.getByRole('radiogroup', { name: 'Sort by' }).boundingBox()
      if (width >= 360) expect(filter!.y).toBeCloseTo(sort!.y, 0)
      else expect(filter!.x).toBeCloseTo(sort!.x, 0)
      expect(heading.right).toBeLessThanOrEqual(job.left)
      expect(job.right).toBeLessThanOrEqual(lead.left)
      expect(lead.right).toBeLessThanOrEqual(width)
      for (const action of [job, lead]) {
        expect(action.top).toBeLessThanOrEqual(heading.top)
        expect(action.bottom).toBeGreaterThanOrEqual(heading.bottom)
        expect(action.height).toBeGreaterThanOrEqual(44)
      }
      expect(icon.left).toBe(field.left)
      expect(icon.top).toBe(field.top)
      expect(icon.bottom).toBeLessThanOrEqual(field.bottom)
      await trigger.click()
      await expect(search).toBeFocused()
      await search.blur()
    }
  })

  test('lost behind the filter', async ({ context, page }) => {
    await signIn(context)
    await openJobs(page)
    await expect(page.getByText('Plumbing Bellevue', { exact: true })).toBeVisible()
    await expect(page.getByText('Old Mill HOA', { exact: true })).toHaveCount(0)

    // The filter is a chip under the title (D57): no sheet to open or close.
    const chips = page.getByRole('group', { name: 'Filter and sort' })
    const lost = chips.getByRole('switch', { name: 'Show lost jobs' })
    await expect(lost).toHaveAttribute('aria-checked', 'false')
    await lost.click()
    await expect(lost).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await expect(page.getByText('Old Mill HOA', { exact: true })).toBeVisible()
  })

  test('old stage links still land on the right view', async ({ context, page }) => {
    await signIn(context)
    await openJobs(page, '/work?stage=active')
    await expect(page.getByRole('tab', { name: /^Jobs\b/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('Plumbing Bellevue', { exact: true })).toBeVisible()
    await expect(page.getByText('Justin Bryan', { exact: true })).toHaveCount(0)

    await openJobs(page, '/work?stage=lost')
    await expect(page.getByText('Old Mill HOA', { exact: true })).toBeVisible()
  })

  test('crew sees no money', async ({ context, page }) => {
    await signIn(context, { role: 'crew' })
    await openJobs(page)
    const list = page.locator('.fhjl-list')
    await expect(list.getByText('Plumbing Bellevue', { exact: true })).toBeVisible()
    await expect(list.getByText('2 in progress', { exact: true })).toBeVisible()
    // Let the role settle (the screen hides money while it loads), then
    // read the list once: a retrying "not" would pass on that first frame.
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(500)
    expect(await list.innerText()).not.toMatch(/\$\d/)
    await expect(page.getByRole('tab', { name: /^Leads\b/ })).toHaveCount(0)
  })

  // PERF-05: jobs land before leads and quotes, which wait on the company.
  // The All list keeps its skeleton until all three are in, so rows never
  // move under a thumb when the sales records arrive above them.
  test('the All list waits for leads and quotes instead of jumping when they land', async ({ context, page }) => {
    await signIn(context)
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    await context.route(/\/rest\/v1\/fh_leads(\?|$)/, async route => {
      if (route.request().method() === 'GET') await held
      await route.fallback()
    })
    await openJobs(page, '/jobs')
    const tabs = page.getByRole('tablist', { name: 'Job stages' })
    // The jobs are in: their tab has its count.
    await expect(tabs.getByRole('tab', { name: /^Jobs\b/ }).locator('.fhjl-tab__count')).toBeVisible()
    await expect(page.getByText('Plumbing Bellevue', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Loading jobs', { exact: true })).toBeAttached()
    release()
    await expect(page.getByText('Plumbing Bellevue', { exact: true })).toBeVisible()
  })

  // PERF-10: a long list draws 40 rows and Load more adds the next 40.
  test('a long jobs list draws 40 rows and Load more brings the rest', async ({ context, page }) => {
    const client = { id: 'cl-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.com' }
    const jobs = Array.from({ length: 60 }, (_, i) => ({
      id: `c-long-${i}`, user_id: 'qa-user-1', client_id: 'cl-1', stage: 'job', name: `Customer ${i}`, job_title: `Driveway ${i}`,
      amount: 1000 + i, phone: null, email: null, address: null, notes: null, milestones: [], completed_at: null,
      created_at: '2026-09-01T12:00:00Z', updated_at: new Date(Date.UTC(2026, 9, 1, 12, i)).toISOString(), fh_clients: client
    }))
    await signIn(context, { tables: { fh_contacts: jobs } })
    await openJobs(page, '/jobs?stage=active')
    const rows = page.locator('.fhjl-rows > li')
    await expect(rows).toHaveCount(40)
    await expect(page.getByText('Showing 40 of 60 jobs.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Load more jobs', exact: true }).click()
    await expect(rows).toHaveCount(60)
    await expect(page.getByRole('button', { name: 'Load more jobs', exact: true })).toHaveCount(0)
  })

  test('rows open the job', async ({ context, page }) => {
    await signIn(context)
    await openJobs(page)
    await page.getByText('Plumbing Bellevue', { exact: true }).click()
    await expect(page).toHaveURL(/\/jobs\/c-job1$/)
  })

  test('back from a job, the list keeps its own look', async ({ context, page }) => {
    await signIn(context)
    await openJobs(page)
    const stages = page.getByRole('tablist', { name: 'Job stages' })
    const look = () => stages.evaluate((el) => {
      const s = getComputedStyle(el)
      return { border: s.borderBottomWidth, rule: s.boxShadow, padding: `${s.paddingLeft} ${s.paddingRight}` }
    })
    const first = await look()
    // The job page's styles stay on the page once it has drawn.
    await page.getByText('Plumbing Bellevue', { exact: true }).click()
    await expect(page.locator('.fhj-page')).toBeVisible({ timeout: 30_000 })
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
    expect(await look()).toEqual(first)
  })
})

test.describe('tap again to delete a job', () => {
  test('a fast double tap does not delete, and the warning shows before the first tap', async ({ context, page }) => {
    await signIn(context)
    const deletes: string[] = []
    await context.route('**/rest/v1/fh_contacts*', (route) => {
      if (route.request().method() === 'DELETE') { deletes.push(route.request().url()); return route.fulfill({ status: 200, json: [{ id: 'c-job1' }] }) }
      return route.fallback()
    })
    await page.goto('/jobs/c-job1/more')
    const button = page.getByRole('button', { name: 'Delete job', exact: true })
    await expect(button).toBeVisible()
    await expect(page.getByText(/This cannot be undone\./)).toBeVisible()
    await button.dblclick()
    await page.waitForTimeout(600)
    expect(deletes).toHaveLength(0)
    await expect(page.getByRole('button', { name: 'Tap again to delete', exact: true })).toBeVisible()
  })

  // Deleting a job takes its payments, invoices and change orders with it,
  // and the warning left the invoices and change orders out.
  test('a job with money on the books cannot be deleted, and says why', async ({ context, page }) => {
    await signIn(context, {
      tables: { fh_change_orders: [{ id: 'co-1', contact_id: 'c-job2', status: 'approved', amount: 500, title: 'Extra footing', sequence_number: 1, created_at: '2026-09-01T12:00:00Z' }] }
    })
    await page.goto('/jobs/c-job2/more')
    await expect(page.getByText("This job can’t be deleted. It has 1 payment, 2 invoices and 1 approved change order. Mark it complete to put it away and keep them.")).toBeVisible()
    await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0)
  })

  test('the warning names a draft invoice, and a payment added since the page opened stops the delete', async ({ context, page }) => {
    await signIn(context, {
      tables: { fh_payments: [], fh_invoices: [{ id: 'inv-d', contact_id: 'c-job1', client_id: 'cl-1', status: 'draft', amount: 100, sequence_number: 1, created_at: '2026-09-01T12:00:00Z' }] }
    })
    const deletes: string[] = []
    page.on('request', (r) => { if (r.method() === 'DELETE') deletes.push(r.url()) })
    await page.goto('/jobs/c-job1/more')
    await expect(page.getByText(/Deleting this job also deletes its 1 draft or void invoice\. Its visits, notes and time records stay/)).toBeVisible()
    await page.getByRole('button', { name: 'Delete job', exact: true }).click()
    await context.route('**/rest/v1/fh_payments*', (route) => route.request().method() === 'HEAD'
      ? route.fulfill({ status: 200, headers: { 'content-range': '0-0/1', 'access-control-expose-headers': 'content-range', 'access-control-allow-origin': '*' } })
      : route.fallback())
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: 'Tap again to delete', exact: true }).click()
    await expect(page.locator('[data-sonner-toaster]')).toContainText('has 1 payment')
    await expect(page.getByText(/This job can.t be deleted\. It has 1 payment\./)).toBeVisible()
    await expect(page).toHaveURL(/\/jobs\/c-job1\/more$/)
    expect(deletes).toEqual([])
  })

  test('nothing is deleted when the records cannot be checked', async ({ context, page }) => {
    await signIn(context)
    await context.route('**/rest/v1/fh_job_files*', (route) => route.fulfill({ status: 500, json: { message: 'boom' } }))
    const deletes: string[] = []
    page.on('request', (r) => { if (r.method() === 'DELETE') deletes.push(r.url()) })
    await page.goto('/jobs/c-job1/more')
    const button = page.getByRole('button', { name: 'Delete job', exact: true })
    await expect(button).toBeVisible({ timeout: 20_000 })
    await button.click()
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: 'Tap again to delete', exact: true }).click()
    await expect(page.locator('[data-sonner-toaster]')).toContainText("Couldn't delete this job")
    expect(deletes).toEqual([])
  })
})

// OPS-06 and D02: crew could open the job money screens by URL and saw the
// contract price, and the More screen offered them partner and edit rows.
test.describe('job screens a field role cannot open', () => {
  for (const path of ['/jobs/c-job1/payment', '/jobs/c-job1/complete', '/jobs/c-job1/partner', '/jobs/new']) {
    test(`crew opening ${path} lands on Crew home without the contract money`, async ({ context, page }) => {
      await signIn(context, { role: 'crew' })
      await page.goto(path)
      await expect(page).toHaveURL(/\/crew$/)
      await expect(page.getByText('$33,100')).toHaveCount(0)
    })
  }

  test('the More screen offers crew no partner invite and no job edit', async ({ context, page }) => {
    await signIn(context, { role: 'crew' })
    await page.goto('/jobs/c-job1/more')
    await expect(page.getByRole('list', { name: 'More actions' })).toBeVisible()
    await expect(page.getByText('Set follow up')).toBeVisible()
    // nav-copy-8: crew do not plan visits (the Schedule screen offers them
    // no New event), so the More screen does not offer one either.
    await expect(page.getByText('Schedule a visit')).toHaveCount(0)
    await expect(page.getByText('Invite a partner')).toHaveCount(0)
    await expect(page.getByText('Edit job details')).toHaveCount(0)
  })

  test('a manager opens a client from Money and its statement', async ({ context, page }) => {
    await signIn(context, { role: 'manager' })
    await page.goto('/clients/cl-1')
    await expect(page).toHaveURL(/\/clients\/cl-1$/)
    await page.goto('/clients/cl-1/statement')
    await expect(page).toHaveURL(/\/clients\/cl-1\/statement$/)
  })
})

// The amount sort: the Amount chip on a phone, the Amount column's heading
// on the wide table (craft-wide-2). Either way it is ?sort=amount.
function amountSort(page: Page, isMobile: boolean) {
  if (isMobile) {
    const radio = page.getByRole('group', { name: 'Filter and sort' }).getByRole('radio', { name: 'Amount' })
    return { press: () => radio.click(), on: () => expect(radio).toHaveAttribute('aria-checked', 'true') }
  }
  const heading = page.getByRole('table', { name: 'Jobs' }).getByRole('columnheader', { name: /Amount/ })
  return { press: () => heading.getByRole('button').click(), on: () => expect(heading).toHaveAttribute('aria-sort', 'descending') }
}

// D18: search, sort and the lost switch live in the address, so Back from
// a job and a reload bring the list back the way it was left.
test('the Jobs list keeps its search, sort and lost switch on reload and Back', async ({ context, page, isMobile }) => {
  await signIn(context)
  await openJobs(page)
  const lost = page.getByRole('switch', { name: 'Show lost jobs' })
  const amount = amountSort(page, isMobile)
  await lost.click()
  await amount.press()
  if (isMobile) await page.getByRole('button', { name: 'Search jobs' }).click()
  const box = page.locator('.fhjl-search input')
  await box.fill('o')
  await expect(page).toHaveURL(/[?&]q=o\b/)

  const check = async () => {
    await expect(lost).toHaveAttribute('aria-checked', 'true')
    await amount.on()
    await expect(page.locator('.fhjl-search input')).toHaveValue('o')
  }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
  await check()

  await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded' })
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
  await check()
})

// D18: each control writes only its own key, on the address as it is now.
// On a slow phone the list had not drawn the sort yet when the first
// letter of a search was typed, and the search wrote ?q= over the address
// the list last drew, so the sort (and the lost switch) went back off.
test('a sort and the lost switch tapped just before a search stay on', async ({ context, page, isMobile }) => {
  await signIn(context)
  await openJobs(page)
  const lost = page.getByRole('switch', { name: 'Show lost jobs' })
  const amount = amountSort(page, isMobile)
  if (isMobile) await page.getByRole('button', { name: 'Search jobs' }).click()
  const box = page.locator('.fhjl-search input')
  await expect(box).toBeVisible()
  // A slow phone: the list draws each change well after the tap.
  const cpu = await context.newCDPSession(page)
  await cpu.send('Emulation.setCPUThrottlingRate', { rate: 20 })
  await lost.click()
  await amount.press()
  await box.fill('o')
  await expect(page).toHaveURL(/[?&]q=o\b/)
  await cpu.send('Emulation.setCPUThrottlingRate', { rate: 1 })

  await expect(lost).toHaveAttribute('aria-checked', 'true')
  await amount.on()
  const address = new URL(page.url()).searchParams
  expect([address.get('lost'), address.get('sort'), address.get('q')]).toEqual(['1', 'amount', 'o'])
})

// An empty tab offers the create action that fills it, not only Show all,
// which on a new company opens another empty list. Show all stays beside
// it when other tabs have rows.
test.describe('an empty Jobs tab offers what fills it', () => {
  const EMPTY = { fh_contacts: [], fh_leads: [], fh_quotes: [], fh_invoices: [], fh_schedule: [] }
  for (const [stage, label, href] of [['leads', 'New lead', '/leads/new'], ['quotes', 'New quote', '/quotes/new'], ['jobs', 'New job', '/jobs/new'], ['done', 'New job', '/jobs/new']]) {
    test(`the ${stage} tab on a new company offers ${label}`, async ({ context, page }) => {
      await signIn(context, { tables: EMPTY })
      await openJobs(page, `/jobs?stage=${stage}`)
      const empty = page.locator('#fh-main .fhc-empty')
      await expect(empty.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', href)
      await expect(empty.getByRole('button', { name: 'Show all', exact: true })).toHaveCount(0)
    })
  }

  test('an empty tab keeps Show all when other tabs have rows', async ({ context, page }) => {
    await signIn(context, { tables: { fh_quotes: [] } })
    await openJobs(page, '/jobs?stage=quotes')
    const empty = page.locator('#fh-main .fhc-empty')
    await expect(empty.getByRole('link', { name: 'New quote', exact: true })).toBeVisible()
    await expect(empty.getByRole('button', { name: 'Show all', exact: true })).toBeVisible()
  })
})

// Start with sample data on onboarding. The mock keeps no inserts, so the
// test runs the real seed against a recorder and loads what it wrote into
// the mock tables. Each sample then shows where its screen reads it.
async function sampleTables() {
  const tables: Record<string, Record<string, unknown>[]> = {}
  let next = 0
  const stamp = new Date().toISOString()
  const from = (table: string) => {
    let rows: Record<string, unknown>[] = []
    const b: any = {
      insert: (input: Record<string, unknown>[]) => {
        rows = input.map((r) => ({ id: `${table}-${++next}`, created_at: stamp, updated_at: stamp, ...r }))
        ;(tables[table] ??= []).push(...rows)
        return b
      },
      select: () => b, eq: () => b, is: () => b,
      maybeSingle: () => { rows = [{ role: 'owner' }]; return b },
      then: (resolve: any) => resolve({ data: table === 'org_members' ? rows[0] : rows, error: null })
    }
    return b
  }
  await seedDemoData({ from }, 'qa-user-1', 'org-1')
  const client = (id: unknown) => tables.fh_clients.find((c) => c.id === id) ?? null
  for (const t of ['fh_leads', 'fh_quotes']) for (const r of tables[t] ?? []) r.fh_clients = client(r.client_id)
  return { fh_invoices: [], fh_payments: [], fh_contacts: [], fh_leads: [], fh_quotes: [], ...tables }
}

test.describe('sample data from onboarding', () => {
  test('Leads, Quotes and Jobs each show the samples', async ({ context, page, isMobile }) => {
    const tables = await sampleTables()
    await signIn(context, { tables })
    await page.goto('/leads', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#fh-main')).toContainText('Front yard redesign')
    await page.goto('/quotes', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#fh-main')).toContainText('Primary bath refresh')
    await openJobs(page, '/jobs')
    for (const title of ['Kitchen remodel, full gut', 'Office tenant build out', 'Driveway pour + apron', 'Detached 2-car garage']) {
      await expect(page.locator('#fh-main').getByText(title).first()).toBeVisible()
    }
    if (isMobile) {
      // All counts the four jobs, the lead and the quote.
      await expect(page.getByRole('tablist', { name: 'Job stages' }).getByRole('tab', { name: /^All\b/ })).toContainText('6')
    }
  })
})
