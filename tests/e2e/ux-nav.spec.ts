// The navigation lane of the December UI and UX re-audit: the dock, the
// header and the More menu (Workspace). Each block names the finding it
// holds to.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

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
      for (const [name, href] of [['Support', '/support'], ['Quick guides', '/learn'], ['Privacy', '/privacy'], ['Terms', '/terms']]) {
        await expect(help.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
      }
      await expect(help.getByText('Version 1.0.0')).toBeVisible()
      await help.getByRole('link', { name: 'Privacy', exact: true }).click()
      await expect(page).toHaveURL(/\/privacy$/)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    })
  }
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
