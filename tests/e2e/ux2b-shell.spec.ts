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

  // Under 360 px the bar kept 12 px ends while the text started at 20, so
  // the bar's Back chevron and the large title stood 8 px apart (review
  // of craft-phone-14). The dock keeps its 8 px ends there, so a crew's
  // Forecast and Schedule keep their words (craft-phone-x1).
  test('at 320 px the bar lines up with the page gutter too', async ({ context, page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await signIn(context)
    await open(page, '/design/record')
    await expect(page.getByRole('heading', { level: 1, name: 'Whitcomb garage slab' })).toBeVisible({ timeout: 30_000 })
    expect((await box(page, 'header.fh-app-header [data-app-bar-back] svg')).x).toBe(20)
    expect(await titleLeft(page)).toBe(20)
    for (const path of ['/design/record', '/jobs', '/']) {
      if (path !== '/design/record') await open(page, path)
      await expect(page.locator('.fhs-header__menu')).toBeVisible({ timeout: 30_000 })
      const menu = await box(page, '.fhs-header__menu')
      expect(menu.x + menu.width, path).toBe(320 - 20)
      // Every button in the bar still answers on 44 px.
      const small = await page.locator('header.fh-app-header').evaluate((bar) => Array.from(bar.querySelectorAll('a, button'))
        .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && (r.width < 44 || r.height < 44)).length)
      expect(small, path).toBe(0)
    }
    expect((await box(page, '.fh-glass-wordmark')).x).toBe(20)
  })

  test('at 320 px with a shift running, the bar\'s buttons keep 44 px', async ({ context, page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    const started = new Date(Date.now() - 2 * 3_600_000).toISOString()
    await signIn(context, { tables: { fh_time_punches: [{ id: 'tp-running', user_id: 'qa-user-1', contact_id: 'c-job1', punch_in_at: started, punch_out_at: null, break_minutes: 0, flagged: false, created_at: started, updated_at: started }] } })
    for (const path of ['/', '/design/record']) {
      await open(page, path)
      await expect(page.locator('.fh-onclock')).toBeVisible({ timeout: 30_000 })
      const menu = await box(page, '.fhs-header__menu')
      expect(menu.x + menu.width, path).toBe(320 - 20)
      const small = await page.locator('header.fh-app-header').evaluate((bar) => Array.from(bar.querySelectorAll('a:not(.fh-glass-wordmark), button'))
        .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && (r.width < 44 || r.height < 44)).length)
      expect(small, path).toBe(0)
    }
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

  // The review found both whole screens half shown at once partway
  // through, their words over each other. The old picture is gone by 40
  // percent of the slide and the new one shows only after that, so the two
  // never show together (a fade through).
  test('the two screens never show at once', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await watchSlides(context)
    await open(page, '/jobs')
    const row = page.locator('#fh-main a[href^="/jobs/c-"]').first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    /** Each picture's opacity at each keyframe, while the slide runs. */
    const fades = () => page.evaluate(() => document.getAnimations()
      .map((a) => a.effect as KeyframeEffect | null)
      .filter((e): e is KeyframeEffect => !!e && /::view-transition-(old|new)\(root\)/.test(e.pseudoElement ?? ''))
      .map((e) => ({ picture: e.pseudoElement!.includes('old') ? 'old' : 'new', steps: e.getKeyframes().filter((k) => k.opacity !== undefined).map((k) => [Math.round(Number(k.computedOffset) * 100), Number(k.opacity)]) })))
    const neverTogether = async () => {
      await expect.poll(async () => (await fades()).length, { timeout: 2_000, intervals: [5] }).toBe(2)
      const both = await fades()
      const old = both.find((f) => f.picture === 'old')!.steps
      const next = both.find((f) => f.picture === 'new')!.steps
      // The old one has reached 0 by 40 percent; the new one is still 0 there.
      expect(old.find(([at]) => at > 0 && at <= 40)?.[1], JSON.stringify(old)).toBe(0)
      expect(next.find(([at]) => at >= 40 && at < 100)?.[1], JSON.stringify(next)).toBe(0)
      expect(next.at(-1)?.[1], JSON.stringify(next)).toBe(1)
      await page.waitForTimeout(400)
    }
    // A push, then Back.
    await row.click()
    await neverTogether()
    await moveTo(page, '/design/record')
    const back = page.locator('header.fh-app-header [data-app-bar-back]')
    await expect(back).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(400)
    await back.click()
    await neverTogether()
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

  // A mouse or a trackpad (an iPad upright with its keyboard) is hit
  // tested against the pictures while they show, so its click landed on
  // the page's root and was lost: Money's All filter, clicked as the list
  // slid back in, did nothing. The click reaches what is under the pointer.
  test('a mouse click during the slide lands', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await watchSlides(context)
    await open(page, '/jobs')
    const search = await page.locator('header.fh-app-header').getByRole('button', { name: 'Search everything' }).boundingBox()
    await page.locator('#fh-main a[href^="/jobs/c-"]').first().click()
    await expect.poll(() => slideIn(page), { timeout: 2_000, intervals: [5] }).toHaveLength(1)
    await page.mouse.click(search!.x + search!.width / 2, search!.y + search!.height / 2)
    await expect(page).toHaveURL(/\/search$/)
  })

  // A move asked for while a slide still waits to make its own lands after
  // it, never before: the last move asked for is the screen on show.
  for (const [first, second] of [['/design/record', '/jobs'], ['/design/record', '/compose']] as const) {
    test(`a move to ${second} right after one to ${first} ends on ${second}`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context)
      await watchSlides(context)
      await open(page, '/jobs')
      await expect(page.locator('#fh-main a[href^="/jobs/c-"]').first()).toBeVisible({ timeout: 30_000 })
      await page.evaluate(([a, b]) => {
        window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: a } }))
        window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: b } }))
      }, [first, second])
      await page.waitForTimeout(800)
      await expect(page).toHaveURL(new RegExp(`${second.replace(/[/]/g, '\\/')}$`))
      // And Back goes to the first move's screen, as the order of the moves says.
      await page.goBack()
      await expect(page).toHaveURL(new RegExp(`${first.replace(/[/]/g, '\\/')}$`))
    })
  }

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

