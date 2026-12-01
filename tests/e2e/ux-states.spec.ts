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
