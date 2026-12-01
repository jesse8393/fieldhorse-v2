// The web app inside the iPhone and Android app (mobile/, a WebView shell):
// the moments where a web page used to show through. A browser plays the
// app here. Before the page loads it runs the shell's own bootstrap script
// (mobile/lib/shell.ts), records what the page posts to the shell, and
// answers the way mobile/app/index.tsx does.
//
// Nothing here sends anything and nothing leaves the mock.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { bootstrapScript, routeNavigation, type NativeInfo } from '../../mobile/lib/shell.ts'

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FieldhorseApp/1.0.0'
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 FieldhorseApp/1.0.0'
const PHONE = { width: 390, height: 844 }

/** Plays the app: the shell's bootstrap, and a record of what the page posts. */
async function asTheApp(context: BrowserContext, info: Partial<NativeInfo> = {}) {
  await context.addInitScript(() => {
    const w = window as any
    w.__posted = []
    w.ReactNativeWebView = { postMessage(text: string) { w.__posted.push(JSON.parse(text)) } }
  })
  await context.addInitScript(bootstrapScript({ platform: 'ios', version: '1.0.0', ...info }))
}

const posted = (page: Page) => page.evaluate(() => (window as any).__posted as any[])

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
