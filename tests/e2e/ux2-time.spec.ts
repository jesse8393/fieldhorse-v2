// Wave 2, lane time, part 1: Timesheets, approvals and the job clock. Each
// test names the finding it pins and measures what the finding measured.
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'

// The mock company is on Central time. The clock is fixed at Tuesday,
// December 1, 2026, 9:00 am Central.
test.use({ timezoneId: 'America/Chicago' })
const NINE_AM = new Date('2026-12-01T15:00:00Z')
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }
const isPhone = (project: string) => project.startsWith('mobile')

type Punch = Record<string, unknown> & { id: string; punch_in_at: string; punch_out_at: string; minutes: number }

/** One pending shift as /api/org-timesheets-list answers it, at 28 dollars an hour. */
function punch(id: string, userId: string, name: string, inAt: string, outAt: string, extra: Record<string, unknown> = {}): Punch {
  const minutes = Math.max(0, Math.round((new Date(outAt).getTime() - new Date(inAt).getTime()) / 60_000))
  return {
    id, user_id: userId, user_name: name, user_email: `${name.split(' ')[0].toLowerCase()}@redclayexample.com`,
    contact_id: 'c-job1', contact_name: 'Plumbing Bellevue', punch_in_at: inAt, punch_out_at: outAt,
    minutes, hourly_rate: 28, cost: Number(((minutes / 60) * 28).toFixed(2)), break_minutes: 0, notes: null,
    flagged: false, flag_reason: null, invalid: minutes <= 0, is_self: false, ...extra,
  }
}

// The rescore's four shifts: 7:45, 7:50, 12:45 (flagged, a forgotten clock
// out) and 8:02. Together 36:22; the three that are not flagged, 23:37.
const LUIS = punch('tp-1', 'crew-luis', 'Luis Ortega', '2026-11-30T13:00:00Z', '2026-11-30T20:45:00Z')
const JO = punch('tp-2', 'crew-jo', 'Jo Pruitt', '2026-11-30T13:10:00Z', '2026-11-30T21:00:00Z')
const JO_LONG = punch('tp-3', 'crew-jo', 'Jo Pruitt', '2026-11-29T12:55:00Z', '2026-11-30T01:40:00Z', { flagged: true, flag_reason: 'Over 12 hours' })
const SAM = punch('tp-4', 'crew-sam', 'Sam Reyes', '2026-11-30T12:58:00Z', '2026-11-30T21:00:00Z')
const FOUR = [LUIS, JO, JO_LONG, SAM]

/** Answers the timesheets read with these shifts. */
async function serveTimesheets(context: BrowserContext, punches: Punch[], role = 'owner') {
  await context.route('**/api/org-timesheets-list', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, caller_role: role, org_id: 'org-1', punches, rates_visible: role !== 'manager', has_more: false, next_offset: null }),
  }))
}

const EMPTY = { fh_clients: [], fh_leads: [], fh_quotes: [], fh_contacts: [], fh_schedule: [], fh_invoices: [], fh_payments: [], fh_notes: [] }

async function openAt(context: BrowserContext, page: Page, path: string, viewport = PHONE) {
  await context.route('https://api.open-meteo.com/**', (route) => route.abort('internetdisconnected'))
  await page.setViewportSize(viewport)
  await page.clock.setFixedTime(NINE_AM)
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

const SUMMARY = '.fh-ts-summary'
const GROUP_SUM = '.fh-ts-group__sum'

// flows-ops-r3 and nav-copy-r3: Today said 4 shifts waiting with 23 h 37 min
// of crew time while the four shifts came to 36:22; Timesheets said 4
// punches waiting, 23:37 total, while Jo Pruitt's group under it read 20:35.
test.describe('flows-ops-r3, nav-copy-r3: Today and Timesheets count the same shifts the same way', () => {
  test('Today\'s row counts every shift and all their hours, in the words Timesheets uses', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: EMPTY })
    await serveTimesheets(context, FOUR)
    await openAt(context, page, '/', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const answers = page.getByRole('region', { name: 'Needs an answer' })
    const row = answers.getByRole('listitem').filter({ hasText: '4 shifts waiting for approval' })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await expect(row).toContainText('36:22 total · $1,018 · 1 flagged')
    await expect(row).not.toContainText('23')

    await row.getByRole('link', { name: /^Review/ }).click()
    await expect(page.locator(SUMMARY)).toHaveText('4 shifts waiting · 36:22 total · $1,018 · 1 flagged', { timeout: 30_000 })
  })

  test('Timesheets never says punch, and no group is bigger than the page total', async ({ context, page }, testInfo) => {
    await signIn(context)
    await serveTimesheets(context, FOUR)
    await openAt(context, page, '/timesheets', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await expect(page.locator(SUMMARY)).toBeVisible({ timeout: 30_000 })
    await expect(page.locator(GROUP_SUM, { hasText: '2 shifts' })).toHaveText('2 shifts · 20:35 total · $576 · 1 flagged')
    const words = await page.locator('main, .fh-build-page').first().evaluate((el) => {
      const labels = Array.from(el.querySelectorAll('[aria-label]')).map((n) => n.getAttribute('aria-label'))
      return `${(el as HTMLElement).innerText} ${labels.join(' ')}`
    })
    expect(words).not.toMatch(/\bpunch(es)?\b/i)
  })
})

/** How many lines each piece of text inside an element takes, keyed by the text. */
function linesOf(locator: Locator) {
  return locator.evaluate((root) => {
    const out: Record<string, number> = {}
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent || '').trim()
      if (!text) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const tops = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top)))
      out[text] = tops.size
    }
    return out
  })
}

/** The filled copper buttons a person sees on the page, outside the bottom dock. */
function filledButtons(page: Page) {
  return page.evaluate(() => {
    const primary = document.querySelector('.fhc-btn--primary')
    const gold = primary ? getComputedStyle(primary).backgroundColor : ''
    return Array.from(document.querySelectorAll('button, a')).filter((el) => {
      if (el.closest('.fhs-dock')) return false
      const box = el.getBoundingClientRect()
      if (box.width === 0 || box.height === 0 || box.bottom <= 0 || box.top >= innerHeight) return false
      const style = getComputedStyle(el)
      return el.classList.contains('fhc-btn--primary') || (!!gold && style.backgroundColor === gold)
    }).map((el) => (el.textContent || '').trim())
  })
}

