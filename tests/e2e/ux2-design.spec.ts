// Wave 2 of the 2026-12 UI and UX fixes, the design lane, part 1: the
// shared controls, contrast and the shell. Each block names the finding it
// pins. Every test runs against the mock (scripts/qa-mock.mjs).
import { expect, test, type Locator, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'

const PHONE = { width: 390, height: 844 }
const MODES = ['day', 'night'] as const

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

const phoneOnly = (testInfo: { project: { name: string } }) =>
  test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone layout')
const desktopOnly = (testInfo: { project: { name: string } }) =>
  test.skip(!testInfo.project.name.startsWith('desktop'), 'Desktop layout')

/**
 * Puts a row of buttons on the page, inside the signed in app (so the glass
 * theme's rules apply), on a ground of the given token. Returns the row.
 */
async function buttonRow(page: Page, ground: string, buttons: { cls: string, disabled?: boolean, armed?: boolean }[]) {
  await page.evaluate(([ground, buttons]) => {
    document.querySelector('[data-test-row]')?.remove()
    const row = document.createElement('div')
    row.setAttribute('data-test-row', '')
    row.style.cssText = `display:flex;flex-wrap:wrap;gap:12px;padding:16px;background:var(${ground})`
    for (const [i, b] of buttons.entries()) {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = `fhc-btn fhc-btn--md ${b.cls}`
      el.textContent = `Button ${i + 1}`
      el.setAttribute('data-test-button', String(i))
      if (b.disabled) el.disabled = true
      if (b.armed) el.setAttribute('data-armed', 'true')
      row.appendChild(el)
    }
    document.querySelector('#fh-main')!.prepend(row)
  }, [ground, buttons] as const)
  return page.locator('[data-test-row]')
}

// flows-ops-r1: the armed second tap on Record payment kept the copper fill
// of the glass primary rule and only changed its text to the danger ink,
// 1.64 to 1 by day and 3.23 to 1 at night, so it looked dead at the moment
// of decision.
test.describe('An armed button reads as armed (flows-ops-r1)', () => {
  for (const mode of MODES) {
    test(`Record payment's second tap reads at 4.5 to 1 in ${mode}`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      await open(page, '/invoices/inv1/payment')
      await page.getByRole('textbox', { name: 'Amount' }).fill('9540')
      const record = page.locator('button.fhc-btn--primary', { hasText: 'Record $9,540.00' })
      await record.click()
      const armed = page.locator('button[data-armed="true"]', { hasText: 'Tap again to record $9,540.00' })
      await expect(armed).toBeVisible()
      expect(await contrastOf(armed, 'text')).toBeGreaterThanOrEqual(4.5)
      // A pointer resting on it keeps the armed look.
      await armed.hover()
      expect(await contrastOf(armed, 'text')).toBeGreaterThanOrEqual(4.5)
    })

    test(`every variant that can arm reads at 4.5 to 1 in ${mode}`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      await open(page, '/')
      const variants = ['fhc-btn--primary', 'fhc-btn--secondary', 'fhc-btn--quiet', 'fhc-btn--destructive']
      await buttonRow(page, '--fh-plaster', variants.map((cls) => ({ cls, armed: true })))
      for (const [i, cls] of variants.entries()) {
        const button = page.locator(`[data-test-button="${i}"]`)
        expect(await contrastOf(button, 'text'), cls).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})
