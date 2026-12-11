// The app with a poor signal (UI and UX audit, lane "states"). It never
// drops into the browser's error page, never shimmers for good, says what
// it is doing and always leaves a way back.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { goInApp } from './helpers/doubleTap.ts'
import { restResponse } from '../../scripts/qa-mock.mjs'

const isPhone = (project: string) => project.startsWith('mobile')

/**
 * No signal: the browser reports offline and every request dies. The mock
 * answers before the network, so its hosts and /api are cut by hand.
 */
async function cutSignal(context: BrowserContext) {
  const dead = { on: true }
  await context.route((url) => url.hostname.endsWith('supabase.co') || url.pathname.startsWith('/api/'), (route) => {
    if (dead.on) return route.abort('internetdisconnected')
    return route.fallback()
  })
  await context.setOffline(true)
  return async () => {
    dead.on = false
    await context.setOffline(false)
  }
}

/**
 * Jobs' code has not reached the phone. The dock's screens load in the
 * background once the app is idle (states-6), so by the time Today is up
 * Jobs is normally in hand; here that load died, as it does when the
 * signal goes before it is done. Lift it once the signal is back.
 */
async function keepJobsCodeAway(context: BrowserContext, away = { on: true }) {
  await context.route((url) => url.pathname.endsWith('/src/screens/Work.tsx'), (route) => (away.on ? route.abort('internetdisconnected') : route.fallback()))
  return () => { away.on = false }
}

async function openToday(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
  await page.waitForLoadState('networkidle').catch(() => {})
}

/** Opens Jobs the way a person does: the dock on a phone, the header on a desktop. */
async function tapJobs(page: Page, phone: boolean) {
  if (phone) await page.locator('.fhs-dock__item', { hasText: 'Jobs' }).click()
  else await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Jobs', exact: true }).click()
}

test.describe('a screen whose code is not on the phone yet (states-2)', () => {
  test('with no signal the app stays up and says so, then opens the screen when the signal is back', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    const jobsCodeBack = await keepJobsCodeAway(context)
    await openToday(page)

    let loads = 0
    page.on('load', () => { loads += 1 })
    const restore = await cutSignal(context)
    await tapJobs(page, phone)

    const state = page.getByTestId('screen-not-loaded')
    await expect(state).toBeVisible({ timeout: 8_000 })
    await expect(state).toContainText('It will open when the signal is back.')
    await expect(state.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(state.getByRole('button', { name: 'Back' })).toBeVisible()
    // Still the app: same page, the shell around the message, no reload.
    expect(new URL(page.url()).host).toBe(new URL(testInfo.project.use.baseURL as string).host)
    await expect(page.locator('.fh-app')).toBeVisible()
    await expect(page.locator('.fh-app-header')).toBeVisible()
    expect(loads).toBe(0)

    // Try again with no signal keeps the person where they are.
    await state.getByRole('button', { name: 'Try again' }).click()
    await expect(state).toBeVisible()
    expect(loads).toBe(0)

    // Back returns to the screen they came from.
    await state.getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('screen-not-loaded')).toHaveCount(0)
    await expect(page.locator('#fh-main h1').first()).toBeVisible()

    // Signal back: the screen opens by itself, nobody has to ask.
    await tapJobs(page, phone)
    await expect(page.getByTestId('screen-not-loaded')).toBeVisible({ timeout: 8_000 })
    jobsCodeBack()
    await restore()
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
  })

  test('a dead signal the browser has not noticed gets the same screen, and Try again opens it once the signal is back', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    const dead = { on: true }
    await signIn(context)
    await keepJobsCodeAway(context, dead)
    await openToday(page)

    // The browser still says online, but nothing answers: app code, data and functions all die.
    await context.route((url) => url.hostname.endsWith('supabase.co') || url.pathname.startsWith('/api/')
      || /^\/(src|node_modules|@fs|@id|@vite|assets)\//.test(url.pathname), (route) => {
      if (dead.on) return route.abort('internetdisconnected')
      return route.fallback()
    })
    let loads = 0
    page.on('load', () => { loads += 1 })
    await tapJobs(page, phone)

    const state = page.getByTestId('screen-not-loaded')
    await expect(state).toBeVisible({ timeout: 10_000 })
    expect(await page.evaluate(() => navigator.onLine)).toBe(true)
    await expect(page.locator('.fh-app-header')).toBeVisible()
    expect(loads).toBe(0)

    await state.getByRole('button', { name: 'Try again' }).click()
    await expect(state).toContainText('Still no signal.', { timeout: 10_000 })
    expect(loads).toBe(0)

    dead.on = false
    await state.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
  })

  test('after Back, the signal coming back while on another screen opens the screen on the next tap', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    const jobsCodeBack = await keepJobsCodeAway(context)
    await openToday(page)

    const restore = await cutSignal(context)
    await tapJobs(page, phone)
    const state = page.getByTestId('screen-not-loaded')
    await expect(state).toBeVisible({ timeout: 8_000 })
    await state.getByRole('button', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('screen-not-loaded')).toHaveCount(0)

    // The signal comes back while the person is on Today.
    jobsCodeBack()
    await restore()
    await page.waitForTimeout(3_000)
    await tapJobs(page, phone)
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('screen-not-loaded')).toHaveCount(0)
  })
})

test.describe('a part of the job page whose code is not on the phone yet (states-2)', () => {
  test('says so in its own place, and the job around it stays usable', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Slab + trench', { timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})

    // Daily logs' code was never fetched, and now there is no signal.
    const gone = { on: true }
    await context.route((url) => url.pathname.includes('/sections/DailyLogs.tsx'), (route) => (gone.on ? route.abort('internetdisconnected') : route.fallback()))
    const restore = await cutSignal(context)
    let loads = 0
    page.on('load', () => { loads += 1 })
    await spaGo(page, '/jobs/c-job1?tab=logs')

    const part = page.getByTestId('part-not-loaded')
    await expect(part).toBeVisible({ timeout: 10_000 })
    await expect(part).toContainText(/This part is not on the (phone|computer) yet\./)
    await expect(part.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(page.getByTestId('screen-not-loaded')).toHaveCount(0)
    // The job's own heading stays, so the rest of the job is still there.
    await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Slab + trench')
    expect(loads).toBe(0)

    gone.on = false
    await restore()
    await expect(page.getByTestId('part-not-loaded')).toHaveCount(0, { timeout: 30_000 })
  })
})

test.describe('a screen outside the app shell opened with no signal (states-2)', () => {
  test('a public page says it is not on the phone yet, with no crash card and no reload', async ({ context, page }) => {
    await context.route((url) => url.hostname.endsWith('supabase.co'), (route) => route.abort())
    let loads = 0
    page.on('load', () => { loads += 1 })
    await page.goto('/login', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    loads = 0
    await context.setOffline(true)
    await page.evaluate(() => { history.pushState({}, '', '/privacy'); window.dispatchEvent(new PopStateEvent('popstate')) })

    const state = page.getByTestId('page-not-loaded')
    await expect(state).toBeVisible({ timeout: 10_000 })
    await expect(state).toContainText('It will open when the signal is back.')
    await expect(state.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(state.getByRole('button', { name: 'Back' })).toBeVisible()
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
    expect(loads).toBe(0)

    // The signal comes back: the page opens by itself.
    await context.setOffline(false)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('page-not-loaded')).toHaveCount(0)
  })

  test('the desktop search palette not on the computer never takes the app down', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'the palette is mounted on a desktop only')
    await context.route((url) => url.pathname.includes('/src/components/CommandPalette.tsx'), (route) => route.abort('internetdisconnected'))
    await signIn(context)
    await openToday(page)
    await page.waitForTimeout(5_000)
    await expect(page.locator('.fh-app-header')).toBeVisible()
    await expect(page.locator('#fh-main h1').first()).toBeVisible()
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
  })
})