// craft-phone-r2 and flows-ops-r4: the time card moved to the top of the job
// page with a filled copper Clock in (87 by 44, a 12 px label), so the first
// screen had two filled buttons with Invoice this; at 320 wide Clock in and
// Not clocked in each broke onto two lines.
test.describe('craft-phone-r2, flows-ops-r4: the job page keeps one filled action, and the clock fits at 320', () => {
  for (const mode of ['day', 'night'] as const) {
    test(`Invoice this is the one filled button and Clock in is a 44 px secondary at 390 in ${mode}`, async ({ context, page }, testInfo) => {
      test.skip(!isPhone(testInfo.project.name), 'the phone job page')
      await signIn(context, { mode })
      await page.setViewportSize(PHONE)
      await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const clockIn = page.getByRole('button', { name: 'Clock in' })
      await expect(clockIn).toBeVisible({ timeout: 30_000 })
      await expect(page.getByRole('button', { name: 'Invoice this' })).toBeVisible()
      expect(await filledButtons(page)).toEqual(['Invoice this'])
      const look = await clockIn.evaluate((el) => {
        const style = getComputedStyle(el)
        const box = el.getBoundingClientRect()
        return { height: box.height, size: style.fontSize, weight: style.fontWeight }
      })
      expect(look.height).toBeGreaterThanOrEqual(44)
      expect(look.height).toBeLessThanOrEqual(48)
      expect(look.size).toBe('14px')
      expect(look.weight).toBe('600')
      expect(await contrastOf(clockIn), 'Clock in reads on its ground').toBeGreaterThanOrEqual(4.5)
      expect(await contrastOf(clockIn, 'border'), 'Clock in has an edge').toBeGreaterThanOrEqual(3)
    })
  }

  for (const size of [{ width: 320, height: 568 }, { width: 320, height: 640 }]) {
    for (const running of [false, true]) {
      test(`nothing in the time card wraps or is cut short at ${size.width} by ${size.height}, ${running ? 'on the clock' : 'not clocked in'}`, async ({ context, page }, testInfo) => {
        test.skip(!isPhone(testInfo.project.name), 'the phone job page')
        await signIn(context)
        if (running) {
          // A shift open on this job since an hour and five minutes ago.
          await context.route('**/rest/v1/fh_time_punches*', (route) => route.request().method() === 'GET'
            ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{
              id: 'tp-open', user_id: 'qa-user-1', contact_id: 'c-job1', org_id: 'org-1', punch_in_at: new Date(Date.now() - 65 * 60_000).toISOString(),
              punch_out_at: null, break_minutes: 0, hourly_rate: null, notes: null, flagged: false, flag_reason: null, approved_at: null,
            }]) })
            : route.fallback())
        }
        await page.setViewportSize(size)
        await page.goto('/jobs/c-job1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
        const card = page.locator('.fhj-clock')
        const button = card.getByRole('button', { name: running ? 'Clock out' : 'Clock in' })
        await expect(button).toBeVisible({ timeout: 30_000 })
        const lines = await linesOf(card)
        if (!running) expect(lines['Not clocked in'], 'Not clocked in takes one line').toBe(1)
        expect(lines[running ? 'Clock out' : 'Clock in'], 'the button label takes one line').toBe(1)
        for (const [text, count] of Object.entries(lines)) expect(count, `${text} takes one line`).toBe(1)
        // Every word shows in full and clear of the button.
        const cut = await card.evaluate((root) => {
          const btn = root.querySelector('button')!.getBoundingClientRect()
          const out: string[] = []
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const text = (node.textContent || '').trim()
            const holder = node.parentElement
            if (!text || !holder || holder.closest('button')) continue
            const range = document.createRange()
            range.selectNodeContents(node)
            const box = range.getBoundingClientRect()
            if (holder.scrollWidth > holder.clientWidth + 1 || box.right > btn.left) out.push(text)
          }
          return out
        })
        expect(cut, 'words cut short or under the button').toEqual([])
        expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'nothing runs off the card').toBe(true)
      })
    }
  }
})

/**
 * Timesheets against a small stateful server: approve holds a flagged shift
 * back unless confirm_flagged is true, as org-punch-approve does, and
 * unapprove puts a shift back. Records every request body by endpoint.
 */
async function serveTimesheetsWithState(context: BrowserContext, punches: Punch[]) {
  const approved = new Set<string>()
  const posts: Record<string, Record<string, unknown>[]> = { approve: [], unapprove: [] }
  await context.route('**/api/org-timesheets-list', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', punches: punches.filter((p) => !approved.has(p.id)), rates_visible: true, has_more: false, next_offset: null }),
  }))
  await context.route('**/api/org-punch-approve', (route) => {
    const body = route.request().postDataJSON() as { punch_ids: string[]; confirm_flagged?: boolean }
    posts.approve.push(body)
    const asked = punches.filter((p) => body.punch_ids.includes(p.id) && !approved.has(p.id))
    const held = asked.filter((p) => p.flagged && body.confirm_flagged !== true).map((p) => p.id)
    const ids = asked.filter((p) => !held.includes(p.id)).map((p) => p.id)
    ids.forEach((id) => approved.add(id))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, approved_count: ids.length, approved_ids: ids, skipped_ids: [], self_skipped: [], flagged_skipped: held, unrated_skipped: [] }) })
  })
  await context.route('**/api/org-punch-unapprove', (route) => {
    const body = route.request().postDataJSON() as { punch_ids: string[] }
    posts.unapprove.push(body)
    const ids = body.punch_ids.filter((id) => approved.has(id))
    ids.forEach((id) => approved.delete(id))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, reopened_ids: ids, skipped_ids: body.punch_ids.filter((id) => !ids.includes(id)) }) })
  })
  return posts
}

const SHIFT_ROW = '.fh-build-table__row.is-timesheet'

/** Two deliberate taps on the same control, further apart than a double tap. */
async function tapTwice(page: Page, control: Locator, between: () => Promise<void> = async () => {}) {
  await control.click()
  await between()
  await page.waitForTimeout(650)
  await control.click()
}

