// The quick tools lane of the 2026-12 UI and UX audit: Capture, Notes,
// Tasks, Log miles and the Inbox. Each block names the finding it pins.
// Every test runs against the mock (scripts/qa-mock.mjs), so nothing is
// ever really sent or saved.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

const PHONE = { width: 390, height: 844 }

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

function startRows(page: Page) {
  return page.getByRole('list', { name: 'Or start with' })
}

// flows-ops-17: logging a drive took the avatar, Reports, about 1,750 px of
// scrolling and a button at the foot of the page. Capture lists it now,
// beside Expense, and carries the job Capture was opened on.
test.describe('Log miles from Capture (flows-ops-17)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone capture screen')
    await page.setViewportSize(PHONE)
  })

  test('Capture has a Miles row that opens Log miles', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/capture')
    const miles = startRows(page).getByRole('link', { name: /^Miles/ })
    await expect(miles).toHaveAttribute('href', '/miles/new')
    // It sits right after Expense, where a contractor looks for costs.
    const titles = await startRows(page).locator('.fh-capture__start-label').allInnerTexts()
    expect(titles.indexOf('Miles')).toBe(titles.indexOf('Expense') + 1)
    await miles.click()
    await expect(page).toHaveURL(/\/miles\/new$/)
    await expect(page.getByRole('heading', { name: 'Log miles' })).toBeVisible()
  })

  test('opened on a job, the Miles row fills the job in', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/capture?job=c-job1')
    const miles = startRows(page).getByRole('link', { name: /^Miles/ })
    await expect(miles).toHaveAttribute('href', '/miles/new?job=c-job1')
    await miles.click()
    await expect(page).toHaveURL(/\/miles\/new\?job=c-job1$/)
    await expect(page.getByRole('combobox', { name: 'Job' })).toHaveValue('c-job1')
  })
})
