// The job page, from the UI and UX re-audit (lane job). Each block names
// the finding it pins. The job page answers where it is, what is owed and
// what is next without scrolling, and Back goes back.
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }

const idx = (page: Page) => page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx ?? 0)
const here = (page: Page) => { const u = new URL(page.url()); return u.pathname + u.search }

async function openJobPage(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 })
}

/** A link to the job page itself, not to its More screen. */
function jobLink(page: Page, id: string) {
  return page.locator(`#fh-main a[href^="/jobs/${id}"]:not([href*="/more"])`).first()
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

  test('from an invoice, Back returns to the invoice', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/invoices/inv1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const toJob = page.locator('#fh-main a[href^="/jobs/c-job2"]').first()
    await expect(toJob).toBeVisible({ timeout: 30_000 })
    const before = await idx(page)
    await toJob.click()
    await expect(page).toHaveURL(/\/jobs\/c-job2/)
    await openJobPage(page)
    await jobBack(page).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/invoices/inv1')
    expect(await idx(page)).toBe(before)
  })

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
    // The Jobs table's row is one link, the customer's name, whose box
    // covers the row (craft-wide-2, craft-wide-10): the job's words sit
    // under it, so the row is opened by its link.
    await expect(page.locator('#fh-main').getByText('Driveway 01', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    const row = page.locator('#fh-main').getByRole('row').filter({ has: page.getByRole('cell', { name: 'Driveway 01', exact: true }) }).getByRole('link', { name: 'Customer 01', exact: true })
    await expect(row).toBeVisible()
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

  // The More screen's Set follow up and Edit job details came back to the
  // job as a second copy of it, so the job's Back went to More and then to
  // the job again: three Backs to leave the job instead of one.
  test('after More and Set follow up, Back leaves the job in one step', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const toJob = jobLink(page, 'c-job1')
    await expect(toJob).toBeVisible({ timeout: 30_000 })
    const before = await idx(page)
    await toJob.click()
    await openJobPage(page)
    await page.getByLabel('More actions for this job').click()
    await page.getByText('Set follow up', { exact: true }).click()
    await page.getByRole('button', { name: 'Tomorrow', exact: true }).click()
    await expect.poll(() => here(page)).toBe('/jobs/c-job1')
    await openJobPage(page)
    expect(await idx(page), 'the follow up returned to the job it came from').toBe(before + 1)
    await jobBack(page).click()
    await expect.poll(() => here(page)).toBe('/')
    expect(await idx(page)).toBe(before)
  })

  test('after More and Edit job details, Back leaves the job in one step', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const toJob = jobLink(page, 'c-job1')
    await expect(toJob).toBeVisible({ timeout: 30_000 })
    const before = await idx(page)
    await toJob.click()
    await openJobPage(page)
    await page.getByLabel('More actions for this job').click()
    await page.getByText('Edit job details', { exact: true }).click()
    const form = page.getByRole('form', { name: 'Edit job details' })
    await expect(form).toBeVisible({ timeout: 30_000 })
    expect(await idx(page), 'the editor opened on the job it came from').toBe(before + 1)
    await form.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(form).toHaveCount(0)
    await jobBack(page).click()
    await expect.poll(() => here(page)).toBe('/')
    expect(await idx(page)).toBe(before)
  })

  // states-18 (review): after Delete job on More, the phone's own Back
  // landed on the job that was just deleted.
  test('after Delete job on More, the phone\'s Back does not land on the deleted job', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const toJob = jobLink(page, 'c-job1')
    await expect(toJob).toBeVisible({ timeout: 30_000 })
    const before = await idx(page)
    await toJob.click()
    await openJobPage(page)
    await page.getByLabel('More actions for this job').click()
    await page.getByRole('button', { name: 'Delete job', exact: true }).click()
    const again = page.getByRole('button', { name: 'Tap again to delete', exact: true })
    await expect(again).toBeVisible()
    // A second tap sooner than half a second is read as a bounce.
    await page.waitForTimeout(600)
    await again.click()
    await expect.poll(() => here(page), { timeout: 15_000 }).toBe('/')
    expect(await idx(page), 'back where the person opened the job').toBe(before)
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

/** A job with five and six figure amounts, the widest the money line has to hold. */
function bigJobTables(invoiced = 38535) {
  return {
    fh_contacts: [{
      id: 'c-big', stage: 'job', name: 'Whitcomb', job_title: 'Warehouse slab', amount: 128450, user_id: 'qa-user-1', org_id: 'org-1', client_id: null,
      phone: '615 555 0148', email: 'd@w.com', address: '2210 Ridgecrest Dr', created_at: '2026-09-23T15:00:00.000Z', updated_at: '2026-10-09T15:00:00.000Z',
      completed_at: null, proposal_status: 'approved', milestones: [], follow_up_on: null, notes: null, scope_text: null
    }],
    fh_payments: [{ id: 'p-big', user_id: 'qa-user-1', org_id: 'org-1', contact_id: 'c-big', amount: 5535, method: 'check', reference: '1', paid_on: '2026-09-30', created_at: '2026-09-30T15:00:00.000Z' }],
    fh_invoices: [{ id: 'i-big', user_id: 'qa-user-1', org_id: 'org-1', client_id: null, contact_id: 'c-big', title: 'Deposit', amount: invoiced, status: 'sent', sequence_number: 1, issued_at: '2026-09-25T15:00:00.000Z', due_at: '2026-10-25T15:00:00.000Z', created_at: '2026-09-25T15:00:00.000Z', description: null, notes: null }]
  }
}

/** The part of the phone screen the floating action capsule does not cover. */
async function openArea(page: Page) {
  const capsule = await page.locator('.fhj-capsule').boundingBox()
  return capsule ? capsule.y : page.viewportSize()!.height
}

// flows-ops-10: the job page showed no money at all until one of two closed
// sections was opened. Money roles now read contract, invoiced, paid and
// balance on one line under the title, each opening its section.
test.describe('the money line at the top of the job', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  })

  test('the owner reads contract, invoiced, paid and balance on the first screen, each opening its section', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await page.goto('/jobs/c-job2', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const line = page.getByRole('list', { name: 'Money on this job' })
    await expect(line).toBeVisible({ timeout: 30_000 })
    const bottom = await openArea(page)
    const expected: Array<[string, string, string]> = [
      ['Contract', '$12,800.00', 'financials'],
      ['Invoiced', '$12,800.00', 'draws'],
      ['Paid', '$6,400.00', 'financials'],
      ['Balance', '$6,400.00', 'financials']
    ]
    for (const [label, amount] of expected) {
      const cell = line.getByRole('button', { name: `${label} ${amount}` })
      await expect(cell).toBeVisible()
      const box = (await cell.boundingBox())!
      expect(box.y + box.height, `${label} is on the first screen`).toBeLessThanOrEqual(bottom)
      expect(box.height, `${label} is a 44 px target`).toBeGreaterThanOrEqual(44)
    }
    // One line: the four cells share a top.
    const tops = await line.getByRole('button').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
    expect(new Set(tops).size).toBe(1)
    const sections = page.getByRole('combobox', { name: 'Job section', exact: true })
    for (const [label, amount, tab] of expected) {
      await line.getByRole('button', { name: `${label} ${amount}` }).click()
      await expect(sections).toHaveValue(tab)
      await page.evaluate(() => window.scrollTo(0, 0))
    }
  })

  test('large amounts stay whole on one line at 320 wide', async ({ context, page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await signIn(context, { tables: bigJobTables() })
    await page.goto('/jobs/c-big', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const line = page.getByRole('list', { name: 'Money on this job' })
    await expect(line).toBeVisible({ timeout: 30_000 })
    await expect(line.getByRole('button', { name: 'Balance $122,915.00' })).toBeVisible()
    await page.waitForTimeout(300)
    const figures = await line.locator('.fhj-moneyline__value').evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(el)
      const text = range.getBoundingClientRect()
      return { text: el.textContent, right: text.right, boxRight: r.right, lines: range.getClientRects().length, scroll: el.scrollWidth, client: el.clientWidth }
    }))
    expect(figures).toHaveLength(4)
    for (const f of figures) {
      expect(f.right, `${f.text} stays inside the screen`).toBeLessThanOrEqual(320)
      expect(f.scroll, `${f.text} is not cut off`).toBeLessThanOrEqual(f.client + 1)
      expect(f.lines, `${f.text} is one line`).toBe(1)
    }
  })

  // flows-ops-10 (review): between 360 and 389 wide each figure shrank on
  // its own, so 12 px figures sat beside a 16 px one. The four share one
  // size, and the line goes two by two before that size drops under 14 px.
  for (const width of [390, 375, 360, 320]) {
    test(`at ${width} wide the four figures share one size of at least 14 px`, async ({ context, page }) => {
      await page.setViewportSize({ width, height: 844 })
      await signIn(context, { tables: bigJobTables(138535) })
      await page.goto('/jobs/c-big', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const line = page.getByRole('list', { name: 'Money on this job' })
      await expect(line.getByRole('button', { name: 'Invoiced $138,535.00' })).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(300)
      const sizes = await line.locator('.fhj-moneyline__value').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)))
      expect(sizes).toHaveLength(4)
      expect(Math.max(...sizes) - Math.min(...sizes), `one size for all four: ${sizes.join(', ')}`).toBeLessThan(0.5)
      expect(Math.min(...sizes), 'no figure under 14 px').toBeGreaterThanOrEqual(14)
      const figures = await line.locator('.fhj-moneyline__value').evaluateAll((els) => els.map((el) => ({ scroll: el.scrollWidth, client: el.clientWidth })))
      for (const f of figures) expect(f.scroll, 'each figure is whole').toBeLessThanOrEqual(f.client + 1)
    })
  }

  // flows-ops-10 (review): on the phone nothing showed that a figure opens
  // its section. Each one carries a small chevron that reads at 3 to 1.
  test('each figure shows it opens something', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await page.goto('/jobs/c-job2', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const line = page.getByRole('list', { name: 'Money on this job' })
    await expect(line).toBeVisible({ timeout: 30_000 })
    const cells = line.getByRole('button')
    await expect(cells).toHaveCount(4)
    for (let i = 0; i < 4; i++) {
      const chevron = cells.nth(i).locator('.fhj-moneyline__label svg')
      await expect(chevron).toBeVisible()
      expect(await contrastOf(chevron), `chevron ${i + 1}`).toBeGreaterThanOrEqual(3)
    }
  })

  for (const mode of ['day', 'night'] as const) {
    test(`the money line reads at 4.5 to 1 in ${mode}`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      await page.goto('/jobs/c-job2', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const line = page.getByRole('list', { name: 'Money on this job' })
      await expect(line.locator('.fhj-moneyline__value').nth(1)).toHaveText('$12,800.00', { timeout: 30_000 })
      for (const part of ['.fhj-moneyline__label', '.fhj-moneyline__value']) {
        const cells = line.locator(part)
        for (let i = 0; i < 4; i++) {
          expect(await contrastOf(cells.nth(i)), `${part} ${i + 1} in ${mode}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    })
  }

  for (const role of ['crew', 'foreman']) {
    test(`${role} see no money on the job`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context, { role })
      await page.goto('/jobs/c-job2', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await openJobPage(page)
      await page.waitForTimeout(1500)
      await expect(page.getByRole('list', { name: 'Money on this job' })).toHaveCount(0)
      expect(await page.locator('#fh-main').innerText()).not.toContain('$')
    })
  }
})

// flows-ops-10 (review): the same money also sat lower down in a second
// card with other words (Contract value, collected, remaining). It is
// said once, on the money line at the top.
test('More about this job does not repeat the money in other words', async ({ context, page }) => {
  await signIn(context)
  await page.goto('/jobs/c-job2', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('list', { name: 'Money on this job' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'More about this job' }).click()
  const more = page.locator('#fhj-more-body')
  await expect(more).toBeVisible()
  await expect(more.getByText('Job progress')).toBeVisible()
  for (const words of ['Contract value', 'collected', 'remaining']) {
    await expect(more.getByText(words, { exact: false }), words).toHaveCount(0)
  }
})

// flows-ops-10 on the desktop: the job's money sat in the facts panel, which
// on the overview falls below the activity, so the first screen of a
// 1440 by 900 desktop showed no money at all.
test.describe('the money line at the top of the desktop job', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('mobile'), 'desktop layout')
  })

  test('the owner reads the four figures under the heading, each opening its section', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context)
    await page.goto('/jobs/c-job2', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const line = page.getByRole('list', { name: 'Money on this job' })
    await expect(line).toBeVisible({ timeout: 30_000 })
    const sections = page.getByRole('combobox', { name: 'Job section', exact: true })
    const tabsTop = (await sections.boundingBox())!.y
    const expected: Array<[string, string, string]> = [
      ['Contract', '$12,800.00', 'financials'],
      ['Invoiced', '$12,800.00', 'draws'],
      ['Paid', '$6,400.00', 'financials'],
      ['Balance', '$6,400.00', 'financials']
    ]
    for (const [label, amount] of expected) {
      const cell = line.getByRole('button', { name: `${label} ${amount}` })
      await expect(cell).toBeVisible()
      const box = (await cell.boundingBox())!
      expect(box.y + box.height, `${label} is above the section tabs`).toBeLessThanOrEqual(tabsTop)
      expect(box.y + box.height, `${label} is on the first screen`).toBeLessThanOrEqual(DESKTOP.height)
    }
    for (const [label, amount, tab] of expected) {
      await line.getByRole('button', { name: `${label} ${amount}` }).click()
      await expect(sections).toHaveValue(tab)
      await page.evaluate(() => window.scrollTo(0, 0))
    }
  })

  test('crew see no money line on the desktop job', async ({ context, page }) => {
    await page.setViewportSize(DESKTOP)
    await signIn(context, { role: 'crew' })
    await page.goto('/jobs/c-job2', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await openJobPage(page)
    await page.waitForTimeout(1500)
    await expect(page.getByRole('list', { name: 'Money on this job' })).toHaveCount(0)
    expect(await page.locator('#fh-main').innerText()).not.toContain('$')
  })
})

// flows-ops-22: the time clock sat at the bottom of a closed section, two and
// a half screens down. Whoever clocks time finds it near the top.
test('the desktop job shows its time clock under the heading', async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop layout')
  await page.setViewportSize(DESKTOP)
  await signIn(context, { tables: { fh_time_punches: [] } })
  await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const clockIn = page.getByRole('button', { name: 'Clock in', exact: true })
  await expect(clockIn).toBeVisible({ timeout: 30_000 })
  const box = (await clockIn.boundingBox())!
  const tabs = (await page.getByRole('combobox', { name: 'Job section', exact: true }).boundingBox())!
  expect(box.y + box.height, 'Clock in is above the section tabs').toBeLessThanOrEqual(tabs.y)
})

test.describe('the time clock near the top of the job', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  })

  for (const role of ['crew', 'owner']) {
    test(`${role}: Clock in is on the first screen, and the running shift shows in its place`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context, { role, tables: { fh_time_punches: [] } })
      // The punch the insert writes, as PostgREST answers a single row.
      await context.route((url) => url.pathname === '/rest/v1/fh_time_punches', (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        const at = new Date().toISOString()
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({
          id: 'tp-new', user_id: 'qa-user-1', contact_id: 'c-job1', punch_in_at: at, punch_out_at: null, hourly_rate: null,
          break_minutes: 0, notes: null, flagged: false, flag_reason: null, approved_at: null, approved_by: null, created_at: at, updated_at: at
        }) })
      })
      await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await openJobPage(page)
      const clockIn = page.getByRole('button', { name: 'Clock in', exact: true })
      await expect(clockIn).toBeVisible({ timeout: 15_000 })
      const box = (await clockIn.boundingBox())!
      expect(box.y + box.height, 'Clock in is above the capsule on the first screen').toBeLessThanOrEqual(await openArea(page))
      await clockIn.click()
      const clockOut = page.getByRole('button', { name: 'Clock out', exact: true })
      await expect(clockOut).toBeVisible({ timeout: 15_000 })
      const outBox = (await clockOut.boundingBox())!
      expect(Math.abs(outBox.y - box.y), 'Clock out takes the same spot').toBeLessThan(24)
      // The meter in hours, minutes and seconds, as every shift is written (nav-copy-r3).
      await expect(page.getByText(/^\d+:\d{2}:\d{2}$/)).toBeVisible()
    })
  }
})

test('job clock shows its full status and action on narrow phones', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  await signIn(context, { tables: { fh_time_punches: [] } })
  await page.goto('/jobs/c-job2')
  await expect(page.getByRole('button', { name: 'Clock in', exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [320, 360, 375, 390, 412]) {
    await page.setViewportSize({ width, height: 800 })
    for (const part of ['label', 'status', 'btn']) {
      const clipped = await page.locator(`.fh-time-card__${part}`).evaluate(el => el.scrollWidth > el.clientWidth)
      expect(clipped, `${part} at ${width}`).toBe(false)
    }
  }
})

// flows-ops-22 (review): on a 320 by 568 phone the owner's money line goes
// two by two and pushed Clock in under the floating action capsule.
test('on a 320 by 568 phone the owner still finds Clock in above the capsule', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  await page.setViewportSize({ width: 320, height: 568 })
  await signIn(context, { tables: { fh_time_punches: [] } })
  for (const id of ['c-job1', 'c-job2']) {
    await page.goto(`/jobs/${id}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('list', { name: 'Money on this job' })).toBeVisible({ timeout: 30_000 })
    const clockIn = page.getByRole('button', { name: 'Clock in', exact: true })
    await expect(clockIn).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(300)
    const box = (await clockIn.boundingBox())!
    expect(box.y + box.height, `${id}: Clock in is above the capsule`).toBeLessThanOrEqual(await openArea(page))
  }
})

/** The text of a visible label tied to the field, or null when it has none (a placeholder or aria-label is not one). */
function visibleLabel(field: import('@playwright/test').Locator) {
  return field.evaluate((el) => {
    const labels = Array.from((el as HTMLInputElement).labels || [])
    const shown = labels.find((label) => {
      const r = label.getBoundingClientRect()
      return r.width > 1 && r.height > 1 && getComputedStyle(label).visibility !== 'hidden'
    })
    return shown ? (shown.textContent || '').trim() : null
  })
}

// forms-m2: the Materials form, Add milestone and the Notes log had grey
// hints and no labels, so once filled nothing said which box was which.
test.describe('job section forms have labels', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(PHONE)
  })

  test('the material form keeps a label on every box, and the numbers open a number pad', async ({ context, page }) => {
    await signIn(context, { tables: { fh_materials: [] } })
    await page.goto('/jobs/c-job1?tab=materials', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const fields = page.locator('.fh-material-composer input')
    await expect(fields.first()).toBeVisible({ timeout: 30_000 })
    await expect(fields).toHaveCount(5)
    // The $ is inside the unit cost field now, not in its label (forms-r2).
    const names = ['Material', 'Quantity', 'Unit', 'Supplier', 'Unit cost']
    const values = ['Rebar #4', '40', 'EA', 'Ace Supply', '12.50']
    for (let i = 0; i < names.length; i++) await fields.nth(i).fill(values[i])
    for (let i = 0; i < names.length; i++) {
      expect(await visibleLabel(fields.nth(i)), `box ${i + 1} is labelled`).toBe(names[i])
    }
    await expect(fields.nth(1)).toHaveAttribute('inputmode', 'decimal')
    await expect(fields.nth(4)).toHaveAttribute('inputmode', 'decimal')
  })

  test('Add milestone has a label', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/jobs/c-job1?tab=details', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const box = page.getByRole('region', { name: 'Milestones workspace' }).getByRole('textbox')
    await expect(box).toBeVisible({ timeout: 30_000 })
    expect(await visibleLabel(box)).toBe('New milestone')
  })

  // forms-m2 (review): moving Add milestone onto the labelled field lost its
  // error state: Enter on an empty box said so, but the box was not marked.
  test('Add milestone with nothing typed marks the box and says why', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/jobs/c-job1?tab=details', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const box = page.getByRole('region', { name: 'Milestones workspace' }).getByRole('textbox')
    await expect(box).toBeVisible({ timeout: 30_000 })
    const edge = () => box.evaluate((el) => getComputedStyle(el).borderTopColor)
    const restEdge = await edge()
    await box.focus()
    await page.keyboard.press('Enter')
    await expect(box).toHaveAttribute('aria-invalid', 'true')
    await expect(box).toHaveAccessibleDescription('Type the milestone first.')
    expect(await edge(), 'the edge turns to the error color').not.toBe(restEdge)
    await box.fill('Forms inspected')
    await expect(box).not.toHaveAttribute('aria-invalid', 'true')
  })

  test('the Notes log has a label', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/jobs/c-job1?tab=messages', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const box = page.getByRole('region', { name: 'Notes workspace' }).getByRole('textbox')
    await expect(box).toBeVisible({ timeout: 30_000 })
    expect(await visibleLabel(box)).toBe('Log a note or call')
  })
})

