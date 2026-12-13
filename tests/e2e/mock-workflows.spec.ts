import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import { installMock, session } from '../../scripts/qa-mock.mjs'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'

async function installSession(context: BrowserContext) {
  await installMock(context)
  await context.addInitScript((savedSession) => {
    localStorage.setItem('sb-qa-mock-auth-token', JSON.stringify(savedSession))
    localStorage.setItem('fh:theme-mode', 'night')
    localStorage.setItem('fh-onboarding-seen', '1')
  }, session)
}

function failOnPageErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  return () => expect(errors, errors.join('\n')).toEqual([])
}

async function openRoute(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 20_000 })
}

async function capture(page: Page, testInfo: TestInfo, name: string, fullPage = false) {
  if (process.env.QA_SCREENSHOTS !== '1') return
  await page.screenshot({
    path: testInfo.outputPath(`${name}.png`),
    fullPage
  })
}

test.beforeEach(async ({ context }) => {
  await installSession(context)
})

test('keeps the work lifecycle action ready', async ({ page }, testInfo) => {
  // Leads, quotes and jobs are separate records (SPEC D53 to D65): the
  // lifecycle runs lead, quote, job, invoice, and each screen keeps its
  // next action one tap away.
  const expectNoPageErrors = failOnPageErrors(page)

  await openRoute(page, '/jobs')
  // Both layouts use the shared Jobs inventory and destination name.
  await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
  await expect(page.getByText('Plumbing Bellevue', { exact: true })).toBeVisible()
  await capture(page, testInfo, 'work')

  await openRoute(page, '/leads')
  await expect(page.getByRole('heading', { level: 1, name: 'Leads' })).toBeVisible()
  await expect(page.getByText('Vintage Burkitt Station Drainage', { exact: true }).first()).toBeVisible()
  await openRoute(page, '/quotes')
  await expect(page.getByRole('heading', { level: 1, name: 'Quotes' })).toBeVisible()
  await expect(page.getByText('Parking lot repour', { exact: true }).first()).toBeVisible()

  await openRoute(page, '/leads/l-lead1')
  await expect(page.getByRole('link', { name: 'Schedule visit' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Quote this' })).toBeVisible()
  await capture(page, testInfo, 'lead')

  await openRoute(page, '/quotes/q-quote')
  await expect(page.getByRole('button', { name: 'Make this a job' })).toBeVisible()
  await capture(page, testInfo, 'quote')

  await openRoute(page, '/jobs/c-job1')
  const invoiceThis = page.getByRole('button', { name: 'Invoice this' }).first()
  await expect(invoiceThis).toBeVisible()
  await capture(page, testInfo, 'job')
  await invoiceThis.click()
  await expect(page).toHaveURL(/\/invoices\/new\?job=c-job1$/)
  await expect(page.getByRole('heading', { level: 1, name: 'New invoice' })).toBeVisible()
  await capture(page, testInfo, 'new-invoice')

  expectNoPageErrors()
})

test('keeps money, schedule, settings, and missing routes usable', async ({ page }, testInfo) => {
  const expectNoPageErrors = failOnPageErrors(page)
  // The default mock visit starts two hours after the mock loads, so after
  // 10 pm Central it falls on tomorrow, outside the start_at range the
  // phone's Day view asks for (the mock honors that range). Seed a visit
  // that starts as the test starts and pin the page clock to that instant,
  // so the page's today is the visit's day at any hour, even when the test
  // crosses midnight before it opens Schedule.
  const startsAt = Date.now()
  await page.clock.setFixedTime(new Date(startsAt))
  await installMock(page.context(), {
    tables: {
      fh_schedule: [{
        id: 's1', user_id: session.user.id, contact_id: 'c-job1', title: 'Pour slab, crew A',
        description: 'Bellevue site', start_at: new Date(startsAt).toISOString(),
        end_at: new Date(startsAt + 4 * 3_600_000).toISOString(),
        created_at: new Date(startsAt - 86_400_000).toISOString()
      }]
    }
  })

  await openRoute(page, '/')
  await expect(page.locator('body')).toContainText(/pipeline|owner queue|today/i)
  const pipelineButton = page.getByRole('button', { name: 'Open pipeline' })
  if (await pipelineButton.count()) {
    await expect(pipelineButton.locator('.v3-skeleton')).toHaveCount(0)
  }
  // Both layouts show Today (tests/e2e/today.spec.ts) and neither keeps the
  // old dashboard tiles; collected this week lives on Money.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/visits?( done)?\.|Clear day\.|No visits scheduled\.|Quiet day\./)
  await expect(page.getByText(/collected this week/i)).toHaveCount(0)
  await expect(page.getByText(/\+?0(?:\.0)?%\s*[·•]\s*7d/i)).toHaveCount(0)
  if (testInfo.project.name.startsWith('mobile')) {
    await expect(page.getByText('Jobs Behind', { exact: true })).toHaveCount(0)
  }
  await capture(page, testInfo, 'home', true)

  await openRoute(page, '/invoices')
  // Phone and desktop both show Money (tests/e2e/money.spec.ts): the invoice
  // is a row under Due soon, named for the customer, with the job and the
  // invoice.
  await expect(page.getByRole('heading', { level: 1, name: 'Money' })).toBeVisible()
  await expect(page.getByText('Driveway replacement, progress draw 1 · PCC-JOB2-02', { exact: true })).toBeVisible()
  await capture(page, testInfo, 'invoices')

  await openRoute(page, '/schedule')
  await expect(page.getByText(/pour slab/i).first()).toBeVisible()
  await capture(page, testInfo, 'schedule')

  await openRoute(page, '/settings')
  const settingsSave = page.getByRole('button', { name: /save changes/i })
  if (testInfo.project.name.startsWith('mobile')) {
    await expect(settingsSave).toHaveCount(0)
    const companyName = page.getByLabel('Company name')
    await companyName.fill(`${await companyName.inputValue()} LLC`)
  }
  await expect(settingsSave).toBeVisible()
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Preferences', exact: true }).click()
  const quoteReminderSetting = page.getByText('Set reminder when quote is sent', { exact: true })
  await expect(quoteReminderSetting).toBeVisible()
  await expect(page.getByLabel('Quote reminder delay')).toHaveValue('3')
  await capture(page, testInfo, 'settings')
  await quoteReminderSetting.scrollIntoViewIfNeeded()
  await capture(page, testInfo, 'settings-quote-follow-up')

  await openRoute(page, '/this-route-does-not-exist')
  await expect(page.getByText(/page not found/i)).toBeVisible()
  await capture(page, testInfo, 'not-found')

  expectNoPageErrors()
})

test('keeps the desktop schedule planning workflow complete', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('desktop'), 'Desktop schedule workflow')
  const expectNoPageErrors = failOnPageErrors(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  // The default mock visit starts two hours after the mock loads, so after
  // 10 pm Central it lands on tomorrow and the Day view is empty. Pin the
  // page clock to a Thursday morning and seed that day's visit, so the test
  // never depends on the time it runs.
  await page.clock.setFixedTime(new Date('2026-10-08T14:00:00.000Z'))
  await installMock(page.context(), {
    tables: {
      fh_schedule: [{
        id: 's1', user_id: session.user.id, contact_id: 'c-job1', title: 'Pour slab, crew A',
        description: 'Bellevue site', start_at: '2026-10-08T15:00:00.000Z', end_at: '2026-10-08T19:00:00.000Z',
        created_at: '2026-10-07T14:00:00.000Z'
      }]
    }
  })

  await openRoute(page, '/schedule')
  await expect(page.locator('.fh-build-weekplan')).toBeVisible()
  await expect(page.locator('.fh-build-weekplan__day')).toHaveCount(7)
  await capture(page, testInfo, 'desktop-schedule-week', true)

  await page.getByRole('button', { name: 'Day', exact: true }).click()
  await expect(page.locator('.fhsch-board[data-view="day"]')).toBeVisible()
  const event = page.locator('.fhsch-event').first()
  await expect(event).toContainText('Pour slab')
  await capture(page, testInfo, 'desktop-schedule-day', true)
  await event.click()
  await expect(page.getByRole('heading', { name: 'Edit visit' })).toBeVisible()
  await capture(page, testInfo, 'desktop-schedule-edit', true)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.fhsch-board[data-view="day"]')).toBeVisible()

  await page.getByRole('button', { name: 'Month', exact: true }).click()
  await expect(page.locator('.fhsch-month')).toBeVisible()
  await capture(page, testInfo, 'desktop-schedule-month', true)
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  await expect(page.locator('.fh-build-weekplan')).toBeVisible()

  await page.getByRole('button', { name: 'New visit', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Add visit' })).toBeVisible()
  await capture(page, testInfo, 'desktop-schedule-new', true)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.fh-build-weekplan')).toBeVisible()

  expectNoPageErrors()
})

test('uses the full desktop workspace without changing the mobile screens', async ({ page }, testInfo) => {
  const expectNoPageErrors = failOnPageErrors(page)
  const desktop = testInfo.project.name.startsWith('desktop')

  if (!desktop) {
    const mobileRoutes = [
      { path: '/activity', name: 'activity', desktopScreen: 'SnowActivityBuild' },
      { path: '/import', name: 'import', desktopScreen: 'Importer' },
      { path: '/partners', name: 'partners', desktopScreen: 'SnowPartnersBuild' },
    ]

    for (const route of mobileRoutes) {
      await openRoute(page, route.path)
      await expect(page.locator('.fh-app')).toHaveAttribute('data-layout', 'responsive')
      await expect(page.locator(`[data-build-screen="${route.desktopScreen}"]`)).toHaveCount(0)
      const dimensions = await page.evaluate(() => {
        const inner = document.querySelector('.fh-app__main-inner')
        return {
          contentWidth: inner?.getBoundingClientRect().width || 0,
          viewportWidth: window.innerWidth,
        }
      })
      expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.viewportWidth)
      await nothingRunsOffTheSide(page, route.path)
      await page.waitForTimeout(500)
      await capture(page, testInfo, `mobile-${route.name}`, true)
    }

    expectNoPageErrors()
    return
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  const desktopRoutes = [
    { path: '/activity', name: 'activity', ready: '[data-build-screen="SnowActivityBuild"]', minWidth: 1000 },
    { path: '/import', name: 'import', ready: '[data-build-screen="Importer"]', minWidth: 1000 },
    { path: '/partners', name: 'partners', ready: '[data-build-screen="SnowPartnersBuild"]', minWidth: 1000 },
    { path: '/invoices/inv1', name: 'invoice-detail', ready: '.fhinv', minWidth: 900 },
    { path: '/subs/qa-missing', name: 'sub-detail', ready: '[data-build-screen="SubDetailState"]', minWidth: 1000 },
    { path: '/sub-portal', name: 'sub-portal', ready: '[data-build-screen="SubPortal"]', minWidth: 1000 },
  ]

  for (const route of desktopRoutes) {
    await openRoute(page, route.path)
    await expect(page.locator('.fh-app')).toHaveAttribute('data-layout', 'responsive')
    await expect(page.locator(route.ready)).toBeVisible()
    const contentWidth = await page.evaluate((selector) => document.querySelector(selector)?.getBoundingClientRect().width || 0, route.ready)
    expect(contentWidth).toBeGreaterThan(route.minWidth)
    await nothingRunsOffTheSide(page, route.path)

    if (route.name === 'invoice-detail') {
      // The invoice shell also renders during loading; measure its actions
      // only after the record has resolved and the complete workspace mounts.
      await expect(page.locator('.fhinv-actions')).toBeVisible()
      const alignment = await page.evaluate(() => {
        const screen = document.querySelector('.fhinv')?.getBoundingClientRect()
        const actionbar = document.querySelector('.fhinv-actions')?.getBoundingClientRect()
        return {
          centerDelta: screen && actionbar
            ? Math.abs((screen.left + screen.width / 2) - (actionbar.left + actionbar.width / 2))
            : Number.POSITIVE_INFINITY,
          contained: Boolean(screen && actionbar && actionbar.left >= screen.left && actionbar.right <= screen.right),
        }
      })
      expect(alignment.centerDelta).toBeLessThanOrEqual(1)
      expect(alignment.contained).toBe(true)
    }

    if (route.name === 'activity' || route.name === 'partners') {
      // The activity table renders one header row per day group, so scope
      // to the first match; strict mode otherwise fails on fixtures with
      // more than one day of events.
      const tableHeader = page.locator(route.name === 'activity'
        ? '.fh-activity-table__head'
        : '.fh-partners-table__head').first()
      const tableWidth = await tableHeader.evaluate((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }))
      expect(tableWidth.scrollWidth).toBeLessThanOrEqual(tableWidth.clientWidth + 1)
    }

    await capture(page, testInfo, `desktop-${route.name}`, true)
  }

  const headerOverflow = await page.locator('.fh-glass-header').evaluate(element => element.scrollWidth - element.clientWidth)
  expect(headerOverflow).toBeLessThanOrEqual(1)
  // From 1280 px More names the open screen beside it (nav-copy-14,
  // 37b0615), here the last one visited, the Sub portal.
  await expect(page.locator('.fh-glass-nav').getByRole('link', { name: 'More Sub portal', exact: true })).toBeVisible()

  await page.setViewportSize({ width: 1024, height: 900 })
  const compactDesktopRoutes = [
    { path: '/activity', ready: '[data-build-screen="SnowActivityBuild"]', table: '.fh-activity-table__head' },
    { path: '/partners', ready: '[data-build-screen="SnowPartnersBuild"]', table: '.fh-partners-table__head' },
    { path: '/invoices/inv1', ready: '.fhinv', table: null },
  ]

  for (const route of compactDesktopRoutes) {
    await openRoute(page, route.path)
    await expect(page.locator(route.ready)).toBeVisible()
    const geometry = await page.evaluate(({ table }) => {
      const tableElement = table ? document.querySelector(table) : null
      const screen = document.querySelector('.fhinv')?.getBoundingClientRect()
      const actionbar = document.querySelector('.fhinv-actions')?.getBoundingClientRect()
      return {
        tableOverflow: tableElement ? tableElement.scrollWidth - tableElement.clientWidth : 0,
        invoiceCenterDelta: screen && actionbar
          ? Math.abs((screen.left + screen.width / 2) - (actionbar.left + actionbar.width / 2))
          : 0,
        invoiceContained: screen && actionbar
          ? actionbar.left >= screen.left && actionbar.right <= screen.right
          : true,
      }
    }, route)
    await nothingRunsOffTheSide(page, `${route.path} at 1024 px`)
    expect(geometry.tableOverflow).toBeLessThanOrEqual(1)
    expect(geometry.invoiceCenterDelta).toBeLessThanOrEqual(1)
    expect(geometry.invoiceContained).toBe(true)
  }

  expectNoPageErrors()
})

test('keeps estimating and dispatch desktop-native while preserving their mobile forms', async ({ page }, testInfo) => {
  const expectNoPageErrors = failOnPageErrors(page)
  const desktop = testInfo.project.name.startsWith('desktop')

  if (!desktop) {
    for (const route of [
      { path: '/bid', ready: '.fh-bid-workspace__scope' },
      { path: '/compose', ready: '.fh-compose-workspace__input' },
    ]) {
      const path = route.path
      await openRoute(page, path)
      await expect(page.locator(route.ready)).toBeVisible()
      await expect(page.locator('[data-build-screen]')).toHaveCount(0)
      const geometry = await page.evaluate(() => ({
        viewportWidth: window.innerWidth,
        rootWidth: document.querySelector('.fh-app__main-inner')?.firstElementChild?.getBoundingClientRect().width || 0,
      }))
      expect(geometry.rootWidth).toBeLessThanOrEqual(geometry.viewportWidth)
      await nothingRunsOffTheSide(page, path)
      await page.waitForTimeout(500)
      await capture(page, testInfo, `mobile-${path.slice(1)}`, true)
    }
    expectNoPageErrors()
    return
  }

  await page.setViewportSize({ width: 1440, height: 900 })

  await openRoute(page, '/bid')
  await expect(page.locator('.fh-bid-workspace')).toBeVisible()
  const bidWide = await page.evaluate(() => {
    const root = document.querySelector('.fh-bid-workspace')?.getBoundingClientRect()
    const scope = document.querySelector('.fh-bid-workspace__scope')?.getBoundingClientRect()
    const result = document.querySelector('.fh-bid-workspace__result')?.getBoundingClientRect()
    return {
      rootWidth: root?.width || 0,
      sideBySide: Boolean(scope && result && result.left >= scope.right),
    }
  })
  expect(bidWide.rootWidth).toBeGreaterThan(1000)
  expect(bidWide.sideBySide).toBe(true)
  await nothingRunsOffTheSide(page, '/bid at 1440 px')
  await capture(page, testInfo, 'desktop-bid-workspace', true)

  await openRoute(page, '/compose')
  await expect(page.locator('[data-build-screen="Compose"]')).toBeVisible()
  const composeWide = await page.evaluate(() => {
    const input = document.querySelector('.fh-compose-workspace__input')?.getBoundingClientRect()
    const output = document.querySelector('.fh-compose-workspace__output')?.getBoundingClientRect()
    return {
      inputTop: input?.top || Number.POSITIVE_INFINITY,
      sideBySide: Boolean(input && output && output.left >= input.right),
    }
  })
  expect(composeWide.inputTop).toBeLessThan(260)
  expect(composeWide.sideBySide).toBe(true)
  await nothingRunsOffTheSide(page, '/compose at 1440 px')
  await capture(page, testInfo, 'desktop-compose-workspace', true)

  await page.setViewportSize({ width: 1024, height: 900 })
  await openRoute(page, '/bid')
  await expect(page.locator('.fh-bid-workspace__scope')).toBeVisible()
  await expect(page.locator('.fh-bid-workspace__result')).toBeVisible()
  const bidCompact = await page.evaluate(() => {
    const scope = document.querySelector('.fh-bid-workspace__scope')?.getBoundingClientRect()
    const result = document.querySelector('.fh-bid-workspace__result')?.getBoundingClientRect()
    return {
      stacked: Boolean(scope && result && result.top >= scope.bottom),
    }
  })
  expect(bidCompact.stacked).toBe(true)
  await nothingRunsOffTheSide(page, '/bid at 1024 px')

  expectNoPageErrors()
})

test('keeps customer quote change requests in the workflow', async ({ page }, testInfo) => {
  const expectNoPageErrors = failOnPageErrors(page)
  let submitted: any = null

  await page.route((url) => url.pathname === '/api/public-link' && url.searchParams.get('token') === 'qa-proposal', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify({
        ok: true,
        kind: 'proposal',
        contact: {
          id: 'public-quote-1',
          name: 'Taylor Reed',
          email: 'taylor@example.com',
          address: '14 Market Street',
          job_title: 'Kitchen renovation',
          stage: 'quote',
          proposal_status: submitted ? 'changes_requested' : 'sent',
          quote_change_request_note: submitted?.request_text || null,
          quote_change_requested_at: submitted ? '2026-07-30T12:00:00.000Z' : null,
          amount: 18400,
          created_at: '2026-07-20T12:00:00.000Z',
          quote_sent_at: '2026-07-29T12:00:00.000Z',
        },
        company: {
          name: 'Parker Construction Company',
          email: 'office@parker.co',
          estimate_template: 'classic',
        },
        items: [{
          id: 'item-1',
          section: 'Cabinetry',
          description: 'Cabinet allowance',
          qty: 1,
          rate: 18400,
          amount: 18400,
          is_optional: false,
          is_excluded: false,
        }],
        payments: [],
        changeOrders: [],
        insurance: null,
        invoices: [],
        photos: [],
      }),
    })
  })
  await page.route('**/api/public-link-request-changes', async (route) => {
    submitted = route.request().postDataJSON()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        requested_by: submitted.requester_name,
        requested_at: '2026-07-30T12:00:00.000Z',
      }),
    })
  })

  await openRoute(page, '/p/qa-proposal')
  await page.getByRole('button', { name: 'Request changes' }).click()
  await page.getByLabel('Changes needed').fill('Please separate the cabinet allowance.')
  await page.getByRole('button', { name: 'Send request' }).click()

  await expect(page.getByRole('heading', { name: 'Your feedback is with the contractor.' })).toBeVisible()
  await capture(page, testInfo, 'quote-change-request-confirmation', true)
  expect(submitted).toEqual({
    token: 'qa-proposal',
    requester_name: 'Taylor Reed',
    request_text: 'Please separate the cabinet allowance.',
  })
  // The page reads the link again once the request is sent, so the letter
  // says Changes requested at once (UI and UX audit, first-impression-25).
  // Wait for that read before watching for the one the reload makes.
  // The chip in the letterhead: the approval card, which now sits inside
  // the letter after the totals (first-impression-3), says it too.
  await expect(page.locator('article header').getByText('Changes requested', { exact: true })).toBeVisible()
  const refreshedLink = page.waitForResponse((response) => (
    response.url().includes('/api/public-link?token=qa-proposal')
  ))
  await page.reload({ waitUntil: 'domcontentloaded' })
  const refreshedPayload = await (await refreshedLink).json()
  expect(refreshedPayload.contact).toMatchObject({
    proposal_status: 'changes_requested',
    quote_change_request_note: 'Please separate the cabinet allowance.',
  })
  await expect(page.getByText('Please separate the cabinet allowance.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Request changes' })).toHaveCount(0)
  await capture(page, testInfo, 'quote-change-requested-customer', true)

  // The quote is its own screen on every device (Phase 9, D53, D57,
  // tests/e2e/quote.spec.ts): the request sits in a panel at the top and
  // Send the revision waits under the total (flows-sales-3).
  await openRoute(page, '/quotes/q-change')
  await expect(page.locator('.fhqt-page')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('region', { name: 'Customer requested changes' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send the revision' })).toBeVisible()
  await expect(page.getByText('Please separate the cabinet allowance.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /approve quote/i })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /approve quote/i })).toHaveCount(0)
  await capture(page, testInfo, 'quote-change-requested-operator', true)

  expectNoPageErrors()
})

// Drop a file on the import zone the way a browser does.
async function dropFile(page: Page, name: string, type: string, text: string) {
  const zone = page.locator('label:has(input[type="file"])')
  const transfer = await page.evaluateHandle(([n, t, body]) => {
    const dt = new DataTransfer()
    dt.items.add(new File([body], n, { type: t }))
    return dt
  }, [name, type, text])
  await zone.dispatchEvent('dragover', { dataTransfer: transfer })
  await zone.dispatchEvent('drop', { dataTransfer: transfer })
}

test('imports a dropped CSV and explains files it cannot use', async ({ page }) => {
  // D04, D11: drag and drop works, first and last names are joined,
  // nameless rows are counted, and a file that is not a CSV is refused.
  const expectNoPageErrors = failOnPageErrors(page)
  await openRoute(page, '/import')
  const upload = page.locator('.fh-importer-build__upload, .v3-section').first()
  await expect(upload).toBeVisible()

  await dropFile(page, 'logo.png', 'image/png', '\u0089PNG\r\n\u001a\nbinary')
  await expect(page.getByRole('alert')).toContainText('logo.png is not a CSV file')

  await dropFile(page, 'contacts.csv', 'text/csv', 'First Name,Last Name,Phone Number,Deal Name\nJohn,Carter,,Fence\nJohn,Baker,,Deck\n , ,615-555-0999,Patio\n')
  await expect(page.getByText('3 rows loaded, 2 records ready')).toBeVisible()
  await expect(page.getByText('John Carter', { exact: true })).toBeVisible()
  await expect(page.getByText('John Baker', { exact: true })).toBeVisible()
  await expect(page.getByText(/1 row has no name and will be skipped/)).toBeVisible()
  // Each row is a customer; the Deal Name also makes it a lead (first-impression-9).
  await expect(page.getByRole('button', { name: 'Import 2 customers' })).toBeVisible()

  await dropFile(page, 'empty.csv', 'text/csv', 'Name,Phone,Email\n')
  await expect(page.getByRole('alert')).toContainText('column names but no rows')

  expectNoPageErrors()
})

// D24: "This week" on Timesheets starts on Sunday like Schedule and Money,
// and its top bar shows the pinned location's weather, not a fixed line.
// Since the December 2026 audit (flows-ops-m1) the screen reads every
// pending punch once and cuts the week from that, so the Sunday start is
// checked on what the week shows, not on a date sent to the server.
test('Timesheets this week starts on Sunday and the top bar has no fixed weather text', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('desktop'), 'Desktop top bar')
  // Monday 16 November 2026, 10 am in Chicago.
  await page.clock.setFixedTime(new Date('2026-11-16T16:00:00Z'))
  const bodies: Record<string, unknown>[] = []
  // Sunday 15 November at local midnight in Chicago is 06:00 UTC: one
  // shift starts half an hour before it and one half an hour after.
  const shift = (id: string, inAt: string, outAt: string) => ({
    id, user_id: 'u-crew', user_name: 'Sam Crew', user_email: null, contact_id: null, contact_name: null,
    punch_in_at: inAt, punch_out_at: outAt, minutes: 480, hourly_rate: 30, cost: 240, break_minutes: 0,
    notes: null, flagged: false, flag_reason: null
  })
  const punches = [
    shift('p-sat', '2026-11-15T05:30:00.000Z', '2026-11-15T13:30:00.000Z'),
    shift('p-sun', '2026-11-15T06:30:00.000Z', '2026-11-15T14:30:00.000Z')
  ]
  await context.route('**/api/org-timesheets-list', (route) => {
    bodies.push(route.request().postDataJSON())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', punches }) })
  })
  await page.goto('/timesheets?window=week', { waitUntil: 'domcontentloaded' })
  await expect.poll(() => bodies.length).toBeGreaterThan(0)
  const rows = page.locator('.fh-build-table__row.is-timesheet')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Sun, Nov 15')
  await expect(rows).toContainText('12:30 am')
  await expect(page.locator('[data-build-screen="Timesheets"]')).toBeVisible()
  await expect(page.getByText('Weather not set', { exact: true })).toHaveCount(0)
})
