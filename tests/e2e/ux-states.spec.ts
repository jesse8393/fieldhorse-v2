// The app with a poor signal (UI and UX audit, lane "states"). It never
// drops into the browser's error page, never shimmers for good, says what
// it is doing and always leaves a way back.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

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
    await restore()
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
  })

  test('a dead signal the browser has not noticed gets the same screen, and Try again opens it once the signal is back', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    await openToday(page)

    // The browser still says online, but nothing answers: app code, data and functions all die.
    const dead = { on: true }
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
    for (const [path, noun] of [['/jobs/c-job2', 'job'], ['/clients/cl-2', 'client'], ['/leads/l-lead2', 'lead'], ['/invoices/inv1', 'invoice']] as const) {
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
  test('a job, a client, a lead and an invoice opened from their lists', async ({ context, page }) => {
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
      await expect(main.getByText(name).first(), `${record} shows its name while it loads`).toBeVisible({ timeout: 2_000 })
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
    for (const path of ['/schedule', '/jobs/c-job1', '/clients']) {
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const main = page.locator('#fh-main')
      await expect(main.locator('[aria-busy="true"]').first(), `${path} is loading`).toBeVisible({ timeout: 30_000 })
      await expect(main.locator('.fhc-skel-row').first(), `${path} loads as rows`).toBeVisible()
      const shapes = await main.evaluate((root) => {
        const px = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
        return {
          rows: root.querySelectorAll('.fhc-skel-row').length,
          // The old slabs: square blocks from the first design.
          slabs: root.querySelectorAll('.fh-skel, .v3-skeleton').length,
          sharpest: Math.min(...Array.from(root.querySelectorAll('.fhc-skel'), px))
        }
      })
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
    await expect(page.locator('#fh-main').getByText('$45,900.00 in progress').first()).toBeVisible({ timeout: 30_000 })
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
    await expect(page.locator('#fh-main').getByText('$45,900.00 in progress').first()).toBeVisible({ timeout: 8_000 })
    await expect(line).toBeHidden({ timeout: 10_000 })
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
    await expect(page.locator('#fh-main').getByText('$45,900.00 in progress').first()).toBeVisible({ timeout: 10_000 })
    expect(drop.dropped).toBeGreaterThan(0)
    await expect(page.locator('#fh-main [role="alert"]')).toHaveCount(0)
    await page.waitForTimeout(2500)
    expect(await said()).toEqual([])
  })
})