// native-feel-23 (the shell's part, all but the Settings Rates tab): a
// handful of controls were still under 44 px on a side.
type Target = { path: string; name: string; find: (page: Page) => import('@playwright/test').Locator; open?: (page: Page) => Promise<void> }

const TARGETS: Target[] = [
  { path: '/import', name: 'the Automation and developer setup disclosure', find: (p) => p.locator('#fh-main summary', { hasText: 'Automation and developer setup' }) },
  ...['Jobber', 'HubSpot', 'Generic CSV'].map((label): Target => ({ path: '/import', name: `the ${label} choice`, find: (p) => p.locator('#fh-main').getByRole('button', { name: label, exact: true }) })),
  { path: '/import', name: 'the Open customers link', find: (p) => p.locator('#fh-main').getByRole('link', { name: 'Open customers' }) },
  {
    path: '/import',
    name: 'the Open lead workspace link',
    find: (p) => p.locator('#fh-main').getByRole('link', { name: 'Open lead workspace' }),
    open: async (p) => { await p.locator('#fh-main summary', { hasText: 'Automation and developer setup' }).click() }
  },
  { path: '/inbox', name: 'the Support page link', find: (p) => p.locator('#fh-main').getByRole('link', { name: 'Support page' }) },
  ...['Privacy', 'Terms', 'Support'].map((label): Target => ({ path: '/learn', name: `the footer's ${label}`, find: (p) => p.getByRole('navigation', { name: 'Legal and help' }).getByRole('link', { name: label, exact: true }) })),
  { path: '/privacy', name: 'the support email', find: (p) => p.locator('.fh-legal main a[href^="mailto:"]').first() },
  { path: '/terms', name: 'the support email', find: (p) => p.locator('.fh-legal main a[href^="mailto:"]').first() },
  { path: '/support', name: 'the support email', find: (p) => p.locator('main a[href^="mailto:"]').first() }
]