// flows-ops-r2: one tap on Approve approved even the shift flagged Over 12
// hours (12:45, $357); Approve all said 1 approved and nothing about the
// flagged shift it skipped; the toast had only Close, the shift left the
// screen, and nothing showed what was approved or took it back.
test.describe('flows-ops-r2: approving is deliberate, says what it left, and can be taken back', () => {
  test('Approve on a flagged shift takes a second tap that names the hours, and only then is sent', async ({ context, page }, testInfo) => {
    await signIn(context)
    const posts = await serveTimesheetsWithState(context, FOUR)
    await openAt(context, page, '/timesheets', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const row = page.locator(SHIFT_ROW, { hasText: '6:55 am' })
    const approve = row.locator('.fh-ts-approve')
    await expect(approve).toBeEnabled({ timeout: 30_000 })
    await tapTwice(page, approve, async () => {
      await expect(approve).toHaveText('Tap again to approve 12:45')
      await expect(approve).toHaveAccessibleName('Tap again to approve 12:45')
      expect(posts.approve, 'the first tap sends nothing').toHaveLength(0)
    })
    await expect.poll(() => posts.approve.length).toBe(1)
    expect(posts.approve[0]).toMatchObject({ punch_ids: ['tp-3'], confirm_flagged: true })
    await expect(page.locator(SHIFT_ROW, { hasText: '6:55 am' })).toHaveCount(0)
  })

  test('a shift with nothing held is still approved with one tap, and never says it saw a flag', async ({ context, page }) => {
    await signIn(context)
    const posts = await serveTimesheetsWithState(context, FOUR)
    await openAt(context, page, '/timesheets', DESKTOP)
    const row = page.locator(SHIFT_ROW, { hasText: '7:00 am' })
    await row.getByRole('button', { name: 'Approve shift' }).click({ timeout: 30_000 })
    await expect.poll(() => posts.approve.length).toBe(1)
    expect(posts.approve[0].punch_ids).toEqual(['tp-1'])
    expect(posts.approve[0]).not.toHaveProperty('confirm_flagged')
  })

  test('Approve all takes a second tap with the count and the hours, and says what it left and why', async ({ context, page }, testInfo) => {
    await signIn(context)
    const posts = await serveTimesheetsWithState(context, FOUR)
    await openAt(context, page, '/timesheets', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const jo = page.locator('.fh-ts-group', { hasText: 'Jo Pruitt' })
    const all = jo.locator('.fh-ts-group__all')
    await expect(all).toBeEnabled({ timeout: 30_000 })
    await tapTwice(page, all, async () => {
      await expect(all).toHaveText('Tap again to approve 1 shift, 7:50')
      expect(posts.approve).toHaveLength(0)
    })
    await expect.poll(() => posts.approve.length).toBe(1)
    expect(posts.approve[0].punch_ids).toEqual(['tp-2'])
    expect(posts.approve[0]).not.toHaveProperty('confirm_flagged')
    const toast = page.locator('[data-sonner-toast]', { hasText: '1 shift approved' })
    await expect(toast).toContainText('1 left for you to check: over 12 hours.')
    await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible()
  })

  // A finger stays where it tapped. The armed Approve all used to jump to
  // a line of its own under the header, so the second tap in the same place
  // hit the header, disarmed it and approved nothing (review of flows-ops-r2).
  test('the armed Approve all stays under the finger, so a second tap in the same place approves', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context)
    const posts = await serveTimesheetsWithState(context, FOUR)
    const sizes = phone ? [PHONE, { width: 320, height: 640 }] : [{ width: 820, height: 1180 }, DESKTOP]
    await openAt(context, page, '/timesheets', sizes[0])
    for (const size of sizes) {
      posts.approve.length = 0
      await page.setViewportSize(size)
      const all = page.locator('.fh-ts-group', { hasText: 'Luis Ortega' }).locator('.fh-ts-group__all')
      await expect(all).toBeEnabled({ timeout: 30_000 })
      // In the middle of the screen, clear of the sticky top bar, and still.
      await all.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      let rest = (await all.boundingBox())!
      await expect.poll(async () => {
        const now = (await all.boundingBox())!
        const still = now.y === rest.y && now.x === rest.x
        rest = now
        return still
      }).toBe(true)
      const x = rest.x + rest.width / 2
      const y = rest.y + rest.height / 2
      const tapAt = () => (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
      await tapAt()
      await expect(all).toHaveText('Tap again to approve 1 shift, 7:45')
      const armed = (await all.boundingBox())!
      expect(Math.abs(armed.x + armed.width - (rest.x + rest.width)), `at ${size.width} the right edge stays put`).toBeLessThanOrEqual(1)
      expect(armed.y, `at ${size.width} it stays on the header line`).toBeLessThanOrEqual(rest.y + 1)
      expect(armed.y + armed.height).toBeGreaterThanOrEqual(rest.y + rest.height - 1)
      expect(armed.width, `at ${size.width} it is a button, not a bar`).toBeLessThanOrEqual(260)
      const label = await all.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
      expect(label, 'its words are at least 14 px').toBeGreaterThanOrEqual(14)
      expect(posts.approve, 'the first tap sends nothing').toHaveLength(0)
      await page.waitForTimeout(650)
      await tapAt()
      await expect.poll(() => posts.approve.length, { message: `at ${size.width} the second tap in place approves` }).toBe(1)
      expect(posts.approve[0].punch_ids).toEqual(['tp-1'])
      await expect(page.locator(SHIFT_ROW, { hasText: '7:00 am' })).toHaveCount(0)
      // Put Luis's shift back for the next size.
      await page.locator('details.fh-ts-approved summary').click()
      await page.locator('details.fh-ts-approved').getByRole('button', { name: 'Undo approval' }).click()
      await expect(page.locator(SHIFT_ROW, { hasText: '7:00 am' })).toBeVisible()
    }
  })

  test('a shift over 12 hours that no one flagged is held the same way, and says why on its row', async ({ context, page }, testInfo) => {
    await signIn(context)
    // Jo's Sunday ran 6:55 am to 7:40 pm and no one flagged it yet.
    const long = { ...JO_LONG, flagged: false, flag_reason: null }
    const posts = await serveTimesheetsWithState(context, [JO, long])
    await openAt(context, page, '/timesheets', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const row = page.locator(SHIFT_ROW, { hasText: '6:55 am' })
    await expect(row).toContainText('Over 12 hours. Check the clock out before you approve it.', { timeout: 30_000 })
    const all = page.locator('.fh-ts-group', { hasText: 'Jo Pruitt' }).locator('.fh-ts-group__all')
    await tapTwice(page, all, async () => { await expect(all).toHaveText('Tap again to approve 1 shift, 7:50') })
    await expect.poll(() => posts.approve.length).toBe(1)
    expect(posts.approve[0].punch_ids).toEqual(['tp-2'])
    await expect(page.locator('[data-sonner-toast]', { hasText: '1 shift approved' })).toContainText('1 left for you to check: over 12 hours.')
    // Its own Approve takes the second tap, and sends no flag it never had.
    const approve = row.locator('.fh-ts-approve')
    await tapTwice(page, approve, async () => { await expect(approve).toHaveText('Tap again to approve 12:45') })
    await expect.poll(() => posts.approve.length).toBe(2)
    expect(posts.approve[1].punch_ids).toEqual(['tp-3'])
    expect(posts.approve[1]).not.toHaveProperty('confirm_flagged')
  })

  // Review of flows-ops-r2: the reason typed with a flag went into the
  // toast in lower case, names and all ("clocked in at kessler, check with
  // jo"), and its commas ran into the list of reasons. The row says the
  // reason; the toast says flagged.
  test('a shift flagged with a typed reason is left as flagged, without the typed words lower cased', async ({ context, page }, testInfo) => {
    await signIn(context)
    const typed = punch('tp-5', 'crew-jo', 'Jo Pruitt', '2026-11-28T13:00:00Z', '2026-11-28T21:00:00Z', { flagged: true, flag_reason: 'Clocked in at Kessler, check with Jo.' })
    const posts = await serveTimesheetsWithState(context, [JO, typed])
    await openAt(context, page, '/timesheets', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await expect(page.locator(SHIFT_ROW, { hasText: 'Clocked in at Kessler, check with Jo.' })).toBeVisible({ timeout: 30_000 })
    await tapTwice(page, page.locator('.fh-ts-group', { hasText: 'Jo Pruitt' }).locator('.fh-ts-group__all'))
    await expect.poll(() => posts.approve.length).toBe(1)
    const toast = page.locator('[data-sonner-toast]', { hasText: '1 shift approved' })
    await expect(toast).toContainText('1 left for you to check: flagged.')
    await expect(toast).not.toContainText(/kessler/i)
  })

  test('what was approved stays in a folded list at the bottom, and Undo puts it back', async ({ context, page }, testInfo) => {
    await signIn(context)
    const posts = await serveTimesheetsWithState(context, FOUR)
    await openAt(context, page, '/timesheets', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    // Found by its class, which the row's Approve had before this change
    // too, so on the old screen the approve happens and the test fails on
    // the missing list and Undo, not on a renamed label.
    await page.locator(SHIFT_ROW, { hasText: '7:00 am' }).locator('.fh-ts-approve').click({ timeout: 30_000 })
    await expect(page.locator(SHIFT_ROW, { hasText: '7:00 am' })).toHaveCount(0)

    const done = page.locator('details.fh-ts-approved')
    await expect(done).toBeVisible()
    await expect(done).not.toHaveAttribute('open', '')
    const summary = done.locator('summary')
    await expect(summary).toHaveText('Approved today · 1 shift · 7:45')
    const box = (await summary.boundingBox())!
    expect(box.height, 'the fold is 44 px to the finger').toBeGreaterThanOrEqual(44)
    // It sits under every waiting shift.
    const lastGroup = (await page.locator('.fh-ts-group').last().boundingBox())!
    expect(box.y).toBeGreaterThan(lastGroup.y + lastGroup.height - 1)
    await summary.click()
    const approvedRow = done.getByRole('listitem').filter({ hasText: 'Luis Ortega' })
    await expect(approvedRow).toContainText('7:00 am to 2:45 pm')
    await expect(approvedRow).toContainText('7:45')
    await approvedRow.getByRole('button', { name: 'Undo approval' }).click()
    await expect.poll(() => posts.unapprove.length).toBe(1)
    expect(posts.unapprove[0].punch_ids).toEqual(['tp-1'])
    await expect(page.locator(SHIFT_ROW, { hasText: '7:00 am' })).toBeVisible()
    await expect(done).toHaveCount(0)
  })
})

const TEAM = [
  { id: 'm1', user_id: 'qa-user-1', role: 'owner', name: 'Dana Whitfield', email: 'dana@redclayexample.com', is_self: true, default_hourly_rate: null },
  { id: 'm2', user_id: 'crew-luis', role: 'foreman', name: 'Luis Ortega', email: 'luis@redclayexample.com', is_self: false, default_hourly_rate: 28 },
  { id: 'm3', user_id: 'crew-jo', role: 'crew', name: 'Jo Pruitt', email: 'jo@redclayexample.com', is_self: false, default_hourly_rate: 28 },
].map((m) => ({ joined_at: '2026-01-01T00:00:00Z', invited_by: null, company_name: null, ...m }))

// flows-ops-m2, what was left: Edit times works, but no one could add a
// shift someone forgot to clock, and a crew member had no way to ask for a
// fix ("Your manager reviews and approves them").
test.describe('flows-ops-m2: a missed shift can be added, and crew can ask for a fix', () => {
  test('an approver adds a missed shift on its own screen and it waits for approval', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    await signIn(context, { tables: { fh_contacts: [] } })
    const list: Punch[] = [LUIS]
    await context.route('**/api/org-timesheets-list', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', punches: list, rates_visible: true, has_more: false, next_offset: null }),
    }))
    await context.route('**/api/org-members-list', (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', members: TEAM, invites: [] }),
    }))
    const adds: Record<string, unknown>[] = []
    await context.route('**/api/org-punch-add', (route) => {
      const body = route.request().postDataJSON() as Record<string, string | number>
      adds.push(body)
      const added = punch('tp-new', String(body.user_id), 'Jo Pruitt', String(body.punch_in_at), String(body.punch_out_at), { notes: 'Added by Dana Whitfield on Dec 1, 2026. Note: Forgot to clock in.' })
      list.push(added)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, punch: added }) })
    })
    await openAt(context, page, '/timesheets', phone ? PHONE : DESKTOP)
    const addLink = page.getByRole('link', { name: 'Add a missed shift' })
    await expect(addLink).toBeVisible({ timeout: 30_000 })
    const box = (await addLink.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    if (phone) expect(box.y + box.height, 'on the first screen').toBeLessThanOrEqual(PHONE.height)
    await addLink.click()

    // A full screen with Back, not a pop up.
    await expect(page).toHaveURL(/\/timesheets\/new$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Add a missed shift' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
    await expect(page.locator('[role="dialog"], [aria-modal="true"]')).toHaveCount(0)

    await page.getByLabel('Who worked').selectOption({ label: 'Jo Pruitt' })
    await page.getByLabel('Clock in').fill('2026-11-30T07:00')
    await page.getByLabel('Clock out').fill('2026-11-30T15:30')
    await page.getByLabel('Break, in minutes').fill('30')
    await expect(page.getByLabel('The shift')).toContainText('Mon, Nov 30, 7:00 am to 3:30 pm')
    await expect(page.getByLabel('The shift')).toContainText('8:00 · $224')
    await page.getByLabel('Note', { exact: true }).fill('Forgot to clock in')
    await page.getByRole('button', { name: 'Add shift' }).click()

    await expect(page).toHaveURL(/\/timesheets$/)
    expect(adds).toHaveLength(1)
    expect(adds[0]).toMatchObject({
      user_id: 'crew-jo', contact_id: null, punch_in_at: '2026-11-30T13:00:00.000Z', punch_out_at: '2026-11-30T21:30:00.000Z',
      break_minutes: 30, note: 'Forgot to clock in', tz: 'America/Chicago',
    })
    const row = page.locator(SHIFT_ROW, { hasText: 'Added by Dana Whitfield' })
    await expect(row).toContainText('7:00 am to 3:30 pm')
  })

  test('a crew member asks for a fix on their own shift, and the approver sees it held', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    // Jo's Sunday shift ran to 7:40 pm: a forgotten clock out.
    const own = {
      id: 'tp-own', org_id: 'org-1', user_id: 'qa-user-1', contact_id: 'c-job1', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-30T01:40:00Z',
      break_minutes: 0, hourly_rate: 28, notes: null, flagged: false, flag_reason: null, approved_at: null, approved_by: null,
      created_at: '2026-11-29T12:55:00Z', updated_at: '2026-11-30T01:40:00Z',
    }
    const approvedOne = { ...own, id: 'tp-done', punch_in_at: '2026-11-27T13:00:00Z', punch_out_at: '2026-11-27T21:00:00Z', approved_at: '2026-11-28T15:00:00Z', approved_by: 'owner-1' }
    await signIn(context, { role: 'crew', tables: { fh_time_punches: [own, approvedOne] } })
    const patches: Record<string, unknown>[] = []
    await context.route((url) => url.pathname === '/rest/v1/fh_time_punches', (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push({ query: new URL(route.request().url()).search, ...body })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ ...own, ...body }]) })
    })
    await openAt(context, page, '/crew', phone ? PHONE : DESKTOP)
    const shifts = page.getByRole('region', { name: 'Recent shifts' })
    const sunday = shifts.getByRole('listitem').filter({ hasText: '6:55 am' })
    await expect(sunday).toBeVisible({ timeout: 30_000 })
    // An approved shift is settled: nothing to ask there.
    await expect(shifts.getByRole('listitem').filter({ hasText: '7:00 am' }).getByRole('button', { name: 'Ask for a fix' })).toHaveCount(0)
    const ask = sunday.getByRole('button', { name: 'Ask for a fix' })
    const askBox = (await ask.boundingBox())!
    expect(askBox.height).toBeGreaterThanOrEqual(44)
    await ask.click()
    // An editor inside the row, not a pop up.
    await expect(page.locator('[role="dialog"], [aria-modal="true"]')).toHaveCount(0)
    const what = sunday.getByLabel('What should it be?')
    await expect(what).toBeFocused()
    await what.fill('I left at 3:30, not 7:40')
    await sunday.getByRole('button', { name: 'Send' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(String(patches[0].query)).toContain('id=eq.tp-own')
    expect(patches[0].notes).toBe('Asked for a correction on Dec 1, 2026: I left at 3:30, not 7:40.')
    await expect(sunday).toContainText('Asked for a correction')
  })

  // Review of flows-ops-m2: on a phone the summary line sat about 4 px
  // under Add a missed shift, where the rebuilt screens leave 12 to 16.
  test('the summary line has room under the window switch and Add a missed shift', async ({ context, page }, testInfo) => {
    await signIn(context)
    await serveTimesheets(context, FOUR)
    await openAt(context, page, '/timesheets', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const summary = page.locator(SUMMARY)
    await expect(summary).toContainText('4 shifts waiting', { timeout: 30_000 })
    const controls = (await page.locator('.fh-ts-window-row').boundingBox())!
    const line = (await summary.boundingBox())!
    expect(line.y - (controls.y + controls.height)).toBeGreaterThanOrEqual(12)
  })

  // Review of flows-ops-m2: the ask wrote back the whole notes column from
  // the copy the phone loaded, so a line Edit times wrote after that ("Times
  // changed by ... Was ...") was written over and lost. The ask now goes on
  // the end of the notes as they are on the server, and is written only over
  // the row it read: a change after that leaves it matching nothing.
  test('an ask for a fix keeps the line Edit times wrote after the crew home loaded', async ({ context, page }, testInfo) => {
    const phone = isPhone(testInfo.project.name)
    const own = {
      id: 'tp-own', org_id: 'org-1', user_id: 'qa-user-1', contact_id: 'c-job1', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-30T01:40:00Z',
      break_minutes: 0, hourly_rate: 28, notes: null, flagged: false, flag_reason: null, approved_at: null, approved_by: null,
      created_at: '2026-11-29T12:55:00Z', updated_at: '2026-11-30T01:40:00Z',
    }
    // While Jo's phone shows the shift, the owner corrects it with Edit times.
    const trail = 'Times changed by Dana Whitfield on Dec 1, 2026. Was 6:55 am to 7:40 pm.'
    const edited = { ...own, notes: trail, updated_at: '2026-12-01T14:30:00.000Z' }
    let ownerEdited = false
    await signIn(context, { role: 'crew', tables: { fh_time_punches: [own] } })
    const patches: Record<string, unknown>[] = []
    await context.route((url) => url.pathname === '/rest/v1/fh_time_punches', (route) => {
      const request = route.request()
      const query = decodeURIComponent(new URL(request.url()).search)
      if (request.method() === 'GET' && ownerEdited && query.includes('id=eq.tp-own')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([edited]) })
      }
      if (request.method() !== 'PATCH') return route.fallback()
      const body = request.postDataJSON() as Record<string, unknown>
      patches.push({ query, ...body })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ ...edited, ...body }]) })
    })
    await openAt(context, page, '/crew', phone ? PHONE : DESKTOP)
    const sunday = page.getByRole('region', { name: 'Recent shifts' }).getByRole('listitem').filter({ hasText: '6:55 am' })
    const ask = sunday.getByRole('button', { name: 'Ask for a fix' })
    await expect(ask).toBeVisible({ timeout: 30_000 })
    ownerEdited = true
    await ask.click()
    await sunday.getByLabel('What should it be?').fill('I left at 3:30, not 7:40')
    await sunday.getByRole('button', { name: 'Send' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0].notes).toBe(`${trail}\nAsked for a correction on Dec 1, 2026: I left at 3:30, not 7:40.`)
    expect(String(patches[0].query)).toContain('id=eq.tp-own')
    expect(String(patches[0].query)).toContain('updated_at=eq.2026-12-01T14:30:00.000Z')
  })

  test('on Timesheets a shift with a correction asked says so, and is left out of Approve all', async ({ context, page }, testInfo) => {
    await signIn(context)
    const asked = { ...JO_LONG, flagged: false, flag_reason: null, notes: 'Asked for a correction on Dec 1, 2026: I left at 3:30, not 7:40.' }
    const posts = await serveTimesheetsWithState(context, [JO, asked])
    await openAt(context, page, '/timesheets', isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const row = page.locator(SHIFT_ROW, { hasText: '6:55 am' })
    await expect(row).toContainText('Asked for a correction on Dec 1, 2026: I left at 3:30, not 7:40.', { timeout: 30_000 })
    const all = page.locator('.fh-ts-group', { hasText: 'Jo Pruitt' }).locator('.fh-ts-group__all')
    await tapTwice(page, all)
    await expect.poll(() => posts.approve.length).toBe(1)
    expect(posts.approve[0].punch_ids).toEqual(['tp-2'])
    await expect(page.locator('[data-sonner-toast]', { hasText: '1 shift approved' })).toContainText('1 left for you to check: asked for a correction.')
  })
})