// nav-copy-m1: a link to a job that is gone opened a screen that said only
// "Contact not found." under an arrow, with no heading.
// The job's More screen too (review): it still said "This job is gone" with
// no way to the list.
test.describe('a job that is not here any more', () => {
  for (const [name, viewport, path] of [
    ['phone', PHONE, '/jobs/c-gone'], ['desktop', DESKTOP, '/jobs/c-gone'],
    ['phone, its More screen', PHONE, '/jobs/c-gone/more'], ['desktop, its More screen', DESKTOP, '/jobs/c-gone/more']
  ] as const) {
    test(`says so in plain words with a way to Jobs (${name})`, async ({ context, page }) => {
      await page.setViewportSize(viewport)
      await signIn(context)
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.getByRole('heading', { level: 1, name: 'This job is not here any more' })).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('It may have been deleted.', { exact: false })).toBeVisible()
      const main = page.locator('#fh-main')
      await expect(main).not.toContainText('Contact')
      await expect(main).not.toContainText('←')
      // No retry: a record that does not exist will not come back by trying again.
      await expect(main.getByRole('button', { name: /Try again|Retry/ })).toHaveCount(0)
      await main.getByRole('link', { name: 'Open Jobs' }).click()
      await expect.poll(() => new URL(page.url()).pathname).toBe('/jobs')
    })
  }
})

