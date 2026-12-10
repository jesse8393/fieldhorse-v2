// Wave 2b of the UI and UX fixes, lane shell: the phone frame (the app
// bar, the gutter, motion, targets and focus). Each block names the
// finding it holds to.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }
const isPhone = (name: string) => name.startsWith('mobile')

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

/** A move inside the app, as a tap on a row makes it (history grows). */
async function moveTo(page: Page, to: string) {
  await page.evaluate((path) => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: path } })), to)
  await expect(page).toHaveURL(new RegExp(`${to.replace(/[/]/g, '\\/')}$`))
}

const box = async (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom) }
})

// native-feel-10: on a phone the pinned bar kept the wordmark on every
// screen, and Back sat in the page and scrolled away with it.
test.describe('the phone app bar carries Back and the title (native-feel-10)', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone app bar')

  for (const mode of ['day', 'night'] as const) {
    test(`a record's Back lives in the bar and stays under the thumb, ${mode}`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      await open(page, '/design/record')
      const header = page.locator('header.fh-app-header')
      await expect(page.getByRole('heading', { level: 1, name: 'Whitcomb garage slab' })).toBeVisible({ timeout: 30_000 })
      const back = header.getByRole('button', { name: 'Back to jobs' })
      await expect(back).toBeVisible()
      // One Back: the page draws none of its own on a phone.
      await expect(page.locator('#fh-main').getByRole('button', { name: /^Back/ })).toHaveCount(0)
      // The wordmark gives way; Search, the bell and Menu stay.
      await expect(header.locator('.fh-glass-wordmark')).toHaveCount(0)
      await expect(header.getByRole('button', { name: 'Search everything' })).toBeVisible()
      await expect(header.getByRole('button', { name: /^Notifications/ })).toBeVisible()
      await expect(header.getByRole('button', { name: 'Open workspace menu' })).toBeVisible()
      const backBox = await box(page, 'header.fh-app-header [data-app-bar-back]')
      expect(backBox.width).toBeGreaterThanOrEqual(44)
      expect(backBox.height).toBeGreaterThanOrEqual(44)
      // The chevron starts on the gutter, the large title's left edge.
      expect((await box(page, 'header.fh-app-header [data-app-bar-back] svg')).x).toBe(20)
      const bar = await box(page, 'header.fh-app-header')
      // The title in the bar waits until the large title has gone under it.
      const barTitle = header.locator('.fhs-header__title')
      await expect(barTitle).toHaveText('Whitcomb garage slab')
      await expect(barTitle).toHaveCSS('opacity', '0')

      await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'instant' }))
      await expect(barTitle).toHaveCSS('opacity', '1')
      await expect(back).toBeInViewport({ ratio: 1 })
      expect(await box(page, 'header.fh-app-header [data-app-bar-back]')).toEqual(backBox)
      // Nothing moves when the title swaps in: the bar keeps its height.
      expect((await box(page, 'header.fh-app-header')).height).toBe(bar.height)
      const title = await box(page, 'header.fh-app-header .fhs-header__title')
      expect(title.height).toBeLessThanOrEqual(24)
      await expect(barTitle).toHaveCSS('font-size', '17px')
      await expect(barTitle).toHaveCSS('font-weight', '600')
      await expect(barTitle).toHaveCSS('white-space', 'nowrap')
      await expect(barTitle).toHaveCSS('text-overflow', 'ellipsis')

      // Scrolled back up, the large title is the title again.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
      await expect(barTitle).toHaveCSS('opacity', '0')

      // Opened first, Back goes to the record's parent in its place.
      await back.click()
      await expect(page).toHaveURL(/\/jobs$/)
      await expect(header.locator('.fh-glass-wordmark')).toBeVisible()
      await expect(header.locator('[data-app-bar-back]')).toHaveCount(0)
    })
  }

  test('Compose takes Back in the bar, and Back and Escape return a step', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await open(page, '/jobs')
    await moveTo(page, '/compose')
    const header = page.locator('header.fh-app-header')
    const back = header.getByRole('button', { name: 'Back', exact: true })
    await expect(back).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#fh-main').getByRole('button', { name: 'Back', exact: true })).toHaveCount(0)
    await back.click()
    await expect(page).toHaveURL(/\/jobs$/)
    await moveTo(page, '/compose')
    await expect(back).toBeVisible()
    await page.locator('body').press('Escape')
    await expect(page).toHaveURL(/\/jobs$/)
  })

  test('the five dock roots keep the wordmark', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    const header = page.locator('header.fh-app-header')
    for (const path of ['/', '/jobs', '/invoices', '/schedule']) {
      await open(page, path)
      await expect(header.locator('.fh-glass-wordmark'), path).toBeVisible()
      await expect(header.locator('[data-app-bar-back]'), path).toHaveCount(0)
    }
  })
})

test.describe('the desktop keeps PageHeader\'s own Back (native-feel-10)', () => {
  test.skip(({ isMobile }) => isMobile, 'The desktop header')

  test('a record draws Back in the page at desktop widths', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/design/record')
    await expect(page.getByRole('heading', { level: 1, name: 'Whitcomb garage slab' })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#fh-main').getByRole('button', { name: 'Back to jobs' })).toBeVisible()
    await expect(page.locator('header.fh-app-header [data-app-bar-back]')).toHaveCount(0)
    await expect(page.locator('header.fh-app-header .fh-glass-wordmark')).toBeVisible()
  })
})