/**
 * No signal: the browser reports offline and every request to the mock and
 * /api dies, as the finding cut it. Returns a function that brings it back.
 */
async function cutSignal(context: BrowserContext) {
  const dead = { on: true }
  await context.route((url) => url.hostname.endsWith('supabase.co') || url.pathname.startsWith('/api/'), (route) => {
    if (dead.on) return route.abort('internetdisconnected')
    return route.fallback()
  })
  await context.setOffline(true)
  return async () => {
    dead.on = false
    await context.setOffline(false)
  }
}

// states-4, what was left: the same task tick that queued on a job's page
// said "Couldn't complete. No signal right now." on /tasks, and Follow up
// done on a lead said "Could not save the lead", while notes on the same
// screen were kept on the phone.
test.describe('states-4: the tasks tick and Follow up done are kept on the phone with no signal', () => {
  const TASK = {
    id: '6b1f0d3e-2c4a-4e8b-9a71-3d5c2e1f0a91', user_id: 'qa-user-1', org_id: 'org-1', job_id: 'c-job1', text: 'Order rebar for the footings',
    assigned_to: null, due_at: null, done: false, completed_at: null, created_at: '2026-11-30T15:00:00Z',
  }

  test('a task ticked on /tasks with no signal is saved offline, then sent when the signal is back', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: { fh_job_todos: [TASK] } })
    const patches: Record<string, unknown>[] = []
    await context.route(/\/rest\/v1\/fh_job_todos(\?|$)/, (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push({ query: new URL(route.request().url()).search, ...body })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ ...TASK, ...body }]) })
    })
    await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await page.goto('/tasks', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const tick = page.getByRole('checkbox', { name: 'Complete Order rebar for the footings' })
    await expect(tick).toBeVisible({ timeout: 30_000 })
    const restore = await cutSignal(context)
    await tick.click()
    await expect(page.getByText('Task saved offline', { exact: true })).toBeVisible({ timeout: 5_000 })
    await expect(page.getByText(/Couldn't complete/)).toHaveCount(0)
    await expect(tick).toHaveCount(0)
    expect(patches).toHaveLength(0)
    await restore()
    await expect.poll(() => patches.length, { timeout: 20_000 }).toBe(1)
    expect(String(patches[0].query)).toContain(`id=eq.${TASK.id}`)
    expect(patches[0]).toMatchObject({ done: true })
  })

  test('Follow up done with no signal is kept on the phone, says so, and is sent when the signal is back', async ({ context, page }, testInfo) => {
    const client = { id: 'cl-dana', user_id: 'qa-user-1', name: 'Dana Whitfield', phone: '6155550142', email: null, address: '88 Mill Creek Rd, Smyrna', company_name: null, created_at: '2026-11-20T15:00:00Z' }
    const lead = {
      id: 'l-dana', user_id: 'qa-user-1', org_id: 'org-1', client_id: client.id, status: 'open', title: 'Driveway replacement', job_type: null,
      source: null, referred_by: null, notes: null, last_contact: null, quote_id: null, follow_up_on: '2026-11-30', origin_contact_id: null,
      created_at: '2026-11-20T15:00:00Z', updated_at: '2026-11-20T15:00:00Z', fh_clients: client,
    }
    await signIn(context, { tables: { fh_clients: [client], fh_leads: [lead] } })
    const patches: Record<string, unknown>[] = []
    await context.route(/\/rest\/v1\/fh_leads(\?|$)/, (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push({ query: new URL(route.request().url()).search, ...body })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ ...lead, ...body }]) })
    })
    await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await page.goto('/leads/l-dana', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const done = page.getByRole('button', { name: 'Follow up done' })
    await expect(done).toBeVisible({ timeout: 30_000 })
    const restore = await cutSignal(context)
    const tapped = Date.now()
    await done.click()
    await expect(page.getByText('Saved on this phone. It will send when the signal is back.')).toBeVisible({ timeout: 5_000 })
    expect(Date.now() - tapped, 'said at once, not after a wait').toBeLessThan(3_000)
    await expect(page.getByText('Could not save the lead')).toHaveCount(0)
    await expect(page.getByText('No follow up set.')).toBeVisible()
    expect(patches).toHaveLength(0)
    await restore()
    await expect.poll(() => patches.length, { timeout: 20_000 }).toBe(1)
    expect(String(patches[0].query)).toContain('id=eq.l-dana')
    expect(patches[0]).toMatchObject({ follow_up_on: null })
    expect(typeof patches[0].last_contact).toBe('string')
  })
})

