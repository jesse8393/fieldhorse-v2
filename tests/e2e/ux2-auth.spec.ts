// UI and UX wave 2, lane auth: sign up, the pages outside the app shell
// (Privacy, Terms, Support, Quick guides, setting up the company) and the
// iPhone and Android app around the web app.
//
// A browser plays the app where a test says so: before the page loads it
// runs the app's own bootstrap script (mobile/lib/shell.ts) and keeps what
// the page posts. Every Supabase call is answered by the mock, and nothing
// is sent anywhere.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { installMock } from '../../scripts/qa-mock.mjs'
import { signIn } from './helpers/signIn.ts'
import { SHELL_FEATURES, bootstrapScript, pageInsets, type NativeInfo } from '../../mobile/lib/shell.ts'

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FieldhorseApp/1.0.0'
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 FieldhorseApp/1.0.0'
// A brand new owner, who has not set up the company yet.
const NEW_OWNER = { profiles: [{ user_id: 'qa-user-1', full_name: null, company_name: null, onboarded_at: null, logo_url: null, location_lat: null, location_lon: null, services: [], preferences: {} }] }

/** Plays the app: the shell's bootstrap, and a record of what the page posts. */
async function asTheApp(context: BrowserContext, info: Partial<NativeInfo> = {}) {
  await context.addInitScript(() => {
    const w = window as any
    w.__posted = []
    w.ReactNativeWebView = { postMessage(text: string) { w.__posted.push(JSON.parse(text)) } }
  })
  await context.addInitScript(bootstrapScript({ platform: 'ios', version: '1.1.0', features: [...SHELL_FEATURES], ...info }))
}

/** A signed out visitor on the mock, in Day or Night, with no welcome photo. */
async function signedOut(context: BrowserContext, mode: 'day' | 'night' = 'day') {
  await installMock(context, { supabaseHosts: ['qa-mock.supabase.co'] })
  await context.addInitScript((themeMode) => {
    if (!localStorage.getItem('fh:theme-mode')) localStorage.setItem('fh:theme-mode', themeMode)
  }, mode)
  await context.route('**/welcome.jpg', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }))
}

async function phoneApp(browser: import('@playwright/test').Browser, size = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport: size, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
  await signedOut(context)
  await asTheApp(context)
  const page = await context.newPage()
  return { context, page }
}

const EMAIL = 'new.owner@example.com'
const PASSWORD = 'harbor913'

async function fillSignUp(page: Page) {
  await page.goto('/login?mode=signup')
  await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible()
  await page.getByLabel('Email').fill(EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
}

test.describe('native-feel-x1: reading what you agree to keeps what you typed', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone app')

  const LINKS = [
    { name: 'Terms', path: '/terms', heading: 'Terms of service' },
    { name: 'Privacy policy', path: '/privacy', heading: 'Privacy policy' },
    { name: 'Get help', path: '/support', heading: 'Support' },
  ]

  for (const link of LINKS) {
    for (const back of ['Back to Fieldhorse', 'the phone\'s Back'] as const) {
      test(`${link.name}, then ${back}: the email and the password are still there`, async ({ browser }) => {
        const { context, page } = await phoneApp(browser)
        await fillSignUp(page)
        await page.getByRole('link', { name: link.name, exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`${link.path}$`))
        await expect(page.getByRole('heading', { level: 1, name: link.heading })).toBeVisible()
        if (back === 'Back to Fieldhorse') await page.getByRole('link', { name: 'Back to Fieldhorse', exact: true }).click()
        else await page.goBack()
        await expect(page).toHaveURL(/\/login\?mode=signup$/)
        await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible()
        await expect(page.getByLabel('Email')).toHaveValue(EMAIL)
        await expect(page.getByLabel('Password', { exact: true })).toHaveValue(PASSWORD)
        await context.close()
      })
    }
  }

  test('the password lives in memory only: never in storage, and a reload forgets it but not the email', async ({ browser }) => {
    const { context, page } = await phoneApp(browser)
    await fillSignUp(page)
    await page.getByRole('link', { name: 'Privacy policy', exact: true }).click()
    await expect(page).toHaveURL(/\/privacy$/)
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))
    expect(stored).not.toContain(PASSWORD)
    await page.goBack()
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue(PASSWORD)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible()
    await expect(page.getByLabel('Email')).toHaveValue(EMAIL)
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
    await context.close()
  })

  test('sign in keeps the email across Get help too', async ({ browser }) => {
    const { context, page } = await phoneApp(browser)
    await page.goto('/login')
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    await page.getByLabel('Email').fill(EMAIL)
    await page.getByRole('link', { name: 'Get help', exact: true }).click()
    await expect(page).toHaveURL(/\/support$/)
    await page.getByRole('link', { name: 'Back to Fieldhorse', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    await expect(page.getByLabel('Email')).toHaveValue(EMAIL)
    await context.close()
  })
})

