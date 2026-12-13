// The navigation lane of the December UI and UX re-audit: the dock, the
// header and the More menu (Workspace). Each block names the finding it
// holds to.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'
import { installMock } from '../../scripts/qa-mock.mjs'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

function inShell(context: BrowserContext) {
  return context.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    w.FieldhorseNative = { platform: 'ios', version: '1.0.0' }
    w.ReactNativeWebView = { postMessage() {} }
  })
}

// native-feel-19 and a11y-17: help, the privacy policy, the terms and the
// app version are reachable from inside the app, in the same place for
// every role.
test.describe('Help in Workspace', () => {
  for (const role of ['owner', 'crew']) {
    test(`a ${role} finds Support, Quick guides, Privacy, Terms and the version`, async ({ context, page }, testInfo) => {
      await page.setViewportSize(testInfo.project.name.startsWith('mobile') ? PHONE : DESKTOP)
      await signIn(context, { role })
      await inShell(context)
      await open(page, '/workspace')
      const help = page.getByRole('region', { name: 'Help' })
      for (const [name, href] of [['Support', '/support'], ['Quick guides', '/learn'], ['Privacy policy', '/privacy'], ['Terms of service', '/terms']]) {
        await expect(help.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
      }
      await expect(help.getByText('Version 1.0.0')).toBeVisible()
      await help.getByRole('link', { name: 'Privacy policy', exact: true }).click()
      await expect(page).toHaveURL(/\/privacy$/)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    })
  }

  // Help sits at the end of Workspace, so on a phone the row is tapped
  // with the page scrolled. Its page opens at its title, and Back comes
  // back to Workspace, not the screen before it.
  test('each Help page opens at its top, and Back returns to Workspace', async ({ context, page }, testInfo) => {
    test.setTimeout(90_000)
    await page.setViewportSize(testInfo.project.name.startsWith('mobile') ? PHONE : DESKTOP)
    await signIn(context)
    await open(page, '/jobs')
    for (const [name, path] of [['Privacy policy', '/privacy'], ['Terms of service', '/terms'], ['Quick guides', '/learn'], ['Support', '/support']]) {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/workspace' } })))
      await expect(page).toHaveURL(/\/workspace$/)
      // Settled: the shell has put focus on its heading.
      await expect.poll(() => focusIs(page), { timeout: 15_000 }).toBe('h1 Workspace')
      const row = page.getByRole('region', { name: 'Help' }).getByRole('link', { name, exact: true })
      await row.scrollIntoViewIfNeeded()
      await row.click()
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      await expect(page.locator('h1:visible').first(), name).toBeInViewport()
      expect(await page.evaluate(() => window.scrollY), name).toBe(0)
      await page.goBack()
      await expect(page, name).toHaveURL(/\/workspace$/)
      // Back where the person was: Help, with the row they opened on show.
      await expect(row, name).toBeInViewport({ timeout: 10_000 })
      await page.goBack()
      await expect(page, name).toHaveURL(/\/jobs$/)
    }
  })
})

// craft-phone-7: a plus means New and nothing else; Capture has one glyph
// wherever it shows (the dock coin, the Today tile, the desktop header).
test('Capture has one glyph and the plus belongs to New alone', async ({ context, page }, testInfo) => {
  const phone = testInfo.project.name.startsWith('mobile')
  await page.setViewportSize(phone ? PHONE : DESKTOP)
  await signIn(context)
  await open(page, '/')
  const tile = page.getByRole('button', { name: 'Capture update' })
  await expect(tile).toBeVisible({ timeout: 30_000 })
  const glyph = (scope: ReturnType<Page['locator']>) => scope.locator('svg').first().getAttribute('class')
  const tileGlyph = (await glyph(tile))?.match(/lucide-[a-z-]+/)?.[0]
  expect(tileGlyph).toBeTruthy()
  const capture = phone
    ? page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /Capture/ })
    : page.locator('.fh-glass-header').getByRole('button', { name: /Capture/ })
  expect(await glyph(capture)).toContain(tileGlyph!)
  const pluses = await page.locator('.fh-glass-header svg.lucide-plus, .fhs-dock svg.lucide-plus').evaluateAll((svgs) =>
    svgs.map((svg) => svg.closest('a, button')?.getAttribute('aria-label')))
  expect(pluses).toEqual(['New'])
})

test('the phone dock marks the current screen and accepts a tap on the Capture caption', async ({ context, page }) => {
  await page.setViewportSize(PHONE)
  await signIn(context)
  await open(page, '/jobs')
  const dock = page.getByRole('navigation', { name: 'Primary' })
  const jobs = dock.getByRole('link', { name: 'Jobs', exact: true })
  await expect(jobs).toHaveAttribute('aria-current', 'page')
  await expect(jobs.locator('.fhs-dock__dot')).toBeVisible()
  await expect(jobs.locator('.fhs-dock__dot')).toHaveCSS('opacity', '1')
  const capture = dock.getByRole('button', { name: /Capture/ })
  await capture.getByText('Capture', { exact: true }).click()
  await expect(page).toHaveURL(/\/capture$/)
})

const ENGINE_ON = { fh_org_settings: [{ engine_enabled: true }] }

async function dockLabels(page: Page) {
  const dock = page.getByRole('navigation', { name: 'Primary' })
  await expect(dock.getByRole('link').first()).toBeVisible({ timeout: 30_000 })
  return dock.evaluate((nav) => [...nav.querySelectorAll('.fhs-dock__side')].map((side) =>
    [...side.querySelectorAll('a')].map((a) => a.querySelector('.fhs-dock__label')?.textContent ?? '')))
}