// ---- Part 2: Today ----------------------------------------------------------

// Tuesday 1 December 2026 in Central time: an hour and minute of that day,
// or of a day after it.
const central = (hour: number, minute = 0, dayOffset = 0) => new Date(Date.UTC(2026, 11, 1 + dayOffset, hour + 6, minute))
const TODAY_CLIENTS = [
  { id: 'cl-avery', name: 'Marisol Avery', phone: '918-555-0117', email: 'marisol.avery@example.com', address: '1408 Willow Bend Dr, Broken Arrow, OK' },
  { id: 'cl-kessler', name: 'Kessler Farm Supply', phone: '918-555-0163', email: 'orders@kesslerfarm.example.com', address: '9800 E 71st St, Tulsa, OK' },
  { id: 'cl-oak', name: 'Oak Hollow Community Church', phone: '918-555-0124', email: 'facilities@oakhollow.example.org', address: '3300 S Memorial Dr, Tulsa, OK' },
].map((c) => ({ ...c, user_id: 'qa-user-1', company_name: null, created_at: central(9, 0, -90).toISOString() }))
const todayJob = (id: string, clientId: string, jobTitle: string, amount: number) => {
  const client = TODAY_CLIENTS.find((c) => c.id === clientId)!
  return {
    id, user_id: 'qa-user-1', client_id: clientId, stage: 'job', name: client.name, phone: client.phone, email: client.email, address: client.address,
    job_title: jobTitle, amount, notes: null, scope_text: null, milestones: [], proposal_status: 'approved', follow_up_on: null, completed_at: null,
    invoice_no: null, client_name: client.name, fh_clients: client, created_at: central(9, 0, -20).toISOString(), updated_at: central(9, 0, -1).toISOString(),
  }
}
const TODAY_JOBS = [
  todayJob('c-avery', 'cl-avery', 'Driveway tear out and repour', 18450),
  todayJob('c-kessler', 'cl-kessler', 'Shop slab, 40 by 60 with thickened edges', 31800),
  todayJob('c-oak', 'cl-oak', 'Parking lot patch and curb repair', 46200),
]
const visitFor = (id: string, jobId: string, title: string, start: Date, end: Date) => {
  const job = TODAY_JOBS.find((j) => j.id === jobId)!
  return {
    id, user_id: 'qa-user-1', contact_id: jobId, lead_id: null, quote_id: null, title, description: null,
    start_at: start.toISOString(), end_at: end.toISOString(), created_at: central(9, 0, -5).toISOString(),
    assigned_to: null, assigned_user_ids: ['qa-user-1'], recurring: null, weather_locked: null,
    fh_contacts: { name: job.name, stage: job.stage, address: job.address, job_title: job.job_title },
  }
}
const TODAY_SCHEDULE = [
  visitFor('s-1', 'c-avery', 'Pour driveway, crew A', central(7), central(11, 30)),
  visitFor('s-3', 'c-kessler', 'Set forms and rebar, shop slab', central(12, 30), central(16)),
  visitFor('s-4', 'c-oak', 'Walk the lot with the facilities team', central(16, 30), central(17, 15)),
  visitFor('s-5', 'c-kessler', 'Pour shop slab', central(6, 30, 1), central(13, 0, 1)),
  visitFor('s-6', 'c-avery', 'Saw cut joints', central(14, 0, 1), central(15, 30, 1)),
]
// Oak Hollow's first bill, four days past due.
const OAK_INVOICE = {
  id: 'inv-oak-1', user_id: 'qa-user-1', client_id: 'cl-oak', contact_id: 'c-oak', title: 'Mobilization and materials', amount: 13860, status: 'sent',
  sequence_number: 1049, issued_at: central(9, 0, -19).toISOString(), due_at: '2026-11-27', created_at: central(9, 0, -19).toISOString(),
  updated_at: central(9, 0, -1).toISOString(), description: null, notes: null, last_reminded_at: null, fh_clients: TODAY_CLIENTS[2],
}
const TODAY_TABLES = {
  fh_clients: TODAY_CLIENTS, fh_contacts: TODAY_JOBS, fh_schedule: TODAY_SCHEDULE, fh_leads: [], fh_quotes: [],
  fh_invoices: [OAK_INVOICE], fh_payments: [], fh_change_orders: [], fh_notes: [], fh_time_punches: [], fh_job_todos: [],
}
const AVERY = '1408 Willow Bend Dr, Broken Arrow, OK'

