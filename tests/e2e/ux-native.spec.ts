// The web app inside the iPhone and Android app (mobile/, a WebView shell):
// the moments where a web page used to show through. A browser plays the
// app here. Before the page loads it runs the shell's own bootstrap script
// (mobile/lib/shell.ts), records what the page posts to the shell, and
// answers the way mobile/app/index.tsx does.
//
// Nothing here sends anything and nothing leaves the mock.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import sharp from 'sharp'
import { signIn } from './helpers/signIn.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'
import { installMock } from '../../scripts/qa-mock.mjs'
import { SHELL_FEATURES, bootstrapScript, pageInsets, pageTextScale, parseWebMessage, routeNavigation, shareContent, type NativeInfo } from '../../mobile/lib/shell.ts'

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FieldhorseApp/1.0.0'
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 FieldhorseApp/1.0.0'
const PHONE = { width: 390, height: 844 }

/** Plays the app: the shell's bootstrap, and a record of what the page posts. */
async function asTheApp(context: BrowserContext, info: Partial<NativeInfo> = {}) {
  await context.addInitScript(() => {
    const w = window as any
    w.__posted = []
    w.ReactNativeWebView = {
      postMessage(text: string) {
        const message = JSON.parse(text)
        w.__posted.push(message)
        // What is on screen at the moment the page says it is ready.
        if (message.type === 'ready') {
          w.__atReady = {
            header: !!document.querySelector('.fh-app-header'),
            loader: !!document.querySelector('[data-fh-boot]'),
            signIn: document.querySelector('#fh-login-title')?.textContent === 'Sign in',
            bootPaint: document.documentElement.classList.contains('fh-native-boot'),
            background: getComputedStyle(document.body).backgroundColor,
          }
        }
      },
    }
    // What is behind the page at its load event, when the splash used to leave.
    window.addEventListener('load', () => {
      w.__atLoad = { html: getComputedStyle(document.documentElement).backgroundColor, body: getComputedStyle(document.body).backgroundColor }
    })
  })
  await context.addInitScript(bootstrapScript({ platform: 'ios', version: '1.1.0', features: [...SHELL_FEATURES], ...info }))
}

const posted = (page: Page) => page.evaluate(() => (window as any).__posted as any[])

/** A signed out visitor: the mock answers, and the theme is pinned. */
async function signedOut(context: BrowserContext, mode: 'day' | 'night') {
  await installMock(context, { supabaseHosts: ['qa-mock.supabase.co', 'pnmhblvslftdzfcdezbw.supabase.co'] })
  await context.addInitScript((themeMode) => {
    if (!localStorage.getItem('fh:theme-mode')) localStorage.setItem('fh:theme-mode', themeMode)
  }, mode)
}

/** WCAG relative luminance of the pixels in a small box of the page as drawn. */
async function luminanceAt(page: Page, x: number, y: number) {
  const shot = await page.screenshot({ clip: { x: x - 4, y: y - 2, width: 8, height: 4 }, scale: 'css' })
  const { data } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const sum = [0, 0, 0]
  for (let i = 0; i < data.length; i += 3) { sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2] }
  const [r, g, b] = sum.map((total) => {
    const v = total / (data.length / 3) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

// Every test here sets its own phone, so one project is enough.
test.skip(({ isMobile }) => !isMobile, 'The phone app')

test.describe('map links', () => {
  // native-feel-6: Navigate handed a web map to the in-app browser.
  for (const [device, userAgent] of [['an iPhone', IPHONE_UA], ['an Android phone', ANDROID_UA]] as const) {
    test(`Navigate on a job goes to the Maps app on ${device}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: PHONE, userAgent, hasTouch: true, isMobile: true })
      const page = await context.newPage()
      await signIn(context)
      await asTheApp(context, { platform: userAgent === IPHONE_UA ? 'ios' : 'android' })
      await open(page, '/jobs/c-job1')
      const navigate = page.getByRole('link', { name: /Navigate/ }).first()
      await expect(navigate).toBeVisible({ timeout: 30_000 })
      const href = await navigate.getAttribute('href')
      expect(href).toMatch(/^https:\/\/(maps\.apple\.com|www\.google\.com\/maps)\//)
      expect(routeNavigation(href!, new URL(page.url()).origin)).toBe('system')
      await context.close()
    })
  }
})

test.describe('share link', () => {
  // native-feel-3: Share link copied to the clipboard and, when the copy
  // was refused, showed the raw address in a toast.
  const QUOTE_LINE = [{
    id: 'qi1', user_id: 'qa-user-1', quote_id: 'q-quote', contact_id: null, section: null, description: 'Excavate and grade',
    qty: 1100, unit: 'sq ft', rate: 2, amount: 2200, notes: null, is_optional: false, is_excluded: false, sort_order: 0,
    created_at: '2026-10-01T12:00:00Z', updated_at: '2026-10-01T12:00:00Z',
  }]

  async function phone(browser: Browser, options: { app?: Partial<NativeInfo> | false; refuseCopy?: boolean; tables?: Record<string, unknown[]> } = {}) {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context, { tables: { fh_quote_items: QUOTE_LINE, ...options.tables } })
    // The mock cannot store a new link row: answer the insert the way the database does.
    await context.route('**/rest/v1/fh_public_links**', async (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.fallback()
      const body = request.postDataJSON()
      const row = { id: 'pl-1', org_id: 'org-1', created_at: new Date().toISOString(), revoked_at: null, ...(Array.isArray(body) ? body[0] : body) }
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(row) })
    })
    if (options.app !== false) await asTheApp(context, options.app)
    await context.addInitScript((refuse) => {
      const w = window as any
      w.__copied = []
      w.__refuseCopy = refuse
      const writeText = (text: string) => {
        if (w.__refuseCopy) return Promise.reject(new DOMException('not allowed', 'NotAllowedError'))
        w.__copied.push(text)
        return Promise.resolve()
      }
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    }, options.refuseCopy === true)
    return { context, page: await context.newPage() }
  }

  const toastText = (page: Page) => page.locator('[data-sonner-toast]').allInnerTexts().then((all) => all.join(' | '))
  const shares = async (page: Page) => (await posted(page)).filter((m) => m.type === 'share')

  async function tapInvoiceShare(page: Page) {
    await open(page, '/invoices/inv1')
    const share = page.getByRole('button', { name: /Share link/ }).first()
    await expect(share).toBeVisible({ timeout: 30_000 })
    await share.tap()
  }

  async function tapQuoteShare(page: Page) {
    await open(page, '/quotes/q-quote')
    const share = page.locator('#fh-main li', { hasText: /Copy a share link|Share a link/ }).getByRole('button').first()
    await expect(share).toBeEnabled({ timeout: 30_000 })
    await share.tap()
  }

  for (const [screen, tapShare, title] of [
    ['an invoice', tapInvoiceShare, /^Invoice/],
    ['a quote', tapQuoteShare, /^Quote for/],
  ] as const) {
    test(`on ${screen} it opens the phone's share sheet with the customer link`, async ({ browser }) => {
      const { context, page } = await phone(browser)
      await tapShare(page)
      await expect.poll(async () => (await shares(page)).length, { timeout: 15_000 }).toBe(1)
      const [message] = await shares(page)
      expect(message.url).toContain(`${new URL(page.url()).origin}/p/`)
      expect(message.title).toMatch(title)
      // The shell's own reader takes it, and hands the sheet the link.
      const parsed = parseWebMessage(JSON.stringify(message), new URL(page.url()).origin)
      expect(parsed).toMatchObject({ type: 'share', url: message.url })
      expect(shareContent(parsed as Extract<typeof parsed, { type: 'share' }>, 'ios').content).toMatchObject({ url: message.url })
      await page.waitForTimeout(600)
      expect(await page.evaluate(() => (window as any).__copied)).toEqual([])
      expect(await toastText(page)).not.toContain('http')
      await context.close()
    })
  }

  // A change order's approval link: Safari refuses the copy after the
  // link is made, which used to end in Couldn't create approval link
  // although the link was made and the change order sent.
  test('in a browser a refused copy of a change order link offers Copy link, not an error', async ({ browser }) => {
    const changeOrder = { id: 'co-1', org_id: 'org-1', contact_id: 'c-job1', user_id: 'qa-user-1', sequence_number: 1, title: 'Extra footing', description: null, amount: 1200, status: 'sent', approval_method: null, approved_by_name: null, approved_at: null, created_at: '2026-11-10T15:00:00.000Z' }
    const { context, page } = await phone(browser, { app: false, refuseCopy: true, tables: { fh_change_orders: [changeOrder] } })
    await context.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }))
    await open(page, '/jobs/c-job1?tab=change_orders')
    const sign = page.getByRole('button', { name: 'Send for signature', exact: true })
    await expect(sign).toBeVisible({ timeout: 30_000 })
    await sign.tap()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Approval link ready' })
    await expect(toast).toBeVisible({ timeout: 15_000 })
    expect(await toastText(page)).not.toMatch(/Couldn't|http/)
    await page.evaluate(() => { (window as any).__refuseCopy = false })
    await toast.getByRole('button', { name: 'Copy link' }).tap()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Approval link copied' })).toBeVisible()
    expect((await page.evaluate(() => (window as any).__copied as string[]))[0]).toContain('/p/')
    await context.close()
  })

  // Inside the app the quote's share link opens the share sheet, so nothing
  // on the quote may promise a copy. A browser still copies. With no email
  // on file the quote asks for one (ux-quotes), so Send never falls back to
  // a link and only the share row is left to word.
  test('inside the app the quote offers to share its link, not copy it', async ({ browser }) => {
    const noEmail = { id: 'cl-1', user_id: 'qa-user-1', name: 'Jeff Roy', phone: '555-0101', email: null, address: '412 Burkitt Station Rd', company_name: null, created_at: '2026-09-01T12:00:00Z' }
    for (const app of [{}, false] as const) {
      const { context, page } = await phone(browser, { app, tables: { fh_clients: [noEmail] } })
      await open(page, '/quotes/q-quote')
      // In the app nothing downloads, so the list is named Share (native-feel-13).
      const rows = page.getByRole('list', { name: app ? 'Share' : 'Share or download', exact: true })
      const total = page.locator('.fhqt-total')
      await expect(rows.getByRole('button', { name: app ? /^Share a link/ : /^Copy a share link/ })).toBeEnabled({ timeout: 30_000 })
      await expect(page.getByRole('button', { name: /approval link/ })).toHaveCount(0)
      if (app) {
        expect(await rows.innerText()).toContain("Opens your phone's share sheet")
        const said = [await rows.innerText(), await total.innerText(), await page.locator('.fhqt-sub').allInnerTexts().then((all) => all.join(' '))].join(' ')
        expect(said).not.toMatch(/\bcop(y|ies|ying)\b/i)
      } else {
        expect(await rows.innerText()).toContain('Makes a customer link')
      }
      await context.close()
    }
  })

  test('an older app that cannot share keeps the copy to the clipboard', async ({ browser }) => {
    const { context, page } = await phone(browser, { app: { version: '1.0.0', features: undefined } })
    await tapInvoiceShare(page)
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Share link copied' })).toBeVisible({ timeout: 15_000 })
    expect(await shares(page)).toEqual([])
    expect((await page.evaluate(() => (window as any).__copied as string[]))[0]).toContain('/p/')
    await context.close()
  })

  for (const [screen, tapShare] of [['an invoice', tapInvoiceShare], ['a quote', tapQuoteShare]] as const) {
    test(`in a browser a refused copy on ${screen} offers Copy link and never shows the address`, async ({ browser }) => {
      const { context, page } = await phone(browser, { app: false, refuseCopy: true })
      await tapShare(page)
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Share link ready' })
      await expect(toast).toBeVisible({ timeout: 15_000 })
      expect(await toastText(page)).not.toContain('http')
      const copy = toast.getByRole('button', { name: 'Copy link' })
      const box = await copy.boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      expect(box!.width).toBeGreaterThanOrEqual(44)
      // The tap on Copy link is a tap of its own, which the browser allows.
      await page.evaluate(() => { (window as any).__refuseCopy = false })
      await copy.tap()
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Share link copied' })).toBeVisible()
      expect((await page.evaluate(() => (window as any).__copied as string[]))[0]).toContain('/p/')
      expect(await toastText(page)).not.toContain('http')
      await context.close()
    })
  }
})