// A read that failed is not proof the job is gone: the job page and its More
// screen both offer Try again, in the same words.
test('a job that could not be read offers Try again, on the job and its More screen', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  await page.setViewportSize(PHONE)
  await signIn(context)
  await context.route((url) => url.pathname === '/rest/v1/fh_contacts', (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'unavailable' }) })
    : route.fallback())
  for (const path of ['/jobs/c-job1', '/jobs/c-job1/more']) {
    await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByText("Couldn't load this job", { exact: true }), path).toBeVisible({ timeout: 45_000 })
    await expect(page.getByRole('button', { name: 'Try again', exact: true }), path).toBeVisible()
  }
})

/** Every link inside the page's main area that stays in the app, as paths. */
async function internalLinks(page: Page) {
  return page.locator('#fh-main a[href^="/"]').evaluateAll((els) => Array.from(new Set(els.map((a) => (a as HTMLAnchorElement).getAttribute('href') || ''))))
}

// nav-copy-8: crew and foremen were shown Message, Open the client, Schedule
// an event and Invite a partner on a job, and each tap bounced them home
// with no word why. A role never sees a control it may not use.
test.describe('the job shows each role only what it may use', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  })

  for (const role of ['crew', 'foreman', 'manager']) {
    test(`${role}: every link on the job and its More screen opens where it says`, async ({ context, page }) => {
      test.setTimeout(120_000)
      await page.setViewportSize(PHONE)
      await signIn(context, { role })
      const links: string[] = []
      for (const path of ['/jobs/c-job1', '/jobs/c-job1/more']) {
        await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
        await openJobPage(page)
        await page.waitForTimeout(1500)
        links.push(...await internalLinks(page))
      }
      for (const href of Array.from(new Set(links))) {
        const target = new URL(href, 'http://x').pathname
        await page.goto(href, { waitUntil: 'domcontentloaded', timeout: 60_000 })
        await page.waitForTimeout(1500)
        expect(new URL(page.url()).pathname, `${role} following ${href}`).toBe(target)
      }
    })
  }

  for (const role of ['crew', 'foreman']) {
    test(`${role}: no Message, Open the client, Schedule an event or partner invite`, async ({ context, page }) => {
      await page.setViewportSize(PHONE)
      await signIn(context, { role })
      await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await openJobPage(page)
      await page.waitForTimeout(1500)
      await expect(page.locator('.fh-job-contact-actions').getByRole('link', { name: /^Message/ })).toHaveCount(0)
      await expect(page.locator('.fh-job-contact-actions').getByRole('link', { name: /^Call/ })).toBeVisible()
      const sections = page.getByRole('combobox', { name: 'Job section', exact: true })
      await expect(sections.getByRole('option', { name: 'Partner access', exact: true })).toHaveCount(0)
      await page.getByRole('button', { name: 'More about this job' }).click()
      await expect(page.locator('#fhj-more-body')).toBeVisible()
      await expect(page.locator('#fhj-more-body').getByRole('button', { name: /Invite partner|Schedule visit/ })).toHaveCount(0)
      await page.goto('/jobs/c-job1/more', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const rows = page.getByRole('list', { name: 'More actions' })
      await expect(rows).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(1000)
      for (const name of ['Open the customer', 'Schedule a visit', 'Invite a partner']) {
        await expect(rows.getByText(name, { exact: true }), name).toHaveCount(0)
      }
    })
  }

  test('the owner still has all of them', async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await signIn(context)
    await page.goto('/jobs/c-job1/more', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const rows = page.getByRole('list', { name: 'More actions' })
    await expect(rows).toBeVisible({ timeout: 30_000 })
    for (const name of ['Open the customer', 'Schedule a visit', 'Invite a partner']) {
      await expect(rows.getByText(name, { exact: true }), name).toBeVisible()
    }
    await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await openJobPage(page)
    await expect(page.locator('.fh-job-contact-actions').getByRole('link', { name: /^Message/ })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Job section', exact: true }).getByRole('option', { name: 'Partner access', exact: true })).toHaveCount(1)
  })
})