// A 1 px PNG: enough for the browser to decode and re-encode as a photo.
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test.describe('a job photo taken with no signal (states-m1)', () => {
  test.skip(({ isMobile }) => !isMobile, 'The camera button is on the phone job page')

  test('is kept on the phone and uploads once when the signal is back', async ({ context, page }) => {
    await signIn(context)
    const uploads: string[] = []
    const rows: string[] = []
    await context.route((url) => url.hostname.endsWith('supabase.co') && url.pathname.startsWith('/storage/v1/object/'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      uploads.push(new URL(route.request().url()).pathname)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ Key: 'job-photos/kept.jpg', Id: 'obj-1' }) })
    })
    await context.route((url) => url.pathname === '/rest/v1/fh_job_files', (route) => {
      if (route.request().method() === 'POST') rows.push(route.request().postData() || '')
      return route.fallback()
    })

    // The job is open, its Photos section never was.
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('.fhj-page')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Slab + trench')
    await page.waitForLoadState('networkidle').catch(() => {})

    let loads = 0
    page.on('load', () => { loads += 1 })
    const restore = await cutSignal(context)
    await page.locator('input[type="file"][capture]').setInputFiles({ name: 'slab.png', mimeType: 'image/png', buffer: PHOTO })

    // Said at once, and the person is still on the job.
    await expect(page.getByText('Saved offline', { exact: true })).toBeVisible({ timeout: 8_000 })
    await expect(page.getByText('1 photo will upload when signal returns', { exact: true })).toBeVisible()
    await expect(page.locator('.fhj-page')).toBeVisible()
    await expect(page.getByTestId('screen-not-loaded')).toHaveCount(0)
    expect(loads).toBe(0)
    expect(uploads).toHaveLength(0)

    await restore()
    await expect.poll(() => uploads.length, { timeout: 20_000 }).toBe(1)
    await expect.poll(() => rows.length, { timeout: 10_000 }).toBe(1)
    expect(uploads[0]).toMatch(/^\/storage\/v1\/object\/job-photos\/qa-user-1\/c-job1\/[0-9a-f-]+\.jpg$/)
    expect(JSON.parse(rows[0])).toMatchObject({ job_id: 'c-job1', user_id: 'qa-user-1', kind: 'photo', mime_type: 'image/jpeg', filename: 'slab.png' })
    // Once, not twice.
    await page.waitForTimeout(1500)
    expect(uploads).toHaveLength(1)
  })
})

/** Client side navigation through the shell's own event (no reload). */
async function spaGo(page: Page, to: string) {
  await page.evaluate((t) => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: t } })), to)
}

/** Opens a list inside the app and waits for its own heading and one of its rows. */
async function openList(page: Page, path: string, heading: string, row: string) {
  await spaGo(page, path)
  await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#fh-main').getByText(row).first(), `${path} lists ${row}`).toBeVisible({ timeout: 30_000 })
  await page.waitForLoadState('networkidle').catch(() => {})
}

const SECOND_CLIENT = { id: 'cl-2', user_id: 'qa-user-1', name: 'Marisol Avery', phone: '555-0144', email: 'marisol@avery.example', address: '9 Larkspur Ln', company_name: null, created_at: '2026-09-01T12:00:00Z' }
const FIRST_CLIENT = { id: 'cl-1', user_id: 'qa-user-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.com', address: '412 Burkitt Station Rd', company_name: null, created_at: '2026-08-01T12:00:00Z' }

