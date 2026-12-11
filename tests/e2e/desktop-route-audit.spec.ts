import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import { installMock, session } from '../../scripts/qa-mock.mjs'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'

const routes = [
  { name: 'home', path: '/', ready: '[data-build-screen="SnowHomeBuild"]' },
  { name: 'work', path: '/work', ready: '.fhjl--wide' },
  // Leads and quotes live in fh_leads and fh_quotes. Until Tasks 9 and 10
  // build their screens, the route shows the record's title.
  { name: 'lead-detail', path: '/leads/l-lead1', ready: 'h1.fhl-title:has-text("Jeff Roy")' },
  { name: 'quote-detail', path: '/quotes/q-quote', ready: 'h1:has-text("Parking lot repour")' },
  { name: 'job-detail', path: '/jobs/c-job1', ready: '[data-build-screen="SnowJobDetailBuild"]' },
  { name: 'clients', path: '/clients', ready: '[data-build-screen="SnowClientsBuild"]' },
  { name: 'client-detail', path: '/clients/cl-1', ready: '[data-build-screen="SnowClientDetailBuild"]' },
  { name: 'notes', path: '/notes', ready: '[data-build-screen="SnowNotesBuild"]' },
  { name: 'schedule', path: '/schedule', ready: '[data-build-screen="SnowScheduleBuild"]' },
  { name: 'activity', path: '/activity', ready: '[data-build-screen="SnowActivityBuild"]' },
  { name: 'bid', path: '/bid', ready: '[data-build-screen="Bid"]' },
  { name: 'compose', path: '/compose', ready: '[data-build-screen="Compose"]' },
  { name: 'analytics', path: '/analytics', ready: '[data-build-screen="SnowAnalyticsBuild"]' },
  { name: 'import', path: '/import', ready: '[data-build-screen="Importer"]' },
  { name: 'settings', path: '/settings', ready: '[data-build-screen="SnowSettingsBuild"]' },
  { name: 'forecast', path: '/pour-window', ready: '[data-build-screen="SnowForecastBuild"]' },
  { name: 'subs', path: '/subs', ready: '[data-build-screen="SnowSubsBuild"]' },
  { name: 'sub-detail', path: '/subs/qa-missing', ready: '[data-build-screen="SubDetailState"]' },
  { name: 'partners', path: '/partners', ready: '[data-build-screen="SnowPartnersBuild"]' },
  { name: 'team', path: '/team', ready: '[data-build-screen="Team"]' },
  { name: 'crew', path: '/crew', ready: '[data-build-screen="Crew"]' },
  { name: 'timesheets', path: '/timesheets', ready: '[data-build-screen="Timesheets"]' },
  { name: 'tasks', path: '/tasks', ready: '[data-build-screen="Tasks"]' },
  { name: 'sub-portal', path: '/sub-portal', ready: '[data-build-screen="SubPortal"]' },
  { name: 'invoices', path: '/invoices', ready: '[data-build-screen="SnowInvoicesBuild"]' },
  { name: 'invoice-detail', path: '/invoices/inv1', ready: '.fhinv-hero' },
] as const

async function installSession(context: BrowserContext) {
  await installMock(context)
  await context.addInitScript((savedSession) => {
    localStorage.setItem('sb-qa-mock-auth-token', JSON.stringify(savedSession))
    localStorage.setItem('fh:theme-mode', 'night')
    localStorage.setItem('fh-onboarding-seen', '1')
  }, session)
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  if (process.env.QA_SCREENSHOTS !== '1') return
  await page.screenshot({
    path: testInfo.outputPath(`wide-${name}.png`),
    fullPage: true,
  })
}

test.beforeEach(async ({ context }) => {
  await installSession(context)
})

