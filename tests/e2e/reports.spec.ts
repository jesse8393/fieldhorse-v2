// Reports (/analytics) in Phase 9, Task 15: the funnel and the pipeline
// counts read leads from fh_leads and quotes from fh_quotes (D55), and a
// quote counts as won once it has been made into a job (fh_quotes.job_id,
// D54). The money numbers still read the jobs.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { USER } from '../../scripts/qa-mock.mjs'
import { NOW as FORMATS_NOW, TABLES as FORMATS_TABLES } from './helpers/formatsSeed.ts'

const NOW = Date.now()
const DAY = 86400000
const iso = (ms: number) => new Date(ms).toISOString()
const CLIENT = { id: 'cl-1', name: 'Jeff Roy' }

function lead(partial: Record<string, unknown>) {
  return {
    user_id: USER.id, client_id: 'cl-1', title: 'Driveway', status: 'open', job_type: null, notes: null,
    follow_up_on: null, last_contact: null, quote_id: null, created_at: iso(NOW - 20 * DAY), updated_at: iso(NOW - 20 * DAY),
    fh_clients: CLIENT, ...partial
  }
}
function quote(partial: Record<string, unknown>) {
  return {
    user_id: USER.id, client_id: 'cl-1', title: 'Patio', status: 'sent', amount: 5000, job_id: null, lead_id: null,
    sent_at: iso(NOW - 15 * DAY), created_at: iso(NOW - 20 * DAY), updated_at: iso(NOW - 15 * DAY),
    scope_text: null, terms_text: null, exclusions_text: null, job_type: null, expires_at: null,
    change_request_note: null, change_requested_at: null, approved_version_id: null, fh_clients: CLIENT, ...partial
  }
}

// Three leads made this quarter, one of them lost; four quotes, one made
// into the job c-job1 ten days ago, one lost, two still out.
const LEADS = [
  lead({ id: 'l-a' }),
  lead({ id: 'l-b', status: 'quoted' }),
  lead({ id: 'l-c', status: 'lost', updated_at: iso(NOW - 5 * DAY) })
]
const QUOTES = [
  quote({ id: 'q-a', status: 'approved', job_id: 'c-job1', updated_at: iso(NOW - 10 * DAY) }),
  quote({ id: 'q-b', status: 'lost', updated_at: iso(NOW - 8 * DAY) }),
  quote({ id: 'q-c', status: 'sent' }),
  quote({ id: 'q-d', status: 'viewed' })
]