test.describe('native-feel-x2: a tap on Terms opens Terms', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone widths')

  for (const size of [{ width: 320, height: 568 }, { width: 360, height: 780 }, { width: 375, height: 667 }, { width: 390, height: 844 }, { width: 393, height: 852 }, { width: 430, height: 932 }]) {
    test(`at ${size.width} px each link under Create account has its own 44 px target`, async ({ browser }) => {
      const { context, page } = await phoneApp(browser, size)
      await page.goto('/login?mode=signup')
      await expect(page.getByRole('link', { name: 'Terms', exact: true })).toBeVisible()
      // A short phone scrolls to it.
      await page.locator('.fha-agree').evaluate((el) => el.scrollIntoView({ block: 'center' }))
      const links = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>('.fha-agree a')].map((a) => {
        const r = a.getBoundingClientRect()
        // Every point over the word itself, a 7 by 3 grid of its text.
        const range = document.createRange()
        range.selectNodeContents(a)
        const t = range.getBoundingClientRect()
        const misses: string[] = []
        for (let i = 0; i < 7; i++) {
          for (let j = 0; j < 3; j++) {
            const x = t.left + (t.width * (i + 0.5)) / 7
            const y = t.top + (t.height * (j + 0.5)) / 3
            const hit = document.elementFromPoint(x, y)?.closest('a')
            if (hit !== a) misses.push(`${Math.round(x)},${Math.round(y)} -> ${hit?.textContent ?? 'nothing'}`)
          }
        }
        return { name: a.textContent, href: a.getAttribute('href'), box: { x: r.x, y: r.y, w: r.width, h: r.height }, misses }
      }))
      expect(links.map((l) => l.name)).toEqual(['Terms', 'Privacy policy', 'Get help'])
      for (const link of links) {
        expect(link.misses, `${link.name}: its whole word opens it`).toEqual([])
        expect(link.box.h, `${link.name} is 44 px tall`).toBeGreaterThanOrEqual(44)
        expect(link.box.w, `${link.name} is 44 px wide`).toBeGreaterThanOrEqual(44)
      }
      // No two targets share a point.
      for (let i = 0; i < links.length; i++) {
        for (let j = i + 1; j < links.length; j++) {
          const a = links[i].box
          const b = links[j].box
          const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5
          expect(overlap, `${links[i].name} and ${links[j].name} overlap`).toBe(false)
        }
      }
      // A tap at the middle of the word Terms opens Terms.
      const terms = links[0].box
      await page.touchscreen.tap(terms.x + terms.w / 2, terms.y + terms.h / 2)
      await expect(page).toHaveURL(/\/terms$/)
      await context.close()
    })
  }
})

test.describe('native-feel-13: inside the app, no word about a browser, a site, a tab or a download', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone app')

  const QUOTE_LINE = [{
    id: 'qi1', user_id: 'qa-user-1', quote_id: 'q-quote', contact_id: null, section: null, description: 'Excavate and grade',
    qty: 1100, unit: 'sq ft', rate: 2, amount: 2200, notes: null, is_optional: false, is_excluded: false, sort_order: 0,
    created_at: '2026-10-01T12:00:00Z', updated_at: '2026-10-01T12:00:00Z',
  }]
  // Words a browser page uses that an app does not: a browser, this site,
  // a new tab, a download, and the keys of a keyboard the phone has none of.
  const WEB_WORDS = /browser|this site|new tab|download|⌘|\bCtrl\b|Command [A-Z]\b|Control [A-Z]\b|\b(Meta|Control)\+[A-Z]\b/i

  for (const [path, ready] of [
    ['/', '#fh-main h1'],
    ['/quotes/q-quote', '.fhqt-share'],
    ['/invoices/inv1', '#fh-main h1'],
    ['/jobs/c-job1?tab=financials', '#fh-main'],
    ['/clients/cl-1/statement', '#fh-main h1'],
  ] as const) {
    test(`${path} reads as an app`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
      await signIn(context, { tables: { fh_quote_items: QUOTE_LINE } })
      await context.route('https://api.open-meteo.com/**', (route) => route.abort())
      await asTheApp(context)
      const page = await context.newPage()
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.locator(ready).first()).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(1200)
      const words = await page.evaluate(() => {
        const found: string[] = []
        const shown = (el: Element) => {
          const r = el.getBoundingClientRect()
          const cs = getComputedStyle(el)
          return cs.display !== 'none' && cs.visibility !== 'hidden' && (r.width > 0 || r.height > 0 || el.classList.contains('fhc-vh'))
        }
        for (const el of document.querySelectorAll('body *')) {
          if (!shown(el)) continue
          for (const name of ['title', 'aria-label', 'aria-keyshortcuts', 'placeholder']) {
            const value = el.getAttribute(name)
            if (value) found.push(`${el.tagName.toLowerCase()} ${name}: ${value}`)
          }
        }
        found.push(`text: ${document.body.innerText}`)
        return found
      })
      expect(words.filter((w) => WEB_WORDS.test(w)).map((w) => w.slice(0, 160))).toEqual([])
      await context.close()
    })
  }
})