test.describe('every control is at least 44 px (native-feel-23)', () => {
  test.skip(({ isMobile }) => !isMobile, 'Touch sizes')
  // A box is measured on the phone's device pixels (2.625 to a CSS pixel on
  // the Pixel 7), so a control 44 px tall can read 43.8 or 44.2 by where it
  // sits. Under half a pixel short is that rounding, as smallTargets allows
  // below; a pixel short is a real miss.
  const FLOOR = 44 - 0.5

  for (const viewport of [PHONE, { width: 430, height: 932 }, { width: 820, height: 1180 }]) {
    test(`at ${viewport.width}x${viewport.height}`, async ({ context, page }) => {
      await page.setViewportSize(viewport)
      await signIn(context)
      const small: string[] = []
      let at = ''
      for (const target of TARGETS) {
        if (target.path !== at) {
          await page.goto(target.path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
          at = target.path
        }
        await target.open?.(page)
        const control = target.find(page)
        await expect(control, `${target.name} on ${target.path}`).toBeVisible({ timeout: 30_000 })
        const r = (await control.boundingBox())!
        if (r.width < FLOOR || r.height < FLOOR) small.push(`${target.name} on ${target.path}: ${r.width.toFixed(1)}x${r.height.toFixed(1)}`)
      }
      // Reports' Log miles, where the iPad drew it 39 tall.
      await page.goto('/analytics', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const miles = page.locator('#fh-main').getByRole('button', { name: 'Log miles' })
      await expect(miles).toBeVisible({ timeout: 30_000 })
      const m = (await miles.boundingBox())!
      if (m.width < FLOOR || m.height < FLOOR) small.push(`Log miles on /analytics: ${m.width.toFixed(1)}x${m.height.toFixed(1)}`)
      expect(small).toEqual([])
    })
  }
})

// native-feel-23, links inside a sentence: each takes a tap 44 px tall on
// every line it spans, its sentence keeps its lines, and its keyboard ring
// still sits close around its words instead of across the lines beside it.
const INLINE_LINKS = [
  { path: '/privacy', name: 'the support email', find: (p: Page) => p.locator('.fh-legal main a[href^="mailto:"]').first() },
  { path: '/inbox', name: 'the Support page link', find: (p: Page) => p.locator('#fh-main').getByRole('link', { name: 'Support page' }) },
  { path: '/import', name: 'the Open customers link', find: (p: Page) => p.locator('#fh-main').getByRole('link', { name: 'Open customers' }) }
]

type Rect = { top: number; bottom: number; left: number; right: number }

test.describe('a link inside a sentence takes a 44 px tap and keeps a close ring (native-feel-23)', () => {
  for (const { path, name, find } of INLINE_LINKS) {
    test(`${name} on ${path}`, async ({ context, page }, testInfo) => {
      await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
      await signIn(context)
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const link = find(page)
      await expect(link).toBeVisible({ timeout: 30_000 })
      await link.scrollIntoViewIfNeeded()

      // The sentence's lines and words sit where they would with no band:
      // a class on the link turns the band off.
      const layout = () => link.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        const words = range.getBoundingClientRect()
        const block = el.closest('p, li')!.getBoundingClientRect()
        return [words.left - block.left, words.top - block.top, block.width, block.height].map((n) => Math.round(n * 10) / 10)
      })
      const withBand = await layout()
      await link.evaluate((el) => el.classList.add('no-band'))
      const without = await layout()
      await link.evaluate((el) => { el.removeAttribute('class') })
      expect(withBand, 'nothing moves').toEqual(without)

      // A keyboard focus, so the ring shows.
      await link.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      const ring = await link.evaluate((el) => {
        const s = getComputedStyle(el)
        const reach = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth)
        const range = document.createRange()
        range.selectNodeContents(el)
        const words = [...range.getClientRects()].filter((r) => r.width > 0)
        // One ring per line the link spans, around that line's box.
        return {
          focusVisible: el.matches(':focus-visible'),
          lines: [...el.getClientRects()].map((box) => {
            const mid = (box.top + box.bottom) / 2
            const on = words.filter((w) => w.top < mid && w.bottom > mid)
            const text: Rect = {
              top: Math.min(...on.map((w) => w.top)),
              bottom: Math.max(...on.map((w) => w.bottom)),
              left: Math.min(...on.map((w) => w.left)),
              right: Math.max(...on.map((w) => w.right))
            }
            return {
              width: box.width,
              height: box.height,
              // How far the ring's outer edge reaches past the words on each side.
              past: [text.top - (box.top - reach), (box.bottom + reach) - text.bottom, text.left - (box.left - reach), (box.right + reach) - text.right]
            }
          })
        }
      })
      expect(ring.focusVisible).toBe(true)
      expect(ring.lines.length).toBeGreaterThan(0)
      for (const line of ring.lines) {
        expect(line.height, 'tap height on each line').toBeGreaterThanOrEqual(44)
        expect(line.width, 'tap width on each line').toBeGreaterThanOrEqual(44)
        // 2 px off the words and 2 px of ring, with a pixel to spare: never
        // across the line above or below.
        for (const past of line.past) expect(past, 'the ring reaches past the words by').toBeLessThanOrEqual(5)
      }
    })
  }
})

// a11y-5 (what was left): Back to Quotes, to the phone's Customers and to
// the Schedule put focus on the page heading, not on the row the person
// opened the next screen with.
const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null
  return { tag: el?.tagName.toLowerCase() ?? '', href: el?.getAttribute('href') ?? '', text: (el?.textContent ?? '').replace(/\s+/g, ' ').trim() }
})

// The mock's visit starts two hours from now, which is tomorrow in the
// browser's zone (America/Chicago) late in its evening, when the day view
// shows no visit. This one is today at midday there, whatever the hour.
function visitToday() {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const start = new Date(`${day}T17:30:00Z`)
  return {
    id: 's1', user_id: 'qa-user-1', contact_id: 'c-job1', title: 'Pour slab, crew A', description: 'Bellevue site',
    start_at: start.toISOString(), end_at: new Date(start.getTime() + 4 * 3_600_000).toISOString(), created_at: new Date(start.getTime() - 86_400_000).toISOString()
  }
}