async function open(page: Page) {
  await page.goto('/analytics', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible({ timeout: 30_000 })
}

// A brand new company has nothing to report. Both layouts say what fills
// the page and offer the first step, instead of a dashboard of $0 with a
// largest and a smallest stage that are the same empty stage.
test('Reports on a company with no work yet offers the first lead', async ({ context, page }) => {
  await signIn(context, { tables: {
    fh_contacts: [], fh_leads: [], fh_quotes: [], fh_invoices: [], fh_payments: [],
    fh_stage_transitions: [], fh_change_orders: [], fh_clients: []
  } })
  await open(page)
  const main = page.locator('#fh-main')
  await expect(main.getByText('Reports fill in as you add leads, quotes and jobs.', { exact: true })).toBeVisible()
  await main.getByRole('link', { name: 'New lead', exact: true }).click()
  await expect(page).toHaveURL(/\/leads\/new$/)
  await page.goBack()
  await expect(main.getByText('Reports fill in as you add leads, quotes and jobs.', { exact: true })).toBeVisible()
  await expect(main.getByText('Smallest stage')).toHaveCount(0)
  await expect(main).not.toContainText('$0')
})

test.describe('Reports read the four records', () => {
  test('the funnel counts leads, quotes, a quote that became a job and the lost ones', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: { fh_leads: LEADS, fh_quotes: QUOTES } })
    await open(page)
    const phone = !testInfo.project.name.startsWith('desktop')
    await expect(page.getByText('No lost deals logged yet', { exact: true })).toHaveCount(0)
    await expect(page.getByText('1 won · 2 lost · last 90 days', { exact: true })).toBeVisible()

    if (phone) {
      await expect(page.getByText('Business overview', { exact: true })).toBeVisible({ timeout: 30_000 })
      // Active leads counts the open ones (the phone has no Quotes out tile).
      await expect(page.getByText('Active leads', { exact: true }).locator('..')).toContainText('1')
      const funnel = page.locator('.v3-section').filter({ hasText: 'Funnel · last 90 days' })
      await expect(funnel).toBeVisible()
      await expect(funnel.getByText('No pipeline movement in the last 90 days yet.')).toHaveCount(0)
      await expect(funnel.locator('[data-funnel="New leads"]')).toContainText('3')
      await expect(funnel.locator('[data-funnel="Quoted"]')).toContainText('4')
      await expect(funnel.locator('[data-funnel="Won"]')).toContainText('1')
      await expect(funnel.locator('[data-funnel="Lost"]')).toContainText('2')
      await expect(funnel.getByText('33% win rate')).toBeVisible()
      return
    }

    const screen = page.locator('[data-build-screen="SnowAnalyticsBuild"]')
    await expect(screen).toBeVisible({ timeout: 30_000 })
    await expect(screen.locator('.fh-build-kpi-strip')).toContainText('Active leads')
    await expect(screen.locator('.fh-build-kpi-cell').filter({ hasText: 'Active leads' })).toContainText('1')
    await expect(screen.locator('.fh-build-kpi-cell').filter({ hasText: 'Quotes out' })).toContainText('2')
    await expect(screen.locator('.fh-build-rail-card').filter({ hasText: 'Active leads' }).locator('strong')).toHaveText('1')
  })

  test('profit discloses missing costs instead of including untracked jobs as pure profit', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: {
      fh_contacts: [
        { id: 'costed', user_id: USER.id, stage: 'job', name: 'Costed client', amount: 1000, cost: 200, updated_at: iso(NOW), created_at: iso(NOW) },
        { id: 'uncosted', user_id: USER.id, stage: 'job', name: 'Uncosted client', amount: 100000, cost: null, updated_at: iso(NOW), created_at: iso(NOW) }
      ],
      fh_stage_transitions: [], fh_invoices: [], fh_payments: []
    } })
    await open(page)
    await expect(page.getByText(/1 of 2 won jobs have cost data\. 1 excluded\./)).toBeVisible()
    if (testInfo.project.name.startsWith('desktop')) {
      await expect(page.getByRole('heading', { name: 'Tracked profit YTD', exact: true }).locator('..')).toContainText('$800')
      await expect(page.locator('.fh-build-kpi-cell').filter({ hasText: 'Issued invoices YTD' })).toContainText('$0')
    } else {
      await expect(page.getByText('Tracked profit YTD', { exact: true }).locator('..')).toContainText('$800')
      await expect(page.getByText('Issued invoices YTD', { exact: true }).locator('..')).toContainText('$0')
    }
  })

  test('completed month comparison names both source months beside a partial current month', async ({ context, page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('desktop'), 'The comparison appears in the desktop report')
    await page.clock.setFixedTime(new Date('2026-10-27T15:00:00Z'))
    await signIn(context, { tables: {
      fh_payments: [
        { id: 'aug', user_id: USER.id, contact_id: 'c-job1', amount: 63000, paid_on: '2026-08-15' },
        { id: 'sep', user_id: USER.id, contact_id: 'c-job1', amount: 16000, paid_on: '2026-09-15' },
        { id: 'oct', user_id: USER.id, contact_id: 'c-job1', amount: 15000, paid_on: '2026-10-15' }
      ]
    } })
    await open(page)
    const chart = page.locator('.fh-build-chart-card').filter({ hasText: 'Revenue received' })
    await expect(chart).toContainText('September 2026 versus August 2026')
    await expect(chart).toContainText('$47,000.00 less')
    await expect(chart).toContainText('Oct · so far')
    await expect(page.getByText('collection rate YTD', { exact: true })).toHaveCount(0)
  })

  // D20: amounts read in full dollars, a month with nothing received
  // draws no bar, and the client list says it covers the last 90 days.
  test('report amounts are not rounded to thousands, and empty months draw no bar', async ({ context, page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('desktop'), 'The desktop report')
    await page.clock.setFixedTime(new Date('2026-10-27T15:00:00Z'))
    await signIn(context, { tables: {
      fh_payments: [
        { id: 'aug', user_id: USER.id, contact_id: 'c-job1', amount: 4500, paid_on: '2026-08-15' },
        { id: 'oct', user_id: USER.id, contact_id: 'c-job1', amount: 1200, paid_on: '2026-10-15' }
      ]
    } })
    await open(page)
    const chart = page.locator('.fh-build-chart-card').filter({ hasText: 'Revenue received' })
    await expect(chart).toContainText('$4,500')
    await expect(chart).not.toContainText('$5K')
    const september = chart.locator('.fh-build-trend-col').filter({ hasText: /^Sep/ })
    await expect(september).toHaveCount(1)
    await expect(september.locator('.fh-build-trend-col__bar')).toHaveCount(0)
    await expect(page.locator('.fh-build-eyebrow', { hasText: 'Top customers' })).toContainText('last 90 days')
  })
})

