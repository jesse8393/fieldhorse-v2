// The job page, from the UI and UX re-audit (lane job). Each block names
// the finding it pins. The job page answers where it is, what is owed and
// what is next without scrolling, and Back goes back.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }

const idx = (page: Page) => page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx ?? 0)
const here = (page: Page) => { const u = new URL(page.url()); return u.pathname + u.search }

async function openJobPage(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 })
}

/** The job page's own Back control, whatever it is labelled. */
function jobBack(page: Page) {
  return page.locator('.fh-job-back')
}

// Sixteen jobs, so the Jobs list is long enough to scroll on any screen.
function manyJobs() {
  const now = Date.now()
  return Array.from({ length: 16 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0')
    return {
      id: `c-many${n}`, stage: 'job', name: `Customer ${n}`, job_title: `Driveway ${n}`, amount: 1000 * (i + 1),
      user_id: 'qa-user-1', org_id: 'org-1', client_id: null, phone: '615 555 0148', email: 'd@w.com', address: `${100 + i} Ridgecrest Dr`,
      created_at: new Date(now - (40 - i) * 86400000).toISOString(), updated_at: new Date(now - i * 86400000).toISOString(),
      completed_at: null, proposal_status: 'approved', milestones: [], follow_up_on: null, notes: null, scope_text: null
    }
  })
}

// native-feel-11, nav-copy-1, craft-wide-m3: Back on a job pushed /jobs, so
// it lost where the person came from, reset the list, and the phone's own
// Back then put them in the job again.
test.describe('Back on a job goes back', () => {
  for (const [name, viewport] of [['phone', PHONE], ['desktop', DESKTOP]] as const) {
    test(`from Today, Back returns to Today and adds no step (${name})`, async ({ context, page }, testInfo) => {
      test.skip(testInfo.project.name.startsWith('mobile') !== (name === 'phone'), `${name} layout`)
      await page.setViewportSize(viewport)
      await signIn(context)
      await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const toJob = page.locator('#fh-main a[href^="/jobs/c-job1"]').first()
      await expect(toJob).toBeVisible({ timeout: 30_000 })
      const before = await idx(page)
      await toJob.click()
      await expect(page).toHaveURL(/\/jobs\/c-job1/)
      await openJobPage(page)
      const back = jobBack(page)
      await expect(back).toHaveAccessibleName('Back')
      await back.click()
      await expect.poll(() => new URL(page.url()).pathname).toBe('/')
      expect(await idx(page), 'Back took a step back, not a new step forward').toBe(before)
      // The phone's own Back (the edge swipe) must not land in the job again.
      await page.goBack().catch(() => null)
      expect(new URL(page.url()).pathname).not.toMatch(/^\/jobs\/c-job1/)
    })
  }

  test('from a filtered, sorted and scrolled Jobs list, Back returns to the same row', async ({ context, page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
    await page.setViewportSize(PHONE)
    await signIn(context, { tables: { fh_contacts: manyJobs(), fh_schedule: [], fh_notes: [], fh_payments: [], fh_invoices: [] } })
    await page.goto('/jobs?stage=jobs&sort=amount', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const row = page.locator('#fh-main').getByText('Driveway 05', { exact: true }).first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    // Driveway 05 sits low in the list sorted by amount: scroll down to it.
    await row.scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    const listUrl = here(page)
    const scrollBefore = await page.evaluate(() => window.scrollY)
    const before = await idx(page)
    expect(scrollBefore).toBeGreaterThan(250)
    await row.click()
    await expect(page).toHaveURL(/\/jobs\/c-many05/)
    await openJobPage(page)
    await jobBack(page).click()
    await expect.poll(() => here(page)).toBe(listUrl)
    expect(await idx(page)).toBe(before)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore - 20)
    expect(await page.evaluate(() => window.scrollY)).toBeLessThan(scrollBefore + 20)
  })

  test('at 1440 wide, Back returns to the late row of the Jobs list', async ({ context, page }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('mobile'), 'desktop layout')
    await page.setViewportSize(DESKTOP)
    await signIn(context, { tables: { fh_contacts: manyJobs(), fh_schedule: [], fh_notes: [], fh_payments: [], fh_invoices: [] } })
    await page.goto('/jobs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const row = page.locator('#fh-main').getByText('Driveway 01', { exact: true }).first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    const scrollBefore = await page.evaluate(() => window.scrollY)
    const lengthBefore = await page.evaluate(() => window.history.length)
    await row.click()
    await expect(page).toHaveURL(/\/jobs\/c-many01/)
    await openJobPage(page)
    await jobBack(page).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/jobs')
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore - 50)
    expect(await page.evaluate(() => window.history.length), 'Back added no history entry').toBe(lengthBefore + 1)
  })

  test('opened first, the job says Jobs and Back replaces it with the Jobs list', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await openJobPage(page)
    const back = jobBack(page)
    await expect(back).toHaveText(/Jobs/)
    await expect(back).toHaveAccessibleName('Back to jobs')
    const lengthBefore = await page.evaluate(() => window.history.length)
    await back.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/jobs')
    expect(await page.evaluate(() => window.history.length), 'the job was replaced, not stacked').toBe(lengthBefore)
    await page.goBack().catch(() => null)
    expect(new URL(page.url()).pathname).not.toMatch(/^\/jobs\/c-job1/)
  })

  test('Add phone opens the edit in place, so Back after it still leaves the job', async ({ context, page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'phone header')
    await page.setViewportSize(PHONE)
    await signIn(context, { tables: { fh_contacts: manyJobs().map((j) => ({ ...j, phone: null })), fh_schedule: [], fh_notes: [] } })
    await page.goto('/jobs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const row = page.locator('#fh-main').getByText('Driveway 02', { exact: true }).first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.click()
    await openJobPage(page)
    await page.getByRole('link', { name: /Add a phone number/ }).click()
    const form = page.getByRole('form', { name: 'Edit job details' })
    await expect(form).toBeVisible()
    await form.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(form).toHaveCount(0)
    await jobBack(page).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/jobs')
  })
})