test.describe('Back puts focus on the row the person came from (a11y-5)', () => {
  const lists = [
    { list: '/quotes', row: (p: Page) => p.locator('#fh-main a[href="/quotes/q-change"]').first(), opens: /\/quotes\/q-change$/ },
    { list: '/clients', row: (p: Page) => p.locator('#fh-main').getByRole('button', { name: /^Jeff Roy/ }).or(p.locator('#fh-main a[href="/clients/cl-1"]')).first(), opens: /\/clients\/cl-1$/ },
    // A visit on the desktop board is a link to its screen (craft-wide-10).
    { list: '/schedule', row: (p: Page) => p.locator('#fh-main').getByRole('button', { name: /Pour slab/ }).or(p.locator('#fh-main').getByRole('link', { name: /Pour slab/ })).first(), opens: /\/schedule\/s1\/edit$/ }
  ]
  for (const { list, row, opens } of lists) {
    test(`Back to ${list}`, async ({ context, page }, testInfo) => {
      await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
      await signIn(context, list === '/schedule' ? { tables: { fh_schedule: [visitToday()] } } : {})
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

  // Two rows with the same words (two quotes alike but for their ids):
  // Back lands on the one the person opened, not the first of the two.
  test('Back to a row that reads like another lands on the one opened', async ({ context, page }, testInfo) => {
    await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString()
    const quote = {
      user_id: 'qa-user-1', client_id: 'cl-1', origin_contact_id: null, title: 'Garage slab', amount: 9200, status: 'sent',
      scope_text: null, terms_text: null, exclusions_text: null, job_type: null, sent_at: at, expires_at: null,
      change_request_note: null, change_requested_at: null, approved_version_id: null, lead_id: null, job_id: null,
      created_at: at, updated_at: at, fh_clients: { id: 'cl-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.com', address: '412 Burkitt Station Rd' }
    }
    await signIn(context, { tables: { fh_quotes: [{ ...quote, id: 'q-twin-a' }, { ...quote, id: 'q-twin-b' }] } })
    await open(page, '/quotes')
    const rows = page.locator('#fh-main a[href^="/quotes/q-twin-"]')
    await expect(rows).toHaveCount(2, { timeout: 30_000 })
    const names = await rows.evaluateAll((links) => links.map((a) => (a.getAttribute('aria-label') || a.textContent || '').replace(/\s+/g, ' ').trim()))
    expect(names[0]).toBe(names[1])
    const second = rows.nth(1)
    const href = await second.getAttribute('href')
    await second.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`${href}$`))
    await expect(page.locator('#fh-main h1').first()).toBeFocused({ timeout: 15_000 })
    await page.goBack()
    await expect(page).toHaveURL(/\/quotes$/)
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('href')), { timeout: 5_000 }).toBe(href)
  })
})

// ---- Part 2: the desktop and tablet frame ---------------------------------

const IPAD_UPRIGHT = { width: 820, height: 1180 }

// craft-wide-4: an iPad upright (744 to 899 px) got the phone app
// stretched. The content takes its wide composition from 744 px; only the
// chrome (the dock, or the top bar) waits for 900 px.
test.describe('the tablet tier starts at 744 px (craft-wide-4)', () => {
  test.skip(({ isMobile }) => isMobile, 'Tablet widths, on the desktop project')

  test('upright, the dock stays and the content column takes the whole width', async ({ context, page }) => {
    await signIn(context)
    for (const width of [744, 820, 834, 899]) {
      await page.setViewportSize({ width, height: 1180 })
      for (const path of ['/', '/clients', '/invoices']) {
        await open(page, path)
        await expect(page.getByRole('navigation', { name: 'Primary' }).locator('.fhs-dock__item').first(), `${width} ${path}`).toBeVisible()
        await expect(page.locator('.fh-glass-nav'), `${width} ${path}`).toBeHidden()
        const inner = await box(page, '.fh-app__main-inner')
        expect(inner.width, `${width} ${path}`).toBe(await page.evaluate(() => document.body.clientWidth))
        expect(await page.evaluate(() => matchMedia('(min-width: 744px)').matches), `${width}`).toBe(true)
      }
    }
    await page.setViewportSize({ width: 900, height: 1180 })
    await open(page, '/')
    await expect(page.locator('.fh-glass-nav')).toBeVisible()
  })

  // Upright, a screen at the reading width centred a 720 px column, so
  // the bar's Back chevron sat on the gutter and the large title 43 px in
  // from it (review of native-feel-10). The title sits under its Back.
  test('upright, a screen\'s title starts under the bar\'s Back', async ({ context, page }) => {
    await signIn(context)
    for (const width of [744, 820, 899]) {
      await page.setViewportSize({ width, height: 1180 })
      for (const path of ['/workspace', '/notifications', '/shortcuts']) {
        await open(page, path)
        await expect(page.locator('#fh-main h1').first(), `${width} ${path}`).toBeVisible({ timeout: 30_000 })
        const chevron = (await box(page, 'header.fh-app-header [data-app-bar-back] svg')).x
        expect(chevron, `${width} ${path}`).toBe(20)
        expect(await titleLeft(page), `${width} ${path}`).toBe(chevron)
      }
    }
  })
})