// craft-wide-5: with the Inbox on, an iPad's dock keeps Schedule; it has
// the room for the desktop's main list, three tabs each side of the coin.
test.describe('the dock on a tablet', () => {
  for (const width of [744, 820, 899]) {
    test(`keeps Schedule beside the Inbox at ${width} px`, async ({ context, page }) => {
      await page.setViewportSize({ width, height: 1180 })
      await signIn(context, { tables: ENGINE_ON })
      await open(page, '/jobs')
      await expect.poll(() => dockLabels(page)).toEqual([['Today', 'Jobs', 'Money'], ['Schedule', 'Inbox', 'Customers']])
      const dock = page.getByRole('navigation', { name: 'Primary' })
      await dock.getByRole('link', { name: 'Schedule', exact: true }).click()
      await expect(page).toHaveURL(/\/schedule$/)
      await expect(dock.getByRole('link', { name: 'Schedule', exact: true })).toHaveAttribute('aria-current', 'page')
    })
  }

  test('a phone keeps its four tabs', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context, { tables: ENGINE_ON })
    await open(page, '/jobs')
    await expect.poll(() => dockLabels(page)).toEqual([['Today', 'Jobs'], ['Money', 'Inbox']])
  })
})

test('a manager\'s tablet dock stays balanced with the Inbox off', async ({ context, page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await signIn(context, { role: 'manager' })
  await open(page, '/jobs')
  // In the phone's order (nav-copy-14).
  await expect.poll(() => dockLabels(page)).toEqual([['Today', 'Jobs'], ['Money', 'Schedule']])
})

// craft-wide-8: on a desktop More is laid out for the width, groups side
// by side, with Settings and Sign out on the first screen.
test.describe('Workspace on a desktop', () => {
  for (const viewport of [DESKTOP, { width: 1180, height: 820 }, { width: 1920, height: 1080 }]) {
    test(`shows every row without scrolling at ${viewport.width}x${viewport.height}`, async ({ context, page }) => {
      await page.setViewportSize(viewport)
      await signIn(context)
      await open(page, '/workspace')
      const menu = page.getByRole('navigation', { name: 'Workspace' })
      // Customers is a tab of the bar now; More holds the rest (nav-copy-14).
      await expect(menu.getByRole('button', { name: 'Timesheets', exact: true })).toBeVisible({ timeout: 30_000 })
      const rows = page.locator('.fhws').getByRole('button').or(page.locator('.fhws').getByRole('link'))
      const boxes = await rows.evaluateAll((els) => els.map((el) => {
        const r = el.getBoundingClientRect()
        return { name: (el.textContent || '').trim(), bottom: Math.round(r.bottom) }
      }))
      const below = boxes.filter((b) => b.bottom > viewport.height).map((b) => `${b.name} at ${b.bottom}`)
      expect(below).toEqual([])
      for (const name of ['Settings', 'Sign out']) {
        await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
      }
      // The groups sit side by side, not in one column.
      const tops = await page.locator('.fhws-group__title').evaluateAll((els) => els.slice(0, 3).map((el) => Math.round(el.getBoundingClientRect().top)))
      expect(new Set(tops).size).toBe(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
    })
  }
})

// nav-copy-14: on a desktop the header shows where you are when the
// screen lives under More.
test.describe('More lights on its screens on a desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'The desktop header')

  test('More is current on every screen it leads to, and only there', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    const nav = page.getByRole('navigation', { name: 'Primary' })
    const more = nav.getByRole('link', { name: /^More/ })
    for (const [path, here] of [['/workspace', ''], ['/settings', 'Settings'], ['/team', 'Team'], ['/timesheets', 'Timesheets'], ['/notes', 'Notes'], ['/bid', 'Quote builder'], ['/tasks', 'Tasks'], ['/subs', 'Subs']]) {
      await open(page, path)
      await expect(more, path).toHaveAttribute('aria-current', 'page')
      // It names the screen it has open.
      await expect(more, path).toHaveAccessibleName(here ? `More ${here}` : 'More')
      expect(await nav.locator('[aria-current="page"]').count(), path).toBe(1)
    }
    // The name never runs into the header's buttons at 1280.
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page, '/notes')
    const gap = await page.evaluate(() => {
      const name = document.querySelector('.fh-glass-nav__here')!.getBoundingClientRect()
      const actions = document.querySelector('.fhs-header__actions')!.getBoundingClientRect()
      return actions.left - name.right
    })
    expect(gap).toBeGreaterThan(16)
    await page.setViewportSize(DESKTOP)
    // Customers and Reports are tabs of the bar (nav-copy-14).
    for (const [path, lit] of [['/', 'Today'], ['/jobs', 'Jobs'], ['/schedule', 'Schedule'], ['/invoices', 'Money'], ['/clients', 'Customers'], ['/clients/cl-1', 'Customers'], ['/analytics', 'Reports']]) {
      await open(page, path)
      await expect(more, path).not.toHaveAttribute('aria-current', 'page')
      await expect(nav.getByRole('link', { name: lit, exact: true }), path).toHaveAttribute('aria-current', 'page')
    }
    // New and the bell are not in the bar: each lights on its own screen.
    const header = page.locator('header.fh-app-header')
    for (const [path, control] of [['/notifications', header.getByRole('button', { name: /^Notifications/ })], ['/new', header.getByRole('link', { name: 'New', exact: true })]] as const) {
      await open(page, path)
      await expect(more, path).not.toHaveAttribute('aria-current', 'page')
      await expect(control, path).toHaveAttribute('aria-current', 'page')
      expect(await header.locator('[aria-current="page"]').count(), path).toBe(1)
    }
  })
})

