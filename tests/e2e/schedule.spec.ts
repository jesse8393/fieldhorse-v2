// The desktop Schedule board (docs/design/2026-10-redesign/SPEC.md,
// section 9.10, decision D10): seven day columns, the Unscheduled tray,
// drag to schedule with the mouse or the keyboard, and the refusal to
// schedule into the past.
import { expect, test, type BrowserContext, type Page, type Request } from '@playwright/test'
import { signIn, type SignInOptions } from './helpers/signIn.ts'

test.skip(({ isMobile }) => isMobile, 'Desktop Schedule board')
test.use({ timezoneId: 'America/Chicago', viewport: { width: 1440, height: 900 } })

// The mock company works in Central time. The clock is fixed to Thursday,
// October 8, 2026 at 9:00 am, so the week on the board runs Sunday Oct 4
// to Saturday Oct 10.
const NOW = new Date('2026-10-08T14:00:00Z')

// Two visits at once on Thursday (they must sit side by side), one that
// finished yesterday, and one tomorrow. Plumbing Bellevue (c-job1) has a
// visit from today on; Harold Wickham (c-job2) only had one yesterday.
const SCHEDULE = [
  { id: 's1', contact_id: 'c-job1', title: 'Pour slab, crew A', start_at: '2026-10-08T13:00:00Z', end_at: '2026-10-08T16:00:00Z' },
  { id: 's2', contact_id: 'c-lead1', title: 'Site visit', start_at: '2026-10-08T13:30:00Z', end_at: '2026-10-08T14:30:00Z' },
  { id: 's3', contact_id: 'c-job2', title: 'Driveway demo', start_at: '2026-10-07T13:00:00Z', end_at: '2026-10-07T15:00:00Z' },
  { id: 's4', contact_id: 'c-job1', title: 'Final slab inspection', start_at: '2026-10-09T14:00:00Z', end_at: '2026-10-09T15:00:00Z' }
].map((row) => ({ user_id: 'qa-user-1', description: null, created_at: '2026-10-01T12:00:00Z', ...row }))

type Write = { method: string; body: any }

// A script error on the board fails the test, not just a missing element.
let pageErrors: string[] = []
test.beforeEach(() => { pageErrors = [] })
test.afterEach(() => { expect(pageErrors, pageErrors.join('\n')).toEqual([]) })

// Open the board with the clock fixed. Every write to the schedule table
// is caught and answered the way the database would, so a test can read
// what the board sent. Routes added later win over earlier ones, so these
// go in after signIn and before the page loads.
async function setUp(
  context: BrowserContext,
  page: Page,
  tables?: SignInOptions['tables'],
  routes?: (context: BrowserContext) => Promise<void>,
  // The page's clock: fixed at NOW unless a test needs one that moves.
  clock: (page: Page) => Promise<void> = (p) => p.clock.setFixedTime(NOW)
) {
  await signIn(context, { tables: { fh_schedule: SCHEDULE, ...tables } })
  const writes: Write[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await context.route('**/rest/v1/fh_schedule*', async (route) => {
    const request: Request = route.request()
    if (request.method() === 'POST') {
      const body = JSON.parse(request.postData() || 'null')
      writes.push({ method: 'POST', body })
      const rows = (Array.isArray(body) ? body : [body]).map((_, i) => ({ id: `new-${i + 1}` }))
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(rows) })
    }
    if (request.method() === 'DELETE') {
      writes.push({ method: 'DELETE', body: request.url() })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'new-1' }]) })
    }
    return route.fallback()
  })
  await routes?.(context)
  await clock(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-build-weekplan')).toBeVisible({ timeout: 30_000 })
  return writes
}

function slot(page: Page, day: string, hour: number) {
  return page.locator(`[data-slot="${day}T${String(hour).padStart(2, '0')}"]`)
}

async function dragHandleToSlot(page: Page, handleName: RegExp, day: string, hour: number) {
  const handle = page.getByRole('button', { name: handleName })
  const target = slot(page, day, hour)
  await target.scrollIntoViewIfNeeded()
  const from = (await handle.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 - 20, from.y + from.height / 2 + 10, { steps: 4 })
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
}

