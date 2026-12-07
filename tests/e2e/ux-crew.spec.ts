// Crew lane of the December 2026 UI and UX audit: Timesheets, Team and the
// invite screen. Each test names the finding it pins and measures what the
// finding measured: where a control sits, how big it is, what the screen
// says while a read is out, and what is sent when a control is tapped.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import sharp from 'sharp'
import { signIn } from './helpers/signIn.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'
import { contrastOf } from './helpers/contrast.ts'
import { twoTaps } from './helpers/doubleTap.ts'
import { queryRows } from '../../scripts/qa-mock.mjs'

const isPhone = (project: string) => project.startsWith('mobile')

type Punch = Record<string, unknown> & { id: string; punch_in_at: string; punch_out_at: string }

/** One pending shift as /api/org-timesheets-list answers it. */
function punch(id: string, userId: string, name: string, inAt: string, outAt: string, extra: Record<string, unknown> = {}): Punch {
  const minutes = Math.max(0, Math.round((new Date(outAt).getTime() - new Date(inAt).getTime()) / 60_000))
  return {
    id, user_id: userId, user_name: name, user_email: `${name.split(' ')[0].toLowerCase()}@redclayexample.com`,
    contact_id: 'c-job1', contact_name: 'Plumbing Bellevue', punch_in_at: inAt, punch_out_at: outAt,
    minutes, hourly_rate: 28, cost: Number(((minutes / 60) * 28).toFixed(2)), break_minutes: 0, notes: null,
    flagged: false, flag_reason: null, ...extra,
  }
}

/** Answers the timesheets read with these shifts and records each request body. */
async function serveTimesheets(context: BrowserContext, punches: Punch[]) {
  const bodies: Record<string, unknown>[] = []
  await context.route('**/api/org-timesheets-list', (route) => {
    bodies.push(route.request().postDataJSON() || {})
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', punches, rates_visible: true }),
    })
  })
  return bodies
}

// Monday 30 November and Sunday 29 November 2026, Central time.
const PENDING = punch('tp-1', 'crew-luis', 'Luis Ortega', '2026-11-30T13:02:00Z', '2026-11-30T21:34:00Z')
const FLAGGED = punch('tp-3', 'crew-jo', 'Jo Pruitt', '2026-11-29T12:55:00Z', '2026-11-30T01:40:00Z', { flagged: true, flag_reason: 'Over 12 hours' })

const SHIFT_ROW = '.fh-build-table__row.is-timesheet'
const ROW_CONTROLS = 'button[aria-label="Approve shift"], button[aria-label="Flag shift"], button[aria-label="Clear flag"]'

async function rowControlBoxes(page: Page) {
  return page.locator(ROW_CONTROLS).evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect()
    return { name: button.getAttribute('aria-label') || '', left: box.left, right: box.right, top: box.top, width: box.width, height: box.height }
  }))
}

// flows-ops-1: on a phone the per shift Approve and Flag buttons sat past
// the right edge (Approve at 433 to 465 px on a 390 px screen) and nothing
// scrolled to them, so a single shift could not be approved, flagged or
// unflagged.
test.describe('flows-ops-1: a shift can be approved and flagged on a phone', () => {
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test(`Approve, Flag and Clear flag are on screen and 44 px at ${size.width} wide`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'the phone layout')
      await signIn(context)
      await serveTimesheets(context, [PENDING, FLAGGED])
      const approvals: Record<string, unknown>[] = []
      await context.route('**/api/org-punch-approve', (route) => {
        approvals.push(route.request().postDataJSON())
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, approved_count: 1, approved_ids: ['tp-1'] }) })
      })
      await page.setViewportSize(size)
      await page.goto('/timesheets?window=all')
      await expect(page.getByRole('button', { name: 'Approve shift' }).first()).toBeVisible({ timeout: 30_000 })

      const boxes = await rowControlBoxes(page)
      expect(boxes.map((b) => b.name).sort()).toEqual(['Approve shift', 'Approve shift', 'Clear flag', 'Flag shift'])
      for (const box of boxes) {
        expect(box.left, `${box.name} starts on screen`).toBeGreaterThanOrEqual(0)
        expect(box.right, `${box.name} ends on screen`).toBeLessThanOrEqual(size.width)
        expect(box.width, `${box.name} is wide enough to tap`).toBeGreaterThanOrEqual(44)
        expect(box.height, `${box.name} is tall enough to tap`).toBeGreaterThanOrEqual(44)
      }
      // The whole row reads without a sideways scroll, status included.
      await nothingRunsOffTheSide(page, `timesheets at ${size.width}`)
      for (const row of await page.locator(SHIFT_ROW).all()) {
        expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      }

      const luis = page.locator(SHIFT_ROW, { hasText: '7:02 am' })
      await luis.getByRole('button', { name: 'Approve shift' }).tap()
      await expect.poll(() => approvals.length).toBe(1)
      expect(approvals[0].punch_ids).toEqual(['tp-1'])
    })
  }
})

// Review of flows-ops-1: Approve, the action an owner takes most, looked
// the same as Flag and Edit times.
for (const mode of ['day', 'night'] as const) {
  test(`flows-ops-1: Approve stands out from Flag and Edit times in ${mode === 'day' ? 'Day' : 'Night'}`, async ({ context, page }) => {
    await signIn(context, { mode })
    await serveTimesheets(context, [PENDING])
    await page.goto('/timesheets')
    const row = page.locator(SHIFT_ROW, { hasText: '7:02 am' })
    const approve = row.getByRole('button', { name: 'Approve shift' })
    await expect(approve).toBeEnabled({ timeout: 30_000 })
    const look = (locator: ReturnType<Page['locator']>) => locator.evaluate((el) => {
      const style = getComputedStyle(el)
      return { color: style.color, edge: style.boxShadow }
    })
    const flag = await look(row.getByRole('button', { name: 'Flag shift' }))
    const edit = await look(row.getByRole('link', { name: 'Edit times' }))
    const mine = await look(approve)
    expect(mine.color, 'Approve is not in Flag\'s ink').not.toBe(flag.color)
    expect(mine.color).not.toBe(edit.color)
    expect(mine.edge, 'Approve is edged in its own colour').toContain(mine.color)
    expect(await contrastOf(approve), 'Approve reads on its ground').toBeGreaterThanOrEqual(4.5)
  })
}

// Review of flows-ops-1: on a manager's own row Flag was a worded 44 px
// button the server always refuses (own_punch); Edit times was already
// hidden there and Approve was off.
test('flows-ops-1: a manager\'s own row offers no control that is sure to fail', async ({ context, page }) => {
  await signIn(context, { role: 'manager' })
  const OWN = punch('tp-5', 'qa-user-1', 'Dana Whitfield', '2026-11-30T13:05:00Z', '2026-11-30T21:20:00Z', { is_self: true })
  await serveTimesheets(context, [PENDING, OWN])
  await page.goto('/timesheets')
  const own = page.locator(SHIFT_ROW, { hasText: '7:05 am' })
  await expect(own).toContainText('Another owner, admin or manager has to approve your own hours.', { timeout: 30_000 })
  await expect(own.getByRole('button', { name: /flag/i })).toHaveCount(0)
  await expect(own.getByRole('link', { name: 'Edit times' })).toHaveCount(0)
  await expect(own.getByRole('button', { name: 'Approve shift' })).toBeDisabled()
  // A teammate's row keeps all three.
  const theirs = page.locator(SHIFT_ROW, { hasText: '7:02 am' })
  await expect(theirs.getByRole('button', { name: 'Flag shift' })).toBeEnabled()
  await expect(theirs.getByRole('link', { name: 'Edit times' })).toBeVisible()
  await expect(theirs.getByRole('button', { name: 'Approve shift' })).toBeEnabled()
})

// craft-wide-m2: from 900 px the two icon buttons were squeezed to 16 px
// wide, 4 px apart, and a tap in the gap approved the shift.
test.describe('craft-wide-m2: the row controls on a desktop and an iPad', () => {
  for (const size of [{ width: 1180, height: 820 }, { width: 1440, height: 900 }, { width: 1024, height: 1366 }, { width: 820, height: 1180 }]) {
    test(`Flag and Approve are 44 px and at least 8 px apart at ${size.width} wide`, async ({ context, page }, testInfo) => {
      test.skip(isPhone(testInfo.project.name), 'desktop and iPad widths')
      await signIn(context)
      await serveTimesheets(context, [PENDING, FLAGGED])
      await page.setViewportSize(size)
      await page.goto('/timesheets?window=all')
      const row = page.locator(SHIFT_ROW, { hasText: '7:02 am' })
      await expect(row).toBeVisible({ timeout: 30_000 })
      const flag = await row.getByRole('button', { name: 'Flag shift' }).boundingBox()
      const approve = await row.getByRole('button', { name: 'Approve shift' }).boundingBox()
      for (const box of [flag!, approve!]) {
        expect(box.width).toBeGreaterThanOrEqual(44)
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(box.x + box.width).toBeLessThanOrEqual(size.width)
      }
      const [first, second] = [flag!, approve!].sort((a, b) => a.x - b.x)
      expect(second.x - (first.x + first.width), 'gap between Flag and Approve').toBeGreaterThanOrEqual(8)
      // Approve says so in words, not only with a tick.
      await expect(row.getByRole('button', { name: 'Approve shift' })).toContainText('Approve')
      await nothingRunsOffTheSide(page, `timesheets at ${size.width}`)
    })
  }

  // Review: between 720 and 1279 px every shift was a phone card about
  // 200 px tall, the times at the left and the hours 900 px away, and one
  // or two shifts fit on an iPad's first screen.
  const WEEK = ['2026-11-30', '2026-11-29', '2026-11-28', '2026-11-27'].map((day, i) => punch(`tp-w${i}`, 'crew-luis', 'Luis Ortega', `${day}T13:02:00Z`, `${day}T21:34:00Z`, i === 1 ? { flagged: true, flag_reason: 'Over 12 hours' } : {}))
  for (const size of [{ width: 1180, height: 820, rows: 3 }, { width: 1024, height: 768, rows: 2 }, { width: 820, height: 1180, rows: 4 }, { width: 744, height: 1133, rows: 4 }]) {
    test(`at ${size.width} wide each shift is two lines, its times beside its actions`, async ({ context, page }, testInfo) => {
      test.skip(isPhone(testInfo.project.name), 'iPad and small laptop widths')
      await signIn(context)
      await serveTimesheets(context, WEEK)
      await page.setViewportSize(size)
      await page.goto('/timesheets')
      await expect(page.locator(SHIFT_ROW)).toHaveCount(4, { timeout: 30_000 })
      const rows = await page.locator(SHIFT_ROW).evaluateAll((els) => els.map((el) => {
        const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect()
        return { times: box('.fh-ts-times'), cost: box('.fh-ts-cost'), actions: box('.fh-ts-actions'), row: el.getBoundingClientRect() }
      }))
      for (const { times, cost, actions } of rows) {
        const middle = (b: DOMRect) => b.top + b.height / 2
        expect(Math.abs(middle(actions) - middle(times)), 'the actions are on the times\' line').toBeLessThanOrEqual(14)
        expect(actions.left, 'the actions come after the cost').toBeGreaterThan(cost.right)
        expect(actions.right).toBeLessThanOrEqual(size.width)
      }
      const onFirstScreen = rows.filter(({ actions }) => actions.top >= 0 && actions.bottom <= size.height).length
      expect(onFirstScreen, 'shifts whose actions are on the first screen').toBeGreaterThanOrEqual(size.rows)
      for (const button of await page.locator(ROW_CONTROLS).all()) {
        const box = (await button.boundingBox())!
        expect(box.height).toBeGreaterThanOrEqual(44)
      }
      await nothingRunsOffTheSide(page, `timesheets at ${size.width}`)
    })
  }
})