// nav-copy-3: on a phone the way to Customers, Timesheets, Team and
// Settings is labelled, shows as current on every screen it leads to, and
// Settings shows on Workspace without a scroll.
test.describe('the phone menu control', () => {
  test('reads Menu with the company mark and lights on its screens', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    const menu = page.getByRole('button', { name: 'Open workspace menu' })
    await open(page, '/')
    await expect(menu).toBeVisible()
    await expect(menu.getByText('Menu', { exact: true })).toBeVisible()
    await expect(menu.locator('.fhc-monogram')).toBeVisible()
    const box = await menu.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    for (const path of ['/workspace', '/clients', '/clients/cl-1', '/analytics', '/settings', '/team', '/timesheets', '/notes', '/tasks', '/bid', '/subs']) {
      await open(page, path)
      await expect(menu, path).toHaveAttribute('aria-current', 'page')
    }
    for (const path of ['/', '/jobs', '/invoices', '/schedule', '/notifications']) {
      await open(page, path)
      await expect(menu, path).not.toHaveAttribute('aria-current', 'page')
    }
  })

  test('Settings shows on Workspace without a scroll', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await open(page, '/workspace')
    const settings = page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Settings', exact: true })
    await expect(settings).toBeVisible()
    const bottom = (await settings.boundingBox())!.y + (await settings.boundingBox())!.height
    const dockTop = await page.locator('.fhs-dock').evaluate((el) => el.getBoundingClientRect().top)
    expect(bottom).toBeLessThanOrEqual(dockTop)
    await settings.click()
    await expect(page).toHaveURL(/\/settings$/)
  })
})

// nav-copy-8 (our part: New, the dock and the menu): a role is never shown
// a control that bounces them home.
test.describe('every control a role sees opens', () => {
  test('a manager\'s New rows all open their screen', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context, { role: 'manager' })
    await open(page, '/new')
    const rows = page.getByRole('list', { name: 'What to create' }).getByRole('link')
    await expect(rows.first()).toBeVisible({ timeout: 30_000 })
    const hrefs = await rows.evaluateAll((links) => links.map((a) => a.getAttribute('href') || ''))
    expect(hrefs).not.toContain('/clients/new')
    for (const href of hrefs) {
      await open(page, '/new')
      await page.locator(`a[href="${href}"]`).click()
      await page.waitForTimeout(400)
      expect(new URL(page.url()).pathname, href).toBe(href.split('?')[0])
    }
  })

  for (const role of ['crew', 'foreman']) {
    test(`a ${role}'s dock opens their home and lights it`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context, { role })
      await open(page, '/jobs')
      const dock = page.getByRole('navigation', { name: 'Primary' })
      const home = dock.getByRole('link', { name: 'Crew', exact: true })
      await expect(home).toHaveAttribute('href', '/crew')
      await expect(dock.getByRole('link', { name: 'Today', exact: true })).toHaveCount(0)
      await home.click()
      await expect(page).toHaveURL(/\/crew$/)
      await expect(dock.locator('[aria-current="page"]')).toHaveCount(1)
      await expect(home).toHaveAttribute('aria-current', 'page')
    })

    test(`a ${role}'s desktop bar opens their home and lights it`, async ({ context, page }, testInfo) => {
      test.skip(testInfo.project.name.startsWith('mobile'), 'The desktop bar')
      await page.setViewportSize(DESKTOP)
      await signIn(context, { role })
      await open(page, '/jobs')
      const bar = page.getByRole('navigation', { name: 'Primary' })
      const home = bar.getByRole('link', { name: 'Crew', exact: true })
      await expect(home).toHaveAttribute('href', '/crew')
      await expect(bar.getByRole('link', { name: 'Today', exact: true })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Fieldhorse home' })).toHaveAttribute('href', '/crew')
      await home.click()
      await expect(page).toHaveURL(/\/crew$/)
      await expect(home).toHaveAttribute('aria-current', 'page')
      await expect(bar.getByRole('link', { name: /^More/ })).not.toHaveAttribute('aria-current', 'page')
      await expect(bar.locator('[aria-current="page"]')).toHaveCount(1)
    })

    test(`Workspace does not offer a ${role} the company's Activity`, async ({ context, page }) => {
      await signIn(context, { role })
      await open(page, '/workspace')
      const menu = page.getByRole('navigation', { name: 'Workspace' })
      await expect(menu.getByRole('button', { name: 'Team', exact: true })).toBeVisible({ timeout: 30_000 })
      await expect(menu.getByRole('button', { name: 'Activity', exact: true })).toHaveCount(0)
    })
  }

  test('a manager is still offered Activity', async ({ context, page }) => {
    await signIn(context, { role: 'manager' })
    await open(page, '/workspace')
    await expect(page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Activity', exact: true })).toBeVisible({ timeout: 30_000 })
  })
})

// states-6: a first tap on a tab answers at once. The tab lights and the
// screen shows its loading shape while its code arrives, and a screen
// whose code is already in never flashes that shape.
test.describe('a first tap on a tab', () => {
  test('lights the tab and shows the loading shape at once', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await context.route(/\/src\/screens\/Invoices\.tsx/, async (route) => {
      await held
      await route.continue()
    })
    await open(page, '/')
    const dock = page.getByRole('navigation', { name: 'Primary' })
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    const money = dock.getByRole('link', { name: 'Money', exact: true })
    await money.click()
    const answered = await page.evaluate(() => new Promise<{ lit: boolean; shape: boolean }>((resolve) => {
      const started = performance.now()
      const check = () => {
        const lit = document.querySelector('.fhs-dock a[href="/invoices"]')?.getAttribute('aria-current') === 'page'
        const shape = Boolean(document.querySelector('#fh-main .fh-route-fallback'))
        if ((lit && shape) || performance.now() - started > 150) resolve({ lit, shape })
        else requestAnimationFrame(check)
      }
      check()
    }))
    expect(answered).toEqual({ lit: true, shape: true })
    // React hides, not removes, what a boundary covers: read the one on show.
    await expect(page.locator('.fh-route-fallback:visible')).toContainText('Money')
    release()
    await expect(page.locator('.fh-route-fallback')).toHaveCount(0, { timeout: 30_000 })
    await expect(money).toHaveAttribute('aria-current', 'page')

    // A screen already in hand swaps without the loading shape.
    await page.evaluate(() => {
      const w = window as unknown as { __shape: boolean }
      w.__shape = false
      new MutationObserver(() => { if (document.querySelector('.fh-route-fallback')) w.__shape = true })
        .observe(document.body, { childList: true, subtree: true })
    })
    await dock.getByRole('link', { name: 'Today', exact: true }).click()
    await expect(page).toHaveURL(/\/$/)
    await money.click()
    await expect(page).toHaveURL(/\/invoices$/)
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => (window as unknown as { __shape: boolean }).__shape)).toBe(false)
  })

  test('on a desktop the header tab answers the same way', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await context.route(/\/src\/screens\/Schedule\.tsx/, async (route) => {
      await held
      await route.continue()
    })
    await open(page, '/')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    const tab = page.locator('.fh-glass-nav').getByRole('link', { name: 'Schedule', exact: true })
    // A click that opens a new tab leaves this page as it is.
    await tab.click({ modifiers: ['ControlOrMeta'] })
    await page.waitForTimeout(300)
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('.fh-route-fallback')).toHaveCount(0)
    await expect(tab).not.toHaveAttribute('aria-current', 'page')
    await tab.click()
    await expect(tab).toHaveAttribute('aria-current', 'page', { timeout: 150 })
    await expect(page.locator('.fh-route-fallback:visible')).toContainText('Schedule', { timeout: 150 })
    release()
    await expect(page.locator('.fh-route-fallback')).toHaveCount(0, { timeout: 30_000 })
  })
})