test.describe('no signal is said on every screen (states-3)', () => {
  test('one quiet line under the header says offline and when the data was saved', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    await openToday(page)
    // Open each screen once with a signal, so its code and data are on the phone.
    await tapJobs(page, phone)
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
    await openList(page, '/clients', 'Customers', 'Jeff Roy')
    await openList(page, '/invoices', 'Money', 'Progress draw 1')
    const line = page.getByTestId('connection-line')
    await expect(line).toBeHidden()

    const restore = await cutSignal(context)
    for (const path of ['/', '/jobs', '/clients', '/invoices']) {
      await spaGo(page, path)
      await expect(line, `the offline line on ${path}`).toBeVisible()
      await expect(line).toContainText('Offline.')
      await expect(line, `the saved time on ${path}`).toContainText(/Showing what was saved at \d{1,2}:\d{2} (am|pm)\./)
      // Under the header, one line tall, and still there after scrolling.
      const header = await page.locator('.fh-app-header').boundingBox()
      const box = await line.boundingBox()
      expect(box && header && Math.abs(box.y - (header.y + header.height))).toBeLessThanOrEqual(1)
      expect(box!.height).toBeLessThanOrEqual(phone ? 64 : 40)
    }
    // The saved list is still shown, with no error card over it.
    await spaGo(page, '/jobs')
    await expect(page.getByText('Plumbing Bellevue').first()).toBeVisible()
    await expect(page.locator('#fh-main [role="alert"]')).toHaveCount(0)

    await restore()
    await expect(line).toBeHidden()
  })

  test('a job, a client, a lead and an invoice that are not saved on the phone say so, with Back', async ({ context, page }) => {
    await signIn(context, { tables: { fh_clients: [FIRST_CLIENT, SECOND_CLIENT] } })
    // One record of each kind is opened with a signal: the screens' code is on the phone.
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Slab + trench', { timeout: 30_000 })
    await spaGo(page, '/clients/cl-1')
    await expect(page.getByRole('heading', { name: 'Jeff Roy' }).first()).toBeVisible({ timeout: 30_000 })
    await spaGo(page, '/leads/l-lead1')
    await expect(page.locator('.fhl-title')).toBeVisible({ timeout: 30_000 })
    await spaGo(page, '/invoices/inv0')
    await expect(page.locator('[data-build-screen="InvoiceDetail"]')).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})

    await cutSignal(context)
    const main = page.locator('#fh-main')
    // The owner's word is customer (2026-12-02), for new words on screen.
    for (const [path, noun] of [['/jobs/c-job2', 'job'], ['/clients/cl-2', 'customer'], ['/leads/l-lead2', 'lead'], ['/invoices/inv1', 'invoice']] as const) {
      await spaGo(page, path)
      const state = page.getByTestId('record-not-saved')
      await expect(state, `${noun} not saved`).toBeVisible({ timeout: 3_000 })
      await expect(state).toContainText(new RegExp(`This ${noun} has not been saved on this (phone|computer) yet\\.`))
      await expect(state.getByRole('button', { name: 'Try again' })).toBeVisible()
      await expect(main.getByRole('button', { name: /^Back/ }).first()).toBeVisible()
      // Not loading: nothing shimmers and nothing is marked busy.
      await expect(main.locator('[aria-busy="true"]')).toHaveCount(0)
      await expect(main.locator('.fhc-skel, .fh-skeleton')).toHaveCount(0)
    }

    // Try again with no signal says so and stays; Back leaves.
    const state = page.getByTestId('record-not-saved')
    await state.getByRole('button', { name: 'Try again' }).click()
    await expect(state).toContainText('Still no signal.')
    await main.getByRole('button', { name: /^Back/ }).first().click()
    await expect(page).not.toHaveURL(/\/invoices\/inv1$/)
  })

  // On a phone a customer opens from the saved Customers list (states-13):
  // the name, Call and the contact details are there with no signal. What
  // waits for the customer's own read says so, and nothing shimmers for good.
  test('a customer opened from the saved list with no signal says what waits for the signal', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'a computer opens a customer from its own read, and says when it is not saved')
    await signIn(context, { tables: { fh_clients: [FIRST_CLIENT, SECOND_CLIENT] } })
    // A customer is opened with a signal, so the screen's code is on the phone.
    await page.goto('/clients/cl-2', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Marisol Avery' })).toBeVisible({ timeout: 30_000 })
    await spaGo(page, '/clients')
    await expect(page.getByRole('heading', { level: 1, name: 'Customers' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Jeff Roy').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})

    const restore = await cutSignal(context)
    await spaGo(page, '/clients/cl-1')
    const main = page.locator('#fh-main')
    await expect(main.getByRole('heading', { level: 1, name: 'Jeff Roy' })).toBeVisible({ timeout: 3_000 })
    await expect(main.getByRole('link', { name: 'Call', exact: true })).toHaveAttribute('href', `tel:${FIRST_CLIENT.phone}`)
    await expect(main.getByText('Totals show when the signal is back.')).toBeVisible()
    await expect(main.getByRole('region', { name: 'Delivery and billing review' }).getByRole('status')).toHaveText('This review fills in when the signal is back.')
    // Long after a read would have landed, nothing is still marked busy or shimmering.
    await page.waitForTimeout(3_000)
    await expect(main.locator('[aria-busy="true"]')).toHaveCount(0)
    await expect(main.locator('.fhc-skel, .fh-skeleton')).toHaveCount(0)
    await main.getByRole('tab', { name: 'Projects' }).click()
    await expect(main.getByText('This tab opens when the signal is back.')).toBeVisible()
    await expect(main.locator('.fhc-skel, .fh-skeleton')).toHaveCount(0)

    // The signal comes back: the customer fills in by itself.
    await restore()
    await main.getByRole('tab', { name: 'Overview' }).click()
    await expect(main.getByText('Lifetime', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(main.getByText('Totals show when the signal is back.')).toHaveCount(0)
    await expect(main.getByRole('region', { name: 'Delivery and billing review' })).not.toContainText('when the signal is back')
  })

  test('a list that is not saved on the phone says so instead of shimmering', async ({ context, page }) => {
    await signIn(context)
    await openToday(page)
    // The leads read never lands: the screen's code arrives, its rows do not.
    await context.route((url) => url.pathname === '/rest/v1/fh_leads', () => { /* held for good */ })
    await spaGo(page, '/leads')
    const main = page.locator('#fh-main')
    await expect(page.getByRole('heading', { level: 1, name: 'Leads' })).toBeVisible({ timeout: 30_000 })
    await expect(main.locator('.fhc-skel-row').first()).toBeVisible()

    await cutSignal(context)
    const away = main.locator('.fhc-skel-away')
    await expect(away).toBeVisible({ timeout: 3_000 })
    await expect(away).toContainText(/No signal\. This is not saved on this (phone|computer) yet\./)
    await expect(main.locator('.fhc-skel-row')).toHaveCount(0)
    // Any placeholder still on screen holds still: nothing shimmers at a read that cannot land.
    const moving = await main.evaluate((root) => Array.from(root.querySelectorAll('.fhc-skel'))
      .filter((el) => getComputedStyle(el, '::after').animationName !== 'none').length)
    expect(moving).toBe(0)
  })

  test('a task ticked with no signal keeps the job\'s tasks on screen and never says they were not saved (states-3, states-4)', async ({ context, page }) => {
    await signIn(context, { tables: { fh_job_todos: ['Photos of the finished drive', 'Saw cut joints within 12 hours', 'Apply cure and seal'].map((text, i) => ({ id: `td-${i}`, user_id: 'qa-user-1', job_id: 'c-job1', text, done: false, completed_at: null, due_at: null, created_at: new Date(Date.now() - (i + 1) * 3600e3).toISOString() })) } })
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const first = page.getByRole('checkbox', { name: 'Complete Photos of the finished drive' })
    await expect(first).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})

    await cutSignal(context)
    await first.click()
    const main = page.locator('#fh-main')
    for (const wait of [1_000, 10_000]) {
      await page.waitForTimeout(wait === 1_000 ? 1_000 : 9_000)
      await expect(main.getByRole('checkbox', { name: 'Complete Saw cut joints within 12 hours' }), `the other tasks after ${wait} ms`).toBeVisible()
      await expect(main.getByRole('checkbox', { name: 'Complete Apply cure and seal' })).toBeVisible()
      await expect(main.getByText(/not (been )?saved on this (phone|computer)/)).toHaveCount(0)
      await expect(main.getByText('Tasks could not load.')).toHaveCount(0)
    }
  })

  test('opening the app with no signal reads nothing, keeps the saved list and shows no error cards', async ({ context, page }, testInfo) => {
    test.slow()
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    await page.goto('/jobs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Plumbing Bellevue').first()).toBeVisible()
    // The saved copy of the lists is written a moment after they load.
    await page.waitForTimeout(3500)

    // From here the phone is in a dead zone before the app starts: the
    // browser says offline and nothing answers. The app's own files still
    // load, as they do from the installed app's cache.
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false })
    })
    const reads: string[] = []
    await context.route((url) => url.hostname.endsWith('supabase.co') || url.pathname.startsWith('/api/'), (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.startsWith('/rest/v1/')) reads.push(url.pathname.replace('/rest/v1/', ''))
      return route.abort('internetdisconnected')
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Plumbing Bellevue').first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('connection-line')).toContainText('Offline.')

    // The lists are not asked for at all: a paused read cannot fail.
    await page.waitForTimeout(3000)
    expect(reads.filter((table) => /^fh_(contacts|leads|quotes|invoices)$/.test(table))).toEqual([])
    if (phone) {
      const tabs = page.getByRole('tablist', { name: 'Job stages' })
      await expect(tabs.getByRole('tab', { name: /^All\b/ })).toContainText('7')
      // The failed reads used to land here about 15 seconds in.
      await page.waitForTimeout(15_000)
      await expect(page.locator('#fh-main [role="alert"]')).toHaveCount(0)
      await expect(tabs.getByRole('tab', { name: /^All\b/ })).toContainText('7')
      await expect(page.getByText('Plumbing Bellevue').first()).toBeVisible()
    }
  })
})

/** Holds every table read for `ms` while `slow.on` is true, like a weak signal. Sign in and membership stay fast. */
async function slowReads(context: BrowserContext, ms: number) {
  const slow = { on: false }
  await context.route((url) => url.hostname.endsWith('supabase.co') && url.pathname.startsWith('/rest/v1/fh_'), async (route) => {
    const method = route.request().method()
    if (slow.on && (method === 'GET' || method === 'HEAD')) await new Promise((resolve) => setTimeout(resolve, ms))
    return route.fallback().catch(() => {})
  })
  return slow
}