/** Where the words of the screen's first h1 start, in px from the left. */
const titleLeft = (page: Page) => page.locator('#fh-main h1').first().evaluate((el) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  return Math.round(range.getBoundingClientRect().left)
})

// craft-phone-14 (the shell's part): one gutter. The header and the dock
// sat 16 px from the edge while text started at 20 or 24.
test.describe('one gutter on a phone (craft-phone-14)', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone frame')

  test('the header and the dock line up with the page gutter', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.locator('.fhs-dock')).toBeVisible({ timeout: 30_000 })
    expect((await box(page, '.fh-glass-wordmark')).x).toBe(20)
    const dock = await box(page, '.fhs-dock')
    expect(dock.x).toBe(20)
    expect(dock.x + dock.width).toBe(PHONE.width - 20)
    // The last header button ends on the right gutter.
    const menu = await box(page, '.fhs-header__menu')
    expect(menu.x + menu.width).toBe(PHONE.width - 20)
    expect(await titleLeft(page)).toBe(20)
  })

  // Screens still on the older gutter token follow the one gutter.
  for (const path of ['/analytics', '/notes', '/import']) {
    test(`${path} starts its title on the gutter`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context)
      await open(page, path)
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      expect(await titleLeft(page)).toBe(20)
    })
  }
})

// nav-copy-3 (what was left): on a phone Workspace led with Schedule, which
// the dock already holds, and Timesheets and Team sat under the dock.
test.describe('Workspace leads with what people open most (nav-copy-3)', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone menu')

  for (const viewport of [PHONE, { width: 320, height: 568 }]) {
    test(`Customers, Timesheets, Tasks and Team show above the dock at ${viewport.width}x${viewport.height}`, async ({ context, page }) => {
      await page.setViewportSize(viewport)
      await signIn(context)
      await open(page, '/workspace')
      const menu = page.getByRole('navigation', { name: 'Workspace' })
      await expect(menu.getByRole('button', { name: 'Customers', exact: true })).toBeVisible({ timeout: 30_000 })
      const dockTop = (await box(page, '.fhs-dock')).y
      for (const name of ['Settings', 'Customers', 'Timesheets', 'Tasks', 'Team']) {
        const row = await menu.getByRole('button', { name, exact: true }).boundingBox()
        expect(Math.round(row!.y + row!.height), `${name} at ${viewport.width}`).toBeLessThanOrEqual(dockTop)
      }
      // The dock carries Schedule, so the menu does not repeat it.
      await expect(menu.getByRole('button', { name: 'Schedule', exact: true })).toHaveCount(0)
      await menu.getByRole('button', { name: 'Timesheets', exact: true }).click()
      await expect(page).toHaveURL(/\/timesheets$/)
    })
  }

  test('with the Inbox in the dock, Schedule stays in the menu', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context, { tables: { fh_org_settings: [{ engine_enabled: true }] } })
    await open(page, '/workspace')
    const menu = page.getByRole('navigation', { name: 'Workspace' })
    await expect(menu.getByRole('button', { name: 'Schedule', exact: true })).toBeVisible({ timeout: 30_000 })
  })
})

// native-feel-25: screens swapped with no movement, so going deeper and
// coming back looked the same.
type Slide = { direction: string | undefined; at: string }

/** Notes each view transition the page starts, and the way it slides. */
async function watchSlides(context: import('@playwright/test').BrowserContext, { noApi = false } = {}) {
  await context.addInitScript((remove) => {
    const w = window as unknown as { __slides: Slide[] }
    w.__slides = []
    const start = document.startViewTransition?.bind(document)
    if (remove || !start) {
      Object.defineProperty(document, 'startViewTransition', { value: undefined, configurable: true })
      return
    }
    document.startViewTransition = ((update: () => unknown) => {
      w.__slides.push({ direction: document.documentElement.dataset.screenMotion, at: location.pathname })
      return start(update)
    }) as typeof document.startViewTransition
  }, noApi)
}

const slides = (page: Page) => page.evaluate(() => (window as unknown as { __slides: Slide[] }).__slides)

/** The keyframes running on the new screen's picture, while it slides in. */
const slideIn = (page: Page) => page.evaluate(() => document.getAnimations()
  .filter((a) => (a.effect as KeyframeEffect | null)?.pseudoElement === '::view-transition-new(root)')
  .map((a) => ({ name: (a as CSSAnimation).animationName, duration: Number((a.effect as KeyframeEffect).getTiming().duration) })))

