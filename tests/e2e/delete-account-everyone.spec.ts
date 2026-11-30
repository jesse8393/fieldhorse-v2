// Apple's App Store rules ask that anyone who can make an account can
// delete it inside the app. Settings is for owners and admins only, so
// Delete my account also sits on Workspace (the header initials, open to
// every role) and on the subcontractor portal.
//
// /api/delete-account is answered by the test: nothing is deleted.
import { expect, test, type BrowserContext } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

async function answerDelete(context: BrowserContext) {
  const calls: string[] = []
  await context.route('**/api/delete-account', (route) => {
    calls.push(route.request().method())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })
  return calls
}

for (const role of ['crew', 'foreman', 'manager']) {
  test(`a ${role} can delete their account from Workspace`, async ({ context, page }) => {
    await signIn(context, { role })
    const calls = await answerDelete(context)
    await page.goto('/workspace', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('button', { name: 'Delete my account' }).click()
    const forever = page.getByRole('button', { name: 'Delete forever' })
    await expect(forever).toBeDisabled()
    await page.getByLabel('Type DELETE to confirm account deletion').fill('DELETE')
    await forever.click()
    await expect(page).toHaveURL(/\/login/, { timeout: 30_000 })
    expect(calls).toEqual(['POST'])
  })
}

test('an owner still finds it in Settings', async ({ context, page }) => {
  await signIn(context)
  await page.goto('/settings?section=account', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('button', { name: 'Delete my account' })).toBeVisible({ timeout: 30_000 })
})