/** Opens a screen with the clock fixed at `at`, the forecast away. */
async function openTodayAt(context: BrowserContext, page: Page, path: string, at: Date, viewport = PHONE) {
  await context.route('https://api.open-meteo.com/**', (route) => route.abort('internetdisconnected'))
  await page.setViewportSize(viewport)
  await page.clock.setFixedTime(at)
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

/**
 * How many lines an element's text takes: its text boxes, grouped by where
 * they sit, so "7:00" and a smaller "am" on one line count once.
 */
function linesIn(locator: Locator) {
  return locator.evaluate((el) => {
    const boxes: DOMRect[] = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange()
      range.selectNodeContents(node)
      boxes.push(...Array.from(range.getClientRects()).filter((r) => r.width > 0))
    }
    boxes.sort((a, b) => a.top - b.top)
    let lines = 0
    let bottom = -Infinity
    for (const box of boxes) {
      if (box.top >= bottom - 2) lines += 1
      bottom = Math.max(box.top >= bottom - 2 ? box.bottom : bottom, box.bottom)
    }
    return lines
  })
}

// craft-phone-x2: a visit row on crew home and Today squeezed the address
// into a narrow column beside Navigate, three lines at 390 and six at 320
// (1408 / Willow / Bend Dr, / Broken / Arrow, / OK), and the time split
// into 7:00 over a separate am.
test.describe('craft-phone-x2: a visit row gives its address the width and keeps its time whole', () => {
  for (const [role, path, region] of [['owner', '/', 'Your day'], ['crew', '/crew', "Today's schedule"]] as const) {
    for (const size of [{ width: 320, height: 568 }, PHONE]) {
      test(`on ${path} at ${size.width} the first address takes at most two lines and the time one`, async ({ context, page }, testInfo) => {
        test.skip(!isPhone(testInfo.project.name), 'the phone rows')
        await signIn(context, { role, tables: TODAY_TABLES })
        await openTodayAt(context, page, path, central(6, 30), size)
        const day = page.getByRole('region', { name: region })
        const navigate = day.getByRole('link', { name: `Navigate to ${AVERY}` })
        await expect(navigate).toBeVisible({ timeout: 30_000 })
        const row = day.locator('.fht-visit').filter({ has: page.getByRole('link', { name: `Navigate to ${AVERY}` }) })
        const address = row.locator('.fht-visit__address')
        await expect(address).toHaveText(AVERY)
        const at = `${path} at ${size.width}`
        expect(await linesIn(address), `the address at ${at}`).toBeLessThanOrEqual(2)
        expect(await linesIn(row.locator('.fht-visit__time')), `7:00 am at ${at}`).toBe(1)
        await expect(row.locator('.fht-visit__time')).toHaveText(/^7:00\s?am$/)
        const box = (await navigate.boundingBox())!
        expect(box.height, `Navigate is a 44 px target at ${at}`).toBeGreaterThanOrEqual(44)
        expect(box.width, `Navigate is a 44 px target at ${at}`).toBeGreaterThanOrEqual(44)
        await nothingRunsOffTheSide(page, at)
      })
    }
  }
})

test.describe('craft-phone-x2: at 320 nothing else on Today is squeezed to a word a line', () => {
  test('the overdue invoice title is not crushed beside Remind, and Open job keeps one line', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the phone rows')
    await signIn(context, { tables: TODAY_TABLES })
    await openTodayAt(context, page, '/', central(6, 30), { width: 320, height: 568 })
    const answers = page.getByRole('region', { name: 'Needs an answer' })
    const title = answers.locator('.fhc-row__title', { hasText: 'Oak Hollow Community Church invoice is 4 days overdue' })
    await expect(title).toBeVisible({ timeout: 30_000 })
    // Five lines in 119 px beside Remind before.
    expect(await linesIn(title)).toBeLessThanOrEqual(3)
    const remind = answers.getByRole('link', { name: /^Remind,/ })
    expect((await remind.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const open = page.locator('.fht-next').getByRole('link', { name: 'Open job' })
    expect(await linesIn(open), 'Open job, not Open over job').toBe(1)
    await nothingRunsOffTheSide(page, 'Today at 320')
  })
})

// nav-copy-r4 (and the card half of flows-ops-7): while the 12:30 to 4:00
// visit was under way, the headline said "On site since 12:30 pm." and the
// card under it said "Next visit, 12:30 pm".
test.describe('nav-copy-r4: the visit under way is Now, not Next visit', () => {
  test('the card says Now with the visit\'s hours while it is on, and Next visit before it starts', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: TODAY_TABLES })
    await openTodayAt(context, page, '/', central(14), isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await expect(page.locator('#fht-title')).toHaveText(/On site since 12:30 pm\./, { timeout: 30_000 })
    const card = page.getByRole('region', { name: 'Visit now' })
    await expect(card).toContainText('Now, 12:30 pm to 4:00 pm')
    await expect(card).toContainText('Kessler Farm Supply')
    await expect(page.getByText(/Next visit, 12:30/)).toHaveCount(0)

    await page.clock.setFixedTime(central(11, 50))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('region', { name: 'Next visit' })).toContainText('Next visit, 12:30 pm', { timeout: 30_000 })
  })
})