test.describe('a push slides in and Back slides out (native-feel-25)', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone widths')

  test('going deeper slides the new screen in from the right, Back the other way', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await watchSlides(context)
    await open(page, '/jobs')
    const row = page.locator('#fh-main a[href^="/jobs/c-"]').first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.click()
    await expect.poll(() => slideIn(page), { timeout: 2_000, intervals: [10] }).toEqual([{ name: 'fh-screen-in-right', duration: 180 }])
    await expect(page).toHaveURL(/\/jobs\/c-/)
    expect((await slides(page)).map((s) => s.direction)).toEqual(['forward'])

    await moveTo(page, '/design/record')
    await expect(page.locator('header.fh-app-header [data-app-bar-back]')).toBeVisible({ timeout: 30_000 })
    await page.locator('header.fh-app-header [data-app-bar-back]').click()
    await expect.poll(() => slideIn(page), { timeout: 2_000, intervals: [10] }).toEqual([{ name: 'fh-screen-in-left', duration: 180 }])
    await expect(page).toHaveURL(/\/jobs\/c-/)
    expect((await slides(page)).map((s) => s.direction)).toEqual(['forward', 'forward', 'back'])

    // A Back the phone itself draws (the iPhone's edge swipe, the browser's
    // Back) is left to it: no second slide on top of its own.
    await page.goBack()
    await expect(page).toHaveURL(/\/jobs$/)
    await page.waitForTimeout(300)
    expect((await slides(page)).length).toBe(3)
    // A tab or filter change on the same screen does not slide.
    await page.getByRole('tab', { name: /^Quotes/ }).first().click()
    await page.waitForTimeout(300)
    expect((await slides(page)).length).toBe(3)
  })

  // The slide never costs a tap: one made while it runs ends it and lands.
  test('a tap during the slide lands', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await watchSlides(context)
    await open(page, '/jobs')
    const search = await page.locator('header.fh-app-header').getByRole('button', { name: 'Search everything' }).boundingBox()
    await page.locator('#fh-main a[href^="/jobs/c-"]').first().click()
    await expect.poll(() => slideIn(page), { timeout: 2_000, intervals: [5] }).toHaveLength(1)
    await page.touchscreen.tap(search!.x + search!.width / 2, search!.y + search!.height / 2)
    await expect(page).toHaveURL(/\/search$/)
  })

  test('nothing slides with Reduce Motion on', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await watchSlides(context)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(page, '/jobs')
    await moveTo(page, '/design/record')
    await expect(page.getByRole('heading', { level: 1, name: 'Whitcomb garage slab' })).toBeVisible({ timeout: 30_000 })
    expect(await slides(page)).toEqual([])
  })

  test('without the API the screens still change', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await watchSlides(context, { noApi: true })
    await open(page, '/jobs')
    await moveTo(page, '/design/record')
    await page.locator('header.fh-app-header [data-app-bar-back]').click()
    await expect(page).toHaveURL(/\/jobs$/)
  })
})

test('a desktop does not slide (native-feel-25)', async ({ context, page }, testInfo) => {
  test.skip(isPhone(testInfo.project.name), 'The desktop')
  await page.setViewportSize(DESKTOP)
  await signIn(context)
  await watchSlides(context)
  await open(page, '/jobs')
  await moveTo(page, '/design/record')
  await expect(page.getByRole('heading', { level: 1, name: 'Whitcomb garage slab' })).toBeVisible({ timeout: 30_000 })
  expect(await slides(page)).toEqual([])
})

// a11y-5 (what was left): Back to Quotes, to the phone's Customers and to
// the Schedule put focus on the page heading, not on the row the person
// opened the next screen with.
const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null
  return { tag: el?.tagName.toLowerCase() ?? '', href: el?.getAttribute('href') ?? '', text: (el?.textContent ?? '').replace(/\s+/g, ' ').trim() }
})

test.describe('Back puts focus on the row the person came from (a11y-5)', () => {
  const lists = [
    { list: '/quotes', row: (p: Page) => p.locator('#fh-main a[href="/quotes/q-change"]').first(), opens: /\/quotes\/q-change$/ },
    { list: '/clients', row: (p: Page) => p.locator('#fh-main').getByRole('button', { name: /^Jeff Roy/ }).or(p.locator('#fh-main a[href="/clients/cl-1"]')).first(), opens: /\/clients\/cl-1$/ },
    { list: '/schedule', row: (p: Page) => p.locator('#fh-main').getByRole('button', { name: /Pour slab/ }).first(), opens: /\/schedule\/s1\/edit$/ }
  ]
  for (const { list, row, opens } of lists) {
    test(`Back to ${list}`, async ({ context, page }, testInfo) => {
      await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
      await signIn(context)
      await open(page, list)
      const control = row(page)
      await expect(control).toBeVisible({ timeout: 30_000 })
      const was = await control.evaluate((el) => ({ tag: el.tagName.toLowerCase(), href: el.getAttribute('href') ?? '', text: (el.textContent ?? '').replace(/\s+/g, ' ').trim() }))
      await control.focus()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(opens)
      await expect(page.locator('#fh-main h1').first()).toBeFocused({ timeout: 15_000 })
      await page.goBack()
      await expect(page).toHaveURL(new RegExp(`${list}$`))
      await expect.poll(() => focused(page), { timeout: 5_000 }).toEqual(was)
      // And it stays there: the screen does not take it back to its heading.
      await page.waitForTimeout(1_500)
      expect(await focused(page)).toEqual(was)
    })
  }
})