// M-15: the margin measures each job against its contract with its
// approved change orders. A $10,000 job with a $5,000 approved change
// order and $12,000 of cost is a 20% margin, not a 20% loss.
test('the margin counts an approved change order', async ({ context, page }, testInfo) => {
  await signIn(context, { tables: {
    fh_contacts: [{ id: 'c-co', user_id: USER.id, stage: 'job', name: 'Whitcomb', amount: 10000, cost: 12000, updated_at: iso(NOW), created_at: iso(NOW) }],
    fh_change_orders: [
      { id: 'co-1', user_id: USER.id, contact_id: 'c-co', sequence_number: 1, title: 'Extra footing', amount: 5000, status: 'approved', created_at: iso(NOW) },
      { id: 'co-2', user_id: USER.id, contact_id: 'c-co', sequence_number: 2, title: 'Sealer', amount: 900, status: 'sent', created_at: iso(NOW) }
    ],
    fh_stage_transitions: [], fh_invoices: [], fh_payments: []
  } })
  await open(page)
  const value = testInfo.project.name.startsWith('desktop')
    ? page.getByRole('heading', { name: 'Tracked margin', exact: true }).locator('..').locator('strong')
    : page.locator('.fh-report-metric').filter({ hasText: 'Tracked margin' }).locator('.fh-report-metric__value')
  // formats-4: one decimal, the way Money prints Tracked margin.
  await expect(value).toHaveText('20.0%')
})