test.describe('status bar', () => {
  // native-feel-2: the bar style followed the phone's Light or Dark setting
  // while the page follows the sun, so the clock could be dark on the dark
  // header, or light on a white page.
  const lastChrome = async (page: Page) => (await posted(page)).filter((m) => m.type === 'chrome').at(-1) ?? null

  const SCREENS = [
    { path: '/', name: 'Today', signedIn: true, ready: (page: Page) => page.locator('.fh-app-header') },
    { path: '/jobs/c-job1', name: 'a job', signedIn: true, ready: (page: Page) => page.locator('#fh-main h1').first() },
    { path: '/login', name: 'Sign in', signedIn: false, ready: (page: Page) => page.getByRole('button', { name: 'Sign in' }) },
    { path: '/privacy', name: 'the privacy page', signedIn: false, ready: (page: Page) => page.getByRole('heading', { level: 1 }) },
  ] as const

  for (const mode of ['day', 'night'] as const) {
    for (const screen of SCREENS) {
      test(`the page tells the app what is under the clock on ${screen.name}, ${mode}`, async ({ browser }) => {
        const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
        if (screen.signedIn) await signIn(context, { mode })
        else await signedOut(context, mode)
        await asTheApp(context)
        const page = await context.newPage()
        await open(page, screen.path)
        await expect(screen.ready(page)).toBeVisible({ timeout: 30_000 })
        await expect.poll(() => lastChrome(page), { timeout: 10_000 }).not.toBeNull()
        await page.waitForTimeout(1500)
        // What is really drawn where the clock sits, at the middle of the top strip.
        const luminance = await luminanceAt(page, PHONE.width / 2, 20)
        const drawn = luminance < 0.179 ? 'dark' : 'light'
        expect((await lastChrome(page)).top, `luminance ${luminance.toFixed(3)} at y 20`).toBe(drawn)
        await context.close()
      })
    }
  }

  test('the app header is dark by day and by night, so the clock is light on both', async ({ browser }) => {
    for (const mode of ['day', 'night'] as const) {
      const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
      await signIn(context, { mode })
      await asTheApp(context)
      const page = await context.newPage()
      await open(page, '/')
      await expect(page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
      await expect.poll(async () => (await lastChrome(page))?.top, { timeout: 10_000 }).toBe('dark')
      await context.close()
    }
  })

  test('a change of theme is passed on', async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signedOut(context, 'day')
    await asTheApp(context)
    const page = await context.newPage()
    await open(page, '/privacy')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 })
    await expect.poll(async () => (await lastChrome(page))?.top, { timeout: 10_000 }).toBe('light')
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
    const luminance = await luminanceAt(page, PHONE.width / 2, 20)
    test.skip(luminance >= 0.179, 'This page is light in Night too, so nothing changes')
    await expect.poll(async () => (await lastChrome(page))?.top, { timeout: 10_000 }).toBe('dark')
    await context.close()
  })

  test('in a plain browser nothing is posted', async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    await context.addInitScript(() => {
      const w = window as any
      w.__posted = []
      w.ReactNativeWebView = { postMessage(text: string) { w.__posted.push(JSON.parse(text)) } }
    })
    const page = await context.newPage()
    await open(page, '/')
    await expect(page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1500)
    expect(await posted(page)).toEqual([])
    await context.close()
  })
})