test.describe('a record opens with its name and Back while it loads (states-14)', () => {
  test('a job, a client, a lead and an invoice opened from their lists', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context, { tables: { fh_clients: [FIRST_CLIENT, SECOND_CLIENT] } })
    const slow = await slowReads(context, 5000)
    await openToday(page)
    const main = page.locator('#fh-main')
    const records = [
      { list: '/jobs', heading: 'Jobs', inList: 'Harold Wickham', record: '/jobs/c-job2', name: 'Driveway replacement' },
      { list: '/clients', heading: 'Customers', inList: 'Marisol Avery', record: '/clients/cl-2', name: 'Marisol Avery' },
      { list: '/leads', heading: 'Leads', inList: 'Retaining wall + pad', record: '/leads/l-lead2', name: 'Retaining wall + pad' },
      { list: '/invoices', heading: 'Money', inList: 'Progress draw 1', record: '/invoices/inv1', name: 'Progress draw 1' }
    ]
    for (const { list, heading, inList, record, name } of records) {
      // The list is on screen, so the app already knows the record's name.
      slow.on = false
      await openList(page, list, heading, inList)
      slow.on = true
      await spaGo(page, record)
      await expect(page).toHaveURL(new RegExp(`${record}$`))
      // At once: the name, a way back, and the loading shape under them.
      // The name is read off the record's own screen, not the list just left.
      await expect(page.getByRole('heading', { level: 1, name: heading, exact: true }), `${list} has gone`).toHaveCount(0, { timeout: 2_000 })
      if (phone && record.startsWith('/clients/')) {
        // On a phone the customer's own page opens at once from the list's
        // row (states-13): the name is its title, with Back and Call, and
        // the part still being read says so. Nothing else on it waits for
        // the read, so it has no gray shapes.
        await expect(main.getByRole('heading', { level: 1, name, exact: true }), `${record} shows its name while it loads`).toBeVisible({ timeout: 2_000 })
        await expect(main.getByRole('button', { name: /^Back/ }).first()).toBeVisible()
        await expect(main.getByRole('link', { name: 'Call', exact: true })).toHaveAttribute('href', `tel:${SECOND_CLIENT.phone}`)
        await expect(main.getByRole('region', { name: 'Delivery and billing review' }).getByRole('status')).toContainText('Checking linked records')
        continue
      }
      await expect(main.locator('.fhc-recload').first(), `${record} shows its name while it loads`).toContainText(name, { timeout: 2_000 })
      await expect(main.getByRole('button', { name: /^Back/ }).first()).toBeVisible()
      await expect(main.locator('[aria-busy="true"]').first()).toBeVisible()
      await expect(main.locator('[aria-busy="true"] .fhc-skel').first()).toBeVisible()
    }
  })
})

test.describe('loading shapes look like the screen that follows (craft-phone-m4)', () => {
  test.skip(({ isMobile }) => !isMobile, 'Measured on the phone screens the finding names')

  test('Schedule, a job and Customers load as rounded rows, and the job keeps its Back', async ({ context, page }) => {
    await signIn(context)
    const slow = await slowReads(context, 6000)
    slow.on = true
    // A list row, or on the Schedule a visit row with its time column (craft-phone-3).
    const rowShapes = '.fhc-skel-row, .fhev-skel__row'
    for (const path of ['/schedule', '/jobs/c-job1', '/clients']) {
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const main = page.locator('#fh-main')
      await expect(main.locator('[aria-busy="true"]').first(), `${path} is loading`).toBeVisible({ timeout: 30_000 })
      await expect(main.locator(rowShapes).first(), `${path} loads as rows`).toBeVisible()
      const shapes = await main.evaluate((root, rowShapes) => {
        const px = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
        return {
          // The most rows in one loading list, so a short list further down cannot add to it.
          rows: Math.max(0, ...Array.from(root.querySelectorAll('[aria-busy="true"]'), (list) => list.querySelectorAll(rowShapes).length)),
          // The old slabs: square blocks from the first design.
          slabs: root.querySelectorAll('.fh-skel, .v3-skeleton').length,
          sharpest: Math.min(...Array.from(root.querySelectorAll('.fhc-skel'), px))
        }
      }, rowShapes)
      expect(shapes.rows, `${path} rows`).toBeGreaterThanOrEqual(3)
      expect(shapes.slabs, `${path} square slabs`).toBe(0)
      expect(shapes.sharpest, `${path} smallest corner radius`).toBeGreaterThanOrEqual(10)
      if (path.startsWith('/jobs/')) await expect(main.getByRole('button', { name: /^Back/ })).toBeVisible()
    }
  })
})

/** Loads a screen's code without opening it, as a hover on its tab does, so its data is not saved yet. */
async function warmJobsCode(page: Page) {
  await page.evaluate(() => import(/* @vite-ignore */ `${'/src/screens/Work.tsx'}`).then(() => true, () => false))
}

/**
 * The Jobs list holds its jobs: the phone's group total, or on a wide
 * screen a job's amount in the Jobs table, which has no group totals
 * (craft-wide-2).
 */
function jobsListed(page: Page) {
  return page.locator('#fh-main').getByText('$45,900.00 in progress')
    .or(page.getByRole('table', { name: 'Jobs' }).getByText('$33,100.00', { exact: true }))
    .first()
}

/** Records every sentence the line under the header says from now on. */
async function recordLine(page: Page) {
  await page.evaluate(() => {
    const said: string[] = []
    ;(window as unknown as { __lineSaid: string[] }).__lineSaid = said
    const line = document.querySelector('[data-testid="connection-line"]')
    if (!line) return
    new MutationObserver(() => {
      const text = (line.textContent || '').trim()
      if (text && said[said.length - 1] !== text) said.push(text)
    }).observe(line, { childList: true, subtree: true, characterData: true })
  })
  return () => page.evaluate(() => (window as unknown as { __lineSaid: string[] }).__lineSaid)
}

test.describe('a dead or weak signal is said in seconds (states-7)', () => {
  test('reads that die at once: the line says so, the screen shows its error by 9 seconds, and both mend by themselves', async ({ context, page }, testInfo) => {
    test.slow()
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    await openToday(page)
    await warmJobsCode(page)

    // The phone still says online, but no read is answered.
    const dead = { on: true, attempts: 0 }
    await context.route((url) => url.hostname.endsWith('supabase.co') && url.pathname.startsWith('/rest/v1/'), (route) => {
      if (!dead.on) return route.fallback()
      dead.attempts += 1
      return route.abort('internetdisconnected')
    })
    const line = page.getByTestId('connection-line')
    const started = Date.now()
    await tapJobs(page, phone)
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })

    // Said in seconds, in the one place, with a way to ask again.
    await expect(line).toContainText("Can't reach Fieldhorse. Still trying.", { timeout: 5_000 })
    await expect(line.getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(await page.evaluate(() => navigator.onLine)).toBe(true)

    // The screen's own error, with its retry, after one round of tries and not two.
    const error = page.locator('#fh-main [role="alert"]').filter({ has: page.getByRole('button') }).first()
    await expect(error).toBeVisible({ timeout: 12_000 })
    expect(Date.now() - started, 'time to the error with a retry').toBeLessThan(10_500)

    // The signal returns: the app is still trying, so the list arrives with no tap.
    dead.on = false
    await expect(jobsListed(page)).toBeVisible({ timeout: 30_000 })
    await expect(line).toBeHidden({ timeout: 10_000 })
    await expect(page.locator('#fh-main [role="alert"]')).toHaveCount(0)
  })

  test('a slow load says it is still trying after a few seconds, and offers Try again', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    const slow = await slowReads(context, 8000)
    await openToday(page)
    await warmJobsCode(page)
    const line = page.getByTestId('connection-line')
    const said = await recordLine(page)

    slow.on = true
    await tapJobs(page, phone)
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
    // Not in the first moments: an ordinary load says nothing.
    await page.waitForTimeout(2000)
    expect(await said()).toEqual([])
    // Then one calm line, while the list is still loading.
    await expect(line).toContainText('Still loading. The signal looks weak.', { timeout: 5_000 })
    await expect(line.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(page.locator('#fh-main [aria-busy="true"]').first()).toBeVisible()

    // Try again asks afresh; with the signal better the list lands and the line goes.
    slow.on = false
    await line.getByRole('button', { name: 'Try again' }).click()
    await expect(jobsListed(page)).toBeVisible({ timeout: 8_000 })
    await expect(line).toBeHidden({ timeout: 10_000 })
  })

  test('a slow refresh under a list already on screen says it is updating, not loading', async ({ context, page }) => {
    test.slow()
    await signIn(context)
    const slow = await slowReads(context, 9000)
    await page.goto('/jobs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(jobsListed(page)).toBeVisible({ timeout: 30_000 })
    // The saved copy of the lists is written a moment after they load.
    await page.waitForTimeout(3500)

    slow.on = true
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(jobsListed(page)).toBeVisible({ timeout: 30_000 })
    const line = page.getByTestId('connection-line')
    await expect(line).toContainText('Updating. The signal looks weak.', { timeout: 8_000 })
    await expect(line).not.toContainText('Still loading')
  })

  test('at 320 px the line keeps its icon with its words', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 320, height: 640 })
    await openToday(page)
    await cutSignal(context)
    const line = page.getByTestId('connection-line')
    await expect(line).toContainText('Offline.')
    const place = await line.evaluate((el) => {
      const svg = el.querySelector('svg')!.getBoundingClientRect()
      const words = Array.from(el.querySelectorAll('*')).flatMap((node) => Array.from(node.childNodes))
        .find((node) => node.nodeType === Node.TEXT_NODE && /Offline\./.test(node.textContent || ''))!
      const range = document.createRange()
      range.selectNodeContents(words)
      const first = range.getClientRects()[0]
      return { iconMid: svg.top + svg.height / 2, top: first.top, bottom: first.bottom, wide: document.documentElement.scrollWidth }
    })
    expect(place.iconMid, 'the icon sits on the first line of words').toBeGreaterThan(place.top)
    expect(place.iconMid).toBeLessThan(place.bottom)
    expect(place.wide).toBeLessThanOrEqual(320)
  })

  test('one dropped request mends without a word', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    await openToday(page)
    await warmJobsCode(page)
    // Each read loses its first try, as on a flaky tower, and is answered on the next.
    const seen = new Set<string>()
    const drop = { on: true, dropped: 0 }
    await context.route((url) => url.hostname.endsWith('supabase.co') && url.pathname.startsWith('/rest/v1/fh_'), (route) => {
      const url = route.request().url()
      if (drop.on && route.request().method() === 'GET' && !seen.has(url)) {
        seen.add(url)
        drop.dropped += 1
        return route.abort('connectionreset')
      }
      return route.fallback()
    })
    const said = await recordLine(page)
    await tapJobs(page, phone)
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
    await expect(jobsListed(page)).toBeVisible({ timeout: 10_000 })
    expect(drop.dropped).toBeGreaterThan(0)
    await expect(page.locator('#fh-main [role="alert"]')).toHaveCount(0)
    await page.waitForTimeout(2500)
    expect(await said()).toEqual([])
  })
})