// D05: a payment on an invoice that bills a client directly (no job)
// counts under that client in Top clients, never under "Unknown".
test('top clients names the client of a payment on an invoice with no job', async ({ context, page }, testInfo) => {
  await signIn(context, { tables: {
    fh_contacts: [{ id: 'c-job', user_id: USER.id, client_id: 'cl-1', stage: 'job', name: 'Jeff Roy', amount: 5000, updated_at: iso(NOW), created_at: iso(NOW) }],
    fh_clients: [{ ...CLIENT, user_id: USER.id }, { id: 'cl-charlie', user_id: USER.id, name: 'Charlie Co' }],
    fh_invoices: [{ id: 'i9', user_id: USER.id, client_id: 'cl-charlie', contact_id: null, title: 'Consulting', amount: 300, status: 'paid', sequence_number: 1, issued_at: iso(NOW - 5 * DAY), created_at: iso(NOW - 5 * DAY), due_at: null }],
    fh_payments: [{ id: 'p9', user_id: USER.id, contact_id: null, invoice_id: 'i9', amount: 300, method: 'cash', paid_on: iso(NOW - 3 * DAY).slice(0, 10), created_at: iso(NOW - 3 * DAY) }],
    fh_stage_transitions: []
  } })
  await open(page)
  const list = testInfo.project.name.startsWith('desktop')
    ? page.locator('.fh-build-table').filter({ hasText: 'Top customers' })
    : page.getByText('Top customers · 90 days', { exact: true }).locator('..')
  await expect(list.getByText('Charlie Co', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(list.getByText('Unknown', { exact: true })).toHaveCount(0)
})

// OPS-07: Log miles showed and used $0.67, the 2024 rate. It now uses the
// rate for the date the drive happened, from the same table Reports reads.
test('log miles shows and computes the IRS rate for the drive date', async ({ context, page }) => {
  await page.clock.setFixedTime(new Date('2026-11-16T18:00:00Z'))
  await signIn(context)
  await page.goto('/miles/new')
  await expect(page.getByText(/on this date is \$0\.76 deducted/)).toBeVisible()
  await expect(page.getByText(/\$0\.67/)).toHaveCount(0)
  await page.getByLabel('Miles', { exact: true }).fill('100')
  await expect(page.getByText('Deduction $76.00', { exact: true })).toBeVisible()
  await page.getByLabel('Date', { exact: true }).fill('2026-03-02')
  await expect(page.getByText(/on this date is \$0\.725 deducted/)).toBeVisible()
  await expect(page.getByText('Deduction $72.50', { exact: true })).toBeVisible()
  // formats-7: a deduction over a thousand dollars keeps its comma.
  await page.getByLabel('Miles', { exact: true }).fill('2000')
  await expect(page.getByText('Deduction $1,450.00', { exact: true })).toBeVisible()
})

// formats-4: a client's payments in Top clients read to the cent, the
// figure the payment shows, never rounded to whole dollars.
test('top clients names a client\'s payments to the cent', async ({ context, page }, testInfo) => {
  await signIn(context, { tables: FORMATS_TABLES })
  await page.clock.setFixedTime(FORMATS_NOW)
  await open(page)
  const list = testInfo.project.name.startsWith('desktop')
    ? page.locator('.fh-build-table').filter({ hasText: 'Top customers' })
    : page.getByText('Top customers · 90 days', { exact: true }).locator('..')
  await expect(list.getByText('Harold Wickham', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(list.getByText('$1,000.50', { exact: true })).toBeVisible()
  await expect(list.getByText('$1,001', { exact: true })).toHaveCount(0)
})

// formats-4: with cents on every figure, seven figure stage and monthly
// totals still fit. The drawn text of each figure sits
// inside its own row or column, so no cents are clipped and no two month
// figures run into each other.
for (const width of [1024, 1280]) {
  test(`stage and month figures with cents fit at ${width} px`, async ({ context, page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('desktop'), 'The desktop report')
    await page.setViewportSize({ width, height: 900 })
    await page.clock.setFixedTime(new Date('2026-10-27T15:00:00Z'))
    const months = ['2026-05-15', '2026-06-15', '2026-07-15', '2026-08-15', '2026-09-15', '2026-10-15']
    await signIn(context, { tables: {
      fh_contacts: [{ id: 'c-big', user_id: USER.id, stage: 'job', name: 'Big client', amount: 1234567.89, cost: null, updated_at: iso(NOW), created_at: iso(NOW) }],
      fh_payments: months.map((paid_on, i) => ({ id: `p-${i}`, user_id: USER.id, contact_id: 'c-big', amount: 1234567.89 + i, paid_on })),
      fh_stage_transitions: [], fh_invoices: []
    } })
    await open(page)
    const bar = page.locator('.fh-build-stage-bar').filter({ hasText: '$1,234,567.89' })
    await expect(bar).toHaveCount(1, { timeout: 30_000 })
    const fits = await bar.evaluate((row) => {
      const value = row.querySelector('.fh-build-stage-bar__value') as HTMLElement
      const range = document.createRange()
      range.selectNodeContents(value)
      const text = range.getBoundingClientRect()
      const box = row.getBoundingClientRect()
      const card = (row.closest('.fh-build-chart-card') as HTMLElement).getBoundingClientRect()
      return text.left >= box.left - 0.5 && text.right <= Math.min(box.right, card.right) + 0.5
    })
    expect(fits, 'the stage value is drawn whole inside its row').toBe(true)
    const columns = page.locator('.fh-build-trend-col')
    await expect(columns).toHaveCount(6)
    const spill = await columns.evaluateAll((cols) => cols.map((col) => {
      const value = col.querySelector('.fh-build-trend-col__value') as HTMLElement
      const range = document.createRange()
      range.selectNodeContents(value)
      const text = range.getBoundingClientRect()
      const box = col.getBoundingClientRect()
      return text.left >= box.left - 0.5 && text.right <= box.right + 0.5 ? null : value.textContent
    }).filter(Boolean))
    expect(spill, 'each month figure stays inside its own column').toEqual([])
  })
}