// craft-wide-12: on a desktop each screen drew its own title: nine left
// edges, three sizes, a different distance under the top bar on almost
// every screen. PageHeader is the one desktop header now: the title at
// 30 / 600 on the page gutter, the same distance under the top bar, one
// action at the right, inside one of three widths.
test.describe('one page header and three widths on a desktop (craft-wide-12)', () => {
  test.skip(({ isMobile }) => isMobile, 'The desktop frame')

  // The screen, the width it takes and whether it has Back.
  const SCREENS: [string, number, boolean][] = [
    ['/design/record', 720, true],
    ['/workspace', 1080, true],
    ['/notifications', 720, true],
    ['/shortcuts', 720, true],
    ['/import', 1080, true],
    ['/analytics', 1440, false],
  ]

  for (const mode of ['day', 'night'] as const) {
    test(`every title starts on the gutter, the same distance under the bar, ${mode}`, async ({ context, page }) => {
      await page.setViewportSize(DESKTOP)
      await signIn(context, { mode })
      const tops = new Set<string>()
      for (const [path, width, hasBack] of SCREENS) {
        await open(page, path)
        const head = page.locator('#fh-main .fhc-pagehead').first()
        await expect(head, path).toBeVisible({ timeout: 30_000 })
        const title = head.locator('h1')
        await expect(title, path).toHaveCSS('font-size', '30px')
        await expect(title, path).toHaveCSS('font-weight', '600')
        const m = await page.evaluate(() => {
          const h = document.querySelector('#fh-main .fhc-pagehead') as HTMLElement
          const page = h.parentElement as HTMLElement
          const bar = document.querySelector('header.fh-app-header')!.getBoundingClientRect()
          const t = h.querySelector('h1')!.getBoundingClientRect()
          const first = (h.querySelector('button[aria-label^="Back"]') ?? h.querySelector('h1'))!.getBoundingClientRect()
          const p = page.getBoundingClientRect()
          const room = document.body.clientWidth
          return { gutter: Math.round(t.left - p.left), pageWidth: Math.round(p.width), pageLeft: Math.round(p.left), room, headTop: Math.round(first.top - bar.bottom), titleTop: Math.round(t.top - bar.bottom) }
        })
        // On the gutter, inside its width, centred in the room there is.
        expect(m.gutter, path).toBe(28)
        expect(m.pageWidth, path).toBe(Math.min(width, m.room))
        expect(m.pageLeft, path).toBe(Math.round((m.room - m.pageWidth) / 2))
        // The header starts the same distance under the top bar everywhere,
        // and the title sits under Back on a pushed screen.
        expect(m.headTop, path).toBe(32)
        tops.add(`${hasBack}:${m.titleTop}`)
        // One Back at most, in the header.
        await expect(head.getByRole('button', { name: /^Back/ }), path).toHaveCount(hasBack ? 1 : 0)
      }
      expect([...tops].sort(), 'one title top for each kind of screen').toEqual(['false:32', 'true:80'])
    })
  }

  test('the top bar and the page share the gutter', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/analytics')
    await expect(page.locator('#fh-main .fhc-pagehead h1')).toBeVisible({ timeout: 30_000 })
    const mark = await box(page, 'header.fh-app-header .fh-glass-wordmark')
    const title = await box(page, '#fh-main .fhc-pagehead h1')
    expect(mark.x).toBe(28)
    expect(title.x).toBe(mark.x)
  })

  // The review: on the Account view the Appearance switch stretched to
  // 664 px, the company's hairline ran 16 px past the section rules at
  // each end, and Delete my account started 8 px left of the gutter.
  test('the Account view keeps one edge and one inset', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/workspace?view=account')
    await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible({ timeout: 30_000 })
    const m = await page.evaluate(() => {
      const r = (s: string) => document.querySelector(s)!.getBoundingClientRect()
      const words = (el: Element) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().left }
      const del = Array.from(document.querySelectorAll('.fhws-foot button')).find((b) => /Delete my account/.test(b.textContent ?? ''))!
      return { track: r('.fhs-mode__track').width, who: r('.fhws-who'), rule: r('.fhws-help'), foot: r('.fhws-foot'), title: words(document.querySelector('#fh-main h1')!), signOut: words(document.querySelector('.fhws-signout')!), del: words(del) }
    })
    expect(m.track).toBeLessThanOrEqual(360)
    expect([m.who.left, m.who.right]).toEqual([m.rule.left, m.rule.right])
    expect([m.foot.left, m.foot.right]).toEqual([m.rule.left, m.rule.right])
    expect(Math.round(m.del)).toBe(Math.round(m.title))
    expect(Math.round(m.signOut)).toBe(Math.round(m.title))
  })

  test('the action is one 44 px button at the right of the title', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/notifications')
    const head = page.locator('#fh-main .fhc-pagehead')
    const action = head.locator('.fhc-pagehead__action').getByRole('button', { name: 'Mark all read' })
    await expect(action).toBeVisible({ timeout: 30_000 })
    const a = await box(page, '#fh-main .fhc-pagehead__action button')
    const h = await box(page, '#fh-main .fhc-pagehead')
    expect(a.height).toBeGreaterThanOrEqual(44)
    expect(h.x + h.width - (a.x + a.width)).toBe(28)
  })
})