// flows-ops-m1: on a Monday morning Timesheets opened on "This week" and
// said nothing was waiting while last week's shifts sat behind "All pending".
test.describe('flows-ops-m1: Timesheets opens on whatever is waiting', () => {
  const LAST_WEEK = [
    punch('tp-1', 'crew-luis', 'Luis Ortega', '2026-11-30T13:02:00Z', '2026-11-30T21:34:00Z'),
    punch('tp-2', 'crew-jo', 'Jo Pruitt', '2026-11-30T13:10:00Z', '2026-11-30T21:30:00Z'),
    punch('tp-3', 'crew-jo', 'Jo Pruitt', '2026-11-29T12:55:00Z', '2026-11-30T01:40:00Z', { flagged: true, flag_reason: 'Over 12 hours' }),
    punch('tp-5', 'qa-user-1', 'Dana Whitfield', '2026-11-30T13:05:00Z', '2026-11-30T21:20:00Z', { is_self: true }),
  ]

  /** Answers as the real function does: only shifts inside the window it is sent. */
  async function serveLikeTheServer(context: BrowserContext, punches: Punch[]) {
    await context.route('**/api/org-timesheets-list', (route) => {
      const body = (route.request().postDataJSON() || {}) as { from?: string; to?: string }
      const inWindow = punches.filter((p) => (!body.from || p.punch_in_at >= body.from) && (!body.to || p.punch_in_at < body.to))
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', punches: inWindow, rates_visible: true }),
      })
    })
  }

  test('last week\'s shifts show on first load on a Monday', async ({ context, page }) => {
    // Monday 7 December 2026, 8:00 am Central.
    await page.clock.setFixedTime(new Date('2026-12-07T14:00:00Z'))
    await signIn(context)
    await serveLikeTheServer(context, LAST_WEEK)
    await page.goto('/timesheets')
    await expect(page.locator(SHIFT_ROW)).toHaveCount(4, { timeout: 30_000 })
    await expect(page.getByText(/4 shifts waiting/)).toBeVisible()
    await expect(page.getByText('No timesheets are waiting for approval.')).toHaveCount(0)
  })

  test('This week never reads as an all clear while older shifts wait', async ({ context, page }) => {
    await page.clock.setFixedTime(new Date('2026-12-07T14:00:00Z'))
    await signIn(context)
    await serveLikeTheServer(context, LAST_WEEK)
    await page.goto('/timesheets')
    await expect(page.locator(SHIFT_ROW)).toHaveCount(4, { timeout: 30_000 })
    await page.getByRole('button', { name: 'This week' }).click()
    await expect(page.locator(SHIFT_ROW)).toHaveCount(0)
    await expect(page.getByText('No timesheets are waiting for approval.')).toHaveCount(0)
    await expect(page.getByText('Nothing from this week. 4 older shifts are waiting.')).toBeVisible()
    // One tap back to them.
    await page.getByRole('button', { name: 'Review all pending' }).click()
    await expect(page.locator(SHIFT_ROW)).toHaveCount(4)
  })

  test('This week holds the shifts from Sunday on, and an empty queue says so', async ({ context, page }) => {
    await page.clock.setFixedTime(new Date('2026-12-07T14:00:00Z'))
    await signIn(context)
    // Saturday 5 December 11:30 pm and Sunday 6 December 0:30 am, Central.
    const shifts = [
      punch('tp-sat', 'crew-jo', 'Jo Pruitt', '2026-12-05T21:30:00Z', '2026-12-06T05:30:00Z'),
      punch('tp-sun', 'crew-jo', 'Jo Pruitt', '2026-12-06T06:30:00Z', '2026-12-06T14:30:00Z'),
    ]
    await serveLikeTheServer(context, shifts)
    await page.goto('/timesheets?window=week')
    await expect(page.locator(SHIFT_ROW)).toHaveCount(1, { timeout: 30_000 })
    await expect(page.locator(SHIFT_ROW)).toContainText('Sun, Dec 6')
    await page.getByRole('button', { name: 'All pending' }).click()
    await expect(page.locator(SHIFT_ROW)).toHaveCount(2)

    await context.unroute('**/api/org-timesheets-list')
    await serveLikeTheServer(context, [])
    await page.reload()
    await expect(page.getByText('No timesheets are waiting for approval.')).toBeVisible({ timeout: 30_000 })
  })
})

// states-8: while the read was out, and again after it failed, the screen
// said 0 punches waiting, 0:00 hours and $0.
test.describe('states-8: Timesheets shows no numbers it has not read', () => {
  const zeros = (page: Page) => page.getByText(/\b0 shifts waiting|\$0\b|\b0:00\b|No timesheets are waiting/)

  test('a loading shape stands in until the read lands', async ({ context, page }) => {
    await signIn(context)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    await context.route('**/api/org-timesheets-list', async (route) => {
      await gate
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', punches: [PENDING, FLAGGED], rates_visible: true }),
      })
    })
    await page.goto('/timesheets')
    const screen = page.locator('[data-build-screen="Timesheets"]')
    await expect(screen.getByRole('heading', { level: 1, name: 'Timesheets' })).toBeVisible({ timeout: 30_000 })
    // Held for a second: nothing that reads as a count, a total or an all clear.
    for (let pass = 0; pass < 4; pass++) {
      expect(await zeros(page).count(), 'numbers shown before the read landed').toBe(0)
      await page.waitForTimeout(250)
    }
    await expect(screen.locator('[aria-busy="true"]').first()).toBeVisible()
    release()
    await expect(page.getByText(/2 shifts waiting/)).toBeVisible()
    await expect(screen.locator('[aria-busy="true"]')).toHaveCount(0)
  })

  test('a failed read shows the error with Try again, then the shifts', async ({ context, page }) => {
    await signIn(context)
    const failing = { on: true }
    await context.route('**/api/org-timesheets-list', (route) => failing.on
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'server_error' }) })
      : route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', punches: [PENDING, FLAGGED], rates_visible: true }),
      }))
    await page.goto('/timesheets')
    await expect(page.getByText(/Couldn't load timesheets/)).toBeVisible({ timeout: 30_000 })
    expect(await zeros(page).count(), 'numbers shown after a failed read').toBe(0)
    failing.on = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText(/2 shifts waiting/)).toBeVisible()
    await expect(page.getByText(/Couldn't load timesheets/)).toHaveCount(0)
  })
})