/** Answers one table's reads from rows the test can change while the app runs. */
async function liveTable(context: BrowserContext, table: string, rows: object[]) {
  await context.route((url) => url.pathname === `/rest/v1/${table}`, (route) => {
    const request = route.request()
    if (request.method() !== 'GET' && request.method() !== 'HEAD') return route.fallback()
    const answer = restResponse(request.url(), { method: request.method(), headers: request.headers(), tables: { [table]: rows } })
    return route.fulfill({ status: answer.status, contentType: 'application/json', body: answer.body, headers: answer.headers })
  })
}

/** The app goes to the background, as when the phone is pocketed. */
async function leaveApp(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  })
}

/** And comes back to the front. */
async function returnToApp(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    window.dispatchEvent(new Event('focus'))
  })
}

const todo = (id: string, text: string) => ({
  id, text, job_id: 'c-job1', user_id: 'qa-user-1', org_id: 'org-1', assigned_to: null, due_at: null,
  done: false, completed_at: null, created_at: new Date(Date.now() - 3600e3).toISOString()
})

const notice = (id: string, title: string, minutesAgo: number) => ({
  id, user_id: 'qa-user-1', org_id: 'org-1', actor_user_id: null, kind: 'payment_received', title, body: null,
  link: '/jobs/c-job1', read_at: null, created_at: new Date(Date.now() - minutesAgo * 60e3).toISOString()
})

test.describe('coming back to the app shows what changed (states-11)', () => {
  test('Tasks shows a task added while the app was away, without flashing', async ({ context, page }) => {
    await signIn(context)
    const todos = [todo('td-1', 'Order rebar')]
    await liveTable(context, 'fh_job_todos', todos)
    await page.goto('/tasks', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const main = page.locator('#fh-main')
    await expect(main.getByText('Order rebar')).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})

    // The office adds a task while the phone is in a pocket.
    await leaveApp(page)
    todos.push(todo('td-2', 'Call the inspector'))
    // Watch for the list being swapped for its loading line on the way back.
    await page.evaluate(() => {
      const w = window as unknown as { __flashed: boolean }
      w.__flashed = false
      new MutationObserver(() => { if (document.body.innerText.includes('Loading tasks')) w.__flashed = true })
        .observe(document.body, { childList: true, subtree: true, characterData: true })
    })
    await returnToApp(page)
    await expect(main.getByText('Call the inspector')).toBeVisible({ timeout: 4_000 })
    await expect(main.getByText('Order rebar')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __flashed: boolean }).__flashed)).toBe(false)
  })

  test('the Notifications list reads again, so it agrees with the bell', async ({ context, page }) => {
    await signIn(context)
    const notices = [notice('nt-1', 'Payment from Plumbing Bellevue', 30), notice('nt-2', 'Payment from Harold Wickham', 90)]
    await liveTable(context, 'fh_notifications', notices)
    await context.route((url) => url.pathname === '/rest/v1/rpc/fh_my_open_reminders', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await page.goto('/notifications', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const main = page.locator('#fh-main')
    await expect(main.getByText('2 new notifications.')).toBeVisible({ timeout: 30_000 })
    const bell = page.getByRole('link', { name: /^Notifications/ }).or(page.getByRole('button', { name: /^Notifications/ })).first()
    await expect(bell).toHaveAccessibleName('Notifications, 2 unread')

    await leaveApp(page)
    notices.unshift(notice('nt-3', 'Quote approved by Jeff Roy', 1))
    await returnToApp(page)
    await expect(bell).toHaveAccessibleName('Notifications, 3 unread', { timeout: 4_000 })
    await expect(main.getByText('3 new notifications.')).toBeVisible({ timeout: 4_000 })
    await expect(main.getByText('Quote approved by Jeff Roy')).toBeVisible()
  })

  test('an open quote shows a change made elsewhere, but never while a line is being edited', async ({ context, page }) => {
    await signIn(context)
    const base = JSON.parse(restResponse('https://qa-mock.supabase.co/rest/v1/fh_quotes?select=*&id=eq.q-quote').body)[0]
    const quotes = [{ ...base, org_id: 'org-1', fh_clients: FIRST_CLIENT }]
    await liveTable(context, 'fh_quotes', quotes)
    await page.goto('/quotes/q-quote', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const title = page.locator('#fh-main h1').first()
    await expect(title).toHaveText('Parking lot repour', { timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})

    // Renamed from the office while the phone was away.
    await leaveApp(page)
    quotes[0] = { ...quotes[0], title: 'Parking lot repour and striping' }
    await returnToApp(page)
    await expect(title).toHaveText('Parking lot repour and striping', { timeout: 4_000 })

    // With a line being typed, nothing on screen is swapped behind the person.
    await page.getByRole('button', { name: 'Add a line' }).first().click()
    const field = page.locator('#fh-main').locator('input, textarea').first()
    await expect(field).toBeVisible()
    await field.fill('Saw cut joints')
    await leaveApp(page)
    quotes[0] = { ...quotes[0], title: 'Renamed again' }
    await returnToApp(page)
    await page.waitForTimeout(2500)
    await expect(title).toHaveText('Parking lot repour and striping')
    await expect(field).toHaveValue('Saw cut joints')
  })
})

// ── Part 2: toasts, confirming, errors and empty lists ─────────────────

/** Five open tasks on the job, newest first, so they list in this order. */
const fiveTasks = () => ['Photos of the finished drive', 'Saw cut joints within 12 hours', 'Apply cure and seal', 'Pull the forms', 'Walk the site with the owner']
  .map((text, i) => ({ ...todo(`td-${i}`, text), created_at: new Date(Date.now() - (i + 1) * 3600e3).toISOString() }))

/** Every open task's tick box on screen, and whether a toast is what a tap at its centre would hit. */
async function tickBoxes(page: Page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#fh-main [aria-label^="Complete "]')).flatMap((box) => {
    const r = box.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    if (y < 0 || y > innerHeight) return []
    const hit = document.elementFromPoint(x, y)
    return [{ label: box.getAttribute('aria-label'), y: Math.round(y), reaches: !!hit && box.contains(hit), toast: !!hit?.closest('[data-sonner-toast]') }]
  }))
}