// craft-phone-m5: the crew and foreman dock is balanced around Capture.
test.describe('a field role\'s dock', () => {
  for (const role of ['crew', 'foreman']) {
    test(`is balanced around Capture for a ${role}`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context, { role })
      await open(page, '/crew')
      await expect.poll(() => dockLabels(page).then((sides) => sides.map((side) => side.length))).toEqual([2, 2])
      const centers = await page.evaluate(() => {
        const mid = (el: Element) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 }
        return {
          tabs: [...document.querySelectorAll('.fhs-dock__item')].map(mid),
          coin: mid(document.querySelector('.fhs-dock__coin')!)
        }
      })
      const [a, b, c, d] = centers.tabs
      expect(Math.abs((centers.coin - b) - (c - centers.coin))).toBeLessThanOrEqual(1)
      expect(Math.abs((b - a) - (d - c))).toBeLessThanOrEqual(1)
      // Every label shows: none gives way to icons alone at 390 px.
      await expect(page.locator('.fhs-dock.is-icons-only')).toHaveCount(0)
    })
  }
})

// craft-wide-17: keyboard focus in the top bar runs left to right.
test('focus in the top bar runs left to right', async ({ context, page }, testInfo) => {
  const phone = testInfo.project.name.startsWith('mobile')
  await page.setViewportSize(phone ? PHONE : DESKTOP)
  await signIn(context)
  await open(page, '/jobs')
  await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
  await page.locator('body').focus()
  const stops: { name: string; x: number }[] = []
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab')
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || !el.closest('header.fh-app-header')) return null
      const r = el.getBoundingClientRect()
      return { name: el.getAttribute('aria-label') || (el.textContent || '').trim(), x: Math.round(r.left) }
    })
    if (stop) stops.push(stop)
    else if (stops.length) break
  }
  // The initials open the menu on a phone and the account on a desktop.
  expect(stops.map((s) => s.name)).toContain(phone ? 'Open workspace menu' : 'Account')
  for (let i = 1; i < stops.length; i++) {
    expect(stops[i].x, JSON.stringify(stops)).toBeGreaterThan(stops[i - 1].x)
  }
})