// a11y-12 and a11y-m2: in Night the selected Timesheets window and the
// selected filter on Activity and Partners were #222 on copper, 2.68 to 1.
test.describe('a11y-12 and a11y-m2: the selected choice can be read on copper', () => {
  for (const mode of ['night', 'day'] as const) {
    test(`the Timesheets window in ${mode}`, async ({ context, page }) => {
      await signIn(context, { mode })
      await serveTimesheets(context, [PENDING])
      await page.goto('/timesheets')
      const selected = page.locator('.fh-build-view-toggle .is-active')
      await expect(selected).toBeVisible({ timeout: 30_000 })
      expect(await contrastOf(selected), 'All pending, selected').toBeGreaterThanOrEqual(4.5)
      await page.getByRole('button', { name: 'This week' }).click()
      await expect(selected).toHaveText('This week')
      expect(await contrastOf(selected), 'This week, selected').toBeGreaterThanOrEqual(4.5)
      // The one that is not selected reads too.
      expect(await contrastOf(page.getByRole('button', { name: 'All pending', exact: true }))).toBeGreaterThanOrEqual(4.5)
    })

    test(`the selected filter on Activity and Partners in ${mode}`, async ({ context, page }, testInfo) => {
      test.skip(isPhone(testInfo.project.name), 'the desktop filter pills')
      // One partner, so Partners has filters at all: with none it shows only
      // its empty state, with no zero chips (states-17, f0e9668).
      await signIn(context, { mode, tables: { fh_job_partners: [{
        id: 'share-1', job_id: 'c-job1', invited_by_user_id: 'qa-user-1', partner_user_id: null,
        partner_name: 'Trusted partner', partner_email: 'partner@example.com', partner_role: 'Foreman',
        status: 'pending', invited_at: '2026-10-01T00:00:00Z', deleted_by_partner_at: null,
        fh_contacts: { id: 'c-job1', name: 'Shared project', job_title: 'Scope', stage: 'job' }
      }] } })
      await page.setViewportSize({ width: 1440, height: 900 })
      for (const path of ['/activity', '/partners']) {
        await page.goto(path)
        const selected = page.locator('.fh-build-pill.is-active').first()
        await expect(selected).toBeVisible({ timeout: 30_000 })
        expect(await contrastOf(selected), `${path}: the selected filter`).toBeGreaterThanOrEqual(4.5)
        const count = selected.locator('.fh-build-pill__count')
        if (await count.count()) expect(await contrastOf(count.first()), `${path}: the count in the selected filter`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})

// a11y-m5: the window switch showed which choice was on only by colour.
test('a11y-m5: the window switch says which choice is selected', async ({ context, page }) => {
  await signIn(context)
  await serveTimesheets(context, [PENDING, FLAGGED])
  await page.goto('/timesheets')
  const group = page.getByRole('group', { name: 'Window' })
  await expect(group).toBeVisible({ timeout: 30_000 })
  const all = group.getByRole('button', { name: 'All pending' })
  const week = group.getByRole('button', { name: 'This week' })
  await expect(group.locator('button[aria-pressed="true"]')).toHaveCount(1)
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await expect(week).toHaveAttribute('aria-pressed', 'false')
  await week.click()
  await expect(week).toHaveAttribute('aria-pressed', 'true')
  await expect(all).toHaveAttribute('aria-pressed', 'false')
  await expect(group.locator('button[aria-pressed="true"]')).toHaveCount(1)
})

// flows-ops-m2: nothing on Timesheets could change a clock time, so a
// forgotten clock out could only be paid as it stood or left flagged.
test.describe('flows-ops-m2: a shift with the wrong hours can be corrected', () => {
  /** A stand in for the list, edit and approve functions that keeps what was saved. */
  async function serveStatefulTimesheets(context: BrowserContext, punches: Punch[]) {
    const store = punches.map((p) => ({ ...p }))
    const edits: Record<string, unknown>[] = []
    const approvals: string[][] = []
    const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
    await context.route('**/api/org-timesheets-list', (route) => route.fulfill(json({ ok: true, caller_role: 'owner', org_id: 'org-1', punches: store, rates_visible: true })))
    await context.route('**/api/org-punch-edit', (route) => {
      const body = route.request().postDataJSON() as { punch_id: string; punch_in_at: string; punch_out_at: string; break_minutes?: number; note?: string }
      edits.push(body)
      const row = store.find((p) => p.id === body.punch_id)
      if (!row) return route.fulfill(json({ error: 'not_found', message: 'That shift could not be found.' }, 404))
      const breakMinutes = body.break_minutes ?? 0
      const minutes = Math.round((Date.parse(body.punch_out_at) - Date.parse(body.punch_in_at)) / 60_000) - breakMinutes
      Object.assign(row, {
        punch_in_at: body.punch_in_at, punch_out_at: body.punch_out_at, break_minutes: breakMinutes, minutes,
        cost: Number(((minutes / 60) * 28).toFixed(2)), invalid: minutes <= 0,
        notes: `Times changed by Dana Whitfield on Dec 1, 2026. Was Sun, Nov 29, 6:55 am to 7:40 pm.${body.note ? ` Note: ${body.note}.` : ''}`,
      })
      return route.fulfill(json({ ok: true, changed: true, punch: { id: row.id, punch_in_at: row.punch_in_at, punch_out_at: row.punch_out_at, break_minutes: breakMinutes, minutes, notes: row.notes } }))
    })
    await context.route('**/api/org-punch-approve', (route) => {
      const ids = (route.request().postDataJSON() as { punch_ids: string[] }).punch_ids
      approvals.push(ids)
      for (const id of ids) store.splice(store.findIndex((p) => p.id === id), 1)
      return route.fulfill(json({ ok: true, approved_count: ids.length, approved_ids: ids }))
    })
    return { edits, approvals }
  }

  test('an approver fixes a forgotten clock out, sees the new hours and cost, then approves', async ({ context, page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T15:00:00Z'))
    await signIn(context)
    const { edits, approvals } = await serveStatefulTimesheets(context, [FLAGGED, PENDING])
    await page.goto('/timesheets')
    const row = page.locator(SHIFT_ROW, { hasText: '6:55 am' })
    await expect(row).toContainText('12:45', { timeout: 30_000 })
    await expect(row).toContainText('$357')
    const edit = row.getByRole('link', { name: 'Edit times' })
    const box = await edit.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    await edit.click()

    // A full screen with Back, not a pop up.
    await expect(page).toHaveURL(/\/timesheets\/tp-3\/edit$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Edit times' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
    await expect(page.locator('[role="dialog"], [aria-modal="true"]')).toHaveCount(0)

    // What the times were stays on screen beside what they will be.
    const compare = page.getByLabel('Times before and after')
    await expect(compare).toContainText('Sun, Nov 29, 6:55 am to 7:40 pm')
    await expect(compare).toContainText('12:45 · $357')
    await page.getByLabel('Clock out').fill('2026-11-29T15:30')
    await expect(compare).toContainText('Sun, Nov 29, 6:55 am to 7:40 pm')
    await expect(compare).toContainText('Sun, Nov 29, 6:55 am to 3:30 pm')
    await expect(compare).toContainText('8:35 · $240')
    await page.getByLabel('Note', { exact: true }).fill('Forgot to clock out')
    await page.getByRole('button', { name: 'Save times' }).click()

    await expect(page).toHaveURL(/\/timesheets$/)
    expect(edits).toHaveLength(1)
    expect(edits[0]).toMatchObject({
      punch_id: 'tp-3', punch_in_at: '2026-11-29T12:55:00.000Z', punch_out_at: '2026-11-29T21:30:00.000Z',
      break_minutes: 0, note: 'Forgot to clock out', tz: 'America/Chicago',
    })
    const fixed = page.locator(SHIFT_ROW, { hasText: '6:55 am' })
    await expect(fixed).toContainText('6:55 am to 3:30 pm')
    await expect(fixed).toContainText('8:35')
    await expect(fixed).toContainText('$240')
    // The trail is on the row for the next person who looks.
    await expect(fixed).toContainText('Times changed by Dana Whitfield on Dec 1, 2026. Was Sun, Nov 29, 6:55 am to 7:40 pm. Note: Forgot to clock out.')
    // It is still flagged, so Approve takes a second tap that names the
    // corrected hours (flows-ops-r2).
    const approve = fixed.locator('.fh-ts-approve')
    await approve.click()
    await expect(approve).toHaveText('Tap again to approve 8:35')
    expect(approvals).toEqual([])
    await page.waitForTimeout(650)
    await approve.click()
    await expect.poll(() => approvals).toEqual([['tp-3']])
    await expect(page.locator(SHIFT_ROW, { hasText: '6:55 am' })).toHaveCount(0)
  })

  test('a wrong time is caught on its field and nothing is sent', async ({ context, page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-12-01T15:00:00Z'))
    await signIn(context)
    const { edits } = await serveStatefulTimesheets(context, [FLAGGED, PENDING])
    if (isPhone(testInfo.project.name)) await page.setViewportSize({ width: 320, height: 568 })
    // Opened straight from its address: the shift is read again.
    await page.goto('/timesheets/tp-3/edit')
    const clockOut = page.getByLabel('Clock out')
    await expect(clockOut).toHaveValue('2026-11-29T19:40', { timeout: 30_000 })
    await expect(page.getByLabel('Clock in')).toHaveValue('2026-11-29T06:55')
    await nothingRunsOffTheSide(page, 'edit times')
    for (const field of [page.getByLabel('Clock in'), clockOut, page.getByLabel('Break, in minutes'), page.getByLabel('Note', { exact: true })]) {
      expect(await field.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
      expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }

    await clockOut.fill('2026-11-29T05:00')
    await page.getByRole('button', { name: 'Save times' }).click()
    await expect(page.getByText('Clock out has to be after clock in.').first()).toBeVisible()
    await expect(clockOut).toHaveAttribute('aria-invalid', 'true')
    // Saving the times as they already are is refused too.
    await clockOut.fill('2026-11-29T19:40')
    await page.getByRole('button', { name: 'Save times' }).click()
    await expect(page.getByText('Change a time or the break first.')).toBeVisible()
    expect(edits).toEqual([])

    // Back leaves the shift as it was.
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page).toHaveURL(/\/timesheets$/)
    await expect(page.locator(SHIFT_ROW, { hasText: '6:55 am' })).toContainText('12:45')
  })

  test('a shift that is no longer waiting says so and offers the way back', async ({ context, page }) => {
    await signIn(context)
    await serveStatefulTimesheets(context, [PENDING])
    await page.goto('/timesheets/tp-gone/edit')
    await expect(page.getByText(/not waiting for approval any more/)).toBeVisible({ timeout: 30_000 })
    // Nothing in the app lists an approved shift, so the screen asks for
    // nothing that cannot be done.
    await expect(page.getByText(/flag it first/i)).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to Timesheets' }).click()
    await expect(page).toHaveURL(/\/timesheets$/)
  })

  // Review: a manager tapping Edit times was sent to Today, because the
  // route gate had no rule for /timesheets/:id/edit.
  test('a manager corrects a teammate\'s shift on the same screen', async ({ context, page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T15:00:00Z'))
    await signIn(context, { role: 'manager' })
    const { edits } = await serveStatefulTimesheets(context, [PENDING])
    await page.goto('/timesheets')
    const row = page.locator(SHIFT_ROW, { hasText: '7:02 am' })
    await row.getByRole('link', { name: 'Edit times' }).click({ timeout: 30_000 })
    await expect(page).toHaveURL(/\/timesheets\/tp-1\/edit$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Edit times' })).toBeVisible()
    await page.getByLabel('Clock out').fill('2026-11-30T15:00')
    await page.getByRole('button', { name: 'Save times' }).click()
    await expect(page).toHaveURL(/\/timesheets$/)
    expect(edits).toHaveLength(1)

    // Opened straight from its address as well.
    await page.goto('/timesheets/tp-1/edit')
    await expect(page.getByRole('heading', { level: 1, name: 'Edit times' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByLabel('Clock in')).toHaveValue('2026-11-30T07:02')
  })

  // Review: job cost counts unapproved, unflagged hours, and Approve and
  // Flag refresh it; saving corrected times did not.
  test('saving corrected times works the job\'s cost out again', async ({ context, page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T15:00:00Z'))
    await signIn(context)
    await serveStatefulTimesheets(context, [PENDING])
    const costWrites: string[] = []
    context.on('request', (request) => {
      const url = new URL(request.url())
      if (request.method() === 'PATCH' && url.pathname === '/rest/v1/fh_contacts') costWrites.push(url.searchParams.get('id') || '')
    })
    await page.goto('/timesheets/tp-1/edit')
    await expect(page.getByLabel('Clock out')).toHaveValue('2026-11-30T15:34', { timeout: 30_000 })
    await page.getByLabel('Clock out').fill('2026-11-30T15:00')
    await page.getByRole('button', { name: 'Save times' }).click()
    await expect(page).toHaveURL(/\/timesheets$/)
    await expect.poll(() => costWrites).toEqual(['eq.c-job1'])
  })
})

// ── Team ────────────────────────────────────────────────────────────────

const member = (id: string, userId: string, role: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, user_id: userId, role, name, email: `${name.split(' ')[0].toLowerCase()}@redclayexample.com`, is_self: false,
  joined_at: '2026-05-01T15:00:00Z', invited_by: null, default_hourly_rate: null, company_name: null, ...extra,
})
const TEAM = {
  ok: true, caller_role: 'owner', org_id: 'org-1',
  members: [
    member('m1', 'qa-user-1', 'owner', 'Dana Whitfield', { is_self: true }),
    member('m2', 'crew-luis', 'foreman', 'Luis Ortega', { default_hourly_rate: 28 }),
    member('m3', 'crew-jo', 'crew', 'Jo Pruitt'),
  ],
  invites: [{ id: 'inv-1', email: 'riley@redclayexample.com', role: 'crew', expires_at: '2026-12-08T15:00:00Z', accepted_at: null, created_at: '2026-12-01T15:00:00Z', invited_by: 'qa-user-1' }],
}

async function serveTeam(context: BrowserContext, delayMs: { ms: number } = { ms: 0 }) {
  await context.route('**/api/org-members-list', async (route) => {
    if (delayMs.ms) await new Promise((resolve) => setTimeout(resolve, delayMs.ms))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TEAM) })
  })
}

const MEMBER_ROW = '.fh-build-table__row.is-team'

/** How much of an element's own text it shows: its box, and whether the text is cut. */
function shown(page: Page, text: string) {
  return page.locator(MEMBER_ROW).getByText(text).first().evaluate((el) => {
    const box = el.getBoundingClientRect()
    return { width: el.clientWidth || box.width, cut: el.scrollWidth > el.clientWidth + 1, left: box.left, right: box.right }
  })
}

// craft-phone-2: on a phone the second and third members had a name cell
// 0 px wide, the role picker ran past the edge, and the rate box showed
// the six characters backslash u 2 0 0 3.
test.describe('craft-phone-2: Team on a phone says who each row is', () => {
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test(`names, emails and controls fit at ${size.width} wide`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'the phone layout')
      await signIn(context)
      await serveTeam(context)
      await page.setViewportSize(size)
      await page.goto('/team')
      await expect(page.locator(MEMBER_ROW)).toHaveCount(3, { timeout: 30_000 })

      for (const person of TEAM.members) {
        for (const text of [person.name, person.email]) {
          const cell = await shown(page, text)
          expect(cell.width, `${text} has room`).toBeGreaterThan(0)
          expect(cell.cut, `${text} is shown whole`).toBe(false)
          expect(cell.left).toBeGreaterThanOrEqual(0)
          expect(cell.right).toBeLessThanOrEqual(size.width)
        }
      }

      // No raw escape text in any hint.
      const placeholders = await page.locator('input[placeholder]').evaluateAll((inputs) => inputs.map((input) => input.getAttribute('placeholder') || ''))
      expect(placeholders.filter((hint) => hint.includes('\\'))).toEqual([])
      const rate = page.getByRole('spinbutton', { name: 'Hourly rate for Jo Pruitt' })
      await expect(rate).toHaveAttribute('placeholder', '0.00')

      // Every control of every member is on screen, with the gutter kept, and 44 px.
      const controls = page.locator(`${MEMBER_ROW} select, ${MEMBER_ROW} input, ${MEMBER_ROW} button`)
      expect(await controls.count()).toBe(6)
      for (const box of await controls.evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width, height: b.height, what: el.getAttribute('aria-label') || el.tagName } }))) {
        expect(box.left, box.what).toBeGreaterThanOrEqual(16)
        expect(box.right, box.what).toBeLessThanOrEqual(size.width - 16)
        expect(box.height, box.what).toBeGreaterThanOrEqual(44)
        expect(box.width, box.what).toBeGreaterThanOrEqual(44)
      }
      // Role names read as words in the picker.
      const options = await page.getByRole('combobox', { name: 'Role for Luis Ortega' }).locator('option').allTextContents()
      expect(options).toEqual(['Foreman', 'Admin', 'Manager', 'Crew'])
      await nothingRunsOffTheSide(page, `team at ${size.width}`)
    })
  }
})

// Review of craft-phone-2: stacked under the list on a phone, Team's rail
// kept its left rule and indent, and Open subs sat centred with its
// chevron dropped to a line of its own at the left.
test('craft-phone-2: Team\'s side panel sits on the page on a phone, Open subs on one line', async ({ context, page }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'the phone layout')
  await signIn(context)
  await serveTeam(context)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/team')
  await expect(page.locator(MEMBER_ROW)).toHaveCount(3, { timeout: 30_000 })
  const rail = page.locator('aside.fh-build-rail--page')
  const list = page.locator(MEMBER_ROW).first()
  const railStyle = await rail.evaluate((el) => ({ border: getComputedStyle(el).borderLeftWidth, left: el.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(el).paddingLeft) }))
  expect(railStyle.border, 'no rule down the left of the panel').toBe('0px')
  expect(Math.abs(railStyle.left - (await list.boundingBox())!.x), 'the panel lines up with the list').toBeLessThanOrEqual(1)
  const subs = page.getByRole('button', { name: 'Open subs' })
  await subs.scrollIntoViewIfNeeded()
  const parts = await subs.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el.firstChild!)
    const words = range.getBoundingClientRect()
    const chevron = el.querySelector('svg')!.getBoundingClientRect()
    return { words: { left: words.left, middle: words.top + words.height / 2 }, chevron: { left: chevron.left, middle: chevron.top + chevron.height / 2 }, card: el.parentElement!.getBoundingClientRect().left, height: el.getBoundingClientRect().height }
  })
  expect(Math.abs(parts.chevron.middle - parts.words.middle), 'the chevron is on the words\' line').toBeLessThanOrEqual(4)
  expect(parts.chevron.left, 'the chevron follows the words').toBeGreaterThan(parts.words.left)
  expect(Math.abs(parts.words.left - parts.card), 'Open subs starts at the panel\'s left edge').toBeLessThanOrEqual(1)
  expect(parts.height).toBeGreaterThanOrEqual(44)
})