test.describe('pull to refresh', () => {
  // native-feel-8: a pull at the top reloaded the whole app (blank page,
  // logo, skeleton, scroll lost). The shell no longer reloads on a pull;
  // the page reads its data again in place.
  async function drag(page: Page, from: { x: number; y: number }, dy: number, release = true) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
    for (let step = 1; step <= 12; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x, y: from.y + (dy * step) / 12 }] })
      await page.waitForTimeout(16)
    }
    if (release) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    return cdp
  }

  async function jobsList(browser: Browser, app: Partial<NativeInfo> | false = {}) {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    if (app !== false) await asTheApp(context, app)
    const page = await context.newPage()
    const reads: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'GET' && request.url().includes('/rest/v1/')) reads.push(new URL(request.url()).pathname)
    })
    await open(page, '/jobs')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#fh-main [aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 })
    await page.waitForTimeout(800)
    await page.evaluate(() => { (window as any).__sameDocument = true })
    return { context, page, reads }
  }

  test('a pull at the top reads the screen again in place, with no reload', async ({ browser }) => {
    const { context, page, reads } = await jobsList(browser)
    const before = reads.length
    const pill = page.locator('.fhn-pull')
    await drag(page, { x: 195, y: 260 }, 320)
    await expect(pill.getByText('Refreshing')).toBeVisible({ timeout: 5_000 })
    await expect.poll(() => reads.length - before, { timeout: 10_000 }).toBeGreaterThan(0)
    // It ends on the real sync state, then leaves. With everything saved
    // that is Updated, never Synced.
    await expect(pill.getByText('Updated', { exact: true })).toBeVisible({ timeout: 10_000 })
    await expect(pill.getByText('Synced', { exact: true })).toHaveCount(0)
    await expect(pill).toBeHidden({ timeout: 10_000 })
    expect(await page.evaluate(() => (window as any).__sameDocument)).toBe(true)
    expect(reads.slice(before).some((path) => path.includes('fh_contacts'))).toBe(true)
    await context.close()
  })

  // The capsule is the one pill: the sync pill inside it drew its own
  // ring and paper, a pill inside a pill.
  test('the capsule draws one ring, while it refreshes and when it is done', async ({ browser }) => {
    const { context, page } = await jobsList(browser)
    const pill = page.locator('.fhn-pull')
    const ring = () => pill.locator('.fhc-sync').evaluate((el) => {
      const style = getComputedStyle(el)
      return { shadow: style.boxShadow, background: style.backgroundColor, border: style.borderTopWidth }
    })
    const none = { shadow: 'none', background: 'rgba(0, 0, 0, 0)', border: '0px' }
    await drag(page, { x: 195, y: 260 }, 320)
    await expect(pill.getByText('Refreshing')).toBeVisible({ timeout: 5_000 })
    expect(await ring()).toEqual(none)
    await expect(pill.getByText('Updated', { exact: true })).toBeVisible({ timeout: 10_000 })
    expect(await ring()).toEqual(none)
    await context.close()
  })

  test('a short pull, or one let go early, does nothing', async ({ browser }) => {
    const { context, page, reads } = await jobsList(browser)
    const before = reads.length
    await drag(page, { x: 195, y: 260 }, 60)
    await page.waitForTimeout(900)
    expect(reads.length - before).toBe(0)
    await expect(page.locator('.fhn-pull')).toBeHidden()
    await context.close()
  })

  test('a pull while the list is scrolled down only scrolls', async ({ browser }) => {
    const { context, page, reads } = await jobsList(browser)
    await page.evaluate(() => {
      const filler = document.createElement('div')
      filler.style.height = '2000px'
      document.querySelector('#fh-main')!.appendChild(filler)
      window.scrollTo(0, 600)
    })
    await page.waitForTimeout(300)
    const before = reads.length
    await drag(page, { x: 195, y: 260 }, 200)
    await page.waitForTimeout(900)
    expect(reads.length - before).toBe(0)
    await expect(page.locator('.fhn-pull')).toBeHidden()
    await context.close()
  })

  test('a pull that starts on a field is left alone', async ({ browser }) => {
    const { context, page, reads } = await jobsList(browser)
    await open(page, '/leads/new')
    const field = page.locator('#fh-main input').first()
    await expect(field).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    const before = reads.length
    const box = await field.boundingBox()
    await drag(page, { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }, 320)
    await page.waitForTimeout(900)
    expect(reads.length - before).toBe(0)
    await expect(page.locator('.fhn-pull')).toBeHidden()
    await context.close()
  })

  test('with no signal the pull says Offline and reads nothing', async ({ browser }) => {
    const { context, page, reads } = await jobsList(browser)
    await context.setOffline(true)
    await page.waitForTimeout(300)
    const before = reads.length
    // The offline banner moves the persistent search input under the old
    // touch coordinate. Pull the list itself, leaving text fields alone.
    const list = page.locator('.fhjl-group__head').first()
    await expect(list).toBeVisible()
    const box = (await list.boundingBox())!
    await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 320)
    await expect(page.locator('.fhn-pull').getByText('Offline', { exact: true })).toBeVisible({ timeout: 5_000 })
    await page.waitForTimeout(600)
    expect(reads.length - before).toBe(0)
    await context.close()
  })

  // Signed out there is nothing to read again, and Updated. Everything is
  // saved means nothing to a person who has not signed in.
  for (const path of ['/login', '/privacy']) {
    test(`signed out, a pull on ${path} shows nothing and reads nothing`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
      await signedOut(context, 'day')
      await asTheApp(context)
      const page = await context.newPage()
      const reads: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'GET' && request.url().includes('/rest/v1/')) reads.push(new URL(request.url()).pathname)
      })
      await open(page, path)
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(800)
      const before = reads.length
      await drag(page, { x: 195, y: 300 }, 320)
      await page.waitForTimeout(900)
      expect(reads.length - before).toBe(0)
      await expect(page.locator('.fhn-pull')).toHaveCount(0)
      await context.close()
    })
  }

  test('an older app, which reloads on a pull itself, and a plain browser get no second refresh', async ({ browser }) => {
    for (const app of [{ version: '1.0.0', features: undefined }, false] as const) {
      const { context, page, reads } = await jobsList(browser, app)
      const before = reads.length
      await drag(page, { x: 195, y: 260 }, 320)
      await page.waitForTimeout(900)
      expect(reads.length - before).toBe(0)
      await expect(page.locator('.fhn-pull')).toHaveCount(0)
      await context.close()
    }
  })
})