// a11y-4: Add task on the job moved to the Tasks section and left keyboard
// and screen reader focus on nothing.
test.describe('Add task puts focus in the new task field', () => {
  for (const [name, viewport] of [['phone', PHONE], ['desktop', DESKTOP]] as const) {
    test(`${name}`, async ({ context, page }, testInfo) => {
      test.skip(testInfo.project.name.startsWith('mobile') !== (name === 'phone'), `${name} layout`)
      await page.setViewportSize(viewport)
      await signIn(context, { tables: { fh_job_todos: [] } })
      await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const add = page.getByRole('region', { name: /workspace$/ }).getByRole('button', { name: 'Add task', exact: true })
      await expect(add).toBeVisible({ timeout: 30_000 })
      await add.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('combobox', { name: 'Job section', exact: true })).toHaveValue('tasks')
      await expect(page.getByLabel('Task description')).toBeFocused()
    })
  }
})

// a11y-4, the other inline Add on the job: Add sub opened its form with
// focus in Name, but saving closed the form and dropped focus on nothing.
test('Add sub puts focus in the form and a save gives it back to Add sub', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  await page.setViewportSize(PHONE)
  await signIn(context, { tables: { fh_subs: [] } })
  await page.goto('/jobs/c-job1?tab=subs', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const open = page.getByRole('button', { name: 'Add sub', exact: true })
  await expect(open).toBeVisible({ timeout: 30_000 })
  await open.focus()
  await page.keyboard.press('Enter')
  const form = page.getByRole('form', { name: 'New sub' })
  await expect(form.getByLabel('Name')).toBeFocused()
  await form.getByLabel('Name').fill('Ridge Framing')
  await form.getByRole('button', { name: 'Save sub' }).click()
  await expect(form).toHaveCount(0)
  await expect(open).toBeFocused()
})