// craft-wide-7: on a desktop each member's rate, role and remove controls
// fell out of the table: the role menu was 991 px wide on a line of its own.
test.describe('craft-wide-7: Team keeps each member\'s controls in the member\'s row', () => {
  test('rate, role and remove sit on the name\'s line at 1440 wide', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'the desktop table')
    await signIn(context)
    await serveTeam(context)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/team')
    const row = page.locator(MEMBER_ROW, { hasText: 'Luis Ortega' })
    await expect(row).toBeVisible({ timeout: 30_000 })
    const middle = async (locator: ReturnType<Page['locator']>) => { const b = (await locator.boundingBox())!; return b.y + b.height / 2 }
    const nameLine = await middle(row.getByText('Luis Ortega'))
    const role = row.getByRole('combobox')
    const rate = row.getByRole('spinbutton')
    const remove = row.getByRole('button', { name: 'Remove member' })
    expect((await role.boundingBox())!.width, 'the role menu is a menu, not a banner').toBeLessThanOrEqual(200)
    for (const control of [role, rate, remove]) {
      expect(Math.abs(await middle(control) - nameLine), 'on the name\'s line').toBeLessThanOrEqual(12)
    }
    await expect(rate).toHaveAttribute('placeholder', '0.00')
    // The head names the columns the controls sit in.
    await expect(page.locator('.fh-build-table__head.is-team')).toContainText('Rate')
  })

  for (const size of [{ width: 820, height: 1180 }, { width: 507, height: 1024 }, { width: 1180, height: 820 }]) {
    test(`names and emails are whole at ${size.width} wide`, async ({ context, page }, testInfo) => {
      test.skip(isPhone(testInfo.project.name), 'iPad and split view widths')
      await signIn(context)
      await serveTeam(context)
      await page.setViewportSize(size)
      await page.goto('/team')
      await expect(page.locator(MEMBER_ROW)).toHaveCount(3, { timeout: 30_000 })
      for (const person of TEAM.members) {
        for (const text of [person.name, person.email]) {
          const cell = await shown(page, text)
          expect(cell.width, `${text} has room`).toBeGreaterThan(0)
          expect(cell.cut, `${text} is shown whole`).toBe(false)
        }
      }
      const selects = await page.locator(`${MEMBER_ROW} select`).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right))
      for (const right of selects) expect(right).toBeLessThanOrEqual(size.width)
      await nothingRunsOffTheSide(page, `team at ${size.width}`)
    })
  }
})