test.describe('one loading sequence', () => {
  // native-feel-9: the splash left at the page's load event, on a blank
  // white page, then came a second logo screen, then a skeleton.
  const ONYX = 'rgb(20, 20, 20)'
  const readies = async (page: Page) => (await posted(page)).filter((m) => m.type === 'ready')

  async function shellPhone(browser: Browser, mode: 'day' | 'night', signedIn: boolean) {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    if (signedIn) await signIn(context, { mode })
    else await signedOut(context, mode)
    await asTheApp(context)
    return { context, page: await context.newPage() }
  }

  for (const mode of ['day', 'night'] as const) {
    for (const path of ['/', '/jobs/c-job1']) {
      test(`the page says ready once ${path} has its header, ${mode}`, async ({ browser }) => {
        const { context, page } = await shellPhone(browser, mode, true)
        await open(page, path)
        await expect.poll(async () => (await readies(page)).length, { timeout: 30_000 }).toBe(1)
        const atReady = await page.evaluate(() => (window as any).__atReady)
        expect(atReady).toMatchObject({ header: true, loader: false, bootPaint: false })
        // The page is in its own colours again by the time the splash leaves.
        expect(atReady.background).not.toBe(ONYX)
        // Up to then the splash colour was behind the page, in Day too.
        const atLoad = await page.evaluate(() => (window as any).__atLoad)
        expect([atLoad.html, atLoad.body]).toContain(ONYX)
        // It is said once, however long the screen stays open.
        await page.waitForTimeout(1500)
        expect((await readies(page)).length).toBe(1)
        await context.close()
      })
    }

    test(`signed out, the page says ready with Sign in on screen, ${mode}`, async ({ browser }) => {
      const { context, page } = await shellPhone(browser, mode, false)
      await open(page, '/login')
      await expect.poll(async () => (await readies(page)).length, { timeout: 30_000 }).toBe(1)
      expect(await page.evaluate(() => (window as any).__atReady)).toMatchObject({ signIn: true, loader: false, bootPaint: false })
      await context.close()
    })

    test(`while the workspace loads the page stays the splash colour and has not said ready, ${mode}`, async ({ browser }) => {
      const { context, page } = await shellPhone(browser, mode, true)
      // Hold the profile read, so Loading workspace stays up.
      let release = () => {}
      const held = new Promise<void>((resolve) => { release = resolve })
      await context.route('**/rest/v1/profiles**', async (route) => { await held; await route.fallback() })
      await open(page, '/')
      const loader = page.locator('[data-fh-boot]')
      await expect(loader).toBeVisible({ timeout: 30_000 })
      await expect(loader).toHaveCSS('background-color', ONYX)
      // Linen on onyx, well past 4.5 to 1.
      await expect(loader).toHaveCSS('color', 'rgb(245, 245, 245)')
      expect(await readies(page)).toEqual([])
      release()
      await expect.poll(async () => (await readies(page)).length, { timeout: 30_000 }).toBe(1)
      await context.close()
    })
  }

  test('in a plain browser the loading screen keeps the theme colours', async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context, { mode: 'day' })
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await context.route('**/rest/v1/profiles**', async (route) => { await held; await route.fallback() })
    const page = await context.newPage()
    await open(page, '/')
    const loader = page.getByRole('status').filter({ hasText: 'Loading workspace' })
    await expect(loader).toBeVisible({ timeout: 30_000 })
    await expect(loader).not.toHaveCSS('background-color', ONYX)
    expect(await page.evaluate(() => document.documentElement.classList.contains('fh-native-boot'))).toBe(false)
    release()
    await context.close()
  })
})

test.describe('text size', () => {
  // native-feel-14: every size in the app is in px and the shell pinned
  // the WebView's zoom, so nothing followed the phone's text size.

  /** The drawn height of every piece of text on the screen, in page order. */
  const textHeights = (page: Page) => page.evaluate(() => {
    const heights: number[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue
      const parent = node.parentElement
      if (!parent || parent.closest('.fhc-vh, [hidden], script, style, .fhs-dock__label')) continue
      range.selectNodeContents(node)
      const rect = range.getClientRects()[0]
      if (rect && rect.width > 0 && rect.height > 0) heights.push(Math.round(rect.height * 10) / 10)
    }
    return heights
  })

  async function screen(browser: Browser, path: string, info: Partial<NativeInfo>) {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    await context.route('https://api.open-meteo.com/**', (route) => route.abort())
    await asTheApp(context, info)
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date('2026-10-08T15:40:00Z'))
    await open(page, path)
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#fh-main [aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 })
    // Today's forecast line is a placeholder until the (refused) weather
    // read settles: both renders compare the same settled screen.
    if (path === '/') await expect(page.getByText('Forecast unavailable right now.')).toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(700)
    return { context, page }
  }

  for (const path of ['/', '/jobs', '/jobs/c-job1', '/invoices/inv1']) {
    test(`with the phone at 130 percent every piece of text on ${path} grows, and nothing leaves the screen`, async ({ browser }) => {
      const usual = await screen(browser, path, {})
      const before = await textHeights(usual.page)
      await usual.context.close()

      const { context, page } = await screen(browser, path, { textScale: pageTextScale('ios', 1.3) })
      const after = await textHeights(page)
      expect(after.length, 'the same pieces of text').toBe(before.length)
      const grew = after.filter((height, i) => height >= before[i] * 1.25).length
      expect(grew, `${grew} of ${before.length} pieces of text grew by a quarter or more`).toBe(before.length)

      // Nothing is drawn past the side, and every dock tab is still on screen.
      await nothingRunsOffTheSide(page, path)
      const tabs = await page.locator('.fhs-dock a, .fhs-dock button').evaluateAll((els) => els.map((el) => {
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, width: r.width, height: r.height }
      }))
      expect(tabs.length).toBeGreaterThanOrEqual(5)
      for (const tab of tabs) {
        expect(tab.left).toBeGreaterThanOrEqual(0)
        expect(tab.right).toBeLessThanOrEqual(PHONE.width)
        expect(tab.height).toBeGreaterThanOrEqual(44)
      }
      await context.close()
    })
  }

  // At the largest size the app follows, every control keeps its words
  // inside it on the smallest current phones. With a 150 percent cap,
  // Message and Navigate ran out of their tiles on a job and Schedule out
  // of its button at 375 and 360 px.
  for (const viewport of [{ width: 375, height: 667 }, { width: 360, height: 780 }]) {
    for (const path of ['/jobs/c-job1', '/schedule']) {
      test(`at the largest text the app follows, every control on ${path} at ${viewport.width} px keeps its words inside it`, async ({ browser }) => {
        const context = await browser.newContext({ viewport, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
        await signIn(context)
        await context.route('https://api.open-meteo.com/**', (route) => route.abort())
        // The phone at its largest accessibility size.
        await asTheApp(context, { textScale: pageTextScale('ios', 3.1) })
        const page = await context.newPage()
        await open(page, path)
        await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
        await expect(page.locator('#fh-main [aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 })
        await page.waitForTimeout(1500)
        const spills = await page.evaluate(() => {
          const out: string[] = []
          for (const el of Array.from(document.querySelectorAll('#fh-main a, #fh-main button'))) {
            const box = el.getBoundingClientRect()
            if (box.width === 0 || box.height === 0) continue
            const range = document.createRange()
            range.selectNodeContents(el)
            const out_ = Array.from(range.getClientRects()).find((r) => r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1))
            if (out_) out.push(`${(el.textContent || '').trim().slice(0, 24)}: text ${Math.round(out_.left)} to ${Math.round(out_.right)}, control ${Math.round(box.left)} to ${Math.round(box.right)}`)
          }
          return out
        })
        expect(spills).toEqual([])
        await context.close()
      })
    }
  }

  // A job's quick actions. At the largest text a word like Message is wider
  // than a quarter of a 360 or 375 px phone, and it ran into the tile's
  // edge (over it in Chrome 149). Every word stays inside its tile's
  // padding; when four do not fit on one row they go two to a row.
  async function quickTiles(browser: Browser, viewport: { width: number, height: number }, textScale: number | undefined) {
    const context = await browser.newContext({ viewport, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    await context.route('https://api.open-meteo.com/**', (route) => route.abort())
    await asTheApp(context, { textScale })
    const page = await context.newPage()
    await open(page, '/jobs/c-job1')
    await expect(page.locator('.fhj-quick__label').first()).toBeVisible({ timeout: 30_000 })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
    const tiles = await page.evaluate(() => Array.from(document.querySelectorAll('.fhj-quick__action')).map((tile) => {
      const box = tile.getBoundingClientRect()
      const style = getComputedStyle(tile)
      const left = box.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft)
      const right = box.right - Number.parseFloat(style.borderRightWidth) - Number.parseFloat(style.paddingRight)
      const label = tile.querySelector('.fhj-quick__label')!
      const node = label.firstChild!
      const text = node.textContent || ''
      const range = document.createRange()
      const outside: string[] = []
      for (const word of text.matchAll(/\S+/g)) {
        range.setStart(node, word.index!)
        range.setEnd(node, word.index! + word[0].length)
        const r = range.getBoundingClientRect()
        if (r.left < left - 0.5 || r.right > right + 0.5) outside.push(`${word[0]} ${Math.round(r.left)} to ${Math.round(r.right)} in ${Math.round(left)} to ${Math.round(right)}`)
      }
      return { label: text, top: Math.round(box.top), left: box.left, right: box.right, height: box.height, outside }
    }))
    await context.close()
    return tiles
  }

  for (const viewport of [{ width: 360, height: 780 }, { width: 375, height: 667 }]) {
    test(`at the largest text on a ${viewport.width} px phone, every word of a job's quick actions stays inside its tile`, async ({ browser }) => {
      const tiles = await quickTiles(browser, viewport, pageTextScale('ios', 3.1))
      expect(tiles.length).toBe(4)
      expect(tiles.flatMap((tile) => tile.outside)).toEqual([])
      for (const tile of tiles) {
        expect(tile.left).toBeGreaterThanOrEqual(0)
        expect(tile.right).toBeLessThanOrEqual(viewport.width)
        expect(tile.height).toBeGreaterThanOrEqual(44)
      }
    })
  }

  test('at the usual text size a job\'s quick actions stay four in a row', async ({ browser }) => {
    for (const viewport of [{ width: 360, height: 780 }, PHONE]) {
      const tiles = await quickTiles(browser, viewport, 1)
      expect(tiles.length).toBe(4)
      expect(new Set(tiles.map((tile) => tile.top)).size, `one row at ${viewport.width} px`).toBe(1)
      expect(tiles.flatMap((tile) => tile.outside)).toEqual([])
    }
  })

  test('a change of the setting while the app is open is followed, within 100 to 135 percent', async ({ browser }) => {
    const { context, page } = await screen(browser, '/jobs', {})
    const h1 = page.locator('#fh-main h1').first()
    const height = () => h1.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getClientRects()[0].height
    })
    const usual = await height()
    const say = (scale: number) => page.evaluate((value) => {
      window.dispatchEvent(new CustomEvent('fieldhorse-native', { detail: { type: 'text:scale', scale: value } }))
    }, scale)
    await say(1.35)
    await expect.poll(height).toBeGreaterThanOrEqual(usual * 1.3)
    await say(3)
    await page.waitForTimeout(300)
    expect(await height()).toBeLessThanOrEqual(usual * 1.4)
    await say(1)
    await expect.poll(height).toBeLessThanOrEqual(usual * 1.02)
    await context.close()
  })

  test('on Android the WebView zooms the text, so the page is told nothing and does not grow it twice', async ({ browser }) => {
    const { context, page } = await screen(browser, '/jobs', { platform: 'android', textScale: pageTextScale('android', 1.3) })
    expect(await page.evaluate(() => (window as any).FieldhorseNative.textScale)).toBeUndefined()
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('text-size-adjust'))).toBe('')
    await context.close()
  })
})