test.describe('week board', () => {
  test('shows seven day columns, the Unscheduled heading and the toolbar', async ({ context, page }) => {
    await setUp(context, page)
    await expect(page.locator('.fh-build-weekplan__day')).toHaveCount(7)
    await expect(page.getByRole('heading', { level: 1, name: 'Schedule' })).toBeVisible()
    await expect(page.getByText('Oct 4 to 10, 2026', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Unscheduled' })).toBeVisible()
    // The sidebar has its own Today link, so look inside the page.
    const main = page.locator('#fh-main')
    for (const name of ['Today', 'Previous week', 'Next week', 'Day', 'Week', 'Month', 'New job']) {
      await expect(main.getByRole('button', { name, exact: true })).toBeVisible()
    }
    await expect(page.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute('aria-pressed', 'true')
    // The Crew view stays hidden until a visit is assigned to someone.
    await expect(page.getByRole('button', { name: 'Crew', exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Crew this week' })).toHaveCount(0)
  })

  test('tints today, marks it with a word, and draws the now line', async ({ context, page }) => {
    await setUp(context, page)
    const today = page.locator('.fh-build-weekplan__day.is-today')
    await expect(today).toHaveCount(1)
    await expect(today.getByRole('button', { name: /Thu 8, today/ })).toBeVisible()
    await expect(page.locator('.fhsch-now')).toHaveCount(1)
  })

  test('puts two visits at the same time side by side, never on top of each other', async ({ context, page }) => {
    await setUp(context, page)
    const thursday = page.locator('.fh-build-weekplan__day.is-today')
    const pour = thursday.getByRole('button', { name: /Pour slab, crew A/ })
    const visit = thursday.getByRole('button', { name: /Site visit/ })
    const a = (await pour.boundingBox())!
    const b = (await visit.boundingBox())!
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1)
    expect(Math.abs(a.width - b.width)).toBeLessThan(2)
  })

  test('marks finished visits and live visits with a word, and opens a visit to edit it', async ({ context, page }) => {
    await setUp(context, page)
    const done = page.locator('.fh-build-weekplan__day').nth(3).getByRole('button', { name: /Driveway demo/ })
    await expect(done).toContainText('Done')
    const live = page.locator('.fh-build-weekplan__day.is-today').getByRole('button', { name: /Pour slab, crew A/ })
    await expect(live).toContainText('On site')
    await live.click()
    await expect(page.getByRole('heading', { name: 'Edit event' })).toBeVisible()
  })
})

test.describe('unscheduled tray', () => {
  test('lists jobs with no visit from today on, and a job whose only visit was yesterday', async ({ context, page }) => {
    await setUp(context, page)
    const tray = page.getByRole('region', { name: 'Unscheduled jobs' })
    await expect(tray.getByText('Harold Wickham', { exact: true })).toBeVisible()
    await expect(tray.getByText('Plumbing Bellevue', { exact: true })).toHaveCount(0)
    // Leads, quotes, closed and lost work never wait for a date.
    for (const name of ['Justin Bryan', 'MMC Properties', 'Danielle Ortiz', 'Old Mill HOA']) {
      await expect(tray.getByText(name, { exact: true })).toHaveCount(0)
    }
  })

  test('shows Plumbing Bellevue when the schedule is empty, and its Schedule button opens the event screen with the job selected', async ({ context, page }) => {
    await setUp(context, page, { fh_schedule: [] })
    const tray = page.getByRole('region', { name: 'Unscheduled jobs' })
    const card = tray.locator('.fhsch-card', { hasText: 'Plumbing Bellevue' })
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: 'Schedule', exact: true }).click()
    // A screen, not a sheet (D57).
    await expect(page).toHaveURL(/\/schedule\/new\?date=\d{4}-\d{2}-\d{2}&job=c-job1&title=Plumbing\+Bellevue$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Add event' })).toBeVisible()
    await expect(page.getByLabel('Link to')).toHaveValue('Plumbing Bellevue')
    await expect(page.getByLabel('Title')).toHaveValue('Plumbing Bellevue')
  })
})

test.describe('leads on the board', () => {
  // Schedule estimate on a lead books an fh_schedule row with lead_id (D60).
  // The board shows it with a Lead chip, since no job is behind it.
  test("a lead's estimate shows on the Schedule with a Lead chip", async ({ context, page }) => {
    await setUp(context, page, {
      fh_schedule: [
        ...SCHEDULE,
        { id: 's5', user_id: 'qa-user-1', contact_id: null, lead_id: 'l-lead1', title: 'Estimate', description: 'Jeff Roy, 412 Burkitt Station Rd', start_at: '2026-10-08T19:00:00Z', end_at: '2026-10-08T20:00:00Z', created_at: '2026-10-01T12:00:00Z' }
      ]
    })
    const visit = page.locator('.fh-build-weekplan__day.is-today').getByRole('button', { name: /Estimate/ })
    await expect(visit).toBeVisible()
    await expect(visit.locator('.fhc-chip', { hasText: 'Lead' })).toBeVisible()
    // A job's visit carries no such chip.
    const job = page.locator('.fh-build-weekplan__day.is-today').getByRole('button', { name: /Pour slab, crew A/ })
    await expect(job.locator('.fhc-chip')).toHaveCount(0)
    // Opening it edits the event on its own screen, with the lead still linked.
    await visit.click()
    await expect(page).toHaveURL(/\/schedule\/s5\/edit$/)
    await expect(page.getByRole('heading', { name: 'Edit event' })).toBeVisible()
    await expect(page.getByLabel('Link to')).toHaveValue('Jeff Roy')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})

test.describe('drag to schedule', () => {
  test('dropping a card on a future slot writes the visit with the job, the company and the hour', async ({ context, page }) => {
    const writes = await setUp(context, page, { fh_schedule: [] })
    await dragHandleToSlot(page, /Drag Plumbing Bellevue/, '2026-10-09', 13)
    await expect.poll(() => writes.filter((w) => w.method === 'POST').length).toBe(1)
    const row = writes.find((w) => w.method === 'POST')!.body[0]
    expect(row).toMatchObject({
      org_id: 'org-1',
      user_id: 'qa-user-1',
      contact_id: 'c-job1',
      title: 'Plumbing Bellevue',
      // Friday 1 pm to 2 pm Central daylight time.
      start_at: '2026-10-09T18:00:00.000Z',
      end_at: '2026-10-09T19:00:00.000Z'
    })
    await expect(page.getByText('Scheduled Plumbing Bellevue', { exact: false })).toBeVisible()
  })

  test('dropping on a slot that has already passed refuses with a toast and writes nothing', async ({ context, page }) => {
    const writes = await setUp(context, page, { fh_schedule: [] })
    // Wednesday 8 am is yesterday morning.
    await dragHandleToSlot(page, /Drag Plumbing Bellevue/, '2026-10-07', 8)
    await expect(page.getByText('Pick a time from now on.', { exact: true })).toBeVisible()
    await page.waitForTimeout(400)
    expect(writes).toEqual([])
    // The card stays in the tray.
    await expect(page.getByRole('region', { name: 'Unscheduled jobs' }).getByText('Plumbing Bellevue', { exact: true })).toBeVisible()
  })

  test('works from the keyboard alone, one slot per arrow key', async ({ context, page }) => {
    const writes = await setUp(context, page, { fh_schedule: [] })
    await page.getByRole('button', { name: /Drag Plumbing Bellevue/ }).focus()
    await page.keyboard.press('Space')
    // The first arrow lands on today at the next full hour (Thursday 10 am);
    // each arrow after that is one day or one hour.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('[data-slot="2026-10-09T12"]')).toHaveClass(/is-over/)
    await page.keyboard.press('Space')
    await expect.poll(() => writes.filter((w) => w.method === 'POST').length).toBe(1)
    expect(writes[0].body[0]).toMatchObject({
      contact_id: 'c-job1',
      start_at: '2026-10-09T17:00:00.000Z',
      end_at: '2026-10-09T18:00:00.000Z'
    })
  })

  test('refuses a past slot from the keyboard too', async ({ context, page }) => {
    const writes = await setUp(context, page, { fh_schedule: [] })
    await page.getByRole('button', { name: /Drag Plumbing Bellevue/ }).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    // The first arrow lands on today at the next full hour (Thursday 10 am);
    // the left arrow moves to Wednesday 10 am, which has passed. Wait for the
    // highlight before dropping, so a slow runner never drops too early.
    await expect(page.locator('[data-slot="2026-10-08T10"]')).toHaveClass(/is-over/)
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('[data-slot="2026-10-07T10"]')).toHaveClass(/is-over/)
    await page.keyboard.press('Space')
    await expect(page.getByText('Pick a time from now on.', { exact: true })).toBeVisible()
    expect(writes).toEqual([])
  })

  test('Escape drops nothing', async ({ context, page }) => {
    const writes = await setUp(context, page, { fh_schedule: [] })
    await page.getByRole('button', { name: /Drag Plumbing Bellevue/ }).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    expect(writes).toEqual([])
    await expect(page.getByText('Pick a time from now on.', { exact: true })).toHaveCount(0)
  })
})

// The tray tells the truth (Phase 8, Task 8): it waits for both the jobs
// and the visits from today on before it lists anything, says so when
// either fails, holds a card still while its drop saves, stays put in
// Month view, and shows 50 cards before "Show all".
test.describe('the tray tells the truth', () => {
  const tray = (page: Page) => page.getByRole('region', { name: 'Unscheduled jobs' })

  test('shows a skeleton while the visits from today on load, never every job as unscheduled', async ({ context, page }) => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    // The jobs list read (the only fh_contacts read capped at 2000 rows),
    // awaited below once its body has reached the page.
    const jobsRead = page.waitForResponse((response) =>
      response.request().method() === 'GET' && /\/rest\/v1\/fh_contacts\?.*\blimit=2000\b/.test(response.url()))
    await setUp(context, page, undefined, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', async (route) => {
        if (route.request().method() === 'GET') await gate
        return route.fallback()
      })
    })
    // The jobs are in; only the visits are still on their way. The skeleton
    // has to hold from here on, not just at one instant.
    await (await jobsRead).finished()
    for (let pass = 0; pass < 3; pass++) {
      await page.waitForTimeout(250)
      await expect(tray(page).getByRole('status')).toContainText('Loading')
      await expect(tray(page).locator('.fhsch-card')).toHaveCount(0)
    }
    release()
    await expect(tray(page).getByText('Harold Wickham', { exact: true })).toBeVisible()
    await expect(tray(page).getByText('Plumbing Bellevue', { exact: true })).toHaveCount(0)
    await expect(tray(page).getByRole('status')).toHaveCount(0)
  })

  test('keeps the list on screen while the next day\'s booked list loads at midnight', async ({ context, page }) => {
    // 11:59:30 pm on Thursday, Oct 8 in Central time, on a clock the test
    // can move. The booked read for Friday is held, so the moment while it
    // loads is what the tray shows.
    const LATE = new Date('2026-10-09T04:59:30Z')
    const FRIDAY = 'gte.2026-10-09T05:00:00.000Z'
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const fridayReads: string[] = []
    await setUp(context, page, undefined, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', async (route) => {
        const request = route.request()
        const q = new URL(request.url()).searchParams
        if (request.method() === 'GET' && q.get('select') === 'contact_id' && q.getAll('start_at').includes(FRIDAY)) {
          fridayReads.push(request.url())
          await gate
        }
        return route.fallback()
      })
    }, (p) => p.clock.install({ time: LATE }))
    await expect(tray(page).getByText('Harold Wickham', { exact: true })).toBeVisible()
    await expect(tray(page).getByRole('status')).toHaveCount(0)
    // The clock passes midnight and the board's minute tick notices.
    await page.clock.fastForward(61_000)
    await expect.poll(() => fridayReads.length).toBe(1)
    // Friday's list is on its way. Thursday's stays on screen meanwhile.
    for (let pass = 0; pass < 3; pass++) {
      await page.waitForTimeout(250)
      await expect(tray(page).getByRole('status')).toHaveCount(0)
      await expect(tray(page).getByText('Harold Wickham', { exact: true })).toBeVisible()
    }
    release()
    await page.waitForTimeout(400)
    await expect(tray(page).getByText('Harold Wickham', { exact: true })).toBeVisible()
    await expect(tray(page).getByText('Plumbing Bellevue', { exact: true })).toHaveCount(0)
    await expect(tray(page).getByRole('status')).toHaveCount(0)
  })

  test('reads only the job of each visit from today on, a page at a time', async ({ context, page }) => {
    const reads: URL[] = []
    await setUp(context, page, undefined, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', (route) => {
        if (route.request().method() === 'GET') reads.push(new URL(route.request().url()))
        return route.fallback()
      })
    })
    await expect(tray(page).getByText('Harold Wickham', { exact: true })).toBeVisible()
    const booked = reads.filter((u) => u.searchParams.get('select') === 'contact_id')
    expect(booked.length, reads.map(String).join('\n')).toBeGreaterThan(0)
    const q = booked[0].searchParams
    // From the start of Thursday, Oct 8 in Central time, with no end.
    expect(q.getAll('start_at')).toEqual(['gte.2026-10-08T05:00:00.000Z'])
    expect(q.get('org_id')).toBe('eq.org-1')
    expect(q.get('offset')).toBe('0')
    expect(q.get('limit')).toBe('1000')
    // No read of whole visits a year ahead.
    const far = reads.filter((u) => {
      const lt = u.searchParams.getAll('start_at').find((v) => v.startsWith('lt.'))
      return lt && Date.parse(lt.slice(3)) > Date.parse('2026-12-31T00:00:00Z')
    })
    expect(far.map(String)).toEqual([])
  })

  test('says so when the visits fail to load, and Try again loads them', async ({ context, page }) => {
    let fail = true
    await setUp(context, page, undefined, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', (route) => {
        if (fail && route.request().method() === 'GET') {
          return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Server error' }) })
        }
        return route.fallback()
      })
    })
    await expect(tray(page).getByRole('alert')).toContainText("Couldn't load", { timeout: 10_000 })
    await expect(tray(page).locator('.fhsch-card')).toHaveCount(0)
    fail = false
    await tray(page).getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(tray(page).getByText('Harold Wickham', { exact: true })).toBeVisible()
    await expect(tray(page).getByText('Plumbing Bellevue', { exact: true })).toHaveCount(0)
    await expect(tray(page).getByRole('alert')).toHaveCount(0)
  })

  test('a reload that fails after the list is in keeps the cards and says the list may be out of date', async ({ context, page }) => {
    // A small server: the booked read answers with what the POSTs
    // committed, or fails while `fail` is set.
    const committed: string[] = []
    let fail = false
    await setUp(context, page, { fh_schedule: [] }, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', async (route) => {
        const request = route.request()
        if (request.method() === 'POST') {
          committed.push(JSON.parse(request.postData() || 'null')[0].contact_id)
          return route.fallback()
        }
        if (request.method() !== 'GET' || new URL(request.url()).searchParams.get('select') !== 'contact_id') return route.fallback()
        if (fail) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Server error' }) })
        const body = committed.map((contact_id) => ({ contact_id }))
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })
    })
    const harold = tray(page).getByText('Harold Wickham', { exact: true })
    const plumbing = tray(page).getByText('Plumbing Bellevue', { exact: true })
    await expect(harold).toBeVisible()
    await expect(plumbing).toBeVisible()
    // The connection drops. A drop still writes, and the reload of the
    // booked list that follows fails.
    fail = true
    await dragHandleToSlot(page, /Drag Plumbing Bellevue/, '2026-10-09', 13)
    await expect(page.getByText('Scheduled Plumbing Bellevue', { exact: false })).toBeVisible()
    await expect(tray(page).getByRole('alert')).toBeVisible({ timeout: 10_000 })
    // The cards that were in stay, under a line that says the list may be stale.
    await expect(harold).toBeVisible()
    await expect(plumbing).toHaveCount(0)
    await expect(tray(page).getByRole('alert')).toContainText('may be out of date')
    await expect(tray(page).getByRole('status')).toHaveCount(0)
    // Try again loads the list and clears the line.
    fail = false
    await tray(page).getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(tray(page).getByRole('alert')).toHaveCount(0)
    await expect(harold).toBeVisible()
    await expect(plumbing).toHaveCount(0)
  })

  test('a slow insert followed by a second drag of the same card creates one visit', async ({ context, page }) => {
    const posts: any[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    await setUp(context, page, { fh_schedule: [] }, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        posts.push(JSON.parse(route.request().postData() || 'null'))
        const id = `new-${posts.length}`
        await gate
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify([{ id }]) })
      })
    })
    await dragHandleToSlot(page, /Drag Plumbing Bellevue/, '2026-10-09', 13)
    await expect.poll(() => posts.length).toBe(1)
    // The insert is still on its way. A second drag of the same card writes nothing.
    await dragHandleToSlot(page, /Drag Plumbing Bellevue/, '2026-10-09', 15)
    await page.waitForTimeout(400)
    expect(posts.length).toBe(1)
    // The card waits, dimmed, with its drag and Schedule button off.
    const card = tray(page).locator('.fhsch-card', { hasText: 'Plumbing Bellevue' })
    await expect(card).toHaveAttribute('aria-busy', 'true')
    await expect(card.getByText('Saving', { exact: true })).toBeVisible()
    await expect(card.getByRole('button', { name: /Drag Plumbing Bellevue/ })).toHaveAttribute('aria-disabled', 'true')
    await expect(card.getByRole('button', { name: 'Schedule', exact: true })).toBeDisabled()
    release()
    await expect(page.getByText('Scheduled Plumbing Bellevue', { exact: false })).toBeVisible()
    await page.waitForTimeout(400)
    expect(posts.length).toBe(1)
    expect(posts[0][0]).toMatchObject({ contact_id: 'c-job1', start_at: '2026-10-09T18:00:00.000Z' })
  })

  test('two overlapping drops, the second finishing first, write one visit each and the slow card never comes back', async ({ context, page }) => {
    // A small server: a POST commits its row once it is released, and the
    // booked read answers with what is committed so far.
    const committed: string[] = []
    const posts: any[] = []
    const bookedReads: string[][] = []
    let releaseSlow!: () => void
    const slowGate = new Promise<void>((resolve) => { releaseSlow = resolve })
    let holdBooked = false
    let releaseBooked!: () => void
    const bookedGate = new Promise<void>((resolve) => { releaseBooked = resolve })
    await setUp(context, page, { fh_schedule: [] }, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', async (route) => {
        const request = route.request()
        if (request.method() === 'GET') {
          if (new URL(request.url()).searchParams.get('select') !== 'contact_id') return route.fallback()
          if (holdBooked) await bookedGate
          bookedReads.push(committed.slice())
          const body = committed.map((contact_id) => ({ contact_id }))
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
        }
        if (request.method() !== 'POST') return route.fallback()
        const row = JSON.parse(request.postData() || 'null')[0]
        posts.push(row)
        const id = `new-${posts.length}`
        if (row.contact_id === 'c-job1') await slowGate
        committed.push(row.contact_id)
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify([{ id }]) })
      })
    })
    const plumbing = tray(page).locator('.fhsch-card', { hasText: 'Plumbing Bellevue' })
    // Plumbing Bellevue's insert hangs.
    await dragHandleToSlot(page, /Drag Plumbing Bellevue/, '2026-10-09', 13)
    await expect.poll(() => posts.length).toBe(1)
    await expect(plumbing).toHaveAttribute('aria-busy', 'true')
    // Harold Wickham's insert answers at once. Its success reloads the
    // booked list, which the server answers without Plumbing Bellevue.
    await dragHandleToSlot(page, /Drag Harold Wickham/, '2026-10-09', 15)
    await expect(page.getByText('Scheduled Harold Wickham', { exact: false })).toBeVisible()
    await expect.poll(() => bookedReads.some((read) => read.includes('c-job2'))).toBe(true)
    await expect(tray(page).getByText('Harold Wickham', { exact: true })).toHaveCount(0)
    await expect(plumbing).toHaveAttribute('aria-busy', 'true')
    // Now the slow insert commits. The booked reload that follows is held
    // back, so the moment between the two is what the tray shows.
    holdBooked = true
    releaseSlow()
    await expect(page.getByText('Scheduled Plumbing Bellevue', { exact: false })).toBeVisible()
    await expect(tray(page).getByText('Plumbing Bellevue', { exact: true })).toHaveCount(0)
    await page.waitForTimeout(400)
    await expect(tray(page).getByText('Plumbing Bellevue', { exact: true })).toHaveCount(0)
    releaseBooked()
    await expect.poll(() => bookedReads.some((read) => read.includes('c-job1'))).toBe(true)
    await expect(tray(page).getByText('Plumbing Bellevue', { exact: true })).toHaveCount(0)
    expect(posts.map((row) => row.contact_id)).toEqual(['c-job1', 'c-job2'])
  })

  test('a failed insert puts the card back and says so', async ({ context, page }) => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    await setUp(context, page, { fh_schedule: [] }, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        await gate
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Insert failed' }) })
      })
    })
    await dragHandleToSlot(page, /Drag Plumbing Bellevue/, '2026-10-09', 13)
    const card = tray(page).locator('.fhsch-card', { hasText: 'Plumbing Bellevue' })
    await expect(card).toHaveAttribute('aria-busy', 'true')
    release()
    await expect(page.getByText("Couldn't schedule the job", { exact: false })).toBeVisible()
    await expect(card).not.toHaveAttribute('aria-busy', 'true')
    await expect(card.getByRole('button', { name: /Drag Plumbing Bellevue/ })).toHaveAttribute('aria-disabled', 'false')
    await expect(card.getByRole('button', { name: 'Schedule', exact: true })).toBeEnabled()
  })

  test('two overlapping drops that both fail, the first failing first, put both cards back', async ({ context, page }) => {
    // Each insert hangs until its gate opens, then fails.
    const posts: any[] = []
    const gates = new Map<string, () => void>()
    const held = (id: string) => new Promise<void>((resolve) => gates.set(id, resolve))
    await setUp(context, page, { fh_schedule: [] }, async (ctx) => {
      await ctx.route('**/rest/v1/fh_schedule*', async (route) => {
        const request = route.request()
        if (request.method() !== 'POST') return route.fallback()
        const row = JSON.parse(request.postData() || 'null')[0]
        posts.push(row)
        await held(row.contact_id)
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Insert failed' }) })
      })
    })
    const plumbing = tray(page).locator('.fhsch-card', { hasText: 'Plumbing Bellevue' })
    const harold = tray(page).locator('.fhsch-card', { hasText: 'Harold Wickham' })
    await dragHandleToSlot(page, /Drag Plumbing Bellevue/, '2026-10-09', 13)
    await expect.poll(() => posts.length).toBe(1)
    await expect(plumbing).toHaveAttribute('aria-busy', 'true')
    await dragHandleToSlot(page, /Drag Harold Wickham/, '2026-10-09', 15)
    await expect.poll(() => posts.length).toBe(2)
    await expect(harold).toHaveAttribute('aria-busy', 'true')
    // Plumbing Bellevue, dropped first, fails first.
    gates.get('c-job1')!()
    await expect(page.getByText("Couldn't schedule the job", { exact: false }).first()).toBeVisible()
    await expect(plumbing).not.toHaveAttribute('aria-busy', 'true')
    // Then Harold Wickham fails.
    gates.get('c-job2')!()
    // The same error is said again in place, not stacked under a copy
    // (states-10); both cards going back is what tells the truth.
    await page.waitForTimeout(400)
    await expect(page.getByText("Couldn't schedule the job", { exact: false })).toHaveCount(1)
    // Both cards are back in the tray, enabled.
    await expect(plumbing).toBeVisible()
    await expect(harold).toBeVisible()
    await expect(harold).not.toHaveAttribute('aria-busy', 'true')
    await expect(harold.getByRole('button', { name: /Drag Harold Wickham/ })).toHaveAttribute('aria-disabled', 'false')
    await expect(plumbing.getByRole('button', { name: /Drag Plumbing Bellevue/ })).toHaveAttribute('aria-disabled', 'false')
    expect(posts.map((row) => row.contact_id)).toEqual(['c-job1', 'c-job2'])
  })

  test('in Month view the cards do not drag and the hint says to switch to Week', async ({ context, page }) => {
    const writes = await setUp(context, page, { fh_schedule: [] })
    await page.getByRole('button', { name: 'Month', exact: true }).click()
    await expect(page.locator('.fhsch-month')).toBeVisible()
    await expect(tray(page).getByText('Switch to Week to drag a job onto a day.', { exact: true })).toBeVisible()
    const card = tray(page).locator('.fhsch-card', { hasText: 'Plumbing Bellevue' })
    const handle = card.getByRole('button', { name: /Drag Plumbing Bellevue/ })
    await expect(handle).toHaveAttribute('aria-disabled', 'true')
    // A mouse drag picks nothing up.
    const box = (await handle.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x - 200, box.y + 40, { steps: 8 })
    await expect(page.locator('.fhsch-card--floating')).toHaveCount(0)
    await page.mouse.up()
    expect(writes).toEqual([])
    // Schedule still opens the sheet.
    await expect(card.getByRole('button', { name: 'Schedule', exact: true })).toBeEnabled()
    // Back in Week, the hint and the drag come back.
    await page.getByRole('button', { name: 'Week', exact: true }).click()
    await expect(tray(page).getByText('Drag onto the week, or use Schedule.', { exact: true })).toBeVisible()
    await expect(handle).toHaveAttribute('aria-disabled', 'false')
  })

  test('shows the newest 50 cards, then Show all N', async ({ context, page }) => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      id: `c-many-${i + 1}`,
      user_id: 'qa-user-1',
      client_id: 'cl-1',
      stage: 'job',
      name: `Crew job ${i + 1}`,
      job_title: null,
      address: null,
      completed_at: null,
      created_at: new Date(Date.UTC(2026, 8, 1, 12) + i * 3_600_000).toISOString(),
      updated_at: '2026-10-01T12:00:00Z',
      fh_clients: null
    }))
    await setUp(context, page, { fh_contacts: many, fh_schedule: [] })
    await expect(tray(page).locator('.fhsch-card')).toHaveCount(50)
    // Newest first: job 60 leads and job 11 is the last one shown.
    await expect(tray(page).locator('.fhsch-card').first()).toContainText('Crew job 60')
    await expect(tray(page).locator('.fhsch-card').last()).toContainText('Crew job 11')
    await tray(page).getByRole('button', { name: 'Show all 60', exact: true }).click()
    await expect(tray(page).locator('.fhsch-card')).toHaveCount(60)
    await expect(tray(page).getByRole('button', { name: /Show all/ })).toHaveCount(0)
    // The button unmounts itself, so focus moves to the first card it revealed
    // (the 51st) instead of falling back to the page.
    await expect(tray(page).locator('.fhsch-handle').nth(50)).toBeFocused()
    await expect(tray(page).locator('.fhsch-card').nth(50)).toContainText('Crew job 10')
  })
})