// states-15 (Team): the list moved 54 px under the finger each time the
// roster landed.
test('states-15: nothing on Team moves when the roster lands', async ({ context, page }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'measured on a phone')
  await signIn(context)
  const delay = { ms: 0 }
  await serveTeam(context, delay)
  await page.setViewportSize({ width: 390, height: 844 })
  await context.addInitScript(() => {
    const cls = { total: 0, moved: [] as string[] }
    ;(window as unknown as { __cls: typeof cls }).__cls = cls
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: Array<{ node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }> }>) {
        if (entry.hadRecentInput) continue
        cls.total += entry.value
        for (const source of entry.sources || []) {
          const node = source.node as Element | null
          cls.moved.push(`${node && node.nodeType === 1 ? `${node.tagName.toLowerCase()}.${String(node.className).slice(0, 50)}` : 'text'} ${Math.round(source.previousRect.y)} to ${Math.round(source.currentRect.y)}`)
        }
      }
    }).observe({ type: 'layout-shift', buffered: true })
  })
  await page.goto('/')
  await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
  await page.waitForLoadState('networkidle')
  // Every roster read from here takes a second and a half.
  delay.ms = 1500
  const openTeam = async () => {
    await page.evaluate(() => { const cls = (window as unknown as { __cls: { total: number; moved: string[] } }).__cls; cls.total = 0; cls.moved = [] })
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/team' } })))
    await expect(page.locator(MEMBER_ROW)).toHaveCount(3, { timeout: 30_000 })
    await page.waitForTimeout(800)
    return page.evaluate(() => (window as unknown as { __cls: { total: number; moved: string[] } }).__cls)
  }
  const first = await openTeam()
  expect(first.total, `first open moved: ${first.moved.join('; ')}`).toBeLessThan(0.1)
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/' } })))
  await page.waitForTimeout(600)
  const second = await openTeam()
  expect(second.total, `second open moved: ${second.moved.join('; ')}`).toBeLessThan(0.1)
})

// first-impression-m4: after Create invite the screen was the same whether
// the teammate had been emailed or the email had failed.
test.describe('first-impression-m4: Create invite says whether the email went out', () => {
  const LINK = 'https://app.fieldhorse.example/invite/tok-riley'

  async function createInvite(context: BrowserContext, page: Page, email: Record<string, unknown> | undefined) {
    await signIn(context)
    await context.route('**/api/org-invite-create', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, id: 'inv-9', token: 'tok-riley', accept_url: LINK, expires_at: '2026-12-15T15:00:00Z', ...(email ? { email } : {}) }),
    }))
    await page.goto('/team/invite')
    await page.getByLabel('Email', { exact: true }).fill('riley@example.com')
    await page.getByRole('button', { name: 'Create invite' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Invite created' })).toBeVisible()
  }
  const mainButton = (page: Page) => page.locator('.fhnew-save button')

  test('when the email went out it says so, and the link can still be copied', async ({ context, page }) => {
    await createInvite(context, page, { sent: true, email_id: 'em-1' })
    await expect(page.getByText('We emailed the invite to riley@example.com. You can also copy the link and text it.')).toBeVisible()
    await expect(page.getByText(/did not go out/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible()
    await expect(mainButton(page)).toHaveText('Done')
    await mainButton(page).click()
    await expect(page).toHaveURL(/\/team$/)
  })

  for (const [why, email, sentence] of [
    ['the send failed', { sent: false, reason: 'provider_rejected', detail: 'The invite email did not go out. Copy the invite link and send it yourself.' }, 'The email did not go out. Copy the link and send it yourself.'],
    ['email is not set up', { sent: false, reason: 'not_configured' }, 'The email did not go out. Copy the link and send it yourself.'],
    // An answer with no word on the email is not read as "sent".
    ['the answer does not say', undefined, 'We could not tell whether the email went out. Copy the link and send it yourself.'],
  ] as const) {
    test(`when ${why} it says so plainly and leads with Copy link`, async ({ context, page }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await createInvite(context, page, email)
      await expect(page.getByRole('alert').filter({ hasText: sentence })).toBeVisible()
      await expect(page.getByText(/We emailed the invite/)).toHaveCount(0)
      // The link is the next step, so copying it is the main button.
      await expect(mainButton(page)).toHaveText('Copy link')
      await mainButton(page).click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(LINK)
      // Copied: the same button is now the way out.
      await expect(page.getByRole('heading', { level: 1, name: 'Invite created' })).toBeVisible()
      await expect(mainButton(page)).toHaveText('Done')
      await mainButton(page).click()
      await expect(page).toHaveURL(/\/team$/)
    })
  }
})

// ---- Crew home and the clock (part 2 of the crew lane) ---------------------

// Tuesday 1 December 2026 in Central time: an hour and minute of that day.
const crewDay = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 1, hour + 6, minute)).toISOString()
const CREW_JOBS = [
  { id: 'c-avery', stage: 'job', name: 'Marisol Avery', job_title: 'Driveway tear out and repour', address: '1408 Willow Bend Dr, Broken Arrow, OK', amount: 18450, user_id: 'owner-1', client_id: null },
  { id: 'c-oak', stage: 'job', name: 'Oak Hollow Community Church', job_title: 'Parking lot patch and curb repair', address: '3300 S Memorial Dr, Tulsa, OK', amount: 46200, user_id: 'owner-1', client_id: null },
]
const embedJob = (id: string) => {
  const job = CREW_JOBS.find((j) => j.id === id)!
  return { name: job.name, stage: job.stage, address: job.address, job_title: job.job_title }
}
const MORNING_VISIT = { id: 's-am', user_id: 'owner-1', contact_id: 'c-avery', title: 'Pour driveway, crew A', description: null, start_at: crewDay(7), end_at: crewDay(11, 30), assigned_user_ids: ['qa-user-1'], fh_contacts: embedJob('c-avery') }
const AFTERNOON_VISIT = { id: 's-pm', user_id: 'owner-1', contact_id: 'c-oak', title: 'Walk the lot with the facilities team', description: null, start_at: crewDay(16, 30), end_at: crewDay(17, 15), assigned_user_ids: ['qa-user-1'], fh_contacts: embedJob('c-oak') }
const CREW_TABLES = {
  fh_contacts: CREW_JOBS,
  fh_schedule: [MORNING_VISIT, AFTERNOON_VISIT],
  fh_time_punches: [],
  fh_job_todos: [{ id: 't-forms', user_id: 'qa-user-1', job_id: 'c-avery', text: 'Photograph the forms before the pour', done: false, due_at: crewDay(17) }],
}
const AVERY_ADDRESS = '1408 Willow Bend Dr, Broken Arrow, OK'

/** Signs in as crew with the clock fixed at `at`. Routes added after this win over the mock. */
async function crewSignIn(context: BrowserContext, page: Page, at: string, tables: Record<string, object[]> = CREW_TABLES) {
  await page.clock.setFixedTime(new Date(at))
  await signIn(context, { role: 'crew', tables })
}

async function gotoCrew(page: Page) {
  await page.goto('/crew')
  await expect(page.getByRole('button', { name: /^Clock (in|out)$/ }).first()).toBeEnabled({ timeout: 30_000 })
}

async function openCrewHome(context: BrowserContext, page: Page, at: string, tables: Record<string, object[]> = CREW_TABLES) {
  await crewSignIn(context, page, at, tables)
  await gotoCrew(page)
}

// flows-ops-6: the crew home opened on a job select, a small Clock in and
// four counters; today's visits started under the dock and named no
// customer, no address and no way to get directions.
test.describe("flows-ops-6: the crew home leads with today's visits", () => {
  test('the first visit, its customer, address and Navigate are on the first screen', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await openCrewHome(context, page, crewDay(6, 30))

    const visits = page.getByRole('region', { name: "Today's schedule" })
    await expect(visits.getByText('Marisol Avery', { exact: true })).toBeVisible()
    await expect(visits.getByText('Oak Hollow Community Church', { exact: true })).toBeVisible()
    const address = visits.getByText(AVERY_ADDRESS, { exact: true })
    const navigate = visits.getByRole('link', { name: `Navigate to ${AVERY_ADDRESS}` })
    await expect(navigate).toHaveAttribute('href', /maps.*1408/)

    const dockTop = (await page.locator('.fhs-dock').boundingBox())!.y
    for (const [what, box] of [['address', await address.boundingBox()], ['Navigate', await navigate.boundingBox()]] as const) {
      expect(box, what).not.toBeNull()
      expect(box!.y, `${what} starts on screen`).toBeGreaterThanOrEqual(0)
      expect(box!.y + box!.height, `${what} is above the dock without scrolling`).toBeLessThanOrEqual(dockTop)
    }
    expect((await navigate.boundingBox())!.height, 'Navigate is tall enough to tap').toBeGreaterThanOrEqual(44)

    // One big clock control a gloved thumb can hit, as wide as the column.
    const clockIn = page.getByRole('button', { name: 'Clock in', exact: true })
    const clock = (await clockIn.boundingBox())!
    expect(clock.height).toBeGreaterThanOrEqual(56)
    expect(clock.width).toBeGreaterThanOrEqual(390 - 2 * 24)

    // The counters come after the day, and "Your role" is gone.
    const counter = page.locator('.fh-build-mini').filter({ hasText: 'Today on the clock' })
    expect((await counter.boundingBox())!.y).toBeGreaterThan((await address.boundingBox())!.y)
    await expect(page.locator('.fh-build-mini').filter({ hasText: 'Your role' })).toHaveCount(0)
    await nothingRunsOffTheSide(page, 'crew home')
  })
})