// native-feel-22: switching dock tabs does not pile entries into Back, and
// a tap on the tab you are on returns its screen to the top. Today stays
// under the other tabs, as a phone app's first tab does: Back from any tab
// returns to Today, and only then leaves the app.
test('the dock switches tabs in place and its current tab scrolls to the top', async ({ context, page }) => {
  await page.setViewportSize(PHONE)
  await signIn(context)
  await open(page, '/')
  const dock = page.getByRole('navigation', { name: 'Primary' })
  const length = () => page.evaluate(() => window.history.length)
  const before = await length()
  for (const [name, url] of [['Jobs', /\/jobs$/], ['Money', /\/invoices$/], ['Schedule', /\/schedule$/], ['Jobs', /\/jobs$/]] as const) {
    await dock.getByRole('link', { name, exact: true }).click()
    await expect(page).toHaveURL(url)
  }
  // Leaving Today adds one step; the tabs after it take each other's place.
  expect(await length()).toBe(before + 1)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  // Today's own tab goes back to it the same way, adding nothing.
  for (const [name, url] of [['Money', /\/invoices$/], ['Schedule', /\/schedule$/], ['Today', /\/$/], ['Jobs', /\/jobs$/]] as const) {
    await dock.getByRole('link', { name, exact: true }).click()
    await expect(page).toHaveURL(url)
  }
  expect(await length()).toBe(before + 1)

  await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
  // Once the screen has settled (its own arrival puts it at the top).
  await expect(page.locator('#fh-main [aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 })
  await expect(async () => {
    await page.evaluate(() => {
      document.body.style.minHeight = '3000px'
      window.scrollTo({ top: 400, behavior: 'instant' })
    })
    await page.waitForTimeout(200)
    expect(await page.evaluate(() => window.scrollY)).toBe(400)
  }).toPass({ timeout: 10_000 })
  await dock.getByRole('link', { name: 'Jobs', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  expect(await length()).toBe(before + 1)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)

  // From a record, a tab still adds a step, so Back returns to the record.
  await open(page, '/jobs/c-job1')
  const onRecord = await length()
  await page.goto('/invoices/inv-1', { waitUntil: 'domcontentloaded' })
  await expect(dock).toBeVisible({ timeout: 30_000 })
  await dock.getByRole('link', { name: 'Schedule', exact: true }).click()
  await expect(page).toHaveURL(/\/schedule$/)
  expect(await length()).toBeGreaterThan(onRecord)
  await page.goBack()
  await expect(page).toHaveURL(/\/invoices\/inv-1$/)
})

// a11y-16: "Weather unavailable" meets 4.5 to 1 without opacity.
test.describe('the weather slot when the forecast cannot load', () => {
  test.skip(({ isMobile }) => isMobile, 'The desktop topbars')
  for (const mode of ['day', 'night'] as const) {
    test(`reads at 4.5 to 1 or more in ${mode}`, async ({ context, page }) => {
      await page.setViewportSize(DESKTOP)
      await signIn(context, { mode })
      await context.route('https://api.open-meteo.com/**', (route) => route.abort())
      for (const path of ['/schedule', '/clients', '/jobs/c-job1']) {
        await open(page, path)
        const text = page.getByText('Weather unavailable', { exact: true }).first()
        await expect(text, path).toBeVisible({ timeout: 30_000 })
        expect(await contrastOf(text), `${path} in ${mode}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})

/** The text of the screen's main heading, without a closing full stop. */
function headingOf(page: Page) {
  return page.locator('#fh-main h1').first().evaluate((h) => (h as HTMLElement).innerText.replace(/\s+/g, ' ').trim().replace(/\.$/, ''))
}

// nav-copy-15: one name per screen. The More row, the tab title and the
// heading agree, on a phone and on a desktop. Notes too, since the rename
// pass (docs/design/naming.md).
test.describe('one name per screen', () => {
  test('each More row opens a screen titled and headed with its label', async ({ context, page }, testInfo) => {
    test.setTimeout(180_000)
    const phone = testInfo.project.name.startsWith('mobile')
    await page.setViewportSize(phone ? PHONE : DESKTOP)
    await signIn(context)
    await open(page, '/workspace')
    const menu = page.getByRole('navigation', { name: 'Workspace' })
    await expect(menu.getByRole('button').first()).toBeVisible({ timeout: 30_000 })
    const labels = (await menu.locator('.fhws-row__label').allTextContents()).map((l) => l.trim())
    expect(labels.length).toBeGreaterThan(10)
    const off: string[] = []
    for (const label of labels) {
      await open(page, '/workspace')
      await menu.getByRole('button', { name: label, exact: true }).click()
      await expect(page).not.toHaveURL(/\/workspace$/)
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      await expect.poll(() => page.title()).not.toBe('Workspace · Fieldhorse')
      const [heading, title] = [await headingOf(page), await page.title()]
      if (heading !== label || title !== `${label} · Fieldhorse`) off.push(`${label}: heading ${heading}, title ${title}`)
    }
    expect(off).toEqual([])
  })

  test('a screen\'s tab title is its heading', async ({ context, page }, testInfo) => {
    const phone = testInfo.project.name.startsWith('mobile')
    await page.setViewportSize(phone ? PHONE : DESKTOP)
    await signIn(context)
    const off: string[] = []
    for (const path of ['/schedule/new', '/team/invite', '/clients/merge', '/quotes/q-quote/approve', '/jobs/c-job1/follow-up', '/compose', '/import', '/subs', '/bid', '/pour-window', '/no-such-screen']) {
      await open(page, path)
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      const heading = await headingOf(page)
      const expected = `${heading} · Fieldhorse`
      await expect.poll(() => page.title(), path).not.toBe('')
      const title = await page.title()
      if (title !== expected) off.push(`${path}: heading ${heading}, title ${title}`)
    }
    expect(off).toEqual([])
  })
})

/** Where focus is: "h1 <text>" for the screen's heading, "a <href>", or what else holds it. */
function focusIs(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return 'body'
    const where = el.closest('#fh-main') ? '' : ' outside the screen'
    if (el.tagName === 'H1') return `h1 ${el.innerText.replace(/\s+/g, ' ').trim()}${where}`
    if (el.tagName === 'A') return `a ${new URL((el as HTMLAnchorElement).href).pathname}${where}`
    return `${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') || el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40)}${where}`
  })
}

// a11y-5: focus lands in the same place on every screen. Opening a record
// puts it on the record's heading; Back puts it on the row the person came
// from, a link or a button (wave 2b: the list's heading was a miss on
// Quotes and the phone's Customers). Never on nothing.
test.describe('focus on a new screen', () => {
  test('Money panels focus their heading on open and return', async ({ context, page }, testInfo) => {
    await page.setViewportSize(testInfo.project.name.startsWith('mobile') ? PHONE : DESKTOP)
    await signIn(context)
    await open(page, '/invoices')
    const all = page.getByRole('link', { name: /^All invoices/ })
    const overview = page.getByRole('heading', { name: 'Money', exact: true })
    const panel = page.getByRole('heading', { name: 'All invoices', exact: true })
    await all.click()
    await expect(panel).toBeFocused()
    await page.goBack()
    await expect(overview).toBeFocused()
    await all.click()
    await expect(panel).toBeFocused()
    await page.getByRole('button', { name: 'Back to Money' }).click()
    await expect(overview).toBeFocused()
  })

  for (const [list, record, text] of [
    ['/jobs', '/jobs/c-job1', 'Slab + trench'],
    ['/quotes', '/quotes/q-quote', 'Parking lot repour'],
    ['/clients', '/clients/cl-1', 'Jeff Roy'],
    ['/leads', '/leads/l-lead1', 'Vintage Burkitt'],
    ['/invoices', '/invoices/inv1', 'Progress draw 1']
  ]) {
    test(`opening ${record} from ${list} and coming Back`, async ({ context, page }, testInfo) => {
      test.setTimeout(90_000)
      const phone = testInfo.project.name.startsWith('mobile')
      await page.setViewportSize(phone ? PHONE : DESKTOP)
      await signIn(context)
      await open(page, list)
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      // The row's link, or on a desktop table the row's button.
      const opener = page.locator(`#fh-main a[href="${record}"]:visible`)
        .or(page.locator('#fh-main button:visible').filter({ hasText: text }))
        .first()
      await expect(opener).toBeVisible({ timeout: 30_000 })
      await opener.focus()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(new RegExp(`${record}$`))
      await expect.poll(() => focusIs(page), { timeout: 15_000 }).toMatch(/^h1 /)
      expect(await focusIs(page)).not.toContain('outside the screen')
      await page.goBack()
      await expect(page).toHaveURL(new RegExp(`${list}$`))
      const esc = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      await expect.poll(() => focusIs(page), { timeout: 15_000 }).toMatch(new RegExp(`^(a ${esc(record)}|button .*${esc(text.split(' ')[0])}.*)$`))
      expect(await focusIs(page)).not.toContain('outside the screen')
    })
  }

  // A record still being read shows its name in a heading of its own
  // (RecordLoading, states-14). Focus goes there first, and when the record
  // is read and the screen's own heading takes its place, focus follows it
  // instead of falling to nothing.
  test('a record that loads slowly hands focus to its own heading', async ({ context, page }, testInfo) => {
    test.setTimeout(90_000)
    const phone = testInfo.project.name.startsWith('mobile')
    await page.setViewportSize(phone ? PHONE : DESKTOP)
    await signIn(context)
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await context.route(/\/rest\/v1\/fh_contacts\?.*id=eq\.c-job1/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      await held
      await route.fallback()
    })
    await open(page, '/jobs')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    const opener = page.locator('#fh-main a[href="/jobs/c-job1"]:visible')
      .or(page.locator('#fh-main button:visible').filter({ hasText: 'Slab + trench' }))
      .first()
    await expect(opener).toBeVisible({ timeout: 30_000 })
    await opener.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/jobs\/c-job1$/)
    // While the record is read, focus is on the name the loading screen shows.
    await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('fhc-recload__name') ?? false), { timeout: 15_000 }).toBe(true)
    release()
    await expect(page.locator('.fhc-recload__name')).toHaveCount(0, { timeout: 30_000 })
    await expect.poll(() => focusIs(page), { timeout: 15_000 }).toBe('h1 Slab + trench')
  })

  test('a tab in the bar or the dock moves focus to the new screen\'s heading', async ({ context, page }, testInfo) => {
    const phone = testInfo.project.name.startsWith('mobile')
    await page.setViewportSize(phone ? PHONE : DESKTOP)
    await signIn(context)
    await open(page, '/')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    const bar = page.getByRole('navigation', { name: 'Primary' })
    const tab = bar.getByRole('link', { name: 'Money', exact: true })
    await tab.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/invoices$/)
    await expect.poll(() => focusIs(page), { timeout: 15_000 }).toBe('h1 Money')
  })

  // One rule in the shell, with no screen keeping a copy of its own: New
  // and Workspace take focus on a move like any screen, a fresh load of
  // either leaves it where the browser puts it as every screen does, and
  // Back from a Help page, which opens outside the shell, comes to its row.
  test('New and Workspace follow the shell\'s rule, Help pages included', async ({ context, page }, testInfo) => {
    test.setTimeout(90_000)
    await page.setViewportSize(testInfo.project.name.startsWith('mobile') ? PHONE : DESKTOP)
    await signIn(context)
    for (const [path, heading] of [['/new', 'New'], ['/workspace', 'Workspace']]) {
      await open(page, path)
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(500)
      expect(await focusIs(page), `a fresh load of ${path}`).toBe('body')
      await open(page, '/jobs')
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      await page.evaluate((to) => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to } })), path)
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      await expect.poll(() => focusIs(page), { timeout: 15_000 }).toBe(`h1 ${heading}`)
    }
    const row = page.getByRole('region', { name: 'Help' }).getByRole('link', { name: 'Privacy policy', exact: true })
    await row.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/privacy$/)
    // The policy is on show, and the shell is gone.
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#fh-main')).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(/\/workspace$/)
    await expect.poll(() => focusIs(page), { timeout: 15_000 }).toBe('a /privacy')
  })

  test('a screen that puts focus in its first field keeps it there', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await open(page, '/leads')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/leads/new' } })))
    await expect(page).toHaveURL(/\/leads\/new$/)
    await page.waitForTimeout(1500)
    expect(await focusIs(page)).toMatch(/^(input|textarea|select) /)
  })
})