// a11y-4: Add on Change orders opened its editor with focus left on the Add
// button it removed (so on nothing), and Cancel closed it the same way.
test('Add change order puts focus in Title and Cancel gives it back to Add', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  await page.setViewportSize(PHONE)
  await signIn(context, { tables: { fh_change_orders: [{ id: 'co-draft', user_id: 'qa-user-1', contact_id: 'c-job1', sequence_number: 1, title: 'Extra footing', amount: 1200, status: 'draft', created_at: '2026-10-01T15:00:00.000Z' }] } })
  await page.goto('/jobs/c-job1?tab=change_orders', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const region = page.getByRole('region', { name: 'Change orders workspace' })
  const add = region.getByRole('button', { name: 'Add', exact: true })
  await expect(add).toBeVisible({ timeout: 30_000 })
  await add.focus()
  await page.keyboard.press('Enter')
  await expect(region.getByLabel('Title')).toBeFocused()
  await region.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(region.getByLabel('Title')).toHaveCount(0)
  await expect(add).toBeFocused()
  // The same for an edit: in at Title, back to the row's Edit.
  const edit = region.getByRole('button', { name: 'Edit change order', exact: true })
  await edit.focus()
  await page.keyboard.press('Enter')
  await expect(region.getByLabel('Title')).toBeFocused()
  await region.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(edit).toBeFocused()
})