type PunchRow = Record<string, unknown> & { id: string }
type PunchWrite = { method: string; query: string; body: Record<string, unknown> }

/** A full fh_time_punches row: the columns the database fills in, then `row`. */
function punchRow(row: Record<string, unknown>): PunchRow {
  const at = String(row.punch_in_at ?? crewDay(7))
  return {
    id: 'tp-x', org_id: 'org-1', user_id: 'qa-user-1', contact_id: null, punch_in_at: at, punch_out_at: null,
    punch_in_lat: null, punch_in_lon: null, punch_in_accuracy_m: null, punch_out_lat: null, punch_out_lon: null, punch_out_accuracy_m: null,
    hourly_rate: null, break_minutes: 0, notes: null, flagged: false, flag_reason: null, approved_at: null, approved_by: null,
    created_at: at, updated_at: at, ...row,
  } as PunchRow
}

/**
 * fh_time_punches as the database keeps it: an insert, an upsert from the
 * offline queue and an update show in the next read. Every write is kept
 * in `writes`; `rows` is the table now.
 */
async function livePunches(context: BrowserContext, start: PunchRow[] = []) {
  const state = { rows: start.map((r) => ({ ...r })), writes: [] as PunchWrite[] }
  await context.route((url) => url.pathname === '/rest/v1/fh_time_punches', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const one = (request.headers().accept || '').includes('vnd.pgrst.object')
    const answer = (rows: PunchRow[]) => {
      if (one && rows.length === 0) return route.fulfill({ status: 406, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST116', details: 'The result contains 0 rows', message: 'no rows' }) })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(one ? rows[0] : rows) })
    }
    if (method === 'GET') return answer(queryRows(state.rows, url.searchParams).rows as PunchRow[])
    let body: unknown = null
    try { body = request.postDataJSON() } catch { /* none */ }
    if (method === 'POST') {
      const added: PunchRow[] = []
      for (const raw of (Array.isArray(body) ? body : [body]) as Record<string, unknown>[]) {
        state.writes.push({ method, query: url.search, body: raw })
        const row = punchRow({ id: `tp-new-${state.rows.length + 1}`, ...raw })
        if (state.rows.some((r) => r.id === row.id)) continue
        // One open shift per person (the one_active_per_user index).
        if (row.punch_out_at == null && state.rows.some((r) => r.user_id === row.user_id && r.punch_out_at == null)) {
          return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint "one_active_per_user"' }) })
        }
        state.rows.push(row)
        added.push(row)
      }
      return answer(added)
    }
    if (method === 'PATCH') {
      state.writes.push({ method, query: url.search, body: body as Record<string, unknown> })
      const rows = queryRows(state.rows, url.searchParams).rows as PunchRow[]
      for (const row of rows) Object.assign(row, body)
      return answer(rows)
    }
    return route.fallback()
  })
  return state
}

/**
 * No signal: the browser says it is offline, and every request to the
 * database or the functions fails as it would in a dead zone (a routed
 * request would otherwise still be answered). Add it after every other route.
 */
async function signal(context: BrowserContext) {
  const state = { off: false }
  await context.route((url) => url.hostname === 'qa-mock.supabase.co' || url.pathname.startsWith('/api/'), (route) => (
    state.off ? route.abort('internetdisconnected') : route.fallback()
  ))
  return {
    async set(on: boolean) {
      state.off = !on
      await context.setOffline(!on)
    },
    /** A signal too weak to carry anything, while the phone still thinks it is online. */
    weak(on: boolean) {
      state.off = on
    },
  }
}

// states-4 (the clock part): with no signal Clock in read "Clocking in…"
// for 7 to 9 seconds, then failed, and nothing was sent once the signal
// came back.
test.describe('states-4: the clock works with no signal', () => {
  test('Clock in with no signal is kept on the phone at once and sent when the signal returns', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(6, 58))
    const punches = await livePunches(context)
    const net = await signal(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })

    await net.set(false)
    const tapped = Date.now()
    await page.getByRole('button', { name: 'Clock in', exact: true }).click()
    await expect(card).toContainText('On the clock', { timeout: 1000 })
    await expect(card.getByRole('status')).toHaveText('Saved on this phone. It will send when the signal is back.', { timeout: 1000 })
    expect(Date.now() - tapped, 'answered within a second').toBeLessThan(1500)
    await expect(page.getByRole('button', { name: 'Clock out', exact: true })).toBeEnabled()
    await expect(page.getByText('Clock in failed')).toHaveCount(0)
    expect(punches.writes).toHaveLength(0)

    await net.set(true)
    await expect.poll(() => punches.writes.length, { timeout: 15_000 }).toBe(1)
    const [write] = punches.writes
    expect(write.method).toBe('POST')
    // The time it was tapped, not the time the signal came back.
    expect(write.body.punch_in_at).toBe(crewDay(6, 58))
    expect(write.body.contact_id).toBe('c-avery')
    await expect(card.getByText('Saved on this phone. It will send when the signal is back.')).toHaveCount(0)
    await expect(card).toContainText('On the clock')
    expect(punches.rows.filter((r) => r.punch_out_at === null)).toHaveLength(1)
  })

  test('Clock out with no signal is kept on the phone and sent when the signal returns', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(15, 30))
    const punches = await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })])
    const net = await signal(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })
    await expect(card).toContainText('On the clock')

    await net.set(false)
    await page.getByRole('button', { name: 'Clock out', exact: true }).click()
    await expect(card.getByRole('status')).toHaveText('Saved on this phone. It will send when the signal is back.', { timeout: 1500 })
    await expect(card).toContainText('Clocked out at 3:30 pm')
    await expect(page.getByText('Clock out failed')).toHaveCount(0)
    expect(punches.writes).toHaveLength(0)

    await net.set(true)
    await expect.poll(() => punches.writes.length, { timeout: 15_000 }).toBe(1)
    expect(punches.writes[0].method).toBe('PATCH')
    expect(punches.writes[0].body.punch_out_at).toBe(crewDay(15, 30))
    expect(punches.rows[0].punch_out_at).toBe(crewDay(15, 30))
    await expect(card.getByText('Saved on this phone. It will send when the signal is back.')).toHaveCount(0)
  })
})

test('states-4: a clock in kept on the phone is still on the card when the app opens again with no signal', async ({ context, page }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'the phone layout')
  await page.setViewportSize({ width: 390, height: 844 })
  await crewSignIn(context, page, crewDay(6, 58))
  await livePunches(context)
  const net = await signal(context)
  await gotoCrew(page)
  const card = page.getByRole('group', { name: 'Your clock' })
  const saved = 'Saved on this phone. It will send when the signal is back.'

  // The phone shows bars but nothing gets through: the tap still lands.
  net.weak(true)
  await page.getByRole('button', { name: 'Clock in', exact: true }).click()
  await expect(card.getByText(saved)).toBeVisible({ timeout: 15_000 })

  // The app is closed and opened again, still with nothing getting through.
  await page.reload()
  await expect(card).toContainText("We couldn't check your clock.", { timeout: 20_000 })
  await expect(card).toContainText('Since 6:58 am')
  await expect(card.getByText(saved)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Clock out', exact: true })).toBeEnabled()
})

// Review of states-4: opened fresh in a dead zone with nothing kept on the
// phone, the card said it could not check the clock and Clock in stayed
// off, so a crew member at a site with no coverage could not start work.
test.describe('states-4: Clock in when the app opens with no signal', () => {
  const saved = 'Saved on this phone. It will send when the signal is back.'

  test('Clock in works at once, and Try again answers at once', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(6, 58))
    const punches = await livePunches(context)
    const net = await signal(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })

    // The app is opened again where nothing gets through.
    net.weak(true)
    await page.reload()
    await expect(card).toContainText("We couldn't check your clock.", { timeout: 20_000 })
    await expect(card).not.toContainText('Not clocked in')
    const clockIn = page.getByRole('button', { name: 'Clock in', exact: true })
    await expect(clockIn).toBeEnabled()

    // The phone knows it has no signal: Try again says so at once.
    await net.set(false)
    let asked = Date.now()
    await card.getByRole('button', { name: 'Try again' }).click()
    await expect(card).toContainText("We couldn't check your clock.", { timeout: 1000 })
    expect(Date.now() - asked, 'Try again answered').toBeLessThan(1500)
    await expect(clockIn).toBeEnabled({ timeout: 1000 })

    asked = Date.now()
    await clockIn.click()
    await expect(card.getByRole('status')).toHaveText(saved, { timeout: 1000 })
    expect(Date.now() - asked, 'answered within a second').toBeLessThan(1500)
    await expect(card).toContainText('Since 6:58 am')
    await expect(page.getByRole('button', { name: 'Clock out', exact: true })).toBeEnabled()

    await net.set(true)
    await expect.poll(() => punches.writes.length, { timeout: 15_000 }).toBe(1)
    expect(punches.writes[0].body.punch_in_at).toBe(crewDay(6, 58))
    await expect(card.getByText(saved)).toHaveCount(0)
    await expect(card).toContainText('On the clock')
  })

  test('a shift the phone remembers keeps Clock in off', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(9))
    await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })])
    const net = await signal(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })
    await expect(card).toContainText('On the clock')
    net.weak(true)
    await page.reload()
    await expect(card).toContainText("We couldn't check your clock.", { timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Clock in', exact: true })).toBeDisabled()
  })

  test('a shift already running on the server is said plainly when the clock in sends', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(6, 58))
    const punches = await livePunches(context)
    const net = await signal(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })
    net.weak(true)
    await page.reload()
    await expect(card).toContainText("We couldn't check your clock.", { timeout: 20_000 })
    await net.set(false)
    await page.getByRole('button', { name: 'Clock in', exact: true }).click()
    await expect(card.getByRole('status')).toHaveText(saved)
    // Meanwhile the same person clocked in on another phone.
    punches.rows.push(punchRow({ id: 'tp-other', contact_id: 'c-avery', punch_in_at: crewDay(6, 40) }))

    await net.set(true)
    await expect(card).toContainText('A shift was already running since 6:40 am, so the clock in kept on this phone was not added.', { timeout: 15_000 })
    await expect(card).toContainText('Since 6:40 am')
    await expect(page.getByText(/enter it again/i)).toHaveCount(0)
    expect(punches.rows.filter((r) => r.punch_out_at === null).map((r) => r.id)).toEqual(['tp-other'])
  })
})