/** Tabs through the screen and lists each stop less than half on show when focused. */
async function hiddenStops(page: Page) {
  const hidden: string[] = []
  await page.locator('body').focus()
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    await page.waitForTimeout(250)
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return null
      const r = el.getBoundingClientRect()
      let seen = 0
      let all = 0
      for (let fx = 0.1; fx < 1; fx += 0.2) {
        for (let fy = 0.1; fy < 1; fy += 0.2) {
          all++
          const x = r.left + r.width * fx
          const y = r.top + r.height * fy
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
          const hit = document.elementFromPoint(x, y)
          if (hit && (hit === el || el.contains(hit) || hit.contains(el) || (hit.closest('label') as HTMLLabelElement | null)?.control === el)) seen++
        }
      }
      const name = (el.getAttribute('aria-label') || (el as HTMLInputElement).labels?.[0]?.innerText || el.innerText || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 30)
      return { name, share: seen / all }
    })
    if (!stop) break
    if (stop.share < 0.5) hidden.push(`${stop.name} (${Math.round(stop.share * 100)} percent on show)`)
  }
  return hidden
}

/**
 * What is pinned to the window: on show, fixed or sticky, and big enough
 * to cover a control. Skip to content shows only while it has focus.
 */
function pinnedBars(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => {
    const style = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return (style.position === 'fixed' || style.position === 'sticky') && !el.matches('.fh-skip-link') && style.visibility !== 'hidden' && r.width > 20 && r.height > 20 && r.bottom > 0 && r.top < innerHeight
  }).map((el) => (el.getAttribute('class') || el.tagName).split(' ')[0]))
}