// a11y-4: a trade on Inspections opened its log below the grid with focus
// left on the tile, and Cancel dropped focus on nothing.
test('an inspection log takes focus and Cancel gives it back to its trade', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  await page.setViewportSize(PHONE)
  await signIn(context, { tables: { fh_inspections: [] } })
  await page.goto('/jobs/c-job1?tab=inspections', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const region = page.getByRole('region', { name: 'Inspections workspace' })
  const track = region.getByRole('switch', { name: 'Toggle inspections tracking' })
  await expect(track).toBeVisible({ timeout: 30_000 })
  if ((await track.getAttribute('aria-checked')) !== 'true') await track.click()
  const trade = region.getByRole('button', { name: /^Framing/ })
  await expect(trade).toBeVisible()
  await trade.focus()
  await page.keyboard.press('Enter')
  const form = region.getByRole('form', { name: 'Log Framing' })
  await expect(form.getByRole('radio', { name: 'Pass' })).toBeFocused()
  await form.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect(trade).toBeFocused()
})

// forms-m3: an expense saved with no amount went in as $0.00 with no
// question asked.
test('an expense needs an amount, and the field says so', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  await page.setViewportSize(PHONE)
  await signIn(context, { tables: { fh_expenses: [] } })
  const posts: Array<Record<string, unknown>> = []
  await context.route((url) => url.pathname === '/rest/v1/fh_expenses', (route) => {
    if (route.request().method() === 'POST') posts.push(route.request().postDataJSON())
    return route.fallback()
  })
  await page.goto('/jobs/c-job1?tab=expenses', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const open = page.getByRole('button', { name: 'Add expense', exact: true })
  await expect(open).toBeVisible({ timeout: 30_000 })
  await open.click()
  const form = page.getByRole('form', { name: 'New expense' })
  await expect(form.getByLabel('Description')).toBeFocused()
  await form.getByLabel('Description').fill('Rebar')
  await form.getByRole('button', { name: 'Save expense' }).click()
  const amount = form.getByLabel('Amount')
  await expect(form.getByText('Enter an amount, such as 84.50.')).toBeVisible()
  await expect(amount).toBeFocused()
  await expect(amount).toHaveAttribute('aria-invalid', 'true')
  // The empty box must not show the figure the message quotes, or it reads
  // as if 84.50 were typed and refused (review).
  expect(await amount.getAttribute('placeholder') ?? '').not.toContain('84.50')
  await page.waitForTimeout(500)
  expect(posts, 'nothing was saved').toHaveLength(0)
  await amount.fill('84.50')
  await expect(form.getByText('Enter an amount, such as 84.50.')).toHaveCount(0)
  await form.getByRole('button', { name: 'Save expense' }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toMatchObject({ description: 'Rebar', amount: 84.5 })
  await expect(form).toHaveCount(0)
  // Closing the form gives focus back to the control that opened it.
  await expect(open).toBeFocused()
})

// states-18: the confirming tap on Delete job showed no sign of working
// during a slow save, and a third tap could send the delete again.
test('Delete job shows it is working at once and deletes once', async ({ context, page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
  await page.setViewportSize(PHONE)
  await signIn(context)
  let deletes = 0
  await context.route((url) => url.pathname === '/rest/v1/fh_contacts', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    deletes += 1
    await new Promise((resolve) => setTimeout(resolve, 2000))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'c-job1' }]) })
  })
  await page.goto('/jobs/c-job1/more', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const remove = page.getByRole('button', { name: 'Delete job', exact: true })
  await expect(remove).toBeVisible({ timeout: 30_000 })
  // Said before the decision, not after.
  await expect(page.getByText(/This cannot be undone\./)).toBeVisible()
  await remove.click()
  const again = page.getByRole('button', { name: 'Tap again to delete', exact: true })
  await expect(again).toBeVisible()
  await page.waitForTimeout(600)
  await again.click()
  await page.waitForTimeout(300)
  const busy = page.locator('.fhja-danger button[aria-busy="true"]')
  await expect(busy).toHaveCount(1)
  await busy.click({ force: true })
  await page.waitForTimeout(600)
  await busy.click({ force: true }).catch(() => null)
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 10_000 }).toBe('/jobs')
  expect(deletes, 'one delete for one decision').toBe(1)
})