/** The rescore's forecast: read at 6:30 am, a cool morning warming to the mid 50s by 1 pm. */
function morningForecast() {
  const hours = Array.from({ length: 7 * 24 }, (_, i) => i)
  const slot = (i: number) => `2026-12-${String(1 + Math.floor(i / 24)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00`
  return {
    timezone: 'America/Chicago',
    current: { time: '2026-12-01T06:30', temperature_2m: 44, relative_humidity_2m: 58, precipitation: 0, wind_speed_10m: 5, weather_code: 1, is_day: 1 },
    hourly: {
      time: hours.map(slot),
      temperature_2m: hours.map((i) => 42 + Math.round(12 * Math.sin(Math.PI * Math.max(0, (i % 24) - 6) / 14))),
      precipitation_probability: hours.map(() => 5), precipitation: hours.map(() => 0), wind_speed_10m: hours.map(() => 6),
      relative_humidity_2m: hours.map(() => 55), weather_code: hours.map(() => 1),
    },
    daily: { time: Array.from({ length: 7 }, (_, d) => `2026-12-${String(1 + d).padStart(2, '0')}`), temperature_2m_max: [56, 58, 57, 54, 59, 60, 58] },
  }
}

// flows-ops-7, what was left: at 1 pm and 5 pm the weather line under the
// headline still read "Tight window until 10 am", from the forecast read at
// 6:30 am; and once the last visit was over the headline said "Two things
// before tomorrow." while four shifts waited for approval.
test.describe('flows-ops-7: Today follows the clock to the end of the day', () => {
  test('the weather line is read for the hour on the clock, not the hour the forecast was fetched', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: TODAY_TABLES })
    await context.route('https://api.open-meteo.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(morningForecast()) }))
    await page.setViewportSize(isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await page.clock.setFixedTime(central(13))
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const line = page.locator('.fht-line').first()
    await expect(line).toContainText('°', { timeout: 30_000 })
    await expect(line).not.toContainText('until 10 am')
    await expect(line).toContainText('54° and mostly clear.')
  })

  test('after the last visit, before sunset, it names the shifts to approve and turns to tomorrow\'s first visit', async ({ context, page }, testInfo) => {
    // Only the morning pour today; tomorrow's two visits as before.
    const tables = { ...TODAY_TABLES, fh_schedule: TODAY_SCHEDULE.filter((v) => v.id !== 's-3' && v.id !== 's-4') }
    await signIn(context, { tables })
    await serveTimesheets(context, FOUR)
    await openTodayAt(context, page, '/', central(13), isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await expect(page.locator('#fht-title')).toHaveText('One visit done. Four shifts to approve, one reminder to send.', { timeout: 30_000 })
    await expect(page.locator('.fht-line').first()).toHaveText('Tomorrow, Pour shop slab at 6:30 am, then Saw cut joints at 2:00 pm.')
    const answers = page.getByRole('region', { name: 'Needs an answer' })
    await expect(answers.getByRole('link', { name: 'Review, 4 shifts waiting for approval' })).toHaveAttribute('href', '/timesheets?window=all')
  })

  test('in the evening it says the same, with tomorrow\'s times in am and pm', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: TODAY_TABLES })
    await serveTimesheets(context, FOUR)
    await openTodayAt(context, page, '/', central(18, 15), isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await expect(page.locator('#fht-title')).toHaveText('Three visits done. Four shifts to approve, one reminder to send.', { timeout: 30_000 })
    await expect(page.locator('.fht-line').first()).toContainText('Pour shop slab at 6:30 am, then Saw cut joints at 2:00 pm.')
  })
})

// first-impression-x1 and first-impression-21: a new owner sent the first
// quote, $18,500 to Dana Whitfield, and Today forgot it: nothing said it was
// waiting on her, and the filled button read Plan the week with no job to
// plan. Get started had no step for the crew.
const DANA = { id: 'cl-dana', user_id: 'qa-user-1', name: 'Dana Whitfield', phone: '615-555-0142', email: 'dana.whitfield@example.com', address: '88 Mill Creek Rd, Smyrna, TN', company_name: null, created_at: central(8, 0).toISOString() }
const FIRST_QUOTE = {
  id: 'q-deck', user_id: 'qa-user-1', org_id: 'org-1', client_id: 'cl-dana', title: 'Deck rebuild', amount: 18500, status: 'sent',
  sent_at: central(8, 10).toISOString(), created_at: central(8, 0).toISOString(), updated_at: central(8, 10).toISOString(),
  job_id: null, lead_id: null, scope_text: null, terms_text: null, exclusions_text: null, job_type: null, expires_at: null,
  change_request_note: null, change_requested_at: null, approved_version_id: null, fh_clients: DANA,
}
const NEW_OWNER = { fh_clients: [DANA], fh_quotes: [FIRST_QUOTE], fh_contacts: [], fh_leads: [], fh_schedule: [], fh_invoices: [], fh_payments: [], fh_change_orders: [], fh_notes: [] }
const OWNER_ROW = { id: 'm1', org_id: 'org-1', user_id: 'qa-user-1', role: 'owner', revoked_at: null, joined_at: central(7, 0).toISOString(), default_hourly_rate: null, status: 'active' }