// a11y-10: zoomed to 400 percent (a 1280x1024 window is 320x256) the
// header and the dock stop being pinned and give the page its room, the
// dock keeps its labels, and a focused field is never under the dock, at
// 200 percent (640x512) as well. A phone turned sideways gets the same.
test.describe('a short window', () => {
  for (const viewport of [{ width: 320, height: 256 }, { width: 640, height: 512 }]) {
    test(`every stop on New lead is on show when focused at ${viewport.width}x${viewport.height}`, async ({ context, page }, testInfo) => {
      test.skip(testInfo.project.name.startsWith('mobile'), 'A desktop window zoomed in')
      test.setTimeout(90_000)
      await page.setViewportSize(viewport)
      await signIn(context)
      await open(page, '/leads/new')
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      expect(await hiddenStops(page)).toEqual([])
    })
  }

  test('at 400 percent the header and the dock scroll with the page', async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('mobile'), 'A desktop window zoomed in')
    await page.setViewportSize({ width: 320, height: 256 })
    await signIn(context)
    // A create form's Save bar stays in view on purpose (forms-5, 77d23f9),
    // as Settings' Save bar does once a field has changed. The header and
    // the dock are what scroll with the page.
    const kept: Record<string, string[]> = { '/leads/new': ['fhnew-save'] }
    for (const path of ['/jobs', '/leads/new', '/settings', '/jobs/c-job1']) {
      await open(page, path)
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      expect(await pinnedBars(page), path).toEqual(kept[path] ?? [])
    }
    // The dock waits at the end of the page, with its labels.
    await open(page, '/jobs')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    // Jobs grows while its lists load, so wait for them, and scroll again
    // if the page grew after the scroll.
    await expect(page.locator('#fh-main [aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 })
    const dock = page.getByRole('navigation', { name: 'Primary' })
    await expect(async () => {
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
      await expect(dock.getByRole('link', { name: 'Jobs', exact: true })).toBeInViewport({ timeout: 1000 })
    }).toPass({ timeout: 15_000 })
    const labels = await page.locator('.fhs-dock__label').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
    expect(Math.min(...labels)).toBeGreaterThanOrEqual(12)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  })

  // Settings' Save bar floats over the page once a field has changed. In
  // a short window it sits at the bottom edge, not where the dock would
  // be, and a focused field stops above it.
  test('Settings keeps a focused field clear of its Save bar', async ({ context, page }, testInfo) => {
    test.setTimeout(120_000)
    await page.setViewportSize(testInfo.project.name.startsWith('mobile') ? { width: 844, height: 390 } : { width: 320, height: 256 })
    await signIn(context)
    await open(page, '/settings')
    const name = page.getByRole('textbox', { name: /^Display name/ })
    await expect(name).toBeVisible({ timeout: 30_000 })
    await name.press('End')
    await name.pressSequentially('x')
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible()
    expect(await hiddenStops(page)).toEqual([])
  })

  // A phone on its side keeps its tabs in reach, as a phone app's tab bar
  // does in landscape: the header scrolls away and the dock stays, compact,
  // with its labels.
  test('a phone turned sideways keeps a compact dock and the page clear', async ({ context, page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'A phone')
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 844, height: 390 })
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    const dock = page.getByRole('navigation', { name: 'Primary' })
    await expect(dock.getByRole('link', { name: 'Today', exact: true })).toBeInViewport()
    expect(await dock.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(56)
    const labels = await page.locator('.fhs-dock__label').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
    expect(Math.min(...labels)).toBeGreaterThanOrEqual(12)
    await open(page, '/leads/new')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    // The dock stays, compact, and so does New lead's Save bar above it
    // (forms-5, 77d23f9); the header scrolls away.
    expect(await pinnedBars(page)).toEqual(['fhnew-save', 'fhs-dock'])
    expect(await hiddenStops(page)).toEqual([])
  })
})

// nav-copy-20: after making something from a menu (New, or a job's More),
// Back returns to the screen the person started from, not to the menu.
test.describe('Back after making something from a menu', () => {
  test('a lead made from New goes Back to Jobs', async ({ context, page }, testInfo) => {
    const phone = testInfo.project.name.startsWith('mobile')
    await page.setViewportSize(phone ? PHONE : DESKTOP)
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await page.locator('header.fh-app-header').getByRole('link', { name: 'New', exact: true }).click()
    await expect(page).toHaveURL(/\/new$/)
    await page.getByRole('list', { name: 'What to create' }).getByRole('link', { name: /^Lead/ }).click()
    await expect(page).toHaveURL(/\/leads\/new$/)
    await page.locator('#fh-main input[type="text"], #fh-main input:not([type])').first().fill('Rowan Hale')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Save lead' }).click()
    await expect(page).toHaveURL(/\/leads\/(?!new)[^/]+$/, { timeout: 15_000 })
    await page.goBack()
    await expect(page).toHaveURL(/\/jobs$/)
  })

  test('an invoice made from a job\'s More goes Back to the job', async ({ context, page }, testInfo) => {
    const phone = testInfo.project.name.startsWith('mobile')
    await page.setViewportSize(phone ? PHONE : DESKTOP)
    await signIn(context)
    await open(page, '/jobs')
    await open(page, '/jobs/c-job1')
    const more = page.locator('#fh-main').getByRole('link', { name: 'More actions for this job' })
      .or(page.locator('#fh-main').getByRole('button', { name: 'More actions for this job' }))
    await more.filter({ visible: true }).first().click()
    await expect(page).toHaveURL(/\/jobs\/c-job1\/more$/)
    await page.locator('#fh-main').getByRole('link', { name: /Invoice this/ }).first().click()
    await expect(page).toHaveURL(/\/invoices\/new/)
    // The amount is filled in once the job's balance has been read.
    await expect(async () => {
      const amount = page.getByRole('textbox', { name: 'Amount' })
      if (!(await amount.inputValue())) await amount.fill('1240.00')
      await page.getByRole('button', { name: 'Save invoice' }).click()
      await expect(page).toHaveURL(/\/invoices\/(?!new)[^/]+$/, { timeout: 3_000 })
    }).toPass({ timeout: 20_000 })
    await page.goBack()
    await expect(page).toHaveURL(/\/jobs\/c-job1$/)
  })
})