// The pages outside the app shell: no app header and no dock of their own.
const OUTSIDE = [
  { path: '/privacy', ready: 'h1', top: 'Back to Fieldhorse' },
  { path: '/terms', ready: 'h1', top: 'Back to Fieldhorse' },
  { path: '/support', ready: 'h1', top: 'Back to Fieldhorse' },
  { path: '/learn', ready: 'h1', top: 'Back to Fieldhorse' },
  { path: '/onboarding', ready: 'h1', top: 'Fieldhorse' },
] as const

async function outsidePage(browser: import('@playwright/test').Browser, path: string, options: { android?: boolean; mode?: 'day' | 'night'; statusBar?: number }) {
  const size = options.android ? { width: 412, height: 915 } : { width: 390, height: 844 }
  const context = await browser.newContext({ viewport: size, userAgent: options.android ? ANDROID_UA : IPHONE_UA, hasTouch: true, isMobile: true })
  if (path === '/onboarding') await signIn(context, { tables: NEW_OWNER, mode: options.mode ?? 'day' })
  else await signedOut(context, options.mode ?? 'day')
  await asTheApp(context, options.android ? { platform: 'android', insets: pageInsets('android', BARS) } : {})
  const page = await context.newPage()
  if (options.statusBar) {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets: { top: options.statusBar, bottom: 34, left: 0, right: 0 } })
  }
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(400)
  return { context, page, size }
}

// The Android app passes the status bar and the system buttons, 28 and
// 48 px here, for a WebView that reports no safe areas (all 0 here).
const BARS = { top: 28, right: 0, bottom: 48, left: 0 }

test.describe('native-feel-m2: the pages outside the app shell keep clear of the Android system bars', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone app')

  for (const outside of OUTSIDE) {
    test(`${outside.path}: nothing starts under the status bar, and the end of the page clears the system buttons`, async ({ browser }) => {
      const { context, page, size } = await outsidePage(browser, outside.path, { android: true })
      const top = page.getByRole(outside.top === 'Fieldhorse' ? 'img' : 'link', { name: outside.top, exact: true }).first()
      expect((await top.boundingBox())!.y, `${outside.top} starts below the status bar`).toBeGreaterThanOrEqual(BARS.top)
      const under = await page.evaluate((barTop) => [...document.querySelectorAll('a, button, h1, h2, input, [role="img"]')]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < barTop)
        .map(({ el, r }) => `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" at ${Math.round(r.top)}`), BARS.top)
      expect(under).toEqual([])
      // At the very end of the page, the last line and the last control
      // sit above the system buttons.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await page.waitForTimeout(300)
      const lowest = await page.evaluate(() => {
        const ends = [...document.querySelectorAll('footer p, footer a, .fho-cta button, main p, main a, main button')]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0)
        return Math.max(...ends.map((r) => r.bottom))
      })
      expect(lowest, 'the end of the page clears the system buttons').toBeLessThanOrEqual(size.height - BARS.bottom)
      await context.close()
    })
  }
})

test.describe('native-feel-x3: nothing scrolls under the clock on the pages outside the app shell', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone app')
  const STATUS_BAR = 47

  for (const mode of ['day', 'night'] as const) {
    for (const outside of OUTSIDE) {
      test(`${outside.path} in ${mode}: a solid bar stays behind the status bar while the page scrolls`, async ({ browser }) => {
        const { context, page } = await outsidePage(browser, outside.path, { mode, statusBar: STATUS_BAR })
        // Scroll a line of the page up to 10 px from the top, under the clock.
        await page.evaluate(() => {
          const line = [...document.querySelectorAll('main p, main h2, main li, main label, main input')].find((el) => el.getBoundingClientRect().top > 250)
          if (line) window.scrollBy(0, line.getBoundingClientRect().top - 10)
        })
        await page.waitForTimeout(300)
        const band = await page.evaluate((statusBar) => {
          const opaque = (el: Element | null) => {
            for (let node = el; node; node = node.parentElement) {
              const bg = getComputedStyle(node).backgroundColor
              const alpha = bg === 'transparent' ? 0 : Number((bg.match(/rgba?\(([^)]+)\)/)?.[1].split(',')[3] ?? '1').trim())
              if (alpha >= 1) return node
              if (alpha > 0) return null
            }
            return null
          }
          const words = [...document.querySelectorAll('p, li, h1, h2, h3, a, button, input, label, span')]
            .filter((el) => el.childElementCount === 0 || el.matches('a, button, input'))
          const textUnder = words.some((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top < statusBar && r.bottom > 0 })
          const misses: string[] = []
          for (let x = 8; x < innerWidth; x += 40) {
            for (const y of [4, statusBar / 2, statusBar - 3]) {
              const hit = document.elementFromPoint(x, y)
              const isWords = !!hit && words.includes(hit)
              const behind = opaque(hit)
              if (isWords || !behind) misses.push(`${x},${y} ${hit?.tagName.toLowerCase()}.${hit?.className}`)
            }
          }
          return { textUnder, misses }
        }, STATUS_BAR)
        expect(band.textUnder, 'the page has words scrolled up into the status bar band').toBe(true)
        expect(band.misses).toEqual([])
        await context.close()
      })
    }
  }
})