// Review of states-4: with bars but nothing getting through, Clock in read
// "Clocking in…" for about 7 seconds before it was kept on the phone, and a
// clock in that landed with its answer lost was sent again as a second one.
test.describe('states-4: Clock in on a weak signal', () => {
  const saved = 'Saved on this phone. It will send when the signal is back.'

  test('is kept on the phone within two seconds', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(6, 58))
    await livePunches(context)
    const net = await signal(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })
    // Nothing gets through, and no answer comes back either.
    await context.route((url) => url.pathname === '/rest/v1/fh_time_punches', () => new Promise<void>(() => {}))
    net.weak(false)
    const asked = Date.now()
    await page.getByRole('button', { name: 'Clock in', exact: true }).click()
    await expect(card.getByRole('status')).toHaveText(saved, { timeout: 2500 })
    expect(Date.now() - asked, 'answered').toBeLessThan(2500)
    await expect(page.getByRole('button', { name: 'Clock out', exact: true })).toBeEnabled()
  })

  test('a clock in that landed with its answer lost is one shift, with no error', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(6, 58))
    const punches = await livePunches(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })
    // The first insert reaches the database, and its answer is lost.
    let lost = false
    await context.route((url) => url.pathname === '/rest/v1/fh_time_punches', async (route) => {
      if (route.request().method() !== 'POST' || lost) return route.fallback()
      lost = true
      const raw = route.request().postDataJSON() as Record<string, unknown>
      punches.writes.push({ method: 'POST', query: '', body: raw })
      punches.rows.push(punchRow({ ...raw }))
      return route.abort('connectionreset')
    })
    await page.getByRole('button', { name: 'Clock in', exact: true }).click()
    await expect(card).toContainText('On the clock', { timeout: 10_000 })
    // The phone sends what it kept once it can.
    await context.setOffline(true)
    await context.setOffline(false)
    await expect.poll(() => punches.writes.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
    await page.waitForTimeout(1000)
    await expect(page.getByText(/Already clocked in|didn't sync|enter it again/)).toHaveCount(0)
    expect(punches.rows).toHaveLength(1)
    expect(new Set(punches.writes.map((w) => w.body.id)).size, 'every send is the same shift').toBe(1)
    await expect(card).toContainText('On the clock')
  })
})

// Review of states-4: a clock out kept on the phone never stamped the
// hourly rate, so the shift was priced at whatever rate applied later.
test('states-4: a clock out kept on the phone carries the member\'s rate', async ({ context, page }, testInfo) => {
  test.skip(!isPhone(testInfo.project.name), 'the phone layout')
  await page.setViewportSize({ width: 390, height: 844 })
  const member = { id: 'm1', org_id: 'org-1', user_id: 'qa-user-1', role: 'crew', revoked_at: null, joined_at: '2026-09-01T15:00:00Z', default_hourly_rate: 28, status: 'active' }
  await crewSignIn(context, page, crewDay(15, 30), { ...CREW_TABLES, org_members: [member] })
  const punches = await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })])
  const net = await signal(context)
  await gotoCrew(page)
  const card = page.getByRole('group', { name: 'Your clock' })
  await expect(card).toContainText('On the clock')
  await net.set(false)
  await page.getByRole('button', { name: 'Clock out', exact: true }).click()
  await expect(card.getByRole('status')).toHaveText('Saved on this phone. It will send when the signal is back.')
  await net.set(true)
  await expect.poll(() => punches.writes.length, { timeout: 15_000 }).toBe(1)
  expect(punches.writes[0].body).toMatchObject({ punch_out_at: crewDay(15, 30), hourly_rate: 28 })
})

// flows-ops-16: one tap on a small Clock out ended the shift with no way
// back; the slip left a "6:30 am to 6:30 am, 0:00" shift behind.
test.describe('flows-ops-16: a slip on Clock out can be undone', () => {
  test('Undo right after Clock out keeps the same shift running', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(6, 58))
    const punches = await livePunches(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })

    await page.getByRole('button', { name: 'Clock in', exact: true }).click()
    await expect(card).toContainText('Since 6:58 am')
    const clockOut = page.getByRole('button', { name: 'Clock out', exact: true })
    expect((await clockOut.boundingBox())!.height).toBeGreaterThanOrEqual(56)
    // Clock out reads on its ground in Day (this test) as in Night.
    expect(await contrastOf(clockOut)).toBeGreaterThanOrEqual(4.5)
    await clockOut.click()

    await expect(card).toContainText('Clocked out at 6:58 am')
    const undo = card.getByRole('button', { name: 'Undo clock out' })
    await expect(undo).toBeVisible()
    const box = (await undo.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(punches.rows[0].punch_out_at).toBe(crewDay(6, 58))

    await undo.click()
    await expect(card).toContainText('On the clock')
    await expect(card).toContainText('Since 6:58 am')
    await expect(page.getByRole('button', { name: 'Clock out', exact: true })).toBeEnabled()
    // The same shift runs on: no second shift, and no 0:00 shift left behind.
    expect(punches.rows).toHaveLength(1)
    expect(punches.rows[0].punch_out_at).toBeNull()
    expect(punches.writes.filter((w) => w.method === 'POST')).toHaveLength(1)
    const shifts = page.getByRole('region', { name: 'Recent shifts' })
    await expect(shifts.getByText('Active', { exact: true })).toBeVisible()
    await expect(shifts.getByText('Pending', { exact: true })).toHaveCount(0)
  })

  // Review: Undo clock out was drawn where Clock out had been, so the second
  // tap of a double tap, or a tap again because nothing seemed to happen,
  // undid the clock out and the shift ran on overnight.
  for (const gap of [150, 450]) {
    test(`a double tap on Clock out ${gap} ms apart ends the shift once`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'touch taps on a phone')
      await page.setViewportSize({ width: 390, height: 844 })
      await crewSignIn(context, page, crewDay(15, 30))
      const punches = await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })])
      await gotoCrew(page)
      const card = page.getByRole('group', { name: 'Your clock' })
      await expect(card).toContainText('On the clock')
      await twoTaps(page, page.getByRole('button', { name: 'Clock out', exact: true }), gap)
      await expect(card).toContainText('Clocked out at 3:30 pm')
      await page.waitForTimeout(1500)
      expect(punches.writes.map((w) => w.method)).toEqual(['PATCH'])
      expect(punches.rows[0].punch_out_at).toBe(crewDay(15, 30))
      await expect(card).toContainText('Clocked out at 3:30 pm')
      await expect(card.getByRole('button', { name: 'Undo clock out' })).toBeVisible()
    })
  }

  test('a double tap on Undo clock out takes the shift back once and does not end it again', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'touch taps on a phone')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(15, 30))
    const punches = await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })])
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })
    await page.getByRole('button', { name: 'Clock out', exact: true }).click()
    const undo = card.getByRole('button', { name: 'Undo clock out' })
    await expect(undo).toBeEnabled()
    await page.waitForTimeout(1200)
    await twoTaps(page, undo, 150)
    await expect(card).toContainText('On the clock')
    await page.waitForTimeout(1500)
    expect(punches.writes.map((w) => [w.method, w.body.punch_out_at])).toEqual([['PATCH', crewDay(15, 30)], ['PATCH', null]])
    expect(punches.rows[0].punch_out_at).toBeNull()
    await expect(card).toContainText('Since 6:55 am')
  })

  test('a double tap on Clock in starts one shift and leaves it running', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'touch taps on a phone')
    await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(6, 58))
    const punches = await livePunches(context)
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })
    await twoTaps(page, page.getByRole('button', { name: 'Clock in', exact: true }), 150)
    await expect(card).toContainText('On the clock')
    await page.waitForTimeout(1500)
    expect(punches.writes.map((w) => w.method)).toEqual(['POST'])
    expect(punches.rows.filter((r) => r.punch_out_at === null)).toHaveLength(1)
    await expect(card).toContainText('On the clock')
  })

  // Review: after Clock out by keyboard, focus fell to the page and the
  // next Tab skipped Undo clock out.
  test('focus goes to Undo clock out after Clock out, and back to Clock out after Undo', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'keyboard on a desktop')
    await crewSignIn(context, page, crewDay(15, 30))
    await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })])
    await gotoCrew(page)
    const card = page.getByRole('group', { name: 'Your clock' })
    await page.getByRole('button', { name: 'Clock out', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(card).toContainText('Clocked out at 3:30 pm')
    const undo = card.getByRole('button', { name: 'Undo clock out' })
    await expect(undo).toBeFocused()
    await expect(undo).not.toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Enter')
    await expect(card).toContainText('On the clock')
    await expect(page.getByRole('button', { name: 'Clock out', exact: true })).toBeFocused()
  })

  test('Clock out reads on its ground at night', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.clock.setFixedTime(new Date(crewDay(9)))
    await signIn(context, { role: 'crew', mode: 'night', tables: { ...CREW_TABLES, fh_time_punches: [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })] } })
    await gotoCrew(page)
    const clockOut = page.getByRole('button', { name: 'Clock out', exact: true })
    expect(await contrastOf(clockOut)).toBeGreaterThanOrEqual(4.5)
  })
})

