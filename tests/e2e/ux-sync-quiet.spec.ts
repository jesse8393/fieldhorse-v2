// The sync pill says something only when there is something to say.
//
// The owner asked for the Synced pill to go: with everything saved, a green
// "Synced" on every screen is noise. Today draws no pill at all: the line
// under the header already says Offline, with what is saved on the phone,
// on every screen. Elsewhere the pill still shows Offline, Syncing and Not
// saved, and a screen reader still hears that everything is saved.
import { expect, test } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }

test.describe('the sync pill stays quiet when everything is saved', () => {
  test('Today on a phone draws no Synced pill', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize(PHONE)
    await page.goto('/')
    const meta = page.locator('.fht-stage__meta')
    await expect(meta.locator('.fht-date')).toBeVisible({ timeout: 30_000 })
    // The queues report after they are read; give them that moment.
    await page.waitForTimeout(1_000)
    await expect(meta.locator('.fhc-sync, [role="status"]')).toHaveCount(0)
    await expect(page.getByText('Synced', { exact: true })).toHaveCount(0)
  })

  test('Today on a phone says Offline once, in the line under the header', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize(PHONE)
    await page.goto('/')
    const meta = page.locator('.fht-stage__meta')
    await expect(meta.locator('.fht-date')).toBeVisible({ timeout: 30_000 })
    await context.setOffline(true)
    await expect(page.getByTestId('connection-line')).toContainText('Offline.', { timeout: 10_000 })
    // No second Offline on the stage below it.
    await expect(meta.locator('.fhc-sync')).toHaveCount(0)
    await expect(page.getByText('Offline', { exact: true })).toHaveCount(0)
  })

  test('Today on a desktop draws no Synced pill beside New lead', async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'The wide Today is shot on the desktop only')
    await signIn(context)
    await page.setViewportSize(DESKTOP)
    await page.goto('/')
    const tools = page.locator('.fhtd-stage__tools')
    await expect(tools.getByRole('link', { name: 'New lead' })).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1_000)
    await expect(tools.locator('.fhc-sync, [role="status"]')).toHaveCount(0)
    await expect(page.getByText('Synced', { exact: true })).toHaveCount(0)
  })

  test('a lead draws no Synced pill in its header', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize(PHONE)
    await page.goto('/leads/l-lead1')
    const head = page.locator('.fhl-head')
    await expect(head.getByRole('button', { name: 'Back' })).toBeVisible({ timeout: 30_000 })
    await expect(head.getByRole('status')).toHaveText('Everything is saved.', { timeout: 10_000 })
    await expect(head.locator('.fhc-sync')).toHaveCount(0)
    await expect(page.getByText('Synced', { exact: true })).toHaveCount(0)
  })
})