test('audits every authenticated workspace at the reported desktop size', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  test.skip(!testInfo.project.name.startsWith('desktop'), 'Wide desktop audit')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 2048, height: 1192 })

  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  const measurements: Array<Record<string, string | number | boolean>> = []

  for (const route of routes) {
    await page.goto(route.path, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    await expect(page.locator('.fh-app__main-inner')).toBeVisible()
    await expect(page.locator(route.ready).first()).toBeVisible()
    await expect(page.locator('.fh-build-rail-card > strong').filter({ hasText: /^:$/ })).toHaveCount(0)

    if (route.name === 'schedule') {
      await expect(page.locator('.fh-build-weekplan')).toBeVisible()
      await expect(page.locator('.fh-build-weekplan__day')).toHaveCount(7)
    }

    if (route.name === 'analytics') {
      await expect(page.locator('.fh-build-trend-col__label')).toHaveCount(6)
      const labels = await page.locator('.fh-build-trend-col__label').allTextContents()
      expect(labels.every((label) => label.trim().length > 0), 'Analytics trend has unlabeled periods').toBe(true)
    }

    if (route.name === 'clients') {
      await expect(page.getByText('flat', { exact: true })).toHaveCount(0)
    }

    if (route.name === 'subs') {
      await expect(page.getByText('Schedule integration coming', { exact: true })).toHaveCount(0)
      await expect(page.getByText('Team roles not yet configured', { exact: true })).toHaveCount(0)
    }

    if (route.name === 'invoices') {
      // Money: the Action column's button keeps its label on one line.
      const actionButton = page.locator('.fhmd-table .fhc-btn').first()
      await expect(actionButton).toBeVisible()
      // The button's hit area runs past its box, so measure the label's lines.
      const wraps = await actionButton.evaluate((button) => {
        const text = button.querySelector('.fhc-btn__text') ?? button
        return text.getBoundingClientRect().height > parseFloat(getComputedStyle(text).lineHeight) * 1.5
      })
      expect(wraps, 'Invoice row action wraps onto multiple lines').toBe(false)
    }

    const geometry = await page.evaluate(() => {
      const inner = document.querySelector<HTMLElement>('.fh-app__main-inner')
      const root = inner?.firstElementChild as HTMLElement | null
      const sidebar = document.querySelector<HTMLElement>('.fh-desktop-sidebar')
      const innerRect = inner?.getBoundingClientRect()
      const rootRect = root?.getBoundingClientRect()
      const sidebarRect = sidebar?.getBoundingClientRect()
      return {
        rootClass: root?.className || '',
        buildScreen: root?.dataset.buildScreen || '',
        rootWidth: Math.round(rootRect?.width || 0),
        innerWidth: Math.round(innerRect?.width || 0),
        availableWidth: Math.round(window.innerWidth - (sidebarRect?.right || 0)),
      }
    })

    measurements.push({ route: route.name, ...geometry })
    // A screen takes one of three widths (craft-wide-12): a record 1080, a
    // canvas 1440, or the reading width 720 when it says so. Anything else
    // narrower is the old app-width column.
    const floor = /\bfh-page-reading\b/.test(geometry.rootClass) ? 720 : 1080
    expect(geometry.rootWidth, `${route.path} fell back to an app-width desktop column`).toBeGreaterThanOrEqual(floor)
    await nothingRunsOffTheSide(page, route.path)
    await capture(page, testInfo, route.name)
  }

  console.table(measurements)
  expect(pageErrors, pageErrors.join('\n')).toEqual([])
})

test('keeps the core desktop workspace coherent in light theme', async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  test.skip(!testInfo.project.name.startsWith('desktop'), 'Wide desktop audit')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })

  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-build-screen="SnowHomeBuild"]')).toBeVisible()

  const lightRoutes = [
    { name: 'home', path: '/', ready: '[data-build-screen="SnowHomeBuild"]' },
    { name: 'schedule', path: '/schedule', ready: '.fh-build-weekplan' },
    { name: 'clients', path: '/clients', ready: '[data-build-screen="SnowClientsBuild"]' },
    { name: 'job-detail', path: '/jobs/c-job1', ready: '[data-build-screen="SnowJobDetailBuild"]' },
    { name: 'settings', path: '/settings', ready: '[data-build-screen="SnowSettingsBuild"]' },
  ]

  for (const route of lightRoutes) {
    await page.goto(route.path, { waitUntil: 'domcontentloaded' })
    await expect(page.locator(route.ready).first()).toBeVisible()
    await page.evaluate(() => {
      localStorage.setItem('fh:theme-mode', 'day')
      document.documentElement.setAttribute('data-theme', 'light')
    })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await nothingRunsOffTheSide(page, `${route.path} in light theme`)
    await capture(page, testInfo, `light-${route.name}`)
  }
})