// a11y-m1: on an iPad held sideways the desktop build kept controls sized
// for a mouse: 20 px sort headings with a customer row 10 px under them,
// 27 px aging links, 36 px Export CSV, 41 px Day, Week and Month. With a
// finger (pointer: coarse) every control answers on 44 px or more on its
// short side; a mouse sees no change.
test.describe('every control takes a finger on an iPad on its side (a11y-m1)', () => {
  test.skip(({ isMobile }) => isMobile, 'iPad landscape, on the desktop project')
  test.use({ hasTouch: true, viewport: { width: 1366, height: 1024 } })

  /** Each control in view whose area that answers a tap is under 44 px on its short side. */
  async function smallTargets(page: Page) {
    return page.evaluate(() => {
      const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=switch], [role=checkbox], [role=link], [role=option]'
      const out: string[] = []
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
        if (!el.checkVisibility() || el.closest('[aria-hidden="true"]')) continue
        const r = el.getBoundingClientRect()
        if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue
        // A link inside a sentence is exempt (WCAG 2.5.8).
        const p = el.parentElement
        if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && p && (p.innerText || '').trim().length > (el.innerText || '').trim().length + 12) continue
        let w = r.width
        let h = r.height
        const label = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${el.id}"]`) : null)
        if (label) { const l = label.getBoundingClientRect(); w = Math.max(w, l.width); h = Math.max(h, l.height) }
        // What answers a tap reaches past the box when a band or a
        // pseudo element widens it: walk out from the middle until a tap
        // would land on something else.
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const mine = (x: number, y: number) => { const hit = document.elementFromPoint(x, y); return !!hit && (hit === el || el.contains(hit)) }
        const reach = (dx: number, dy: number) => { let d = 0; while (d < 40 && mine(cx + dx * (d + 1), cy + dy * (d + 1))) d++; return d }
        if (mine(cx, cy)) {
          h = Math.max(h, reach(0, -1) + reach(0, 1) + 1)
          w = Math.max(w, reach(-1, 0) + reach(1, 0) + 1)
        }
        if (Math.min(w, h) < 44 - 0.5) {
          const name = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 30)
          out.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(w)}x${Math.round(h)}`)
        }
      }
      return out
    })
  }

  // The review found the shared build controls still small on the other
  // build screens: the filter pills on /activity, Save note, Parse with AI,
  // Archive and Delete on /notes, the trade filter on /subs.
  for (const path of ['/clients', '/invoices', '/jobs/c-job1', '/schedule', '/clients/cl-1', '/notes', '/activity', '/subs']) {
    test(`${path} answers a finger on 44 px`, async ({ context, page }) => {
      await signIn(context)
      await open(page, path)
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(1500)
      expect(await smallTargets(page)).toEqual([])
    })
  }

  // A visit under 44 minutes was drawn 40 px tall on the board (its
  // shortest drawn length), under a finger's 44. The mock's own visit is
  // that short from 6 to 6:44 pm in Central time, when only its last
  // minutes fall on the next day; this one is 20 minutes at midday today.
  test('a short visit on the Schedule board answers a finger on 44 px', async ({ context, page }) => {
    const visit = visitToday()
    visit.end_at = new Date(new Date(visit.start_at).getTime() + 20 * 60_000).toISOString()
    await signIn(context, { tables: { fh_schedule: [visit] } })
    await open(page, '/schedule')
    const block = page.locator('#fh-main').getByRole('link', { name: /^Pour slab, crew A, / }).first()
    await expect(block).toBeVisible({ timeout: 30_000 })
    expect(Math.round((await block.boundingBox())!.height)).toBeGreaterThanOrEqual(44)
  })

  test('a tap just under a Customers heading sorts, and opens no customer', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/clients')
    const sort = page.locator('.fh-build-sort').first()
    await expect(sort).toBeVisible({ timeout: 30_000 })
    // 6 px under the word itself, where the first customer row began.
    const words = await sort.evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); const r = range.getBoundingClientRect(); return { x: r.x, bottom: r.bottom } })
    await page.touchscreen.tap(words.x + 8, words.bottom + 6)
    await expect(page).toHaveURL(/\/clients$/)
  })
})

test.describe('a mouse sees the desktop build as it was (a11y-m1)', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop with a mouse')

  test('the sort headings and the view switch keep their size with a fine pointer', async ({ context, page }) => {
    await page.setViewportSize({ width: 1366, height: 1024 })
    await signIn(context)
    await open(page, '/clients')
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false)
    await expect(page.locator('.fh-build-sort').first()).toBeVisible({ timeout: 30_000 })
    expect(Math.round((await box(page, '.fh-build-sort')).height)).toBeLessThan(44)
  })
})

// nav-copy-14: on a desktop Customers and Reports sat behind More, the bar
// ran in another order than the phone's dock, and the initials opened the
// same page as More.
test.describe('the desktop bar carries Customers and Reports, and the initials open the account (nav-copy-14)', () => {
  test.skip(({ isMobile }) => isMobile, 'The desktop header')

  for (const mode of ['day', 'night'] as const) {
    test(`one click to Customers and Reports, in the phone's order, ${mode}`, async ({ context, page }) => {
      await page.setViewportSize(DESKTOP)
      await signIn(context, { mode })
      await open(page, '/')
      const nav = page.getByRole('navigation', { name: 'Primary' })
      await expect(nav.getByRole('link', { name: 'Today', exact: true })).toBeVisible({ timeout: 30_000 })
      expect((await nav.getByRole('link').allInnerTexts()).map((l) => l.trim())).toEqual(['Today', 'Jobs', 'Money', 'Schedule', 'Customers', 'Reports', 'More'])
      await nav.getByRole('link', { name: 'Customers', exact: true }).click()
      await expect(page).toHaveURL(/\/clients$/)
      await expect(nav.getByRole('link', { name: 'Customers', exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(nav.getByRole('link', { name: /^More/ })).not.toHaveAttribute('aria-current', 'page')
      await nav.getByRole('link', { name: 'Reports', exact: true }).click()
      await expect(page).toHaveURL(/\/analytics$/)
      await expect(nav.getByRole('link', { name: 'Reports', exact: true })).toHaveAttribute('aria-current', 'page')
      // More still names the rest of its screens.
      await open(page, '/settings')
      await expect(nav.getByRole('link', { name: /^More/ })).toHaveAttribute('aria-current', 'page')
      await expect(nav.getByRole('link', { name: /^More/ })).toHaveAccessibleName('More Settings')
    })
  }

  test('More holds the rest; the initials open the account', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/jobs')
    const nav = page.getByRole('navigation', { name: 'Primary' })
    await nav.getByRole('link', { name: 'More', exact: true }).click()
    await expect(page).toHaveURL(/\/workspace$/)
    const menu = page.getByRole('navigation', { name: 'Workspace' })
    await expect(menu.getByRole('button', { name: 'Timesheets', exact: true })).toBeVisible({ timeout: 30_000 })
    for (const name of ['Customers', 'Reports', 'Schedule']) await expect(menu.getByRole('button', { name, exact: true })).toHaveCount(0)

    // They are named for what they open (the review of nav-copy-14).
    await expect(page.getByRole('button', { name: 'Open workspace menu' })).toHaveCount(0)
    const initials = page.getByRole('button', { name: 'Account', exact: true })
    await initials.click()
    await expect(page).toHaveURL(/\/workspace\?view=account$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()
    // The company, how the app looks, and Sign out; not More's list.
    await expect(page.locator('.fhws-who__company')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Night' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0)
    await expect(initials).toHaveAttribute('aria-current', 'page')
    await expect(nav.getByRole('link', { name: /^More/ })).not.toHaveAttribute('aria-current', 'page')
    // It took More's place, so Back returns to the screen both were opened on.
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page).toHaveURL(/\/jobs$/)
  })

  // With the Inbox on and a shift running, the fuller bar pushed the mark
  // off the left edge from 900 to 1280 px, and More lost the screen's name
  // from 1280 to 1439 px (the review of nav-copy-14). The bar steps its
  // words and padding back instead, measured, before anything is pushed
  // out or run under, and keeps More's name from 1280 px.
  const started = new Date(Date.now() - 2 * 3_600_000 - 14 * 60_000).toISOString()
  const shift = {
    id: 'tp-running', user_id: 'qa-user-1', contact_id: 'c-job1', punch_in_at: started, punch_out_at: null,
    punch_in_lat: null, punch_in_lon: null, punch_in_accuracy_m: null, punch_out_lat: null, punch_out_lon: null, punch_out_accuracy_m: null,
    hourly_rate: null, break_minutes: 0, notes: null, flagged: false, flag_reason: null, approved_at: null, approved_by: null, created_at: started, updated_at: started
  }
  // From which width More names the screen beside it: with the Inbox and
  // a shift's clock both in the bar, 1280 px leaves the name no room
  // without taking the tabs' own, so there it steps back and More lights.
  const SETUPS = {
    'the Inbox on': { tables: { fh_org_settings: [{ engine_enabled: true }] }, named: 1280 },
    'a shift running': { tables: { fh_time_punches: [shift] }, named: 1280 },
    'the Inbox on and a shift running': { tables: { fh_org_settings: [{ engine_enabled: true }], fh_time_punches: [shift] }, named: 1366 }
  }
  for (const [setup, { tables, named }] of Object.entries(SETUPS)) {
    test(`the bar holds every tab without crowding from 900 px, ${setup}`, async ({ context, page }) => {
      await signIn(context, { tables })
      for (const width of [900, 1024, 1280, 1366, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        for (const path of ['/settings', '/timesheets', '/jobs']) {
          await open(page, path)
          await expect(page.locator('.fh-glass-nav').getByRole('link', { name: 'Reports', exact: true })).toBeVisible({ timeout: 30_000 })
          if ('fh_org_settings' in tables) await expect(page.locator('.fh-glass-nav').getByRole('link', { name: 'Inbox', exact: true })).toBeVisible()
          if ('fh_time_punches' in tables) await expect(page.locator('.fh-onclock')).toBeVisible()
          await page.waitForTimeout(150)
          const m = await page.evaluate(() => {
            const r = (s: string) => document.querySelector(s)!.getBoundingClientRect()
            const links = Array.from(document.querySelectorAll('.fh-glass-nav > a'), (a) => a.getBoundingClientRect())
            const shown = Array.from(document.querySelector('.fhs-header__actions')!.children, (el) => el.getBoundingClientRect()).filter((b) => b.width > 0)
            const here = document.querySelector('.fh-glass-nav__here')
            const header = document.querySelector('.fh-glass-header')!
            return {
              mark: r('.fh-glass-wordmark').left,
              menu: r('.fhs-header__menu').right,
              tabsEnd: Math.max(...links.map((b) => b.right)),
              tabsStart: Math.min(...links.map((b) => b.left)),
              markEnd: r('.fh-glass-wordmark').right,
              actions: Math.min(...shown.map((b) => b.left)),
              crumb: here && getComputedStyle(here).display !== 'none' && getComputedStyle(here).visibility === 'visible' ? here.getBoundingClientRect().right : null,
              overflow: header.scrollWidth - header.clientWidth
            }
          })
          const at = `${path} at ${width} px`
          expect(m.mark, `${at}: the mark on the gutter`).toBeGreaterThanOrEqual(28 - 0.5)
          expect(m.menu, `${at}: the initials on the gutter`).toBeLessThanOrEqual(width - 28 + 0.5)
          expect(m.tabsStart, `${at}: the tabs clear of the mark`).toBeGreaterThanOrEqual(m.markEnd + 8)
          expect(m.tabsEnd + 8, `${at}: the tabs clear of the actions`).toBeLessThanOrEqual(m.actions + 0.5)
          expect(m.overflow, at).toBeLessThanOrEqual(1)
          // More names a screen under it, clear of the actions.
          if (path === '/timesheets' && width >= named) {
            expect(m.crumb, `${at}: More names Timesheets`).not.toBeNull()
            expect(m.crumb! + 8, `${at}: the name clear of the actions`).toBeLessThanOrEqual(m.actions + 0.5)
          }
        }
      }
    })
  }
})

// craft-wide-9: slash, question mark and Escape answered, but j, k and the
// arrows did nothing in a list, g then a letter went nowhere and n did
// not start New.
test.describe('the rest of the desktop keys (craft-wide-9)', () => {
  test.skip(({ isMobile }) => isMobile, 'A desktop keyboard')

  const focused = (page: Page) => page.evaluate(() => {
    const el = document.activeElement as HTMLAnchorElement | null
    return el && el.matches('#fh-main a[href]') ? el.getAttribute('href') : null
  })

  test('j and k, then the arrows, move through a list and Enter opens the row', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    await page.locator('body').press('j')
    const first = await focused(page)
    expect(first).toBeTruthy()
    await page.keyboard.press('j')
    const second = await focused(page)
    expect(second).toBeTruthy()
    expect(second).not.toBe(first)
    await page.keyboard.press('k')
    expect(await focused(page)).toBe(first)
    await page.keyboard.press('ArrowDown')
    expect(await focused(page)).toBe(second)
    await page.keyboard.press('ArrowUp')
    expect(await focused(page)).toBe(first)
    // The highlighted row shows a ring.
    expect(await page.evaluate(() => document.activeElement!.matches(':focus-visible'))).toBe(true)
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`${first!.replace(/[/?]/g, (c) => `\\${c}`)}$`))
  })

  test('g then a letter goes to a tab, and n starts New', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    for (const [letter, path] of [['c', /\/clients$/], ['r', /\/analytics$/], ['m', /\/invoices$/], ['s', /\/schedule$/], ['j', /\/jobs$/], ['t', /127\.0\.0\.1:\d+\/$/]] as const) {
      await page.keyboard.press('g')
      await page.keyboard.press(letter)
      await expect(page, letter).toHaveURL(path)
    }
    await page.keyboard.press('n')
    await expect(page).toHaveURL(/\/new$/)
    // The bar's tabs and New name their keys.
    await expect(page.locator('.fh-glass-nav').getByRole('link', { name: 'Jobs', exact: true })).toHaveAttribute('title', 'Jobs (G then J)')
    await expect(page.locator('header.fh-app-header').getByRole('link', { name: 'New', exact: true })).toHaveAttribute('title', 'New (N)')
  })

  // The review: G then I opened the Inbox while it was off, the shortcuts
  // screen listed it, and a crew member's Crew tab named no key.
  test('g goes only to a tab the bar carries, and names it there', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.fh-glass-nav').getByRole('link', { name: 'Inbox', exact: true })).toHaveCount(0)
    await page.locator('body').press('g')
    await page.keyboard.press('i')
    await page.waitForTimeout(400)
    await expect(page).toHaveURL(/\/jobs$/)
    await open(page, '/shortcuts')
    await expect(page.getByText('Go to Jobs', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Go to Inbox', { exact: true })).toHaveCount(0)
  })

  test('a crew member\'s Crew tab names its G key', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context, { role: 'crew' })
    await open(page, '/crew')
    const crew = page.locator('.fh-glass-nav').getByRole('link', { name: 'Crew', exact: true })
    await expect(crew).toHaveAttribute('title', 'Crew (G then T)', { timeout: 30_000 })
    await open(page, '/shortcuts')
    await expect(page.getByText('Go to Crew', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Go to Money', { exact: true })).toHaveCount(0)
  })

  test('a letter typed in a field stays in the field', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await open(page, '/clients')
    const search = page.getByPlaceholder(/Search customers/)
    await search.click()
    await page.keyboard.type('gnjk')
    await expect(search).toHaveValue('gnjk')
    // Still on Customers (the search keeps its words in the address).
    await expect(page).toHaveURL(/\/clients(\?q=gnjk)?$/)
  })
})