test.describe('Android system bars', () => {
  // native-feel-m2: the app draws behind the status bar and the system
  // buttons. With a WebView that reports no safe areas (as here, where
  // every safe area is 0) the header sat under the status bar and the dock
  // under the buttons.
  const ANDROID = { width: 412, height: 915 }
  const BARS = { top: 28, right: 0, bottom: 48, left: 0 }

  async function android(browser: Browser, path: string, info: Partial<NativeInfo> = {}) {
    const context = await browser.newContext({ viewport: ANDROID, userAgent: ANDROID_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    await context.route('https://api.open-meteo.com/**', (route) => route.abort())
    await asTheApp(context, { platform: 'android', ...info })
    const page = await context.newPage()
    await open(page, path)
    await expect(page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(600)
    return { context, page }
  }

  const chrome = (page: Page) => page.evaluate(() => {
    const header = document.querySelector('.fh-app-header')!
    const controls = Array.from(header.querySelectorAll('a, button')).map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0)
    const bottomBar = document.querySelector('.fhs-dock:not(.is-hidden), .fhj-capsule:not(.is-hidden)')
    const content = document.querySelector('#fh-main h1')!.getBoundingClientRect()
    return {
      firstControlTop: Math.min(...controls.map((r) => r.top)),
      headerBottom: header.getBoundingClientRect().bottom,
      contentTop: content.top,
      bottomBarEnd: bottomBar ? bottomBar.getBoundingClientRect().bottom : null,
      height: window.innerHeight,
    }
  })

  for (const path of ['/', '/jobs', '/jobs/c-job1']) {
    test(`the header keeps clear of the status bar and the bottom bar of the system buttons on ${path}`, async ({ browser }) => {
      const { context, page } = await android(browser, path, { insets: pageInsets('android', BARS) })
      const at = await chrome(page)
      expect(at.firstControlTop).toBeGreaterThanOrEqual(BARS.top)
      expect(at.bottomBarEnd).not.toBeNull()
      expect(at.bottomBarEnd!).toBeLessThanOrEqual(at.height - BARS.bottom)
      // The screen starts under the taller header, not behind it.
      expect(at.contentTop).toBeGreaterThanOrEqual(at.headerBottom - 1)
      await context.close()
    })
  }

  test('a conversation, which brings its own header, keeps clear of the bars too', async ({ browser }) => {
    const context = await browser.newContext({ viewport: ANDROID, userAgent: ANDROID_UA, hasTouch: true, isMobile: true })
    await signIn(context, {
      tables: {
        fh_org_settings: [{ engine_enabled: true }],
        fh_v_inbox: [{
          org_id: 'org-1', conversation_id: 'conv-priya', client_id: 'cl-priya', client_name: 'Priya Rangarajan', client_phone: '555-0142',
          client_email: null, unread_count: 1, last_preview: 'Can we push to 11:30?', last_message_at: '2026-10-10T13:14:00Z',
          last_channel: 'sms', open_proposals: 0, needs_reply: true,
        }],
        fh_messages: [{
          id: 'm1', org_id: 'org-1', conversation_id: 'conv-priya', client_id: 'cl-priya', channel: 'sms', subject: null, direction: 'inbound',
          status: 'received', read_at: null, hold_reason: null, sent_by_kind: 'contact', agent_run_id: null, sent_at: null, call_status: null,
          created_at: '2026-10-10T13:14:00Z', body: 'Can we push to 11:30?',
        }],
      },
    })
    await asTheApp(context, { platform: 'android', insets: pageInsets('android', BARS) })
    const page = await context.newPage()
    await open(page, '/inbox/conv-priya')
    const back = page.locator('.fhi-thread__head').getByRole('link', { name: 'Back to inbox' })
    await expect(back).toBeVisible({ timeout: 30_000 })
    // The shared header steps aside here, so this one sits at the very top.
    await expect(page.locator('.fh-app-header')).toBeHidden()
    expect((await back.boundingBox())!.y).toBeGreaterThanOrEqual(BARS.top)
    const reply = (await page.getByRole('textbox', { name: /reply/i }).first().boundingBox())!
    expect(reply.y + reply.height).toBeLessThanOrEqual(ANDROID.height - BARS.bottom)
    await context.close()
  })

  test('a change of the bars is followed: a rotation, or a switch to gesture navigation', async ({ browser }) => {
    const { context, page } = await android(browser, '/jobs', { insets: pageInsets('android', BARS) })
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('fieldhorse-native', { detail: { type: 'insets', top: 40, right: 0, bottom: 24, left: 0 } }))
    })
    await expect.poll(async () => (await chrome(page)).bottomBarEnd).toBe(ANDROID.height - 24)
    expect((await chrome(page)).firstControlTop).toBeGreaterThanOrEqual(40)
    await context.close()
  })

  test('an app that passes no insets, and an iPhone, leave the page as it was', async ({ browser }) => {
    const plain = await android(browser, '/jobs')
    const before = await chrome(plain.page)
    expect(await plain.page.evaluate(() => document.documentElement.style.getPropertyValue('--fh-native-inset-top'))).toBe('')
    await plain.context.close()
    const iphone = await android(browser, '/jobs', { platform: 'ios', insets: pageInsets('ios', { top: 59, right: 0, bottom: 34, left: 0 }) })
    const after = await chrome(iphone.page)
    expect(after.firstControlTop).toBe(before.firstControlTop)
    expect(after.bottomBarEnd).toBe(before.bottomBarEnd)
    expect(before.bottomBarEnd).toBe(ANDROID.height - 12)
    await iphone.context.close()
  })
})