const undoToasts = (page: Page) => page.locator('[data-sonner-toast]').filter({ has: page.getByRole('button', { name: /^Undo/ }) })

/** Whether a tap at the centre of each dock item, or each job capsule control, reaches it. */
async function bottomBarReach(page: Page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('.fhs-dock:not(.is-hidden) a, .fhs-dock:not(.is-hidden) button, .fhj-capsule button, .fhj-capsule a')).flatMap((el) => {
    const b = el.getBoundingClientRect()
    if (!b.width || !b.height) return []
    const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
    return [{ name: ((el as HTMLElement).innerText || el.getAttribute('aria-label') || '').trim(), reaches: !!hit && el.contains(hit) }]
  }))
}

test.describe('an Undo message (states-10, flows-ops-15, a11y-13)', () => {
  test('an error that stays until closed leaves every dock item reachable', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the dock is on the phone')
    await signIn(context, { tables: { fh_job_todos: ['Pour the footing', 'Strip forms'].map((text, i) => ({ ...todo(`td-${i}`, text), created_at: new Date(Date.now() - (i + 1) * 3600e3).toISOString() })) } })
    await page.setViewportSize({ width: 390, height: 844 })
    await context.route('**/rest/v1/fh_job_todos*', (route) => route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' })
      : route.fallback())
    await page.goto('/tasks', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const main = page.locator('#fh-main')
    await expect(main.getByText('Pour the footing')).toBeVisible({ timeout: 30_000 })
    await main.getByRole('checkbox', { name: 'Complete Pour the footing' }).click()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(1, { timeout: 10_000 })
    await page.waitForTimeout(1_000)
    const dock = await bottomBarReach(page)
    expect(dock.length).toBe(5)
    expect(dock.filter((item) => !item.reaches)).toEqual([])
  })

  test('on a job, the Undo leaves the action capsule reachable', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the capsule is on the phone')
    await signIn(context, { tables: { fh_job_todos: fiveTasks() } })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const first = page.getByRole('checkbox', { name: 'Complete Photos of the finished drive' })
    await expect(first).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await first.click()
    await expect(undoToasts(page)).toHaveCount(1)
    await page.waitForTimeout(700)
    const capsule = await bottomBarReach(page)
    expect(capsule.length).toBeGreaterThanOrEqual(3)
    expect(capsule.filter((item) => !item.reaches)).toEqual([])
  })

  test('sits above the dock, covers no task, and its Close and Undo are 44 px', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone places toasts above the dock')
    await signIn(context, { tables: { fh_job_todos: fiveTasks() } })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const first = page.getByRole('checkbox', { name: 'Complete Photos of the finished drive' })
    await expect(first).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await first.click()
    const toast = undoToasts(page)
    await expect(toast).toHaveCount(1)
    // The toast slides in above the capsule and the tasks move clear of it.
    await page.waitForTimeout(1_500)

    const boxes = await tickBoxes(page)
    expect(boxes.length).toBeGreaterThan(1)
    expect(boxes.filter((b) => !b.reaches)).toEqual([])

    const close = toast.getByRole('button', { name: 'Close toast' })
    const undo = toast.getByRole('button', { name: 'Undo' })
    const card = (await toast.boundingBox())!
    const closeBox = (await close.boundingBox())!
    const undoBox = (await undo.boundingBox())!
    expect(closeBox.width).toBeGreaterThanOrEqual(44)
    expect(closeBox.height).toBeGreaterThanOrEqual(44)
    expect(undoBox.width).toBeGreaterThanOrEqual(44)
    expect(undoBox.height).toBeGreaterThanOrEqual(44)
    expect(parseFloat(await undo.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
    // Inside the card, not hanging over what is behind it.
    for (const b of [closeBox, undoBox]) {
      expect(b.x).toBeGreaterThanOrEqual(card.x - 0.5)
      expect(b.y).toBeGreaterThanOrEqual(card.y - 0.5)
      expect(b.x + b.width).toBeLessThanOrEqual(card.x + card.width + 0.5)
      expect(b.y + b.height).toBeLessThanOrEqual(card.y + card.height + 0.5)
    }
  })

  test('leaves by itself, but not while it is focused or pressed', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the same toast on every size; timed once')
    test.setTimeout(90_000)
    await signIn(context, { tables: { fh_job_todos: fiveTasks() } })
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    // A finger lifts off the glass. A mouse left resting where the card
    // lands would hold it there, as pointing at it does.
    await page.getByRole('checkbox', { name: 'Complete Photos of the finished drive' }).tap({ timeout: 30_000 })
    const toast = undoToasts(page)
    await expect(toast).toHaveCount(1)
    // Held while the Undo button has focus, for as long as that lasts.
    await toast.getByRole('button', { name: 'Undo' }).focus()
    await page.waitForTimeout(11_000)
    await expect(toast).toHaveCount(1)
    // Let go: it leaves within a few seconds.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await expect(toast).toHaveCount(0, { timeout: 10_000 })
  })

  test('three ticks in a row make one message whose Undo puts all three back', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'phone flow')
    await signIn(context, { tables: { fh_job_todos: fiveTasks() } })
    await page.goto('/tasks', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const main = page.locator('#fh-main')
    await expect(main.getByText('Photos of the finished drive')).toBeVisible({ timeout: 30_000 })
    for (const text of ['Photos of the finished drive', 'Saw cut joints within 12 hours', 'Apply cure and seal']) {
      await main.getByRole('checkbox', { name: `Complete ${text}` }).click()
      await page.waitForTimeout(400)
    }
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(1)
    const toast = undoToasts(page)
    await expect(toast).toContainText('and 2 more')
    await expect(toast.getByRole('button', { name: 'Undo all 3' })).toBeVisible()
  })

  test('does not follow the person to another screen', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'phone flow')
    await signIn(context, { tables: { fh_job_todos: fiveTasks() } })
    await page.goto('/tasks', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const main = page.locator('#fh-main')
    await main.getByRole('checkbox', { name: 'Complete Photos of the finished drive' }).click({ timeout: 30_000 })
    await expect(undoToasts(page)).toHaveCount(1)
    await page.getByRole('link', { name: /^Notifications/ }).or(page.getByRole('button', { name: /^Notifications/ })).first().click()
    await expect(page).toHaveURL(/\/notifications/)
    await expect(undoToasts(page)).toHaveCount(0, { timeout: 2_000 })
  })
})

/** The words in every live region on the page. */
const liveWords = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('[role="status"], [aria-live]'))
  .map((el) => (el.textContent || '').trim()).filter(Boolean))

