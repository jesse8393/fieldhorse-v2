// The owner's calls of 2026-12-02 (scratchpad mockup, calls 7 to 11) that
// change what a screen shows. Each test fails on the code before the call.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { restResponse } from '../../scripts/qa-mock.mjs'

const isPhone = (name: string) => name.startsWith('mobile')

// The mock's own fh_contacts rows, read the way the app reads them.
function mockContacts(): Array<Record<string, unknown>> {
  const res = restResponse('https://qa-mock.supabase.co/rest/v1/fh_contacts?select=*')
  return JSON.parse(res.body)
}

async function openJobMore(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fhj-page')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'More about this job' }).click()
  await expect(page.locator('#fhj-more-body')).toBeVisible()
}

// Call 10 (finding flows-ops-21): half the score is milestones, so a job in
// progress with none read "Behind" in red even when on schedule and paid on
// time. Until a job has milestones there is no score, on the contract card
// or as the ring.
test.describe('job score (owner call 10)', () => {
  test('a job with no milestones shows no score', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'Phone job page')
    await signIn(context)
    await openJobMore(page, '/jobs/c-job1')
    const more = page.locator('#fhj-more-body')
    // The contract value card with its Health figure left the job page with
    // flows-ops-10 (the money is said once, on the money line), so the ring
    // is the only place a score can show.
    await expect(more.getByText('Job progress')).toBeVisible()
    await expect(more.getByRole('img', { name: /^Job health/ })).toHaveCount(0)
    await expect(more.getByText('Job health', { exact: true })).toHaveCount(0)
    await expect(more.getByText(/^(Behind|At risk)$/)).toHaveCount(0)
  })

  test('the score comes back once the job has a milestone', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'Phone job page')
    const contacts = mockContacts().map((c) => c.id === 'c-job1'
      ? { ...c, milestones: [{ id: 'm1', label: 'Forms set', done: true }, { id: 'm2', label: 'Pour', done: false }] }
      : c)
    await signIn(context, { tables: { fh_contacts: contacts } })
    await openJobMore(page, '/jobs/c-job1')
    const more = page.locator('#fhj-more-body')
    await expect(more.getByRole('img', { name: /^Job health \d+ out of 100/ })).toBeVisible()
    await expect(more.getByText('Job health', { exact: true })).toBeVisible()
  })
})

// Call 11 (finding flows-ops-25): recording a payment rang the recorder's
// own bell. The person who records it already knows; their bell stays
// quiet. The payment itself is saved as before.
test('recording your own payment sends you no notification (owner call 11)', async ({ context, page }) => {
  await signIn(context)
  const posts: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'POST') return
    const table = new URL(request.url()).pathname.split('/rest/v1/')[1]
    if (table) posts.push(table)
  })
  await page.goto('/jobs/c-job1/payment', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const amount = page.getByRole('textbox', { name: /^Amount/ }).first()
  await expect(amount).toBeVisible({ timeout: 30_000 })
  await amount.fill('2000')
  await page.getByRole('button', { name: 'Record $2,000.00', exact: true }).click()
  await expect.poll(() => posts.includes('fh_payments'), { timeout: 15_000 }).toBe(true)
  await page.waitForLoadState('networkidle')
  expect(posts).not.toContain('fh_notifications')
})

// The review of call 10: with the ring gone, the next action card sat in
// the first of two columns on a tablet, beside an empty 40 percent hole.
test('with no score, the next action card takes the whole row on a tablet (owner call 10)', async ({ context, page }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'Phone and tablet job page')
  await page.setViewportSize({ width: 820, height: 1180 })
  await signIn(context)
  await openJobMore(page, '/jobs/c-job1')
  const grid = page.locator('#fhj-more-body .v3-overview-grid')
  await expect(grid).toBeVisible()
  const widths = await grid.evaluate((el) => ({
    grid: el.getBoundingClientRect().width,
    children: Array.from(el.children).map((c) => c.getBoundingClientRect().width)
  }))
  expect(widths.children).toHaveLength(1)
  expect(widths.children[0]).toBeGreaterThan(widths.grid - 1)
})