// A11Y-01: every screen names itself in the page title, and moving to
// another screen inside the app is read out politely (WCAG 2.4.2).
test('each screen has its own page title, and a screen change is announced', async ({ page }) => {
  const titles: Record<string, string> = {}
  for (const path of ['/', '/jobs', '/leads', '/quotes', '/quotes/q-quote', '/jobs/c-job1', '/clients', '/clients/cl-1', '/schedule', '/invoices', '/settings']) {
    await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('#fh-main')).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => page.title()).toMatch(/ · Fieldhorse$/)
    titles[path] = await page.title()
  }
  expect(new Set(Object.values(titles)).size, JSON.stringify(titles, null, 1)).toBe(Object.keys(titles).length)
  expect(titles['/quotes']).toBe('Quotes · Fieldhorse')

  // In-app navigation keeps the page and says where it went.
  const announcer = page.locator('#fh-route-announcer')
  await expect(announcer).toHaveAttribute('aria-live', 'polite')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/schedule' } })))
  await expect(page).toHaveURL(/\/schedule$/)
  await expect(page).toHaveTitle('Schedule · Fieldhorse')
  await expect(announcer).toHaveText('Schedule')
})

// A11Y-07: tabbing to a control the page has scrolled past brings it into
// view clear of the sticky header and, on a phone, clear of the dock
// (WCAG 2.4.11).
test('a focused control is never hidden under the sticky header or the phone dock', async ({ page, isMobile }) => {
  const client = { id: 'cl-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.com' }
  const jobs = Array.from({ length: 40 }, (_, i) => ({
    id: `c-long-${i}`, user_id: 'qa-user-1', client_id: 'cl-1', stage: 'job', name: `Customer ${i}`, job_title: `Driveway ${i}`,
    amount: 1000 + i, created_at: '2026-09-01T12:00:00Z', updated_at: new Date(Date.UTC(2026, 9, 1, 12, i)).toISOString(), fh_clients: client
  }))
  await page.context().unrouteAll({ behavior: 'ignoreErrors' })
  await installMock(page.context(), { tables: { fh_contacts: jobs } })
  await page.goto('/jobs?stage=active', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const main = page.locator('#fh-main')
  // A phone lists the jobs as rows; a wide screen as a table whose band and
  // headings stay pinned under the header (craft-wide-2), so a row must
  // come clear of those too.
  const rows = isMobile
    ? main.locator('.fhjl-rows > li')
    : main.getByRole('table', { name: 'Jobs' }).locator('[role="row"]:not(:has([role="columnheader"]))')
  await expect(rows).toHaveCount(40, { timeout: 30_000 })
  const headerBottom = isMobile
    ? await page.locator('.fh-glass-header').evaluate(el => el.getBoundingClientRect().bottom)
    : await main.getByRole('columnheader').first().evaluate(el => el.getBoundingClientRect().bottom)
  const dockTop = isMobile
    ? await page.locator('.fhs-dock').evaluate(el => el.getBoundingClientRect().top)
    : await page.evaluate(() => window.innerHeight)
  // Scroll so the row sits at `y` in the viewport, then Tab onto it from
  // the row before (or Shift+Tab from the row after).
  async function tabOnto(index: number, y: (height: number) => number, back: boolean) {
    const target = rows.nth(index).locator('a[href]').first()
    await target.evaluate((el, at) => {
      const rect = el.getBoundingClientRect()
      window.scrollBy(0, rect.top - at)
    }, y(await target.evaluate(el => el.getBoundingClientRect().height)))
    // Focus its neighbour in tab order without scrolling, then step onto it.
    await target.evaluate((el, back) => {
      const all = [...document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')]
        .filter(node => node.offsetParent !== null && node.tabIndex >= 0)
      all[all.indexOf(el as HTMLElement) + (back ? 1 : -1)].focus({ preventScroll: true })
    }, back)
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab')
    await expect(target).toBeFocused()
    return target.evaluate(el => el.getBoundingClientRect())
  }

  // Half under the header: going back up stops clear of it.
  const up = await tabOnto(10, height => headerBottom - height / 2, true)
  expect(up.top).toBeGreaterThanOrEqual(headerBottom)
  // Half under the dock (or the window's foot): going down stops clear of it.
  const down = await tabOnto(20, height => dockTop - height / 2, false)
  // A pixel of rounding is allowed.
  expect(down.bottom).toBeLessThanOrEqual(dockTop + 1)
})