/** The page's main heading, wherever it sits, without a closing full stop. */
function pageHeading(page: Page) {
  return page.locator('h1:visible').first().evaluate((h) => (h as HTMLElement).innerText.replace(/\s+/g, ' ').trim().replace(/\.$/, ''))
}

// a11y-14: every page outside the app's shell has a title of its own, and
// a record's tab title leads with the record's name once it has loaded.
test.describe('titles of their own', () => {
  test('each signed out page is titled for what it shows', async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('mobile'), 'Titles do not change with the width')
    test.setTimeout(90_000)
    await installMock(context, { supabaseHosts: ['qa-mock.supabase.co', 'pnmhblvslftdzfcdezbw.supabase.co'] })
    const titles: Record<string, string> = {}
    for (const path of ['/login', '/login?mode=signup', '/reset-password', '/privacy', '/terms', '/support', '/learn', '/']) {
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.locator('h1:visible').first()).toBeVisible({ timeout: 30_000 })
      const heading = await pageHeading(page)
      // Quick guides opens on a line of welcome, so it is titled as its menu
      // row reads; the welcome page's heading is a slogan, so its tab says
      // what the app is.
      const name = path === '/learn' ? 'Quick guides' : path === '/' ? 'Field operations for contractors' : heading
      await expect.poll(() => page.title(), path).toBe(`${name} · Fieldhorse`)
      titles[path] = await page.title()
    }
    expect(new Set(Object.values(titles)).size, JSON.stringify(titles, null, 1)).toBe(Object.keys(titles).length)
  })

  test('onboarding is titled for what it shows', async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('mobile'), 'Titles do not change with the width')
    await signIn(context, { tables: { profiles: [{ user_id: 'qa-user-1', full_name: 'Rowan Hale', onboarded_at: null }] } })
    await page.goto('/onboarding', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('h1:visible').first()).toBeVisible({ timeout: 30_000 })
    const heading = await pageHeading(page)
    await expect.poll(() => page.title()).toBe(`${heading} · Fieldhorse`)
  })

  test('a record is titled with its name, and a move to another says which', async ({ context, page }, testInfo) => {
    test.setTimeout(90_000)
    const phone = testInfo.project.name.startsWith('mobile')
    await page.setViewportSize(phone ? PHONE : DESKTOP)
    await signIn(context)
    for (const [path, title] of [
      ['/jobs/c-job1', 'Slab + trench · Job · Fieldhorse'],
      ['/quotes/q-quote', 'Parking lot repour · Quote · Fieldhorse'],
      ['/clients/cl-1', 'Jeff Roy · Customer · Fieldhorse'],
      ['/leads/l-lead1', 'Jeff Roy · Lead · Fieldhorse'],
      ['/invoices/inv1', 'Progress draw 1 · Invoice · Fieldhorse']
    ]) {
      await open(page, path)
      await expect.poll(() => page.title(), path).toBe(title)
    }
    // List screens keep their own names.
    await open(page, '/jobs')
    await expect.poll(() => page.title()).toBe('Jobs · Fieldhorse')
    // One job to the next: the title and the spoken name follow.
    await open(page, '/jobs/c-job1')
    await expect.poll(() => page.title()).toBe('Slab + trench · Job · Fieldhorse')
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/jobs/c-job2' } })))
    await expect.poll(() => page.title()).toBe('Driveway replacement · Job · Fieldhorse')
    await expect(page.locator('#fh-route-announcer')).toHaveText('Job, Driveway replacement')
  })
})

// a11y-m3: Skip to content, the first stop for a keyboard, reads at 4.5
// to 1 or more, is 16 px or larger, and does not cover the logo.
test.describe('Skip to content', () => {
  for (const mode of ['day', 'night'] as const) {
    test(`reads clearly and leaves the logo alone in ${mode}`, async ({ context, page }, testInfo) => {
      test.skip(testInfo.project.name.startsWith('mobile'), 'A keyboard at a desktop')
      await page.setViewportSize(DESKTOP)
      await signIn(context, { mode })
      await open(page, '/jobs')
      await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
      await page.locator('body').focus()
      await page.keyboard.press('Tab')
      const skip = page.getByRole('link', { name: 'Skip to content' })
      await expect(skip).toBeFocused()
      await expect(skip).toBeInViewport()
      expect(await contrastOf(skip)).toBeGreaterThanOrEqual(4.5)
      expect(parseFloat(await skip.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
      const [link, logo] = await Promise.all([skip.boundingBox(), page.getByRole('link', { name: 'Fieldhorse home' }).boundingBox()])
      const overlap = link!.x < logo!.x + logo!.width && logo!.x < link!.x + link!.width && link!.y < logo!.y + logo!.height && logo!.y < link!.y + link!.height
      expect(overlap).toBe(false)
      // Its row clears the status bar in the app, as the header below it
      // does (a browser here has no inset to show it).
      const marginTop = await page.evaluate(() => {
        for (const sheet of document.styleSheets) {
          let rules: CSSRuleList
          try { rules = sheet.cssRules } catch { continue }
          for (const rule of rules) {
            if (rule instanceof CSSStyleRule && rule.selectorText === '.fh-skip-link:focus') return rule.style.marginTop
          }
        }
        return ''
      })
      expect(marginTop).toContain('safe-area-inset-top')
      // It still does its job: the next stop is on the screen.
      await page.keyboard.press('Enter')
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('#fh-main')))).toBe(true)
    })
  }
})
