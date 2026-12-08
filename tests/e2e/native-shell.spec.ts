// The web app inside the iPhone and Android app (mobile/, a WebView shell).
// Here a browser plays the app: before the page loads it sets
// window.FieldhorseNative and window.ReactNativeWebView the way the shell's
// bootstrap script does, records what the page posts, and answers push
// requests with a 'fieldhorse-native' event, as mobile/app/index.tsx does.
//
// Nothing here sends anything: the push functions answer from the mock.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { rpcCalls } from './helpers/rpcCalls.ts'

const TOKEN = 'ExponentPushToken[e2e-phone-token]'

async function asTheApp(context: BrowserContext, answer: 'granted' | 'denied' = 'granted') {
  await context.addInitScript(([token, status]) => {
    const w = window as any
    w.__posted = []
    w.FieldhorseNative = { platform: 'ios', version: '1.0.0' }
    w.ReactNativeWebView = {
      postMessage(text: string) {
        const message = JSON.parse(text)
        w.__posted.push(message)
        if (message.type === 'push:register') {
          const detail = status === 'granted'
            ? { type: 'push:status', status: 'granted', token, platform: 'ios' }
            : { type: 'push:status', status: 'denied' }
          setTimeout(() => window.dispatchEvent(new CustomEvent('fieldhorse-native', { detail })), 50)
        }
      },
    }
  }, [TOKEN, answer] as const)
}

const posted = (page: Page) => page.evaluate(() => (window as any).__posted as any[])

async function openSettings(page: Page) {
  await page.goto('/settings?section=preferences', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const row = page.locator('#notifications')
  await expect(row.getByText('Push notifications')).toBeVisible({ timeout: 30_000 })
  return row
}

test.describe('inside the phone app', () => {
  test('Notifications asks the phone and registers its token for the person signed in', async ({ context, page }) => {
    await signIn(context)
    await asTheApp(context)
    const row = await openSettings(page)
    await expect(row.getByText('Add to Home Screen first')).toHaveCount(0)

    await row.getByRole('button', { name: 'Enable' }).click()
    await expect(row.getByRole('button', { name: 'Turn off' })).toBeVisible()
    expect(await posted(page)).toContainEqual({ type: 'push:register' })
    expect(rpcCalls(context, 'fh_claim_native_push_token').map((c) => c.body)).toEqual([{ p_token: TOKEN, p_platform: 'ios' }])

    await row.getByRole('button', { name: 'Turn off' }).click()
    await expect(row.getByRole('button', { name: 'Enable' })).toBeVisible()
    expect(rpcCalls(context, 'fh_release_native_push_token').map((c) => c.body)).toEqual([{ p_token: TOKEN }])
    expect(await posted(page)).toContainEqual({ type: 'push:unregister' })
  })

  test('a refusal on the phone says how to allow it, and registers nothing', async ({ context, page }) => {
    await signIn(context)
    await asTheApp(context, 'denied')
    const row = await openSettings(page)
    await row.getByRole('button', { name: 'Enable' }).click()
    await expect(page.getByText('Notifications blocked')).toBeVisible()
    await expect(row.getByRole('button', { name: 'Enable' })).toBeVisible()
    expect(rpcCalls(context, 'fh_claim_native_push_token')).toEqual([])
  })

  test('Share the PDF hands the PDF to the share sheet instead of a download', async ({ context, page }) => {
    await signIn(context, { tables: { fh_quote_items: [{
      id: 'qi1', user_id: 'qa-user-1', quote_id: 'q-quote', contact_id: null, section: null, description: 'Excavate and grade',
      qty: 1100, unit: 'sq ft', rate: 2, amount: 2200, notes: null, is_optional: false, is_excluded: false, sort_order: 0,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }] } })
    await asTheApp(context)
    let downloads = 0
    page.on('download', () => { downloads += 1 })
    await page.goto('/quotes/q-quote', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    // In the app nothing downloads, so the list is named Share (native-feel-13).
    const pdf = page.getByRole('list', { name: 'Share', exact: true }).getByRole('button', { name: /Share the PDF/ })
    await expect(pdf).toBeEnabled({ timeout: 30_000 })
    await pdf.click()
    await expect.poll(async () => (await posted(page)).filter((m) => m.type === 'file:save').length, { timeout: 30_000 }).toBe(1)
    const saved = (await posted(page)).find((m) => m.type === 'file:save')
    expect(saved.mimeType).toBe('application/pdf')
    expect(saved.filename).toMatch(/\.pdf$/)
    expect(Buffer.from(saved.base64, 'base64').subarray(0, 5).toString()).toBe('%PDF-')
    expect(downloads).toBe(0)
  })

  test('a tapped notification opens its record in place, and a link out of the app is ignored', async ({ context, page }) => {
    await signIn(context)
    await asTheApp(context)
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForFunction(() => document.querySelector('main'))
    await page.evaluate(() => { (window as any).__sameDocument = true })
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fieldhorse-native', { detail: { type: 'navigate', path: '//evil.example/x' } })))
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fieldhorse-native', { detail: { type: 'navigate', path: '/settings' } })))
    await expect(page).toHaveURL(/\/settings/)
    expect(await page.evaluate(() => (window as any).__sameDocument)).toBe(true)
  })

  test('in a plain browser nothing is posted and Notifications keeps the web flow', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/settings?section=preferences', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('#notifications')).toBeVisible({ timeout: 30_000 })
    expect(await page.evaluate(() => 'FieldhorseNative' in window)).toBe(false)
    expect(rpcCalls(context, 'fh_claim_native_push_token')).toEqual([])
  })
})