test.describe('the dock and the keyboard', () => {
  // native-feel-20: when the keyboard makes the web view itself shorter, as
  // an Android WebView can, the dock stayed on screen over the form.
  const ANDROID = { width: 412, height: 915 }
  const KEYBOARD = 336

  async function newLead(browser: Browser, userAgent: string) {
    const context = await browser.newContext({ viewport: ANDROID, userAgent, hasTouch: true, isMobile: true })
    await signIn(context)
    const page = await context.newPage()
    await open(page, '/leads/new')
    const field = page.locator('#fh-main input').first()
    await expect(field).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.fhs-dock')).toBeVisible()
    return { context, page, field }
  }

  test('on Android the dock leaves while a field has focus and the window is shorter, and comes back', async ({ browser }) => {
    const { context, page, field } = await newLead(browser, ANDROID_UA)
    const dock = page.locator('.fhs-dock')
    const header = await page.locator('.fh-app-header').boundingBox()
    await field.tap()
    await page.setViewportSize({ width: ANDROID.width, height: ANDROID.height - KEYBOARD })
    await expect(dock).toBeHidden()
    // The whole height under the header is the form's.
    const room = (ANDROID.height - KEYBOARD) - (header!.y + header!.height)
    expect(room).toBeGreaterThanOrEqual(500)
    // The keyboard closes: the window is tall again and the dock returns.
    await page.setViewportSize(ANDROID)
    await expect(dock).toBeVisible()
    // Shorter again, then the field is left: the dock returns then too.
    await page.setViewportSize({ width: ANDROID.width, height: ANDROID.height - KEYBOARD })
    await expect(dock).toBeHidden()
    await field.evaluate((el: HTMLInputElement) => el.blur())
    await expect(dock).toBeVisible()
    await context.close()
  })

  test('with no field in focus a shorter window keeps its dock', async ({ browser }) => {
    const { context, page } = await newLead(browser, ANDROID_UA)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.setViewportSize({ width: ANDROID.width, height: ANDROID.height - KEYBOARD })
    await page.waitForTimeout(400)
    await expect(page.locator('.fhs-dock')).toBeVisible()
    await context.close()
  })

  test('on an iPhone, where the keyboard covers the page instead, a shorter window changes nothing', async ({ browser }) => {
    const { context, page, field } = await newLead(browser, IPHONE_UA)
    await field.tap()
    await page.setViewportSize({ width: ANDROID.width, height: ANDROID.height - KEYBOARD })
    await page.waitForTimeout(400)
    await expect(page.locator('.fhs-dock')).toBeVisible()
    await context.close()
  })
})

test.describe('a field the page focuses', () => {
  // native-feel-21: the page's half. Search and the create screens arrive
  // with their first field in focus; the shell now lets that focus raise
  // the keyboard (WEB_VIEW_BEHAVIOR in mobile/lib/shell.ts, unit tested).
  test('Search, New lead and New client open ready to type', async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    await asTheApp(context)
    const page = await context.newPage()
    const focused = () => page.evaluate(() => {
      const el = document.activeElement
      return el instanceof HTMLInputElement ? el.type : el?.tagName ?? null
    })
    await open(page, '/')
    await expect(page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
    await page.locator('.fh-app-header').getByRole('button', { name: /Search/ }).or(page.locator('.fh-app-header').getByRole('link', { name: /Search/ })).first().tap()
    await expect(page).toHaveURL(/\/search/)
    await expect.poll(focused, { timeout: 10_000 }).toBe('search')
    for (const path of ['/leads/new', '/clients/new']) {
      await open(page, path)
      await expect.poll(focused, { timeout: 30_000 }).toBe('text')
    }
    await context.close()
  })
})