test.describe('first-impression-x1 and 21: after the first quote, Today says who it waits on, and asks for the crew', () => {
  test('the sent quote is waiting on Dana, Plan the week waits for a job, and Invite your crew is a step', async ({ context, page }, testInfo) => {
    await signIn(context, { tables: { ...NEW_OWNER, org_members: [OWNER_ROW] } })
    await openTodayAt(context, page, '/', central(9), isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const waiting = page.getByRole('region', { name: 'Waiting on customers' })
    const row = waiting.getByRole('link', { name: /Deck rebuild/ })
    await expect(row).toBeVisible({ timeout: 30_000 })
    await expect(row).toHaveAttribute('href', '/quotes/q-deck')
    await expect(row).toContainText('$18,500.00')
    await expect(row).toContainText('Sent today, waiting on Dana Whitfield')
    await expect(page.getByRole('link', { name: 'Plan the week' })).toHaveCount(0)

    const start = page.getByRole('region', { name: 'Get started' })
    await expect(start).toContainText('2 of 4 done')
    await expect(start.getByRole('link', { name: /Add your first job/ })).toBeVisible()
    await expect(start.getByRole('link', { name: /Invite your crew/ })).toHaveAttribute('href', '/team/invite')

    // Someone who works alone says Not now once, and is not asked again here.
    await start.getByRole('button', { name: 'Not now, invite your crew later' }).click()
    await expect(start.getByRole('link', { name: /Invite your crew/ })).toHaveCount(0)
    await expect(start).toContainText('2 of 3 done')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('region', { name: 'Get started' })).toContainText('2 of 3 done', { timeout: 30_000 })
    await expect(page.getByRole('link', { name: /Invite your crew/ })).toHaveCount(0)
  })

  test('Invite your crew ticks off once a second person is on the team, and Plan the week comes with the first job', async ({ context, page }, testInfo) => {
    const crew = { ...OWNER_ROW, id: 'm2', user_id: 'crew-jo', role: 'crew', default_hourly_rate: 28 }
    const job = { ...todayJob('c-deck', 'cl-avery', 'Deck rebuild', 18500) }
    await signIn(context, { tables: { ...NEW_OWNER, fh_clients: [DANA, ...TODAY_CLIENTS], fh_contacts: [job], org_members: [OWNER_ROW, crew] } })
    await openTodayAt(context, page, '/', central(9), isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    await expect(page.getByRole('link', { name: 'Plan the week' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('region', { name: 'Get started' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Invite your crew/ })).toHaveCount(0)
  })
})

// states-13, what was left: Today's very first open with every answer
// slowed to 1.5 s read in six rounds and showed its content at 8.4 s. The
// dashboard waited for the membership to settle, which takes two rounds
// (the member row, then the org's name), though the org is known after
// the first. Shifts waiting waited the same way.
test.describe('states-13: Today starts its reads once the org is known', () => {
  test('on a cold first open the dashboard and the shifts are read in the same round as the org\'s name', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'one cold open is enough')
    await signIn(context, { tables: TODAY_TABLES })
    await serveTimesheets(context, FOUR)
    const starts: { url: string; at: number }[] = []
    const t0 = Date.now()
    await context.route((url) => url.hostname === 'qa-mock.supabase.co' && url.pathname.startsWith('/rest/v1/'), async (route) => {
      starts.push({ url: route.request().url().split('/rest/v1/')[1], at: Date.now() - t0 })
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      return route.fallback()
    })
    await context.route('**/api/org-timesheets-list', async (route) => {
      starts.push({ url: 'api:org-timesheets-list', at: Date.now() - t0 })
      return route.fallback()
    })
    await openTodayAt(context, page, '/', central(9))
    await expect(page.locator('#fht-title')).toContainText('Three visits', { timeout: 30_000 })
    const first = (prefix: string) => starts.find((s) => s.url.startsWith(prefix))?.at ?? Infinity
    const orgName = first('organizations?')
    const log = JSON.stringify(starts.map((s) => `${s.at} ${s.url.slice(0, 40)}`))
    expect(orgName, log).toBeLessThan(Infinity)
    // Same round: started well inside one slowed answer of each other.
    expect(Math.abs(first('fh_contacts?') - orgName), `the dashboard starts with the org's name: ${log}`).toBeLessThan(700)
    expect(Math.abs(first('api:org-timesheets-list') - orgName), `the shifts start with the org's name: ${log}`).toBeLessThan(700)
  })

  // Review of states-13: the later visits and the lead visits need only the
  // past visits, the leads and the quotes, all in by the second round, yet
  // they waited for the settled invoices and took a round of their own.
  test('the later visits and the lead visits are read in the same round as the settled invoices', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'one cold open is enough')
    const pat = { id: 'cl-pat', user_id: 'qa-user-1', name: 'Pat Lindqvist', phone: null, email: null, address: null, company_name: null, created_at: central(8).toISOString() }
    const newLead = {
      id: 'l-pat', user_id: 'qa-user-1', org_id: 'org-1', client_id: 'cl-pat', status: 'open', title: 'Basement slab', job_type: null, source: null, referred_by: null,
      notes: null, last_contact: null, quote_id: null, follow_up_on: null, origin_contact_id: null,
      created_at: central(8).toISOString(), updated_at: central(8).toISOString(), fh_clients: pat,
    }
    // Yesterday's visit at Avery's, so the later visits are read.
    const yesterday = visitFor('s-past', 'c-avery', 'Form the driveway', central(7, 0, -1), central(15, 0, -1))
    await signIn(context, { tables: { ...TODAY_TABLES, fh_clients: [...TODAY_CLIENTS, pat], fh_leads: [newLead], fh_schedule: [yesterday, ...TODAY_SCHEDULE] } })
    await serveTimesheets(context, FOUR)
    const starts: { url: string; at: number }[] = []
    const t0 = Date.now()
    await context.route((url) => url.hostname === 'qa-mock.supabase.co' && url.pathname.startsWith('/rest/v1/'), async (route) => {
      starts.push({ url: decodeURIComponent(route.request().url().split('/rest/v1/')[1]), at: Date.now() - t0 })
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      return route.fallback()
    })
    await openTodayAt(context, page, '/', central(9))
    await expect(page.locator('#fht-title')).toContainText('Three visits', { timeout: 30_000 })
    const first = (match: (url: string) => boolean) => starts.find((s) => match(s.url))?.at ?? Infinity
    const settled = first((url) => url.startsWith('fh_invoices?') && url.includes('status=in.(draft,paid,void)'))
    const later = first((url) => url.startsWith('fh_schedule?select=contact_id&') && url.includes('contact_id=in.'))
    const leadVisits = first((url) => url.startsWith('fh_schedule?select=lead_id&'))
    const log = JSON.stringify(starts.map((s) => `${s.at} ${s.url.slice(0, 60)}`))
    for (const at of [settled, later, leadVisits]) expect(at, log).toBeLessThan(Infinity)
    expect(Math.abs(later - settled), `the later visits start with the settled invoices: ${log}`).toBeLessThan(700)
    expect(Math.abs(leadVisits - settled), `the lead visits start with the settled invoices: ${log}`).toBeLessThan(700)
  })
})

// flows-sales-4, what was left: on a normal day, with Needs an answer
// already full, a lead saved a minute earlier (Pat Lindqvist) was not on
// Today; it sat fourth, behind a lead 29 days old, and showed only after
// See all.
test.describe('flows-sales-4: a new lead with no next step shows on a normal day too', () => {
  test('the lead added a minute ago is among the first rows, ahead of one 29 days old', async ({ context, page }, testInfo) => {
    const nine = central(9)
    const jeff = { id: 'cl-jeff', user_id: 'qa-user-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.example.com', address: '412 Burkitt Station Rd', company_name: null, created_at: central(9, 0, -60).toISOString() }
    const pat = { id: 'cl-pat', user_id: 'qa-user-1', name: 'Pat Lindqvist', phone: null, email: null, address: null, company_name: null, created_at: new Date(nine.getTime() - 60_000).toISOString() }
    const lead = (id: string, client: typeof jeff | typeof pat, title: string, created: Date, extra: Record<string, unknown> = {}) => ({
      id, user_id: 'qa-user-1', org_id: 'org-1', client_id: client.id, status: 'open', title, job_type: null, source: null, referred_by: null,
      notes: null, last_contact: null, quote_id: null, follow_up_on: null, origin_contact_id: null,
      created_at: created.toISOString(), updated_at: created.toISOString(), fh_clients: client, ...extra,
    })
    const changes = {
      id: 'q-change', user_id: 'qa-user-1', org_id: 'org-1', client_id: 'cl-jeff', title: 'Kitchen renovation', amount: 18400, status: 'changes_requested',
      change_request_note: 'Please separate the cabinet allowance.', change_requested_at: central(7).toISOString(), sent_at: central(9, 0, -5).toISOString(),
      created_at: central(9, 0, -27).toISOString(), updated_at: central(7).toISOString(), job_id: null, lead_id: null, fh_clients: jeff,
    }
    await signIn(context, {
      tables: {
        ...TODAY_TABLES,
        fh_clients: [...TODAY_CLIENTS, jeff, pat],
        fh_leads: [
          lead('l-due', jeff, 'Vintage Burkitt Station Drainage', central(9, 0, -30), { follow_up_on: '2026-11-21' }),
          lead('l-old', jeff, 'Retaining wall and pad', central(9, 0, -29)),
          lead('l-pat', pat, 'Basement slab', new Date(nine.getTime() - 60_000)),
        ],
        fh_quotes: [changes],
      },
    })
    await serveTimesheets(context, FOUR)
    await openTodayAt(context, page, '/', nine, isPhone(testInfo.project.name) ? PHONE : DESKTOP)
    const answers = page.getByRole('region', { name: 'Needs an answer' })
    await expect(answers.getByText('Pat Lindqvist has no next step')).toBeVisible({ timeout: 30_000 })
    const titles = await answers.locator('.fhc-row__title').allTextContents()
    expect(titles.length, JSON.stringify(titles)).toBe(3)
    expect(titles[0], JSON.stringify(titles)).toBe('Pat Lindqvist has no next step')
    await expect(answers.getByRole('link', { name: 'Schedule, Pat Lindqvist has no next step' })).toBeVisible()
  })
})