test.describe('crew this week', () => {
  test('appears below the tray, with hours, only when visits carry assigned_to', async ({ context, page }) => {
    await setUp(context, page, {
      fh_schedule: SCHEDULE.map((row) => (row.id === 's1' || row.id === 's4' ? { ...row, assigned_to: 'crew-1' } : row))
    }, async (ctx) => {
      await ctx.route('**/api/org-members-list', (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          caller_role: 'owner',
          org_id: 'org-1',
          invites: [],
          members: [
            { id: 'm1', user_id: 'qa-user-1', role: 'owner', joined_at: '2026-01-01T00:00:00Z', invited_by: null, is_self: true, default_hourly_rate: null, name: 'Jesse Parker', company_name: null, email: 'qa@fieldhorse.local' },
            { id: 'm2', user_id: 'crew-1', role: 'crew', joined_at: '2026-01-01T00:00:00Z', invited_by: null, is_self: false, default_hourly_rate: null, name: 'Terrence Moody', company_name: null, email: 'terrence@example.com' }
          ]
        })
      }))
    })
    const crew = page.getByRole('region', { name: 'Crew this week' })
    await expect(crew.getByRole('heading', { name: 'Crew this week' })).toBeVisible()
    // Pour slab is 3 hours, the inspection 1 hour.
    await expect(crew.getByText('Terrence Moody', { exact: true })).toBeVisible()
    await expect(crew).toContainText('4 h')
    // The tray sits above it.
    const tray = (await page.getByRole('region', { name: 'Unscheduled jobs' }).boundingBox())!
    const box = (await crew.boundingBox())!
    expect(box.y).toBeGreaterThan(tray.y)
  })
})