test.describe('the install banner', () => {
  // native-feel-1 and first-impression-m1: inside the App Store app a
  // banner said Install Fieldhorse, Tap Share, then Add to Home Screen.
  // first-impression-18: in Safari it slid over the first forms a new
  // contractor filled in, from the first session on.
  const banner = (page: Page) => page.getByRole('region', { name: 'Install Fieldhorse' })

  /** Days the app was opened on before this one, newest last (local dates). */
  function daysAgo(n: number) {
    const d = new Date()
    d.setDate(d.getDate() - n)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  async function iphone(browser: Browser, options: { app?: boolean; usedOn?: string[]; mode?: 'day' | 'night' } = {}) {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA.replace(' FieldhorseApp/1.0.0', ''), hasTouch: true, isMobile: true })
    await signIn(context, { mode: options.mode ?? 'day' })
    if (options.app) await asTheApp(context)
    if (options.usedOn) {
      await context.addInitScript((days) => {
        if (!sessionStorage.getItem('seeded')) {
          localStorage.setItem('fh-pwa-days-used', JSON.stringify(days))
          sessionStorage.setItem('seeded', '1')
        }
      }, options.usedOn)
    }
    return { context, page: await context.newPage() }
  }

  for (const mode of ['day', 'night'] as const) {
    test(`inside the app it never shows, on Today or on New quote, ${mode}`, async ({ browser }) => {
      const { context, page } = await iphone(browser, { app: true, mode, usedOn: [daysAgo(9), daysAgo(4), daysAgo(1)] })
      for (const path of ['/', '/quotes/new']) {
        await open(page, path)
        await expect(page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
        await page.waitForTimeout(4000)
        await expect(banner(page)).toHaveCount(0)
      }
      await context.close()
    })
  }

  test('in Safari it waits until the app has been used on three days, and then shows on Today only', async ({ browser }) => {
    // The first day: nothing yet, anywhere.
    const first = await iphone(browser)
    for (const path of ['/', '/quotes/new']) {
      await open(first.page, path)
      await expect(first.page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
      await first.page.waitForTimeout(4000)
      await expect(banner(first.page)).toHaveCount(0)
    }
    await first.context.close()

    // The third day: on Today, and not over a form.
    const later = await iphone(browser, { usedOn: [daysAgo(6), daysAgo(2)] })
    await open(later.page, '/')
    await expect(banner(later.page)).toBeVisible({ timeout: 30_000 })
    const close = banner(later.page).getByRole('button', { name: 'Dismiss install prompt' })
    const box = await close.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    for (const path of ['/quotes/new', '/leads/new', '/jobs/c-job1', '/quotes/q-quote', '/import']) {
      await open(later.page, path)
      await expect(later.page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
      await later.page.waitForTimeout(3500)
      await expect(banner(later.page), path).toHaveCount(0)
    }
    await later.context.close()
  })

  // On Today the offer floated over the page: at 320x640 over Open job and
  // Navigate on the next visit card. It is a part of the page now, after
  // what Today holds, so it covers nothing at any scroll.
  for (const [mode, viewport] of [['day', { width: 320, height: 640 }], ['night', { width: 390, height: 844 }]] as const) {
    test(`in Safari the offer on Today is part of the page and covers nothing, ${mode} at ${viewport.width} px`, async ({ browser }) => {
      const { context, page } = await iphone(browser, { mode, usedOn: [daysAgo(6), daysAgo(2)] })
      await page.setViewportSize(viewport)
      await open(page, '/')
      await expect(banner(page)).toBeVisible({ timeout: 30_000 })
      await expect(page.locator('#fh-main [aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 })
      await page.waitForTimeout(800)
      const overlap = async () => page.evaluate(() => {
        const region = document.querySelector('[role="region"][aria-label="Install Fieldhorse"]')!
        const b = region.getBoundingClientRect()
        const covered: string[] = []
        for (const el of Array.from(document.querySelectorAll('#fh-main a, #fh-main button, #fh-main h1, #fh-main h2, #fh-main p, .fhs-dock'))) {
          if (region.contains(el) || el.contains(region)) continue
          // Not drawn, such as the body of a closed details: covers nothing.
          if ((el as HTMLElement).checkVisibility?.() === false) continue
          const r = el.getBoundingClientRect()
          if (r.width === 0 || r.height === 0) continue
          if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) covered.push((el.textContent || el.className.toString()).trim().slice(0, 30))
        }
        return { position: getComputedStyle(region).position, covered }
      })
      expect(await overlap()).toEqual({ position: 'static', covered: [] })
      // Scrolled to the end, where it sits, it still clears the dock.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await page.waitForTimeout(300)
      expect((await overlap()).covered).toEqual([])
      await context.close()
    })
  }
})

test.describe('signed out', () => {
  // native-feel-5 and first-impression-m2: the app opened onto the
  // marketing page for anyone signed out, its header under the status bar.
  for (const mode of ['day', 'night'] as const) {
    test(`the app opens on Sign in, not the marketing page, ${mode}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
      await signedOut(context, mode)
      await asTheApp(context)
      const page = await context.newPage()
      await open(page, '/')
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 30_000 })
      await expect(page).toHaveURL(/\/login$/)
      await expect(page.locator('#landing-title')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible()
      await context.close()
    })
  }

  test('a browser still gets the marketing page at the root', async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA.replace(' FieldhorseApp/1.0.0', ''), hasTouch: true, isMobile: true })
    await signedOut(context, 'day')
    const page = await context.newPage()
    await open(page, '/')
    await expect(page.locator('#landing-title')).toBeVisible({ timeout: 30_000 })
    await expect(page).not.toHaveURL(/\/login/)
    await context.close()
  })
})

test.describe('a long press', () => {
  // native-feel-12: a long press on the dock, the header, a row or a
  // button selected its text, or opened a preview of the web address
  // (the shell's allowsLinkPreview is pinned in mobile/lib/shell.test.ts,
  // and the callout rule in src/styles/touchControls.test.ts).
  const controls = (page: Page) => page.evaluate(() => {
    const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight }
    const all = Array.from(document.querySelectorAll("a[href^='/'], button, [role='button'], [role='tab'], summary")).filter(seen)
    return {
      count: all.length,
      selectable: all.filter((el) => getComputedStyle(el).userSelect !== 'none').map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} ${(el.getAttribute('aria-label') || (el as HTMLElement).innerText || '').trim().slice(0, 24)}`),
    }
  })

  for (const mode of ['day', 'night'] as const) {
    test(`the dock, the header, rows, tabs and buttons do not select, ${mode}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
      await signIn(context, { mode })
      await asTheApp(context)
      const page = await context.newPage()
      for (const path of ['/', '/jobs', '/jobs/c-job1', '/quotes/q-quote']) {
        await open(page, path)
        await expect(page.locator('.fhs-dock, .fhj-capsule').first()).toBeVisible({ timeout: 30_000 })
        await page.waitForTimeout(800)
        const found = await controls(page)
        expect(found.count, path).toBeGreaterThan(8)
        expect(found.selectable, path).toEqual([])
      }
      await context.close()
    })
  }

  test('text a person may copy stays selectable: an address, a phone number, an amount, a field', async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    await asTheApp(context)
    const page = await context.newPage()
    // Selection is off for a piece of text when it, or anything around it, says none.
    const selectable = (locator: ReturnType<Page['locator']>) => locator.evaluate((el) => {
      for (let node: Element | null = el; node; node = node.parentElement) {
        if (getComputedStyle(node).userSelect === 'none') return false
      }
      return true
    })
    await open(page, '/jobs/c-job1')
    const address = page.locator('#fh-main').getByText('412 Burkitt Station Rd').first()
    await expect(address).toBeVisible({ timeout: 30_000 })
    expect(await selectable(address)).toBe(true)
    await open(page, '/clients/cl-1')
    const phone = page.locator('#fh-main').getByText('555-0101').first()
    await expect(phone).toBeVisible({ timeout: 30_000 })
    expect(await selectable(phone)).toBe(true)
    await open(page, '/invoices/inv1')
    const amount = page.locator('.fhinv-hero__amount')
    await expect(amount).toBeVisible({ timeout: 30_000 })
    expect(await selectable(amount)).toBe(true)
    await open(page, '/leads/new')
    const field = page.locator('#fh-main input[type="text"], #fh-main input:not([type])').first()
    await expect(field).toBeVisible({ timeout: 30_000 })
    expect(await selectable(field)).toBe(true)
    await context.close()
  })

  // A note's words: the row can be swiped, and the swipe turned selection
  // off on the whole row, at rest too. What a selection picks up is the
  // truest measure: text that cannot be selected is left out of it.
  test('the words of a note stay selectable at rest', async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    await asTheApp(context)
    const page = await context.newPage()
    await open(page, '/notes')
    const note = page.locator('#fh-main article').filter({ hasText: 'Inspector confirmed Friday.' }).first()
    await expect(note).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    const picked = await note.evaluate((el) => {
      const selection = getSelection()!
      selection.removeAllRanges()
      selection.selectAllChildren(el)
      const text = selection.toString()
      selection.removeAllRanges()
      return text
    })
    expect(picked).toContain('Inspector confirmed Friday.')
    await context.close()
  })

  test('a desktop keeps its mouse selection as it was', async ({ browser }) => {
    // This project plays a phone: say plainly that this is a mouse.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' })
    await signIn(context)
    const page = await context.newPage()
    await open(page, '/jobs')
    const link = page.locator(".fh-glass-nav a[href='/jobs']")
    await expect(link).toBeVisible({ timeout: 30_000 })
    expect(await link.evaluate((el) => getComputedStyle(el).userSelect)).not.toBe('none')
    await context.close()
  })
})

test.describe('words that talk about a browser', () => {
  // native-feel-13: inside the app, help and labels still talked about a
  // browser, this site, a new tab and downloads.
  const QUOTE_LINE = [{
    id: 'qi1', user_id: 'qa-user-1', quote_id: 'q-quote', contact_id: null, section: null, description: 'Excavate and grade',
    qty: 1100, unit: 'sq ft', rate: 2, amount: 2200, notes: null, is_optional: false, is_excluded: false, sort_order: 0,
    created_at: '2026-10-01T12:00:00Z', updated_at: '2026-10-01T12:00:00Z',
  }]
  const toastText = (page: Page) => page.locator('[data-sonner-toast]').allInnerTexts().then((all) => all.join(' | '))

  async function phone(browser: Browser, app: boolean, mode: 'day' | 'night' = 'day') {
    const context = await browser.newContext({ viewport: PHONE, userAgent: app ? IPHONE_UA : IPHONE_UA.replace(' FieldhorseApp/1.0.0', ''), hasTouch: true, isMobile: true })
    await signIn(context, { mode, tables: { fh_quote_items: QUOTE_LINE } })
    if (app) await asTheApp(context)
    // Location refused, as after Don't Allow.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { getCurrentPosition: (_ok: unknown, fail: (e: { code: number; message: string }) => void) => setTimeout(() => fail({ code: 1, message: 'denied' }), 20) },
      })
    })
    return { context, page: await context.newPage() }
  }

  for (const mode of ['day', 'night'] as const) {
    test(`a refused location points at the phone's Settings, ${mode}`, async ({ browser }) => {
      const { context, page } = await phone(browser, true, mode)
      await open(page, '/settings?section=business#location')
      const pin = page.locator('#location').getByRole('button', { name: /Pin location|Repin/ })
      await expect(pin).toBeVisible({ timeout: 30_000 })
      await pin.tap()
      await expect(page.locator('[data-sonner-toast]').first()).toBeVisible()
      const said = await toastText(page)
      expect(said).toContain("phone's Settings")
      expect(said).not.toMatch(/browser|this site/i)
      await context.close()
    })
  }

  test('in a browser the location help still names the browser', async ({ browser }) => {
    const { context, page } = await phone(browser, false)
    await open(page, '/settings?section=business#location')
    const pin = page.locator('#location').getByRole('button', { name: /Pin location|Repin/ })
    await expect(pin).toBeVisible({ timeout: 30_000 })
    await pin.tap()
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible()
    expect(await toastText(page)).toContain('browser settings')
    await context.close()
  })

  test('the quote has one PDF row in the app, Share the PDF, and no new tab', async ({ browser }) => {
    const { context, page } = await phone(browser, true)
    await open(page, '/quotes/q-quote')
    // In the app nothing downloads, so the list is named Share (native-feel-13).
    const rows = page.getByRole('list', { name: 'Share', exact: true })
    await expect(rows.getByRole('button', { name: /Share the PDF/ })).toBeVisible({ timeout: 30_000 })
    await expect(rows.getByRole('button', { name: /PDF/ })).toHaveCount(1)
    expect(await rows.innerText()).not.toMatch(/new tab|this device/i)
    await rows.getByRole('button', { name: /Share the PDF/ }).tap()
    await expect.poll(async () => (await posted(page)).filter((m) => m.type === 'file:save').length, { timeout: 30_000 }).toBe(1)
    await page.waitForTimeout(500)
    expect(await toastText(page)).not.toMatch(/downloaded/i)
    await context.close()

    // A browser keeps both rows.
    const web = await phone(browser, false)
    await open(web.page, '/quotes/q-quote')
    const webRows = web.page.getByRole('list', { name: 'Share or download' })
    await expect(webRows.getByRole('button', { name: /Open the PDF/ })).toBeVisible({ timeout: 30_000 })
    await expect(webRows.getByRole('button', { name: /Download the PDF/ })).toBeVisible()
    await web.context.close()
  })

  test('Share link on an invoice says make a link, not mint, and names no browser', async ({ browser }) => {
    const { context, page } = await phone(browser, true)
    await context.route('**/rest/v1/fh_public_links**', (route) => route.request().method() === 'POST'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
      : route.fallback())
    await open(page, '/invoices/inv1')
    const share = page.getByRole('button', { name: /Share link/ }).first()
    await expect(share).toBeVisible({ timeout: 30_000 })
    expect(await share.getAttribute('title')).not.toMatch(/mint|browser/i)
    await share.tap()
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible()
    const said = await toastText(page)
    expect(said).toContain("Couldn't make the share link")
    expect(said).not.toMatch(/mint/i)
    await context.close()
  })

  // Every PDF button inside the app opens the share sheet, and the sheet
  // speaks for itself: no button says Download and no toast says
  // downloaded, as on the quote page.
  for (const [screen, path, button] of [
    ['an invoice', '/invoices/inv1', /^PDF$/],
    ['the job money tab', '/jobs/c-job1?tab=financials', /^Share PDF$/],
    ['the quote preview', '/quotes/q-quote/preview', /^Share the PDF$/],
  ] as const) {
    test(`PDF on ${screen} opens the share sheet with no downloaded toast`, async ({ browser }) => {
      const { context, page } = await phone(browser, true)
      await open(page, path)
      const pdf = page.locator('#fh-main').getByRole('button', { name: button }).first()
      await expect(pdf).toBeEnabled({ timeout: 30_000 })
      await page.waitForTimeout(500)
      await pdf.tap()
      await expect.poll(async () => (await posted(page)).filter((m) => m.type === 'file:save').length, { timeout: 30_000 }).toBe(1)
      await page.waitForTimeout(800)
      expect(await toastText(page)).not.toMatch(/download/i)
      expect(await page.locator('#fh-main').getByRole('button', { name: /download/i }).count()).toBe(0)
      await context.close()
    })
  }

  test('a browser keeps Download on the job money tab and the quote preview', async ({ browser }) => {
    const { context, page } = await phone(browser, false)
    await open(page, '/jobs/c-job1?tab=financials')
    await expect(page.locator('#fh-main').getByRole('button', { name: /^Download$/ })).toBeVisible({ timeout: 30_000 })
    await open(page, '/quotes/q-quote/preview')
    await expect(page.locator('#fh-main').getByRole('button', { name: 'Download the PDF' })).toBeVisible({ timeout: 30_000 })
    await context.close()
  })

  test('Share link on the job money tab makes a link, it does not mint one', async ({ browser }) => {
    const { context, page } = await phone(browser, true)
    // Hold the new link row, so the button is caught while it works.
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await context.route('**/rest/v1/fh_public_links**', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await held
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
    })
    await open(page, '/jobs/c-job1?tab=financials')
    const share = page.locator('#fh-main').getByRole('button', { name: 'Share link' })
    await expect(share).toBeEnabled({ timeout: 30_000 })
    const button = await share.elementHandle()
    await share.tap()
    await expect.poll(() => button!.getAttribute('aria-label'), { timeout: 5_000 }).not.toBe('Share link')
    const name = await button!.getAttribute('aria-label')
    release()
    expect(name).toBe('Making the link')
    await context.close()
  })
})