test.describe('a second tap that confirms (a11y-1)', () => {
  test('is said when it arms and when it goes back, and waits while focus stays on it', async ({ context, page }) => {
    test.setTimeout(90_000)
    await signIn(context)
    await page.goto('/jobs/c-job1/more', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const del = page.getByRole('button', { name: 'Delete job' })
    await expect(del).toBeVisible({ timeout: 30_000 })
    const resting = await del.evaluate((el) => getComputedStyle(el).backgroundColor)

    await del.focus()
    await page.keyboard.press('Enter')
    const armed = page.getByRole('button', { name: 'Tap again to delete' })
    await expect(armed).toBeFocused()
    await expect.poll(() => liveWords(page)).toContain('Tap again to delete')
    // The armed look is plain: its fill changes.
    expect(await armed.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(resting)

    // Still armed after ten seconds with focus on it.
    await page.waitForTimeout(10_500)
    await expect(armed).toBeFocused()

    // Focus leaves: it goes back, and says so.
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByRole('button', { name: 'Delete job' })).toBeVisible()
    await expect.poll(() => liveWords(page)).toContain('Delete cancelled')
  })

  for (const { path, resting, armed: armedName, said } of [
    { path: '/leads/l-lead1', resting: 'Mark lost', armed: 'Tap again to mark lost', said: 'Tap again to mark lost' },
    { path: '/quotes/q-quote', resting: 'Delete quote', armed: 'Tap again to delete', said: 'Tap again to delete' },
    { path: '/invoices/inv1', resting: 'Void', armed: 'Tap again to void', said: 'Tap again to void' }
  ]) {
    test(`${path}: ${resting} waits for the person and is said, like every other confirm`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'one project is enough for the shared timing')
      test.setTimeout(90_000)
      await signIn(context)
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const button = page.locator('#fh-main').getByRole('button', { name: resting, exact: true }).first()
      await expect(button).toBeVisible({ timeout: 30_000 })
      await button.scrollIntoViewIfNeeded()
      await button.focus()
      await page.keyboard.press('Enter')
      const armed = page.locator('#fh-main').getByRole('button', { name: armedName }).first()
      await expect(armed).toBeVisible()
      await expect.poll(() => liveWords(page)).toContain(said)
      await expect(armed).toHaveAttribute('data-armed', /.*/)
      // Still armed after ten seconds with focus on it.
      await page.waitForTimeout(10_500)
      await expect(armed).toBeVisible()
    })
  }

  test('a tap anywhere else puts it back', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/jobs/c-job1/more', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'Delete job' }).click({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Tap again to delete' })).toBeVisible()
    await page.locator('.fhja-danger__why').click()
    // At once, not when a clock runs out.
    await expect(page.getByRole('button', { name: 'Delete job' })).toBeVisible({ timeout: 1_000 })
  })
})

/** A company with nothing in it yet. */
const EMPTY_COMPANY = {
  fh_contacts: [], fh_leads: [], fh_quotes: [], fh_quote_items: [], fh_clients: [], fh_payments: [], fh_invoices: [],
  fh_schedule: [], fh_notes: [], fh_job_todos: [], fh_subs: [], fh_expenses: [], fh_stage_transitions: [], fh_partnerships: []
}

/**
 * What an empty list shows: the shared empty states, the filled buttons
 * (a fill that stands out from the page, as a gold or rust button does),
 * controls that end in a count of 0, and $0.00 totals.
 */
async function emptyListFacts(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('#fh-main') as HTMLElement
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'
    }
    const lum = (rgb: number[]) => {
      const [r, g, b] = rgb.slice(0, 3).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const parse = (color: string) => (color.match(/[\d.]+/g) || []).map(Number)
    let pageBg = parse(getComputedStyle(document.body).backgroundColor)
    for (let el: HTMLElement | null = main; el; el = el.parentElement) {
      const c = parse(getComputedStyle(el).backgroundColor)
      if (c.length >= 3 && (c[3] ?? 1) > 0.5) { pageBg = c; break }
    }
    // A picked day or a chosen tab is a selection, not an action.
    const selection = '[aria-pressed="true"], [aria-selected="true"], [aria-checked="true"], [aria-current]'
    const filled = Array.from(main.querySelectorAll('a, button')).filter((el) => {
      if (!visible(el) || el.matches(selection)) return false
      const cs = getComputedStyle(el)
      if (cs.backgroundImage !== 'none' && cs.backgroundImage.includes('gradient')) return true
      const c = parse(cs.backgroundColor)
      if (c.length < 3 || (c[3] ?? 1) < 0.5) return false
      const [hi, lo] = [lum(c), lum(pageBg)].sort((a, b) => b - a)
      return (hi + 0.05) / (lo + 0.05) > 1.6
    }).map((el) => (el as HTMLElement).innerText.trim())
    const zeroCounts = Array.from(main.querySelectorAll('button, [role="tab"], [role="radio"], [role="switch"]'))
      .filter(visible).map((el) => (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).filter((t) => /\s0$/.test(t))
    // Sort and filter switches have nothing to sort or filter.
    const sorts = Array.from(main.querySelectorAll('[role="radio"], [role="switch"]')).filter(visible).map((el) => (el as HTMLElement).innerText.trim())
    return {
      sorts,
      empties: Array.from(main.querySelectorAll('.fhc-empty')).filter(visible).length,
      filled,
      zeroCounts,
      zeroMoney: /\$0\.00/.test(main.innerText),
      // Zero totals and counters around the empty state: "$0", "Across 0 subs", "0 total".
      zeroStats: /(^|\s)\$0(\s|$)|\bAcross 0\b|\b0 total\b/.test(main.innerText),
      searches: Array.from(main.querySelectorAll('input')).filter((el) => visible(el) && /search/i.test(`${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`)).length,
      text: main.innerText
    }
  })
}

test.describe('an empty list shows one message and one action (craft-phone-m3)', () => {
  for (const [path, action] of [
    ['/jobs', 'New job'], ['/quotes', 'New quote'], ['/leads', 'New lead'],
    ['/schedule', 'New visit'], ['/clients', 'New customer'], ['/tasks', 'New task'],
    ['/subs', 'Add sub'], ['/partners', 'Open Jobs']
  ] as const) {
    test(`${path} with no records`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'the phone lists')
      await signIn(context, { tables: EMPTY_COMPANY })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.locator('#fh-main .fhc-empty').first()).toBeVisible({ timeout: 30_000 })
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.waitForTimeout(500)
      const facts = await emptyListFacts(page)
      expect(facts.empties, facts.text).toBe(1)
      expect(facts.filled).toEqual([action])
      expect(facts.zeroCounts).toEqual([])
      expect(facts.sorts).toEqual([])
      expect(facts.zeroMoney).toBe(false)
      expect(facts.zeroStats, facts.text).toBe(false)
      expect(facts.searches).toBe(0)
    })
  }
})

/** Every table read, and every call to our own functions, answers with this status. */
async function failReads(context: BrowserContext, status: number, message: string) {
  await context.route((url) => url.pathname.startsWith('/rest/v1/') || url.pathname.startsWith('/api/'), (route) => {
    const request = route.request()
    if (url(request.url()).pathname.startsWith('/rest/v1/') && request.method() !== 'GET' && request.method() !== 'HEAD') return route.fallback()
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ code: String(status), message }) })
  })
}
const url = (href: string) => new URL(href)

/** The error states on screen: their look, title, sentence and buttons. */
async function errorStates(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('#fh-main') as HTMLElement
    const alerts = Array.from(main.querySelectorAll('[role="alert"]')).filter((el) => (el as HTMLElement).offsetParent !== null)
    return {
      states: alerts.map((el) => ({
        shared: el.classList.contains('fh-data-error'),
        text: (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
        buttons: Array.from(el.querySelectorAll('button')).map((b) => (b as HTMLElement).innerText.trim())
      })),
      text: main.innerText
    }
  })
}