// flows-ops-m4: the Clock in to picker always started on the day's first
// visit, so a crew member clocking in at 5 pm was booked to the 7 am job.
test.describe('flows-ops-m4: Clock in starts on the visit that is on now or next', () => {
  for (const [at, job, when] of [
    [crewDay(17), 'c-oak', 'at 5:00 pm, the 4:30 pm visit under way'],
    [crewDay(13), 'c-oak', 'at 1:00 pm, the next visit to start'],
    [crewDay(9), 'c-avery', 'at 9:00 am, the 7:00 am visit under way'],
    [crewDay(19), 'c-oak', 'at 7:00 pm, the visit that ended last'],
  ] as const) {
    test(when, async ({ context, page }) => {
      await openCrewHome(context, page, at)
      const picker = page.getByLabel('Clock in to')
      await expect(picker).toHaveValue(job)
      // Each choice names the customer with what happens there.
      await expect(picker.locator('option')).toHaveText([
        'Marisol Avery · Pour driveway, crew A',
        'Oak Hollow Community Church · Walk the lot with the facilities team',
        'No specific job',
      ])
    })
  }

  test('a choice the crew member made is kept', async ({ context, page }) => {
    await openCrewHome(context, page, crewDay(17))
    const picker = page.getByLabel('Clock in to')
    await picker.selectOption('c-avery')
    // The clock is read again (the session is refreshed in another tab),
    // and the choice stays.
    let reads = 0
    await page.route((url) => url.pathname === '/rest/v1/fh_schedule', (route) => { reads += 1; return route.fallback() })
    await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('sb-qa-mock-auth-token') || 'null')
      const channel = new BroadcastChannel('sb-qa-mock-auth-token')
      channel.postMessage({ event: 'TOKEN_REFRESHED', session: saved })
      channel.close()
    })
    await expect.poll(() => reads).toBeGreaterThan(0)
    await page.waitForTimeout(500)
    await expect(picker).toHaveValue('c-avery')
  })
})

// a11y-3 (the Crew part): the Clock in to picker's edge was #DEDEDE on
// white, 1.35 to 1 by Day and 1.53 by Night, so in sun it vanished.
test.describe('a11y-3: the Clock in to picker has an edge you can see', () => {
  for (const mode of ['day', 'night'] as const) {
    test(`its edge is 3 to 1 or more in ${mode === 'day' ? 'Day' : 'Night'}`, async ({ context, page }) => {
      await page.clock.setFixedTime(new Date(crewDay(9)))
      await signIn(context, { role: 'crew', mode, tables: CREW_TABLES })
      await gotoCrew(page)
      const picker = page.getByLabel('Clock in to')
      await expect(picker).toBeVisible()
      expect(await contrastOf(picker, 'border')).toBeGreaterThanOrEqual(3)
      expect(await contrastOf(picker)).toBeGreaterThanOrEqual(4.5)
      expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    })
  }

  // Review: on the design system's field the picker lost its arrow, so it
  // read as a text box, and a long "Customer · visit" was cut mid-word.
  for (const width of [320, 390]) {
    test(`it shows an arrow, and a long label ends in an ellipsis clear of it, at ${width} wide`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'the phone layout')
      await page.setViewportSize({ width, height: 844 })
      await openCrewHome(context, page, crewDay(17))
      const picker = page.getByLabel('Clock in to')
      await expect(picker).toHaveValue('c-oak')
      const look = await picker.evaluate((el) => {
        const style = getComputedStyle(el)
        return {
          arrow: style.backgroundImage,
          room: Number.parseFloat(style.paddingRight),
          wrap: style.whiteSpace, ends: style.textOverflow,
          // The arrow sits in the right padding, so the label stops before it.
          textRight: el.getBoundingClientRect().right - Number.parseFloat(style.paddingRight),
          arrowLeft: el.getBoundingClientRect().right - 24 - 5,
        }
      })
      expect(look.arrow, 'an arrow is drawn').not.toBe('none')
      expect(look.room, 'room for the arrow').toBeGreaterThanOrEqual(40)
      expect(look.ends).toBe('ellipsis')
      expect(look.wrap).toBe('nowrap')
      expect(look.textRight, 'the label ends before the arrow').toBeLessThan(look.arrowLeft)
      // What is drawn: a select's computed overflow is the browser's own
      // (Chrome 149 says visible and 153 says clip, whatever the page
      // asks), so look at the pixels instead. Between the end of the label
      // and the arrow there is only the field's fill: no letter runs on
      // under the arrow.
      const box = (await picker.boundingBox())!
      const shot = await picker.screenshot({ scale: 'css' })
      const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      const fill = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3))
      const from = Math.ceil(box.width - look.room + 2)
      const to = Math.floor(look.arrowLeft - box.x - 3)
      const base = fill(from, Math.round(info.height / 2))
      let ink = 0
      for (let y = Math.round(info.height * 0.25); y <= Math.round(info.height * 0.75); y++) {
        for (let x = from; x <= to; x++) {
          if (fill(x, y).some((value, i) => Math.abs(value - base[i]) > 24)) ink += 1
        }
      }
      expect(to - from, 'a gap to look at').toBeGreaterThanOrEqual(8)
      expect(ink, 'no letter is drawn between the label and the arrow').toBe(0)
    })
  }
})

// flows-ops-m6: once clocked in, nothing outside the crew home said so,
// so a forgotten clock out went unnoticed.
test.describe('flows-ops-m6: the running shift shows on every screen', () => {
  const chip = (page: Page) => page.getByRole('link', { name: /^On the clock/ })

  test('the header says On the clock with the time, opens the clock, and goes after Clock out', async ({ context, page }, testInfo) => {
    if (isPhone(testInfo.project.name)) await page.setViewportSize({ width: 390, height: 844 })
    await crewSignIn(context, page, crewDay(9, 9))
    await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })])
    const width = page.viewportSize()!.width
    for (const path of ['/jobs', '/schedule', '/jobs/c-avery', '/capture']) {
      await page.goto(path)
      await expect(chip(page), path).toBeVisible({ timeout: 20_000 })
      await expect(chip(page)).toContainText('2:14')
      await expect(chip(page)).toHaveAttribute('aria-label', 'On the clock for 2 hours 14 minutes. Open your clock.')
      const box = (await chip(page).boundingBox())!
      expect(box.height, `${path}: tall enough to tap`).toBeGreaterThanOrEqual(44)
      expect(box.x + box.width, `${path}: on screen`).toBeLessThanOrEqual(width)
    }
    await chip(page).click()
    await expect(page).toHaveURL(/\/crew$/)
    // The crew home has the clock itself; the header does not repeat it.
    await expect(page.getByRole('button', { name: 'Clock out', exact: true })).toBeEnabled()
    await expect(chip(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Clock out', exact: true }).click()
    await expect(page.getByRole('group', { name: 'Your clock' })).toContainText('Clocked out at 9:09 am')

    await page.goto('/jobs')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForTimeout(500)
    await expect(chip(page)).toHaveCount(0)
  })

  test('with no shift running the header is as it was', async ({ context, page }) => {
    await crewSignIn(context, page, crewDay(9, 9))
    await livePunches(context, [])
    await page.goto('/jobs')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForTimeout(1000)
    await expect(chip(page)).toHaveCount(0)
  })

  // Review: for an owner the pill opened the crew home, whose Clock out
  // closes the punch only. The owner's hours on their own job are booked
  // by the job's clock as a Labor expense, and job cost skips the owner's
  // punches, so the shift's labor dropped out of the job's cost.
  test('for an owner the header opens the job\'s clock, and Clock out there books the labor', async ({ context, page }, testInfo) => {
    if (isPhone(testInfo.project.name)) await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.setFixedTime(new Date(crewDay(9, 9)))
    await signIn(context)
    const punches = await livePunches(context, [punchRow({ id: 'tp-own', contact_id: 'c-job1', punch_in_at: crewDay(6, 55) })])
    const labor: Record<string, unknown>[] = []
    context.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/rest/v1/fh_expenses') labor.push(request.postDataJSON())
    })
    await page.goto('/schedule')
    await expect(chip(page)).toBeVisible({ timeout: 20_000 })
    await chip(page).click()
    await expect(page).toHaveURL(/\/jobs\/c-job1\?clock=1$/)
    // The job's clock is open and on screen, with its Clock out.
    const clockOut = page.getByRole('button', { name: 'Clock out', exact: true })
    await expect(clockOut).toBeInViewport({ timeout: 20_000 })
    await clockOut.click()
    await page.getByRole('button', { name: 'Log time' }).click()
    await expect.poll(() => labor.length).toBe(1)
    expect(labor[0]).toMatchObject({ contact_id: 'c-job1', category: 'Labor' })
    await expect.poll(() => punches.rows[0].punch_out_at).not.toBeNull()
  })

  test('for crew the header opens the crew home, as before', async ({ context, page }) => {
    await crewSignIn(context, page, crewDay(9, 9))
    await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-avery', punch_in_at: crewDay(6, 55) })])
    await page.goto('/schedule')
    await expect(chip(page)).toHaveAttribute('href', '/crew', { timeout: 20_000 })
  })

  test('the header still fits at 320 wide for an owner on the clock', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone layout')
    await page.setViewportSize({ width: 320, height: 640 })
    await page.clock.setFixedTime(new Date(crewDay(9, 9)))
    await signIn(context)
    await livePunches(context, [punchRow({ id: 'tp-open', contact_id: 'c-job1', punch_in_at: crewDay(6, 55) })])
    await page.goto('/jobs')
    await expect(chip(page)).toBeVisible({ timeout: 20_000 })
    await nothingRunsOffTheSide(page, 'header with the running shift at 320')
    const boxes = await page.locator('.fh-app-header :is(a, button)').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent).map((e) => { const r = e.getBoundingClientRect(); return { name: e.getAttribute('aria-label') || '', left: r.left, right: r.right } }))
    const sorted = boxes.sort((a, b) => a.left - b.left)
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i].left, `${sorted[i].name} does not overlap ${sorted[i - 1].name}`).toBeGreaterThanOrEqual(sorted[i - 1].right - 0.5)
    }
  })
})