test.describe('views', () => {
  test('Day, Week and Month all stay reachable, and the tray stays beside them', async ({ context, page }) => {
    await setUp(context, page)
    await page.getByRole('button', { name: 'Day', exact: true }).click()
    await expect(page.locator('.fhsch-board[data-view="day"]')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Unscheduled' })).toBeVisible()
    await page.getByRole('button', { name: 'Month', exact: true }).click()
    await expect(page.locator('.fhsch-month')).toBeVisible()
    await expect(page.getByText('October 2026', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Week', exact: true }).click()
    await expect(page.locator('.fh-build-weekplan__day')).toHaveCount(7)
  })

  test('the day header opens that day, and Next week moves the board', async ({ context, page }) => {
    await setUp(context, page)
    await page.getByRole('button', { name: 'Fri 9, open day view' }).click()
    await expect(page.locator('.fhsch-board[data-view="day"]')).toBeVisible()
    await page.getByRole('button', { name: 'Week', exact: true }).click()
    await page.getByRole('button', { name: 'Next week', exact: true }).click()
    await expect(page.getByText('Oct 11 to 17, 2026', { exact: true })).toBeVisible()
    await page.locator('#fh-main').getByRole('button', { name: 'Today', exact: true }).click()
    await expect(page.getByText('Oct 4 to 10, 2026', { exact: true })).toBeVisible()
  })

  test('New job opens the new job screen', async ({ context, page }) => {
    await setUp(context, page)
    await page.getByRole('button', { name: 'New job', exact: true }).click()
    await expect(page).toHaveURL(/\/jobs\/new$/)
  })
})

// Finding lost-work-4: Add event and Edit event keep what was typed, like
// every other create screen (D23).
test.describe('typed words on the event screen', () => {
  const WORDS = 'Saw cut joints at 10 ft, broom finish, no curing compound'

  test('Add event keeps the title and where through a reload', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/schedule/new', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByLabel('Title').fill('Pour footings, pump at 7')
    await page.getByLabel('Where').fill(WORDS)
    await page.reload()
    await expect(page.getByLabel('Title')).toHaveValue('Pour footings, pump at 7')
    await expect(page.getByLabel('Where')).toHaveValue(WORDS)
  })

  test('Add event from a job keeps a typed where after Back', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/jobs/c-job1/more', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('link', { name: /Schedule an event/ }).click()
    // The where line fills in from the job first; a person types over it.
    await expect(page.getByLabel('Where')).not.toHaveValue('')
    await page.getByLabel('Where').fill(WORDS)
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByRole('link', { name: /Schedule an event/ }).click()
    await expect(page.getByLabel('Where')).toHaveValue(WORDS)
  })

  test('Edit event keeps what was typed through a reload', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/schedule/s1/edit', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByLabel('Title')).toHaveValue(/Pour slab/)
    await page.getByLabel('Where').fill(WORDS)
    await page.reload()
    await expect(page.getByLabel('Where')).toHaveValue(WORDS)
    await expect(page.getByText('Unsaved changes restored')).toBeVisible()
  })
})