test.describe('a failed read is said one way (states-16)', () => {
  for (const path of ['/jobs', '/jobs/c-job1', '/leads', '/quotes', '/schedule', '/clients', '/notifications', '/tasks', '/team', '/timesheets', '/notes', '/activity', '/subs', '/partners']) {
    test(`${path} when the server fails`, async ({ context, page }, testInfo) => {
      test.setTimeout(90_000)
      await signIn(context)
      // The phone, and the office desktop the finding also names.
      await page.setViewportSize(isPhone(testInfo.project.name) ? { width: 390, height: 844 } : { width: 1440, height: 900 })
      // The app is open and knows who is signed in; then the server fails
      // and the person moves to the screen, as the audit did.
      await openToday(page)
      await failReads(context, 500, 'internal server error')
      await goInApp(page, path)
      await expect(page.locator('#fh-main [role="alert"]').first()).toBeVisible({ timeout: 45_000 })
      // Past the app's own second try, when the screen has settled.
      await page.waitForTimeout(5000)
      const { states, text } = await errorStates(page)
      expect(states.length).toBeGreaterThan(0)
      // One look, one button name.
      expect(states.filter((s) => !s.shared)).toEqual([])
      expect(states.flatMap((s) => s.buttons).filter((b) => b !== 'Try again')).toEqual([])
      // The sentence names the server, not the signal, and titles read one way.
      expect(text).not.toMatch(/check your connection/i)
      expect(text).not.toMatch(/\bCould not\b/)
      expect(text).not.toContain('Not available')
      // No counters that contradict the error: no "Unavailable" cards, no zero hours.
      expect(text).not.toContain('Unavailable')
      expect(text).not.toMatch(/(^|\s)0:00(\s|$)/)
      expect(states.some((s) => s.text.includes('Something went wrong on our side.'))).toBe(true)
    })
  }

  test('Today names what failed the same way: "Couldn\'t load Today"', async ({ context, page }, testInfo) => {
    test.setTimeout(90_000)
    await signIn(context)
    await page.setViewportSize(isPhone(testInfo.project.name) ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    await page.goto('/jobs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await failReads(context, 500, 'internal server error')
    await goInApp(page, '/')
    const state = page.locator('#fh-main .fh-data-error').first()
    await expect(state).toBeVisible({ timeout: 45_000 })
    await expect(state).toContainText("Couldn't load Today")
    expect(await page.locator('#fh-main').innerText()).not.toMatch(/could not (load|refresh)/i)
  })

  test('Show older that fails names the cause, not the connection', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'one check, on the phone')
    const rows = Array.from({ length: 120 }, (_, i) => notice(`nt-${i + 1}`, `Payment ${i + 1} from Harold Wickham`, i + 1))
    await signIn(context, { tables: { fh_notifications: rows } })
    await page.goto('/notifications', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const main = page.locator('#fh-main')
    await expect(main.locator('.fhn-row').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await failReads(context, 500, 'internal server error')
    await main.getByRole('button', { name: 'Show older notifications' }).click()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: "Couldn't load older notifications" })
    await expect(toast).toBeVisible({ timeout: 20_000 })
    await expect(toast).not.toContainText(/check your connection/i)
  })

  test('with no answer at all it names the cause', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'one check, on the phone')
    test.setTimeout(90_000)
    await signIn(context)
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await context.route((u) => u.pathname === '/rest/v1/fh_leads', (route) => route.abort('connectionrefused'))
    await goInApp(page, '/leads')
    const state = page.locator('#fh-main .fh-data-error')
    await expect(state).toBeVisible({ timeout: 45_000 })
    // The phone says it has a signal, so it is Fieldhorse that did not
    // answer, as the line under the header says (states-r2 review).
    await expect(state).toContainText("Can't reach Fieldhorse right now.")
    await expect(state.getByRole('button', { name: 'Try again', exact: true })).toBeVisible()
  })
})

test.describe('empty and loading look the same everywhere (states-17)', () => {
  for (const path of ['/activity', '/subs', '/partners', '/notes', '/tasks', '/clients']) {
    test(`${path} with nothing in it uses the shared empty state`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'the phone screens')
      await signIn(context, { tables: EMPTY_COMPANY })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.waitForTimeout(800)
      const facts = await emptyListFacts(page)
      const others = await page.evaluate(() => Array.from(document.querySelectorAll('#fh-main .v3-empty, #fh-main .fh-tasks-empty, #fh-main [style*="dashed"]'))
        .filter((el) => (el as HTMLElement).offsetParent !== null).map((el) => (el as HTMLElement).innerText.trim()))
      expect(facts.empties, facts.text).toBeGreaterThan(0)
      expect(others).toEqual([])
      expect(facts.filled.length).toBeLessThanOrEqual(1)
      if (path === '/clients') expect(facts.text).not.toMatch(/\bclients?\b|\baccounts?\b/i)
    })
  }

  test('a slow list shows row placeholders, not loading words', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone screens')
    test.setTimeout(90_000)
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await openToday(page)
    await context.route((u) => u.pathname.startsWith('/rest/v1/') || u.pathname.startsWith('/api/'), async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2500))
      return route.fallback().catch(() => {})
    })
    for (const path of ['/tasks', '/crew', '/timesheets']) {
      await goInApp(page, path)
      await page.waitForTimeout(700)
      const seen = await page.evaluate(() => ({
        words: (document.querySelector('#fh-main') as HTMLElement).innerText.match(/Loading[^\n]*(…|\.\.\.)/g) || [],
        rows: document.querySelectorAll('#fh-main .fhc-skel-row').length
      }))
      expect(seen.words, path).toEqual([])
      expect(seen.rows, path).toBeGreaterThan(0)
      await page.waitForTimeout(2500)
    }
  })
})

test.describe('Notifications with more than one page (states-m4)', () => {
  /** 300 notifications, newest first a minute apart, every third unread. */
  const many = () => Array.from({ length: 300 }, (_, i) => ({
    ...notice(`nt-${i + 1}`, `Payment ${i + 1} from Harold Wickham`, i + 1),
    read_at: i % 3 === 0 ? null : new Date(Date.now() - 3600e3).toISOString()
  }))

  test('the heading counts what the bell counts, and Back after Show older returns to the row', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'phone flow')
    test.setTimeout(120_000)
    await signIn(context, { tables: { fh_notifications: many() } })
    await context.route((u) => u.pathname === '/rest/v1/rpc/fh_my_open_reminders', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/notifications', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const main = page.locator('#fh-main')
    await expect(main.locator('.fhn-row').first()).toBeVisible({ timeout: 30_000 })
    const bell = page.getByRole('link', { name: /^Notifications,/ }).or(page.getByRole('button', { name: /^Notifications,/ })).first()
    await expect(bell).toHaveAccessibleName(/^Notifications, \d+ unread$/, { timeout: 10_000 })
    const bellCount = Number((await bell.getAttribute('aria-label') || '').match(/(\d+) unread/)?.[1])
    expect(bellCount).toBe(100)
    await expect(main.locator('.fhn-count')).toHaveText('100 new notifications.')

    for (let i = 0; i < 2; i++) {
      const before = await main.locator('.fhn-row').count()
      await main.getByRole('button', { name: 'Show older notifications' }).click()
      await expect.poll(() => main.locator('.fhn-row').count()).toBeGreaterThan(before)
    }
    await expect(main.locator('.fhn-row')).toHaveCount(300)
    // Still the bell's number with every page on screen.
    await expect(main.locator('.fhn-count')).toHaveText('100 new notifications.')

    const target = main.locator('.fhn-row').filter({ hasText: 'Payment 296 from Harold Wickham' })
    await target.scrollIntoViewIfNeeded()
    await target.locator('.fhn-row__main').click()
    await expect(page).toHaveURL(/\/jobs\/c-job1/)
    // The job is on screen and the list has gone, as when a person reads it.
    await expect(main.locator('.fhn')).toHaveCount(0, { timeout: 30_000 })
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await page.goBack()
    await expect(page).toHaveURL(/\/notifications/)
    await expect(main.locator('.fhn-row').filter({ hasText: 'Payment 296 from Harold Wickham' })).toBeInViewport({ timeout: 10_000 })
  })
})
