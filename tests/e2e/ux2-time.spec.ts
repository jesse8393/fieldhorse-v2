// Wave 2, lane time, part 1: Timesheets, approvals and the job clock. Each
// test names the finding it pins and measures what the finding measured.
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'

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
