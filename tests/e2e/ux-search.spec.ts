// Search and the keyboard (the UI and UX audit of 2026-12-01, lane search).
//
// The desktop command palette and the phone search screen find records,
// the app's own screens and its commands; Back from a result returns to
// the results; the counts are read out; a desktop keyboard has the common
// shortcuts; and a touch screen gets a palette it can close by touch.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

const isPhone = (name: string) => name.startsWith('mobile')

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

async function openPalette(page: Page) {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await expect(palette).toBeVisible()
  return palette
}

// nav-copy-7: the palette dropped its commands and places on the first
// keystroke, and the phone search could not find a screen at all.
test.describe('search finds the screens and commands of the app (nav-copy-7)', () => {
  test('the desktop palette finds Settings, Timesheets and New lead as you type', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(context)
    await open(page, '/schedule')
    const palette = await openPalette(page)
    const input = palette.getByRole('combobox')

    await input.fill('timesheets')
    await expect(palette.getByRole('option', { name: /^Timesheets/ })).toBeVisible()

    await input.fill('new')
    for (const name of [/^New lead/, /^New quote/, /^New job/]) {
      await expect(palette.getByRole('option', { name })).toBeVisible()
    }

    await input.fill('settings')
    const settings = palette.getByRole('option', { name: /^Settings/ })
    await expect(settings).toBeVisible()
    await expect(settings).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(palette).toBeHidden()
    await expect(page).toHaveURL(/\/settings$/)
  })

  test('the palette names each screen as the menu does', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(context)
    await open(page, '/schedule')
    const palette = await openPalette(page)
    // The sidebar and the workspace menu call these Import and Field
    // reports; the palette used to say Import data.
    await palette.getByRole('combobox').fill('import')
    await expect(palette.getByRole('option', { name: /^Import\b/ })).toBeVisible()
    await expect(palette.getByRole('option', { name: /^Import data/ })).toHaveCount(0)
  })

  test('crew never get a screen they cannot open', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(context, { role: 'crew' })
    await open(page, '/schedule')
    const palette = await openPalette(page)
    const input = palette.getByRole('combobox')
    await input.fill('schedule')
    await expect(palette.getByRole('option', { name: /^Schedule\b/ }).first()).toBeVisible()
    await input.fill('money')
    await expect(palette.getByRole('group', { name: 'Go to' })).toHaveCount(0)
    await expect(palette.getByRole('option', { name: /^Money\b/ })).toHaveCount(0)
  })

  test('the phone search finds Timesheets and opens it', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(context)
    await open(page, '/search')
    await page.getByLabel('Search', { exact: true }).fill('timesheets')
    const goTo = page.getByRole('region', { name: 'Go to' })
    const row = goTo.getByRole('button', { name: /^Timesheets/ })
    await expect(row).toBeVisible()
    await row.click()
    await expect(page).toHaveURL(/\/timesheets$/)
  })

  test('crew searching money on a phone get no Money screen', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(context, { role: 'crew' })
    await open(page, '/search')
    await page.getByLabel('Search', { exact: true }).fill('money')
    await expect(page.getByRole('heading', { name: 'Jobs', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Money\b/ })).toHaveCount(0)
  })
})
