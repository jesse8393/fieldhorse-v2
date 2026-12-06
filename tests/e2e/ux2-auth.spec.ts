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
import { SHELL_FEATURES, bootstrapScript, type NativeInfo } from '../../mobile/lib/shell.ts'

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FieldhorseApp/1.0.0'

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