test.describe('a phone on its side', () => {
  // native-feel-16: turned on its side, a notched iPhone put the logo,
  // Back, titles and buttons under the notch. Rotation stays (the iPad
  // needs it); the header and the page keep clear of the side insets.
  type Side = { name: string; size: { width: number; height: number }; insets: { top: number; bottom: number; left: number; right: number } }
  const IPHONE: Side = { name: 'an iPhone', size: { width: 844, height: 390 }, insets: { top: 0, bottom: 21, left: 47, right: 47 } }
  // A Pro Max on its side is past 900 px, where the wide layout and its own header padding take over.
  const PRO_MAX: Side = { name: 'a Pro Max', size: { width: 932, height: 430 }, insets: { top: 0, bottom: 21, left: 59, right: 59 } }

  async function checkSideways(browser: Browser, side: Side, mode: 'day' | 'night', paths: string[]) {
    const context = await browser.newContext({ viewport: side.size, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context, { mode })
    await asTheApp(context)
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets: side.insets } as any)
    for (const path of paths) {
      await open(page, path)
      await expect(page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(1200)
      const found = await page.evaluate((inset) => {
        const seen = (el: Element) => {
          const r = el.getBoundingClientRect()
          const s = getComputedStyle(el)
          return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && s.visibility !== 'hidden' && s.opacity !== '0'
        }
        const name = (el: Element) => `${(el.getAttribute('aria-label') || (el as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 24)}`
        const controls = Array.from(document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="tab"]')).filter(seen)
        const header = document.querySelector('.fh-app-header')!.getBoundingClientRect()
        return {
          count: controls.length,
          left: controls.filter((el) => el.getBoundingClientRect().left < inset.left - 0.5).map((el) => `${name(el)} at ${Math.round(el.getBoundingClientRect().left)}`),
          right: controls.filter((el) => el.getBoundingClientRect().right > innerWidth - inset.right + 0.5).map((el) => `${name(el)} ends ${Math.round(innerWidth - el.getBoundingClientRect().right)} from the edge`),
          // The header's own colour still runs edge to edge.
          header: { left: header.left, width: header.width },
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        }
      }, side.insets)
      expect(found.count, path).toBeGreaterThan(5)
      expect(found.left, path).toEqual([])
      expect(found.right, path).toEqual([])
      expect(found.header, path).toEqual({ left: 0, width: side.size.width })
      expect(found.overflow, path).toBe(false)
    }
    await context.close()
  }

  for (const mode of ['day', 'night'] as const) {
    test(`nothing to tap sits under the notch on ${IPHONE.name}, ${mode}`, async ({ browser }) => {
      await checkSideways(browser, IPHONE, mode, ['/', '/jobs', '/jobs/c-job1', '/leads/new', '/invoices/inv1', '/quotes/q-quote', '/workspace', '/capture'])
    })
  }

  test(`nothing to tap sits under the notch on ${PRO_MAX.name}`, async ({ browser }) => {
    await checkSideways(browser, PRO_MAX, 'day', ['/', '/jobs/c-job1', '/leads/new', '/money'])
  })

  test('upright, with no side insets, the gutters are as they were', async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
    await signIn(context)
    await asTheApp(context)
    const page = await context.newPage()
    await open(page, '/jobs')
    await expect(page.locator('.fh-app-header')).toBeVisible({ timeout: 30_000 })
    // The wordmark sits on the page gutter, 20 px (craft-phone-14, wave 2b).
    expect(Math.round((await page.locator('.fh-glass-wordmark').boundingBox())!.x)).toBe(20)
    expect(Math.round((await page.locator('#fh-main').boundingBox())!.x)).toBe(0)
    await context.close()
  })
})
