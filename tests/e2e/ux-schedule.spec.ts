// The Schedule screen after the December 2026 UI and UX audit (lane
// schedule, part 1). Each test names its finding. The shared mock ignores
// the or= filter the range read uses, so these tests answer the range read
// themselves, as the database would, and can hold, fail or slow it.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn, type SignInOptions } from './helpers/signIn.ts'
import { textSize } from './helpers/bigText.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'
import { USER } from '../../scripts/qa-mock.mjs'

test.use({ timezoneId: 'America/Chicago' })

// Tuesday, December 1, 2026 at 9:00 am Central. The week on screen runs
// Sunday Nov 29 to Saturday Dec 5.
const NOW = new Date('2026-12-01T15:00:00Z')
const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 11, day, hour + 6, minute)).toISOString()

type Visit = Record<string, unknown> & { id: string; start_at: string; end_at: string; contact_id: string | null; title: string }

const visit = (row: Partial<Visit> & Pick<Visit, 'id' | 'start_at' | 'end_at' | 'title'>): Visit => ({
  user_id: USER.id, org_id: 'org-1', contact_id: null, lead_id: null, quote_id: null, description: null, recurring: null,
  status: 'scheduled', assigned_to: null, assigned_user_ids: [], created_at: '2026-11-20T12:00:00Z', ...row
})

const TUESDAY = ['Pour driveway, crew A', 'Set forms and rebar', 'Walk the lot']
const THURSDAY = ['Saw cut joints', 'Final walkthrough']
const VISITS: Visit[] = [
  visit({ id: 's-1', contact_id: 'c-job1', title: TUESDAY[0], start_at: at(1, 7), end_at: at(1, 11, 30) }),
  visit({ id: 's-2', contact_id: 'c-job2', title: TUESDAY[1], start_at: at(1, 12, 30), end_at: at(1, 15) }),
  visit({ id: 's-3', title: TUESDAY[2], description: 'Oak Hollow, lot 14', start_at: at(1, 16, 30), end_at: at(1, 17, 30) }),
  visit({ id: 's-4', contact_id: 'c-job1', title: THURSDAY[0], start_at: at(3, 8), end_at: at(3, 10) }),
  visit({ id: 's-5', contact_id: 'c-job2', title: THURSDAY[1], start_at: at(3, 13), end_at: at(3, 14) }),
  visit({ id: 's-6', contact_id: 'c-job1', title: 'Strip forms', start_at: at(8, 9), end_at: at(8, 10) })
]
// What the read embeds for a visit's job.
const JOBS: Record<string, { name: string; stage: string; address: string | null }> = {
  'c-job1': { name: 'Plumbing Bellevue', stage: 'job', address: '412 Burkitt Station Rd' },
  'c-job2': { name: 'Harold Wickham', stage: 'invoice', address: null }
}

type Feed = {
  rows: Visit[]
  /** While set, range reads wait for it. */
  hold: Promise<void> | null
  /** Answer range reads with a server error. */
  fail: boolean
  delayMs: number
  reads: { start: string; end: string }[]
  deletes: string[]
  inserts: unknown[]
  deleteDelayMs: number
  /** Answer a delete with a server error. */
  deleteFail: boolean
}

// Answers the Schedule's range read from `feed.rows` the way the database
// does (a visit that starts in the range, or started before it and is
// still running), and answers a delete or an insert so the rows change.
async function feedSchedule(context: BrowserContext, rows: Visit[] = VISITS): Promise<Feed> {
  const feed: Feed = { rows: rows.slice(), hold: null, fail: false, delayMs: 0, reads: [], deletes: [], inserts: [], deleteDelayMs: 0, deleteFail: false }
  await context.route('**/rest/v1/fh_schedule*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'DELETE') {
      feed.deletes.push(decodeURIComponent(url.search))
      if (feed.deleteDelayMs) await new Promise((r) => setTimeout(r, feed.deleteDelayMs))
      if (feed.deleteFail) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'upstream request timeout' }) }).catch(() => {})
      const id = (url.searchParams.get('id') || '').replace(/^eq\./, '')
      const series = (url.searchParams.get('recurring') || '').replace(/^eq\./, '')
      const gone = feed.rows.filter((r) => (id && r.id === id) || (series && r.recurring === series))
      feed.rows = feed.rows.filter((r) => !gone.includes(r))
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(gone) }).catch(() => {})
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON()
      const sent = (Array.isArray(body) ? body : [body]) as Visit[]
      feed.inserts.push(...sent)
      feed.rows.push(...sent)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(sent.map((r) => ({ id: r.id }))) }).catch(() => {})
    }
    if (request.method() === 'PATCH') {
      // A visit changed on its own screen: the next read sees the change.
      const id = (url.searchParams.get('id') || '').replace(/^eq\./, '')
      if (!feed.rows.some((r) => r.id === id)) return route.fallback()
      const change = request.postDataJSON() as Partial<Visit>
      feed.rows = feed.rows.map((r) => (r.id === id ? { ...r, ...change } : r))
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id }]) }).catch(() => {})
    }
    if (request.method() !== 'GET') return route.fallback()
    const end = (url.searchParams.getAll('start_at').find((v) => v.startsWith('lt.')) || '').slice(3)
    const start = /start_at\.gte\."([^"]+)"/.exec(url.searchParams.get('or') || '')?.[1]
    if (!end || !start) return route.fallback()
    feed.reads.push({ start, end })
    if (feed.delayMs) await new Promise((r) => setTimeout(r, feed.delayMs))
    if (feed.hold) await feed.hold
    if (feed.fail) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'upstream request timeout' }) }).catch(() => {})
    const from = Date.parse(start)
    const to = Date.parse(end)
    const answer = feed.rows
      .filter((r) => Date.parse(r.start_at) < to && (Date.parse(r.start_at) >= from || Date.parse(r.end_at) > from))
      .map((r) => ({ ...r, fh_contacts: (r.contact_id && JOBS[r.contact_id]) || null }))
      .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }).catch(() => {})
  })
  return feed
}

type OpenOptions = SignInOptions & { width?: number; height?: number; rows?: Visit[]; path?: string; view?: 'day' | 'week' | 'month' }

async function openPhone(context: BrowserContext, page: Page, { width = 390, height = 844, rows = VISITS, path = '/schedule', view = 'day', ...sign }: OpenOptions = {}) {
  await signIn(context, { ...sign, tables: { fh_schedule: rows, ...sign.tables } })
  await context.addInitScript((v) => { if (!localStorage.getItem('fh:schedule:view')) localStorage.setItem('fh:schedule:view', v) }, view)
  await context.route('https://api.open-meteo.com/**', (route) => route.abort())
  const feed = await feedSchedule(context, rows)
  await page.clock.setFixedTime(NOW)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height })
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Schedule' })).toBeVisible({ timeout: 30_000 })
  return feed
}

const main = (page: Page) => page.locator('#fh-main')
const dayList = (page: Page) => page.getByRole('list', { name: 'Daily agenda' })
const strip = (page: Page) => page.getByLabel('Selected calendar week')
const pressedDay = (page: Page) => strip(page).locator('[aria-pressed="true"]')

/** A promise the test settles, to hold a read open. */
function gate() {
  let release!: () => void
  const wait = new Promise<void>((resolve) => { release = resolve })
  return { wait, release }
}

/** The titles from `titles` that are on screen right now, read once without waiting. */
async function titlesOnScreen(page: Page, titles: string[]) {
  const text = await main(page).innerText()
  return titles.filter((title) => text.includes(title))
}

test.describe('states-1: the list only ever shows the day that was asked for', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Schedule')

  test('a day tapped while its read is out shows the loading shape, never the day before', async ({ context, page }) => {
    const feed = await openPhone(context, page)
    for (const title of TUESDAY) await expect(dayList(page).getByText(title)).toBeVisible()

    const held = gate()
    feed.hold = held.wait
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    await expect(pressedDay(page)).toHaveAccessibleName('Thursday, December 3')
    // Read at once and then again while the read is still out: Tuesday's
    // visits are never under Thursday, not even for a moment.
    for (let i = 0; i < 5; i++) {
      expect(await titlesOnScreen(page, TUESDAY), 'Tuesday visits under Thursday').toEqual([])
      await page.waitForTimeout(250)
    }
    await expect(main(page)).toContainText('Thu, Dec 3')
    await expect(main(page).locator('.fhev-list [aria-busy="true"]')).toBeVisible()
    await expect(main(page).getByText('Day’s clear.')).toHaveCount(0)
    expect(feed.reads.length).toBeGreaterThan(1)

    held.release()
    for (const title of THURSDAY) await expect(dayList(page).getByText(title)).toBeVisible()
    expect(await titlesOnScreen(page, TUESDAY)).toEqual([])
  })

  test('Next week while its read is out shows no visit from this week', async ({ context, page }) => {
    const feed = await openPhone(context, page)
    await expect(dayList(page).getByText(TUESDAY[0])).toBeVisible()
    const held = gate()
    feed.hold = held.wait
    await page.getByRole('button', { name: 'Next week', exact: true }).click()
    await expect(pressedDay(page)).toHaveAccessibleName('Tuesday, December 8')
    for (let i = 0; i < 4; i++) {
      expect(await titlesOnScreen(page, TUESDAY)).toEqual([])
      await page.waitForTimeout(250)
    }
    held.release()
    await expect(dayList(page).getByText('Strip forms')).toBeVisible()
  })

  test('with no signal and no saved copy the day says so, with Try again', async ({ context, page }) => {
    await openPhone(context, page)
    await expect(dayList(page).getByText(TUESDAY[0])).toBeVisible()
    await context.setOffline(true)
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    await expect(pressedDay(page)).toHaveAccessibleName('Thursday, December 3')
    expect(await titlesOnScreen(page, TUESDAY)).toEqual([])
    const notice = main(page).getByRole('alert').filter({ hasText: 'No signal. This day is not saved on this phone yet.' })
    await expect(notice).toBeVisible()
    expect(await titlesOnScreen(page, TUESDAY)).toEqual([])
    await expect(main(page).getByText('Day’s clear.')).toHaveCount(0)
    // Try again with still no signal changes nothing and breaks nothing.
    await notice.getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(notice).toBeVisible()
    expect(await titlesOnScreen(page, TUESDAY)).toEqual([])
    // When the signal is back the day reads on its own.
    await context.setOffline(false)
    for (const title of THURSDAY) await expect(dayList(page).getByText(title)).toBeVisible()
    await expect(notice).toHaveCount(0)
  })

  test('a day whose read fails says so with Try again, never the day before', async ({ context, page }) => {
    const feed = await openPhone(context, page)
    await expect(dayList(page).getByText(TUESDAY[0])).toBeVisible()
    feed.fail = true
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    await expect(pressedDay(page)).toHaveAccessibleName('Thursday, December 3')
    expect(await titlesOnScreen(page, TUESDAY)).toEqual([])
    const error = main(page).getByRole('alert').filter({ hasText: "Couldn't load the schedule" })
    await expect(error).toBeVisible({ timeout: 30_000 })
    expect(await titlesOnScreen(page, TUESDAY)).toEqual([])
    feed.fail = false
    await error.getByRole('button', { name: 'Try again', exact: true }).click()
    for (const title of THURSDAY) await expect(dayList(page).getByText(title)).toBeVisible()
  })

  test('a day inside a week that was already read shows its own visits at once', async ({ context, page }) => {
    const feed = await openPhone(context, page, { view: 'week' })
    await expect(page.getByLabel('Weekly agenda').getByText(THURSDAY[0])).toBeVisible()
    const held = gate()
    feed.hold = held.wait
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    // The week's read already holds Thursday, so its two visits show while
    // the day's own read is still out, and nothing from another day does.
    for (const title of THURSDAY) await expect(dayList(page).getByText(title)).toBeVisible()
    expect(await titlesOnScreen(page, TUESDAY)).toEqual([])
    await expect(dayList(page).locator('li')).toHaveCount(2)
    held.release()
    await expect(dayList(page).locator('li')).toHaveCount(2)
  })
})

// states-1 on a wide screen (review repair): an iPad in landscape or a
// desktop with no signal says so, as the phone does, instead of loading
// a week it cannot read forever.
test('on a wide screen with no signal a week not read yet says so, with Try again', async ({ context, page, isMobile }) => {
  test.skip(isMobile, 'Desktop Schedule board')
  await signIn(context, { tables: { fh_schedule: VISITS } })
  await feedSchedule(context)
  await page.clock.setFixedTime(NOW)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1366, height: 1024 })
  await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-build-weekplan')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.fhsch-event').filter({ hasText: TUESDAY[0] }).first()).toBeVisible()
  await context.setOffline(true)
  await main(page).getByRole('button', { name: 'Next week', exact: true }).click()
  await expect(page.getByText('Dec 6 to 12, 2026', { exact: true })).toBeVisible()
  const notice = main(page).getByRole('alert').filter({ hasText: 'No signal. This week is not saved on this device yet.' })
  await expect(notice).toBeVisible()
  await page.waitForTimeout(2000)
  await expect(main(page).locator('.fhsch-loading')).toHaveCount(0)
  await expect(notice).toBeVisible()
  await expect(page.locator('.fhsch-event').filter({ hasText: TUESDAY[0] })).toHaveCount(0)
  // Try again with still no signal changes nothing; the signal coming
  // back reads the week on its own.
  await notice.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(notice).toBeVisible()
  await context.setOffline(false)
  await expect(page.locator('.fhsch-event').filter({ hasText: 'Strip forms' }).first()).toBeVisible()
  await expect(notice).toHaveCount(0)
})

test.describe('craft-phone-4: a visit is one row that opens the visit', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Schedule')

  for (const mode of ['day', 'night'] as const) {
    test(`Day and Week rows carry no Edit or Delete and show the address, in ${mode} mode`, async ({ context, page }) => {
      await openPhone(context, page, { mode })
      const rows = dayList(page).locator('li')
      await expect(rows).toHaveCount(3)
      await expect(dayList(page).getByRole('button', { name: /Delete|Edit visit/ })).toHaveCount(0)
      // One tap target a row.
      for (let i = 0; i < 3; i++) await expect(rows.nth(i).locator('button, a')).toHaveCount(1)
      // Time, who, what and where on the row of a job that has an address.
      const first = rows.first()
      await expect(first).toContainText('7:00 am')
      await expect(first).toContainText('Plumbing Bellevue')
      await expect(first).toContainText('Pour driveway, crew A')
      await expect(first).toContainText('412 Burkitt Station Rd')
      const box = (await first.boundingBox())!
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeLessThanOrEqual(120)

      await page.getByRole('tab', { name: 'Week', exact: true }).click()
      const week = page.getByLabel('Weekly agenda')
      await expect(week.getByText('Final walkthrough')).toBeVisible()
      await expect(week.getByRole('button', { name: /Delete|Edit visit/ })).toHaveCount(0)
      const weekRow = week.locator('li').filter({ hasText: 'Pour driveway, crew A' })
      await expect(weekRow.locator('button, a')).toHaveCount(1)
      await expect(weekRow).toContainText('412 Burkitt Station Rd')
      // Day and Week name a visit the same way: who first, then what.
      const order = async (row: typeof weekRow) => (await row.innerText()).indexOf('Plumbing Bellevue') < (await row.innerText()).indexOf('Pour driveway, crew A')
      expect(await order(weekRow)).toBe(true)
    })
  }

  test('a row opens the visit, which links to its job and deletes with a second tap', async ({ context, page }) => {
    const feed = await openPhone(context, page)
    await dayList(page).getByRole('button', { name: /Pour driveway, crew A/ }).click()
    await expect(page).toHaveURL(/\/schedule\/s-1\/edit$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Edit visit' })).toBeVisible()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Pour driveway, crew A')
    await expect(page.getByRole('link', { name: /Open job/ })).toHaveAttribute('href', '/jobs/c-job1')

    const remove = page.getByRole('button', { name: 'Delete visit', exact: true })
    await expect(remove).toBeVisible()
    expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await remove.click()
    const again = page.getByRole('button', { name: 'Tap again to delete', exact: true })
    await expect(again).toBeVisible()
    expect(feed.deletes).toEqual([])
    await page.waitForTimeout(600)
    await again.click()
    await expect.poll(() => feed.deletes.length).toBe(1)
    expect(feed.deletes[0]).toContain('id=eq.s-1')
    expect(feed.deletes[0]).not.toContain('recurring')
    // Back on the Schedule, without the visit.
    await expect(page).toHaveURL(/\/schedule(\?|$)/)
    await expect(dayList(page).locator('li')).toHaveCount(2)
    expect(await titlesOnScreen(page, [TUESDAY[0]])).toEqual([])
  })

  test('crew open the job from a row and get no way to change the visit', async ({ context, page }) => {
    await openPhone(context, page, { role: 'crew' })
    const rows = dayList(page).locator('li')
    await expect(rows).toHaveCount(3)
    await expect(dayList(page).getByRole('button', { name: /Delete|Edit visit/ })).toHaveCount(0)
    // A visit for nothing has nowhere to go for someone who cannot plan.
    await expect(rows.filter({ hasText: 'Walk the lot' }).locator('button, a')).toHaveCount(0)
    await dayList(page).getByRole('button', { name: /Pour driveway, crew A/ }).click()
    await expect(page).toHaveURL(/\/jobs\/c-job1$/)
  })
})

test.describe('craft-phone-12: the day list lines up', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Schedule')

  for (const mode of ['day', 'night'] as const) {
    test(`names start at one edge, clear of the timeline line, in ${mode} mode`, async ({ context, page }) => {
      await openPhone(context, page, { mode })
      await expect(dayList(page).locator('li')).toHaveCount(3)
      const measured = await dayList(page).evaluate((list) => {
        const rail = list.getBoundingClientRect().left + parseFloat(getComputedStyle(list, '::before').left)
        const railWidth = parseFloat(getComputedStyle(list, '::before').width) || 0
        const edges = (text: string) => {
          const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT)
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if ((node.textContent || '').trim() !== text) continue
            const range = document.createRange()
            range.selectNodeContents(node)
            const box = range.getBoundingClientRect()
            return { left: box.left, right: box.right }
          }
          return null
        }
        return {
          rail,
          railWidth,
          names: ['Plumbing Bellevue', 'Harold Wickham', 'Walk the lot'].map((t) => edges(t)),
          details: ['Pour driveway, crew A', 'Set forms and rebar', 'Oak Hollow, lot 14'].map((t) => edges(t)),
          times: Array.from(list.querySelectorAll('li')).map((row) => {
            const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
            let right = 0
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (!/^\d{1,2}:\d{2}/.test((node.textContent || '').trim())) continue
              const range = document.createRange()
              range.selectNodeContents(node)
              right = Math.max(right, range.getBoundingClientRect().right)
            }
            return right
          })
        }
      })
      const at = JSON.stringify(measured)
      expect(measured.names.every(Boolean) && measured.details.every(Boolean), at).toBe(true)
      const lefts = [...measured.names, ...measured.details].map((edge) => Math.round(edge!.left))
      // 7:00 am and 12:30 pm rows start their text at the same place.
      expect(new Set(lefts).size, at).toBe(1)
      // The line sits between the times and the text, 8 px clear of both.
      expect(lefts[0] - (measured.rail + measured.railWidth), at).toBeGreaterThanOrEqual(8)
      for (const right of measured.times) expect(measured.rail - right, at).toBeGreaterThanOrEqual(4)
    })
  }
})

test.describe('craft-phone-12: the times hold at a bigger text size', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Schedule')

  // Chrome on Android applies the system font size as text-size-adjust:
  // the text grows and the lengths stay put. A time that cannot fit its
  // column must wrap, never run off the left edge of the screen.
  test('at 150 percent text every time is whole and the names still line up', async ({ context, page }) => {
    await textSize(context, 150)
    await openPhone(context, page, { width: 360, height: 780 })
    await expect(dayList(page).locator('li')).toHaveCount(3)
    const measured = await dayList(page).evaluate((list) => {
      const rail = list.getBoundingClientRect().left + parseFloat(getComputedStyle(list, '::before').left)
      const boxes = (test: (text: string) => boolean) => {
        const out: { text: string; left: number; right: number }[] = []
        const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = (node.textContent || '').trim()
          if (!text || !test(text)) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          for (const box of Array.from(range.getClientRects())) out.push({ text, left: box.left, right: box.right })
        }
        return out
      }
      return {
        rail,
        listLeft: list.getBoundingClientRect().left,
        times: boxes((text) => /^\d{1,2}:\d{2}/.test(text)),
        names: boxes((text) => ['Plumbing Bellevue', 'Harold Wickham', 'Walk the lot'].includes(text))
      }
    })
    const at = JSON.stringify(measured)
    expect(measured.times.length, at).toBeGreaterThanOrEqual(6)
    for (const time of measured.times) {
      expect(time.left, at).toBeGreaterThanOrEqual(measured.listLeft - 0.5)
      expect(measured.rail - time.right, at).toBeGreaterThanOrEqual(4)
    }
    expect(new Set(measured.names.map((name) => Math.round(name.left))).size, at).toBe(1)
    expect(measured.names[0].left - measured.rail, at).toBeGreaterThanOrEqual(8)
    await nothingRunsOffTheSide(page, 'the day list at 150 percent text')
  })

  test('at 150 percent text the title, the week and the month keep their words apart', async ({ context, page }) => {
    await textSize(context, 150)
    await openPhone(context, page, { width: 360, height: 780 })
    await expect(dayList(page).locator('li')).toHaveCount(3)
    // The title never runs under New event: the button moves below it.
    const head = await page.evaluate(() => {
      const box = (el: Element) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom } }
      const title = document.createRange()
      title.selectNodeContents(document.querySelector('#fh-main h1')!)
      return { title: box(title as unknown as Element), button: box(document.querySelector('.fhs-screen-head .fhc-btn')!) }
    })
    const apart = head.title.right <= head.button.left + 0.5 || head.title.bottom <= head.button.top + 0.5 || head.button.bottom <= head.title.top + 0.5
    expect(apart, JSON.stringify(head)).toBe(true)
    // Words inside a cell stay inside it, and do not sit on each other.
    const inside = (selector: string) => page.evaluate((sel) => Array.from(document.querySelectorAll(sel)).flatMap((cell) => {
      const frame = cell.getBoundingClientRect()
      const parts = Array.from(cell.children).filter((el) => (el.textContent || '').trim()).map((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect() })
      const out: string[] = []
      parts.forEach((part, i) => {
        if (part.top < frame.top - 1 || part.bottom > frame.bottom + 1) out.push(`${(cell.textContent || '').trim()}: text outside its cell`)
        if (i > 0 && part.top < parts[i - 1].bottom - 4) out.push(`${(cell.textContent || '').trim()}: lines overlap`)
      })
      return out
    }), selector)
    expect(await inside('.fhev-week-strip .dispatch-day')).toEqual([])
    await nothingRunsOffTheSide(page, 'the day view at 150 percent text')
    await page.getByRole('tab', { name: 'Month', exact: true }).click()
    await expect(page.locator('.fh-month__cell')).toHaveCount(42)
    expect(await inside('.fh-month__cell')).toEqual([])
    await nothingRunsOffTheSide(page, 'the month at 150 percent text')
  })
})

/** The space a list has: from under the header to the top of the dock. */
async function frame(page: Page) {
  return page.evaluate(() => ({
    top: document.querySelector('.fh-app-header')!.getBoundingClientRect().bottom,
    bottom: document.querySelector('.fhs-dock')!.getBoundingClientRect().top
  }))
}

test.describe('craft-phone-3: visits come before controls', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Schedule')

  for (const [width, height] of [[375, 667], [390, 844]] as const) {
    test(`three visits fit on the first screen at ${width} by ${height}`, async ({ context, page }) => {
      await openPhone(context, page, { width, height })
      const rows = dayList(page).locator('li')
      await expect(rows).toHaveCount(3)
      const { top, bottom } = await frame(page)
      const boxes = await rows.evaluateAll((all) => all.map((row) => { const b = row.getBoundingClientRect(); return { top: b.top, bottom: b.bottom } }))
      const at = JSON.stringify({ top, bottom, boxes })
      // The first visit starts in the top 35 percent of the space.
      expect((boxes[0].top - top) / (bottom - top), at).toBeLessThanOrEqual(0.35)
      // All three end above the dock.
      expect(boxes.filter((b) => b.bottom <= bottom).length, at).toBe(3)
      // Every control above the list is still a full touch target.
      const controls = page.locator('.fhev-week-strip button, .fhev-view-controls button, .fhs-screen-head .fhc-btn')
      for (const control of await controls.all()) {
        const box = (await control.boundingBox())!
        expect(Math.round(box.height), await control.innerText()).toBeGreaterThanOrEqual(44)
        expect(Math.round(box.width), await control.innerText()).toBeGreaterThanOrEqual(44)
      }
    })
  }

  test('the status filter shows on a day busy enough to need it, with its counts', async ({ context, page }) => {
    const busy = Array.from({ length: 6 }, (_, i) => visit({ id: `b-${i}`, title: `Stop ${i + 1}`, start_at: at(1, 7 + i * 2), end_at: at(1, 8 + i * 2) }))
    await openPhone(context, page, { rows: busy })
    await expect(dayList(page).locator('li')).toHaveCount(6)
    const filter = page.getByRole('tablist', { name: 'Filter schedule by status' })
    await expect(filter.getByRole('tab')).toHaveCount(4)
    await filter.getByRole('tab', { name: /Done/ }).click()
    await expect(dayList(page).locator('li')).toHaveCount(1)
    // A quiet day has no filter in the way, and no filter left applied.
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    await expect(main(page).getByText('Day’s clear.')).toBeVisible()
    await expect(page.getByRole('tablist', { name: 'Filter schedule by status' })).toHaveCount(0)
  })

  test('at 320 wide the controls keep one row, the count keeps its noun, and the month notice lines up', async ({ context, page }) => {
    await openPhone(context, page, { width: 320, height: 568 })
    await expect(dayList(page).locator('li')).toHaveCount(3)
    const groups = () => page.evaluate(() => {
      const box = (sel: string) => { const r = document.querySelector(sel)!.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) } }
      return { view: box('.fhev-view-controls .dispatch-state'), nav: box('.fhev-nav') }
    })
    // Day, Week, Month and back, Today, forward share one row.
    const row = await groups()
    expect(row.nav.top, JSON.stringify(row)).toBe(row.view.top)
    for (const control of await page.locator('.fhev-view-controls button').all()) {
      const box = (await control.boundingBox())!
      expect(Math.round(box.height), await control.innerText()).toBeGreaterThanOrEqual(44)
      expect(Math.round(box.width), await control.innerText()).toBeGreaterThanOrEqual(44)
    }
    await nothingRunsOffTheSide(page, 'the Schedule at 320 wide')

    // Month: "6 visits" is never split over two lines.
    await page.getByRole('tab', { name: 'Month', exact: true }).click()
    const meta = page.locator('.fhev-head__meta')
    await expect(meta).toContainText(/December 2026/)
    await expect(meta).toContainText(/6\svisits/)
    const lines = await meta.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const nodes: Text[] = []
      for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text)
      const full = nodes.map((t) => t.data).join('')
      const match = /\d+\s+visits?/.exec(full)
      if (!match) return -1
      const locate = (offset: number): [Text, number] => {
        for (const t of nodes) { if (offset < t.data.length) return [t, offset]; offset -= t.data.length }
        const last = nodes[nodes.length - 1]
        return [last, last.data.length]
      }
      const range = document.createRange()
      range.setStart(...locate(match.index))
      range.setEnd(...locate(match.index + match[0].length))
      return new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top))).size
    })
    expect(lines).toBe(1)

    // The month's notice sits in the same column as the controls above it.
    await context.setOffline(true)
    await page.getByRole('button', { name: 'Next month', exact: true }).click()
    const notice = main(page).getByRole('alert').filter({ hasText: 'No signal. This month is not saved on this phone yet.' })
    await expect(notice).toBeVisible()
    const box = (await notice.boundingBox())!
    const edges = await groups()
    expect(Math.round(box.x), JSON.stringify({ box, edges })).toBe(edges.view.left)
    expect(Math.round(box.x + box.width), JSON.stringify({ box, edges })).toBe(edges.nav.right)
    await context.setOffline(false)
  })
})

test.describe('craft-phone-m2: Month shows the month', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Schedule')

  for (const [width, height] of [[390, 844], [375, 667]] as const) {
    test(`no week strip above the month, and all six weeks fit at ${width} by ${height}`, async ({ context, page }) => {
      await openPhone(context, page, { width, height, view: 'month' })
      await expect(page.getByRole('tab', { name: 'Month', exact: true })).toHaveAttribute('aria-selected', 'true')
      const cells = page.locator('.fh-month__cell')
      await expect(cells).toHaveCount(42)
      await expect(strip(page)).toHaveCount(0)
      await expect(main(page)).toContainText('December 2026')
      const { top, bottom } = await frame(page)
      const boxes = await cells.evaluateAll((all) => all.map((cell) => { const b = cell.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, width: b.width, height: b.height } }))
      const at = JSON.stringify({ top, bottom, first: boxes[0], last: boxes[41] })
      expect(boxes.every((b) => b.bottom <= bottom), at).toBe(true)
      expect(boxes.every((b) => b.width >= 44 && b.height >= 44), at).toBe(true)
      // The grid starts in the top third of the space, not two thirds down.
      expect((boxes[0].top - top) / (bottom - top), at).toBeLessThanOrEqual(0.4)
      // The arrows move by month, and a day opens that day.
      await page.getByRole('button', { name: 'Next month', exact: true }).click()
      await expect(main(page)).toContainText('January 2027')
      await page.getByRole('button', { name: 'Previous month', exact: true }).click()
      await cells.filter({ hasText: /^3\s*2$/ }).first().click()
      await expect(page.getByRole('tab', { name: 'Day', exact: true })).toHaveAttribute('aria-selected', 'true')
      await expect(pressedDay(page)).toHaveAccessibleName('Thursday, December 3')
    })
  }
})

test.describe('states-15: nothing above the list moves when data lands', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Schedule')

  test('the week strip and the view control stay put on a slow first open', async ({ context, page }) => {
    await signIn(context, { tables: { fh_schedule: VISITS } })
    const feed = await feedSchedule(context)
    // A forecast, so the strip also gets its temperatures late.
    await context.route('https://api.open-meteo.com/**', async (route) => {
      await new Promise((r) => setTimeout(r, 1500))
      const days = Array.from({ length: 7 }, (_, d) => new Date(Date.UTC(2026, 11, 1 + d)).toISOString().slice(0, 10))
      const hours = Array.from({ length: 7 * 24 }, (_, i) => new Date(Date.UTC(2026, 11, 1, i)).toISOString().slice(0, 13) + ':00')
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        timezone: 'America/Chicago',
        current: { time: hours[15], temperature_2m: 64, relative_humidity_2m: 58, precipitation: 0, wind_speed_10m: 5, weather_code: 1, is_day: 1 },
        hourly: { time: hours, temperature_2m: hours.map(() => 66), precipitation_probability: hours.map(() => 5), precipitation: hours.map(() => 0), wind_speed_10m: hours.map(() => 6), relative_humidity_2m: hours.map(() => 55), weather_code: hours.map(() => 1) },
        daily: { time: days, temperature_2m_max: [78, 80, 79, 76, 81, 83, 82], temperature_2m_min: [58, 60, 61, 57, 59, 62, 63], precipitation_probability_max: [5, 5, 10, 20, 10, 5, 5], precipitation_sum: [0, 0, 0, 0, 0, 0, 0], wind_speed_10m_max: [8, 7, 9, 10, 7, 6, 7] }
      }) }).catch(() => {})
    })
    await context.addInitScript(() => {
      const meter = { total: 0, entries: [] as { value: number; nodes: string[] }[] }
      ;(window as unknown as { __shift: typeof meter }).__shift = meter
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node }[] })[]) {
          if (entry.hadRecentInput) continue
          meter.total += entry.value
          meter.entries.push({ value: entry.value, nodes: (entry.sources || []).map((s) => (s.node instanceof Element ? `${s.node.tagName}.${String(s.node.className).slice(0, 50)}` : '')) })
        }
      }).observe({ type: 'layout-shift', buffered: true })
    })
    await page.clock.setFixedTime(NOW)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('.fhs-dock')).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForTimeout(1000)

    // Every read now takes a second and a half, as on a weak signal.
    feed.delayMs = 1500
    await context.route('**/rest/v1/**', async (route) => {
      if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 1500))
      return route.fallback()
    })
    await page.evaluate(() => {
      const meter = (window as unknown as { __shift: { total: number; entries: unknown[] } }).__shift
      meter.total = 0
      meter.entries = []
      window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/schedule' } }))
    })
    await expect(strip(page)).toBeVisible()
    const tops = () => page.evaluate(() => ['.fhev-week-strip', '.fhev-view-controls'].map((sel) => Math.round(document.querySelector(sel)!.getBoundingClientRect().top)))
    const early = await tops()
    await expect(dayList(page).locator('li')).toHaveCount(3, { timeout: 20_000 })
    await page.waitForTimeout(2500)
    const late = await tops()
    const shift = await page.evaluate(() => (window as unknown as { __shift: { total: number; entries: unknown[] } }).__shift)
    expect(late, JSON.stringify(shift)).toEqual(early)
    expect(shift.total, JSON.stringify(shift)).toBeLessThan(0.1)
  })
})

test.describe('nav-copy-11 and states-m2: the Schedule remembers the day', () => {
  test('a phone comes back to the day it was on after a visit, New event, Save and Today', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'Phone Schedule')
    await openPhone(context, page)
    await expect(dayList(page).locator('li')).toHaveCount(3)
    const onThursday = async () => {
      await expect(page).toHaveURL(/\/schedule\?d=2026-12-03$/)
      await expect(pressedDay(page)).toHaveAccessibleName('Thursday, December 3')
      await expect(main(page)).toContainText('Thu, Dec 3')
      for (const title of THURSDAY) await expect(dayList(page).getByText(title)).toBeVisible()
    }
    // Picking days does not pile up history: Back still leaves the Schedule.
    await strip(page).getByRole('button', { name: 'Wednesday, December 2' }).click()
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    await onThursday()

    // Open a visit and come Back.
    await dayList(page).getByRole('button', { name: /Saw cut joints/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Edit visit' })).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await onThursday()

    // New event, then the browser's Back.
    await page.getByRole('button', { name: 'New visit', exact: true }).first().click()
    await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-03')
    await page.goBack()
    await onThursday()

    // Save a change.
    await dayList(page).getByRole('button', { name: /Saw cut joints/ }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Saw cut joints')
    await page.getByLabel('Where', { exact: true }).fill('North gate')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await onThursday()

    // The view is remembered with the day.
    await page.getByRole('tab', { name: 'Week', exact: true }).click()
    await page.getByLabel('Weekly agenda').getByRole('button', { name: /Final walkthrough/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Edit visit' })).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Week', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(pressedDay(page)).toHaveAccessibleName('Thursday, December 3')

    // Today clears the day from the address.
    await page.getByRole('button', { name: 'Today', exact: true }).click()
    await expect(pressedDay(page)).toHaveAccessibleName('Tuesday, December 1')
    await expect(page).toHaveURL(/\/schedule$/)
  })

  test('a visit saved on another day opens that day, where it is listed', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'Phone Schedule')
    await openPhone(context, page)
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    await expect(page).toHaveURL(/\/schedule\?d=2026-12-03$/)

    // Moved to Friday on its own screen: Save lands on Friday, with it.
    await dayList(page).getByRole('button', { name: /Saw cut joints/ }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Saw cut joints')
    await page.getByLabel('Date', { exact: true }).fill('2026-12-04')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(page).toHaveURL(/\/schedule\?d=2026-12-04$/)
    await expect(pressedDay(page)).toHaveAccessibleName('Friday, December 4')
    await expect(dayList(page).getByText('Saw cut joints')).toBeVisible()

    // A new visit given another day than the one it was started on.
    await page.getByRole('button', { name: 'New visit', exact: true }).first().click()
    await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-04')
    await page.getByLabel('Title', { exact: true }).fill('Seal the joints')
    await page.locator('form.fhnew').getByRole('button', { name: 'Next week', exact: true }).click()
    await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-08')
    await page.getByRole('button', { name: 'Save visit', exact: true }).click()
    await expect(page).toHaveURL(/\/schedule\?d=2026-12-08$/)
    await expect(pressedDay(page)).toHaveAccessibleName('Tuesday, December 8')
    await expect(dayList(page).getByText('Seal the joints')).toBeVisible()

    // A save that keeps the day stays where it was.
    await dayList(page).getByRole('button', { name: /Strip forms/ }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Strip forms')
    await page.getByLabel('Where', { exact: true }).fill('North gate')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(page).toHaveURL(/\/schedule\?d=2026-12-08$/)
  })

  test('picking days never adds a history entry', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'Phone Schedule')
    await signIn(context, { tables: { fh_schedule: VISITS } })
    await feedSchedule(context)
    await page.clock.setFixedTime(NOW)
    await page.setViewportSize({ width: 390, height: 844 })
    // From a screen that is not a dock tab, so opening Schedule is one step
    // in Back (a tab opened from another tab takes its place, native-feel-22).
    await page.goto('/tasks', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Schedule' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Schedule' })).toBeVisible({ timeout: 30_000 })
    await strip(page).getByRole('button', { name: 'Wednesday, December 2' }).click()
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    await expect(page).toHaveURL(/\/schedule\?d=2026-12-03$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/tasks$/)
  })

  test('a crew member who opens a job from a day comes back to that day', async ({ context, page, isMobile }) => {
    test.skip(!isMobile, 'Phone Schedule')
    await openPhone(context, page, { role: 'crew' })
    await strip(page).getByRole('button', { name: 'Thursday, December 3' }).click()
    await dayList(page).getByRole('button', { name: /Saw cut joints/ }).click()
    await expect(page).toHaveURL(/\/jobs\/c-job1$/)
    // Wait for the job itself: until it draws, the Schedule is still mounted.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Slab \+ trench/)
    await page.goBack()
    await expect(pressedDay(page)).toHaveAccessibleName('Thursday, December 3')
    for (const title of THURSDAY) await expect(dayList(page).getByText(title)).toBeVisible()
  })

  test('the desktop board comes back to the week it was on', async ({ context, page, isMobile }) => {
    test.skip(isMobile, 'Desktop Schedule board')
    await signIn(context, { tables: { fh_schedule: VISITS } })
    await feedSchedule(context)
    await page.clock.setFixedTime(NOW)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('.fh-build-weekplan')).toBeVisible({ timeout: 30_000 })
    await page.locator('#fh-main').getByRole('button', { name: 'Next week', exact: true }).click()
    await expect(page.getByText('Dec 6 to 12, 2026', { exact: true })).toBeVisible()
    await page.locator('.fhsch-event').filter({ hasText: 'Strip forms' }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: 'Edit visit' })).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.locator('.fh-build-weekplan')).toBeVisible()
    await expect(page.getByText('Dec 6 to 12, 2026', { exact: true })).toBeVisible()
    await expect(page.locator('.fhsch-event').filter({ hasText: 'Strip forms' }).first()).toBeVisible()
  })
})

// craft-phone-4 on the desktop: the board opens the same visit screen, so
// Delete is there too, in the form's column and the same width armed or not.
test('on the desktop Delete event sits under Save in the same column', async ({ context, page, isMobile }) => {
  test.skip(isMobile, 'Desktop visit screen')
  await signIn(context, { tables: { fh_schedule: VISITS } })
  await feedSchedule(context)
  await page.clock.setFixedTime(NOW)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/schedule/s-1/edit', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const save = page.getByRole('button', { name: 'Save changes', exact: true })
  const remove = page.getByRole('button', { name: 'Delete visit', exact: true })
  await expect(remove).toBeVisible({ timeout: 30_000 })
  const a = (await save.boundingBox())!
  const b = (await remove.boundingBox())!
  expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1)
  expect(b.y).toBeGreaterThan(a.y + a.height)
  await remove.click()
  const armed = (await page.getByRole('button', { name: 'Tap again to delete', exact: true }).boundingBox())!
  expect(Math.abs(armed.x - b.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(armed.width - b.width)).toBeLessThanOrEqual(1)
})

test.describe('states-18: deleting a visit', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone Schedule')

  test('the confirming tap shows it is working, sends one delete, and Undo puts the visit back', async ({ context, page }) => {
    const feed = await openPhone(context, page)
    await dayList(page).getByRole('button', { name: /Pour driveway, crew A/ }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Pour driveway, crew A')
    feed.deleteDelayMs = 2000
    await page.getByRole('button', { name: 'Delete visit', exact: true }).click()
    await page.waitForTimeout(600)
    const again = page.getByRole('button', { name: 'Tap again to delete', exact: true })
    await again.click()
    // Busy at once, and it stays the same button: a third tap does nothing.
    const busy = page.locator('.fhev-danger [aria-busy="true"]')
    await expect(busy).toBeVisible({ timeout: 300 })
    await busy.click({ force: true })
    await busy.click({ force: true })
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled()
    await expect.poll(() => feed.deletes.length, { timeout: 10_000 }).toBe(1)
    await expect(page).toHaveURL(/\/schedule(\?|$)/, { timeout: 10_000 })
    expect(feed.deletes.length).toBe(1)
    await expect(dayList(page).locator('li')).toHaveCount(2)

    // Undo restores the same visit, id and all.
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Visit deleted' })
    await expect(toast).toBeVisible()
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => feed.inserts.length).toBe(1)
    expect(feed.inserts[0]).toMatchObject({ id: 's-1', title: 'Pour driveway, crew A', contact_id: 'c-job1', start_at: at(1, 7) })
    await expect(dayList(page).locator('li')).toHaveCount(3)
    await expect(dayList(page).getByText('Pour driveway, crew A')).toBeVisible()
  })

  test('a delete that fails gives the button back and says so in plain words', async ({ context, page }) => {
    const feed = await openPhone(context, page)
    await dayList(page).getByRole('button', { name: /Pour driveway, crew A/ }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Pour driveway, crew A')
    feed.deleteFail = true
    await page.getByRole('button', { name: 'Delete visit', exact: true }).click()
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: 'Tap again to delete', exact: true }).click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: "Couldn't delete" })).toBeVisible()
    await expect(page.getByText('upstream request timeout')).toHaveCount(0)
    // Still on the visit, with Delete and Save usable again.
    await expect(page).toHaveURL(/\/schedule\/s-1\/edit$/)
    await expect(page.locator('.fhev-danger [aria-busy="true"]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Delete visit', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled()
  })

  test('a whole series deletes from its own control, which says how many', async ({ context, page }) => {
    const series = [1, 8, 15].map((day, i) => visit({ id: `w-${i}`, title: 'Weekly cure check', recurring: 'series-1', start_at: at(day, 10), end_at: at(day, 11) }))
    const feed = await openPhone(context, page, { rows: series })
    await dayList(page).getByRole('button', { name: /Weekly cure check/ }).click()
    const all = page.getByRole('button', { name: 'Delete all 3 visits', exact: true })
    await expect(all).toBeVisible()
    await all.click()
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: 'Tap again to delete all 3 visits', exact: true }).click()
    await expect.poll(() => feed.deletes.length).toBe(1)
    expect(feed.deletes[0]).toContain('recurring=eq.series-1')
    await expect(page).toHaveURL(/\/schedule(\?|$)/)
    await expect(main(page).getByText('Day’s clear.')).toBeVisible()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Series deleted, 3 visits' })
    await expect(toast).toBeVisible()
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => feed.inserts.length).toBe(3)
    await expect(dayList(page).getByText('Weekly cure check')).toBeVisible()
  })
})

// ---- Part 2: adding and moving a visit ----

// Tuesday, December 1, 2026 at 2:10 pm Central: after noon.
const AFTERNOON = new Date('2026-12-01T20:10:00Z')
// A customer with a name and a phone, and no address yet, and her lead.
// The lead's id is shaped like a real one, so a piece of it would show.
const DANA = { id: 'cl-dana', name: 'Dana Whitfield', phone: '615-555-0142', email: null, address: null as string | null }
const DANA_LEAD = '426464a7-5b1c-4c2e-9d3f-0a1b2c3d4e5f'
const danaLead = (address: string | null) => ({
  id: DANA_LEAD, user_id: USER.id, client_id: DANA.id, status: 'open', title: 'Driveway replacement', job_type: null, source: null,
  referred_by: null, notes: null, last_contact: null, quote_id: null, follow_up_on: null, origin_contact_id: null,
  created_at: '2026-11-30T12:00:00Z', updated_at: '2026-11-30T12:00:00Z', fh_clients: { ...DANA, address }
})
const ROSTER = [
  { user_id: USER.id, name: 'Jesse Parker', email: 'jesse@parker.test', role: 'owner' },
  { user_id: 'u-luis', name: 'Luis Ortega', email: 'luis@parker.test', role: 'foreman' },
  { user_id: 'u-kim', name: 'Kim Alvarez', email: 'kim@parker.test', role: 'crew' }
]
// Eight hex characters in a row: a piece of a database id.
const ID_PIECE = /[0-9a-f]{8}/

type FormOptions = OpenOptions & { now?: Date; roster?: typeof ROSTER | null; heading?: RegExp | string }

/** Opens a visit form on a phone, with the Schedule's reads answered and the crew roster served. */
async function openForm(context: BrowserContext, page: Page, path: string, { width = 390, height = 844, rows = VISITS, now = NOW, roster = ROSTER, heading, ...sign }: FormOptions = {}) {
  await signIn(context, { ...sign, tables: { fh_schedule: rows, ...sign.tables } })
  await context.route('https://api.open-meteo.com/**', (route) => route.abort())
  if (roster) await context.route('**/api/org-members-list', (route) => route.fulfill({ json: { ok: true, caller_role: 'owner', org_id: 'org-1', members: roster, invites: [] } }))
  const feed = await feedSchedule(context, rows)
  await page.clock.setFixedTime(now)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height })
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByRole('heading', { level: 1, name: heading ?? /visit/i })).toBeVisible({ timeout: 30_000 })
  return feed
}

const form = (page: Page) => page.locator('form.fhnew')
const lengthGroup = (page: Page) => form(page).getByRole('group', { name: 'Length' })
/** The top of the dock, the first screen's floor on a phone. */
async function dockTop(page: Page) {
  return page.getByRole('navigation', { name: 'Primary' }).evaluate((el) => el.getBoundingClientRect().top)
}
async function bottomOf(page: Page, locator: ReturnType<Page['locator']>) {
  return locator.evaluate((el) => el.getBoundingClientRect().bottom)
}

test.describe('nav-copy-23 and flows-ops-20: Link to never shows a piece of an id', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone visit form')

  test('the rows and the line under the picked record name the job, never its id', async ({ context, page }) => {
    const job = (id: string, address: string | null) => ({ id, stage: 'job', name: 'Marisol Avery', job_title: 'Driveway tear out and repour', address, client_id: 'cl-1', user_id: USER.id, amount: 1000, created_at: '2026-11-01T12:00:00Z', updated_at: '2026-11-01T12:00:00Z' })
    await openForm(context, page, `/schedule/new?lead=${DANA_LEAD}`, { now: AFTERNOON, tables: {
      fh_clients: [{ ...DANA, user_id: USER.id }],
      fh_leads: [danaLead(null)],
      fh_contacts: [job('9a41c2e7-1111-4222-8333-444455556666', '1408 Willow Bend Dr, Broken Arrow'), job('c3d4e5f6-1111-4222-8333-444455556666', '22 Kessler Ct, Broken Arrow')]
    } })
    const picker = form(page).getByRole('combobox', { name: 'Link to', exact: true })
    await expect(picker).toHaveValue('Dana Whitfield')
    const line = form(page).locator('.fh-record-picker > .fh-record-picker__description')
    await expect(line).toHaveText('Driveway replacement')
    await picker.click()
    const options = page.getByRole('option')
    await expect(options.filter({ hasText: 'Marisol Avery' })).toHaveCount(2)
    for (const text of await options.allInnerTexts()) expect(text, `option "${text}"`).not.toMatch(ID_PIECE)
    // Two jobs of the same name are told apart by their address.
    await expect(options.filter({ hasText: '1408 Willow Bend Dr' })).toHaveCount(1)
    await expect(options.filter({ hasText: '22 Kessler Ct' })).toHaveCount(1)
  })
})

test.describe('forms-12 and flows-ops-20: length is picked and the date has quick picks', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone visit form')

  for (const mode of ['day', 'night'] as const) {
    test(`Half day ends four hours on, Tomorrow is one tap, and no minutes box, in ${mode} mode`, async ({ context, page }) => {
      const feed = await openForm(context, page, '/schedule/new?date=2026-12-03', { mode })
      await expect(form(page).getByLabel('Duration in minutes')).toHaveCount(0)
      await form(page).getByLabel('Title', { exact: true }).fill('Pour footings')
      for (const name of ['Today', 'Tomorrow', 'Next week']) await expect(form(page).getByRole('button', { name, exact: true })).toBeVisible()
      await form(page).getByRole('button', { name: 'Tomorrow', exact: true }).click()
      await expect(form(page).getByLabel('Date', { exact: true })).toHaveValue('2026-12-02')
      await expect(form(page).getByRole('button', { name: 'Tomorrow', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('08:00')
      for (const name of ['30 min', '1 hr', '2 hr', 'Half day', 'All day', 'Other']) {
        const chip = lengthGroup(page).getByRole('button', { name, exact: true })
        await expect(chip).toBeVisible()
        expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
      await expect(lengthGroup(page).getByRole('button', { name: '1 hr', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await lengthGroup(page).getByRole('button', { name: 'Half day', exact: true }).click()
      await expect(lengthGroup(page).getByText(/^Ends /)).toHaveText('Ends 12:00 pm')
      await form(page).getByRole('button', { name: 'Save visit', exact: true }).click()
      await expect.poll(() => feed.inserts.length).toBe(1)
      const saved = feed.inserts[0] as { start_at: string; end_at: string }
      expect(saved.start_at).toBe(at(2, 8))
      expect(Date.parse(saved.end_at) - Date.parse(saved.start_at)).toBe(240 * 60_000)
    })
  }

  test('Other takes an exact end time, and a past date says so', async ({ context, page }) => {
    const feed = await openForm(context, page, '/schedule/new?date=2026-12-03')
    await form(page).getByLabel('Title', { exact: true }).fill('Saw cut joints')
    await lengthGroup(page).getByRole('button', { name: 'Other', exact: true }).click()
    const ends = form(page).getByLabel('Ends', { exact: true })
    await expect(ends).toHaveValue('09:00')
    await ends.fill('11:30')
    await expect(ends).toHaveValue('11:30')
    // The Ends field says when the visit ends; no line under it says it
    // again (flows-ops-20, review repair).
    await expect(lengthGroup(page).getByText(/^Ends \S/)).toHaveCount(0)
    await expect(form(page).getByText('This date is in the past.')).toHaveCount(0)
    await form(page).getByLabel('Date', { exact: true }).fill('2026-11-20')
    await expect(form(page).getByText('This date is in the past.')).toBeVisible()
    await form(page).getByRole('button', { name: 'Today', exact: true }).click()
    await expect(form(page).getByText('This date is in the past.')).toHaveCount(0)
    await form(page).getByRole('button', { name: 'Save visit', exact: true }).click()
    await expect.poll(() => feed.inserts.length).toBe(1)
    const saved = feed.inserts[0] as { start_at: string; end_at: string }
    expect(Date.parse(saved.end_at) - Date.parse(saved.start_at)).toBe(210 * 60_000)
  })

  test('with Other, a visit that runs past midnight says the day it ends', async ({ context, page }) => {
    await openForm(context, page, '/schedule/new?date=2026-12-03')
    await form(page).getByLabel('Time', { exact: true }).fill('22:00')
    await lengthGroup(page).getByRole('button', { name: 'Other', exact: true }).click()
    await form(page).getByLabel('Ends', { exact: true }).fill('01:00')
    await expect(lengthGroup(page).getByText(/^Ends \S/)).toHaveText('Ends Dec 4, 1:00 am')
  })


  test('moving a visit to tomorrow is one tap and keeps its length', async ({ context, page }) => {
    await openForm(context, page, '/schedule/s-1/edit')
    await expect(form(page).getByLabel('Title', { exact: true })).toHaveValue('Pour driveway, crew A')
    // 7:00 to 11:30 is no chip's length, so its end time shows.
    await expect(lengthGroup(page).getByRole('button', { name: 'Other', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(form(page).getByLabel('Ends', { exact: true })).toHaveValue('11:30')
    const patch = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().includes('/rest/v1/fh_schedule'))
    await form(page).getByRole('button', { name: 'Tomorrow', exact: true }).click()
    await expect(form(page).getByLabel('Date', { exact: true })).toHaveValue('2026-12-02')
    await form(page).getByRole('button', { name: 'Save changes', exact: true }).click()
    const body = (await patch).postDataJSON() as { start_at: string; end_at: string }
    expect(body.start_at).toBe(at(2, 7))
    expect(body.end_at).toBe(at(2, 11, 30))
  })

  test('a past date keeps Date and Time level', async ({ context, page }) => {
    await openForm(context, page, '/schedule/new?date=2026-12-03')
    const box = (label: string) => form(page).getByLabel(label, { exact: true }).evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { top: Math.round(r.top), height: Math.round(r.height) }
    })
    await form(page).getByLabel('Date', { exact: true }).fill('2026-11-20')
    await expect(form(page).getByText('This date is in the past.')).toBeVisible()
    const date = await box('Date')
    const time = await box('Time')
    expect(Math.abs(time.top - date.top), JSON.stringify({ date, time })).toBeLessThanOrEqual(1)
    expect(Math.abs(time.height - date.height), JSON.stringify({ date, time })).toBeLessThanOrEqual(1)
  })

  test('what, when and who are on the first screen, and the crew note is one line', async ({ context, page }) => {
    await openForm(context, page, '/schedule/new?date=2026-12-03')
    const floor = await dockTop(page)
    expect(await bottomOf(page, form(page).getByLabel('Title', { exact: true }))).toBeLessThanOrEqual(floor)
    expect(await bottomOf(page, form(page).getByLabel('Time', { exact: true }))).toBeLessThanOrEqual(floor)
    expect(await bottomOf(page, lengthGroup(page))).toBeLessThanOrEqual(floor)
    expect(await bottomOf(page, form(page).getByRole('combobox', { name: 'Link to', exact: true }))).toBeLessThanOrEqual(floor)
    const crew = form(page).getByRole('region', { name: 'Crew allocation' })
    await expect(crew.getByRole('checkbox', { name: /Kim Alvarez/ })).toBeVisible()
    const note = crew.locator('.fhev-crew__note')
    await expect(note).toBeVisible()
    const lines = await note.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
    expect(lines).toBe(1)
  })

  test('the Ends line has room under the length chips', async ({ context, page }) => {
    await openForm(context, page, '/schedule/new?date=2026-12-03')
    await expect(lengthGroup(page).getByText(/^Ends \S/)).toHaveText('Ends 9:00 am')
    // "Ends 9:00 am" sits 8 px under the chips, not against them.
    const gap = await lengthGroup(page).evaluate((group) => {
      const row = group.querySelector('.fhnew-choices__row')!.getBoundingClientRect()
      const ends = Array.from(group.querySelectorAll('p')).find((p) => /^Ends \S/.test(p.textContent || ''))!.getBoundingClientRect()
      return Math.round(ends.top - row.bottom)
    })
    expect(gap).toBeGreaterThanOrEqual(8)
  })
})

test.describe('flows-sales-11: Schedule visit is short', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone visit form')

  for (const mode of ['day', 'night'] as const) {
    test(`after noon it opens on tomorrow, filled from the lead, crew and repeat folded, in ${mode} mode`, async ({ context, page }) => {
      await openForm(context, page, `/leads/${DANA_LEAD}`, { mode, now: AFTERNOON, heading: /Dana Whitfield/, tables: { fh_clients: [{ ...DANA, user_id: USER.id }], fh_leads: [danaLead(null)] } })
      await page.getByRole('link', { name: 'Schedule visit' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Schedule visit')
      await expect(form(page).getByLabel('Title', { exact: true })).toHaveValue('Quote visit')
      await expect(form(page).getByRole('combobox', { name: 'Link to', exact: true })).toHaveValue('Dana Whitfield')
      // 2:10 pm: not today, the next morning.
      await expect(form(page).getByLabel('Date', { exact: true })).toHaveValue('2026-12-02')
      await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('08:00')
      expect(await form(page).innerText()).not.toMatch(ID_PIECE)
      // Crew and repeat wait until asked for.
      await expect(form(page).getByRole('region', { name: 'Crew allocation' })).toHaveCount(0)
      await expect(form(page).getByRole('button', { name: 'Recurring series' })).toHaveCount(0)
      const floor = await dockTop(page)
      for (const field of [form(page).getByLabel('Title', { exact: true }), form(page).getByLabel('Time', { exact: true }), lengthGroup(page), form(page).getByRole('combobox', { name: 'Link to', exact: true })]) {
        expect(await bottomOf(page, field)).toBeLessThanOrEqual(floor)
      }
      // Save is a short scroll away at most.
      const save = form(page).getByRole('button', { name: 'Save visit', exact: true })
      expect(await bottomOf(page, save) - floor).toBeLessThanOrEqual(240)
      await form(page).getByRole('button', { name: 'Add crew or repeat', exact: true }).click()
      await expect(form(page).getByRole('region', { name: 'Crew allocation' })).toBeVisible()
      await expect(form(page).getByRole('button', { name: 'Recurring series' })).toBeVisible()
    })
  }

  test('after noon only a sales call opens on tomorrow morning; another new visit opens today at the next hour', async ({ context, page }) => {
    // Add visit from the Today screen at 2:10 pm: today, 3:00 pm.
    await openForm(context, page, '/schedule/new', { now: AFTERNOON })
    await expect(form(page).getByLabel('Date', { exact: true })).toHaveValue('2026-12-01')
    await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('15:00')
    // A lead's estimate with no day picked: tomorrow at 8:00.
    await page.goto('/schedule/new?lead=l-lead1', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Schedule visit', { timeout: 30_000 })
    await expect(form(page).getByLabel('Date', { exact: true })).toHaveValue('2026-12-02')
    await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('08:00')
  })
})

test.describe('flows-sales-10: an address typed for a customer who has none is saved to them', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone visit form')

  test('Schedule visit saves the address to the customer, and the lead shows it', async ({ context, page }) => {
    let address: string | null = null
    const patches: Record<string, unknown>[] = []
    await openForm(context, page, `/leads/${DANA_LEAD}`, { now: AFTERNOON, heading: /Dana Whitfield/, tables: { fh_clients: [{ ...DANA, user_id: USER.id }], fh_leads: [danaLead(null)] } })
    // The lead embeds its customer, as the database joins it.
    await context.route('**/rest/v1/fh_leads*', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const row = danaLead(address)
      const one = (route.request().headers()['accept'] || '').includes('vnd.pgrst.object')
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(one ? row : [row]) })
    })
    await context.route('**/rest/v1/fh_clients*', async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        patches.push(body)
        if (typeof body.address === 'string') address = body.address
      }
      return route.fallback()
    })
    await expect(page.getByText('No address yet.')).toBeVisible()
    await page.getByRole('link', { name: 'Schedule visit' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Schedule visit')
    // A place field, never the person's name, saying where it saves.
    const field = form(page).getByLabel('Address', { exact: true })
    await expect(field).toHaveValue('')
    await expect(form(page).getByText('Saves to Dana Whitfield', { exact: true })).toBeVisible()
    await field.fill('88 Mill Creek Rd, Smyrna')
    await form(page).getByRole('button', { name: 'Save visit', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/leads/${DANA_LEAD}$`))
    expect(patches).toEqual([expect.objectContaining({ address: '88 Mill Creek Rd, Smyrna' })])
    await expect(page.getByText('88 Mill Creek Rd, Smyrna')).toBeVisible()
    await expect(page.getByText('No address yet.')).toHaveCount(0)
  })

  test('a customer who has an address keeps it, and the visit takes it as its place', async ({ context, page }) => {
    const patches: string[] = []
    page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes('/rest/v1/fh_clients')) patches.push(r.url()) })
    await openForm(context, page, '/schedule/new?lead=l-lead1')
    const where = form(page).getByLabel('Where', { exact: true })
    await expect(where).toHaveValue('412 Burkitt Station Rd')
    await expect(form(page).getByText(/^Saves to /)).toHaveCount(0)
    await form(page).getByRole('button', { name: 'Save visit', exact: true }).click()
    await expect(page).toHaveURL(/\/schedule(\?|$)/)
    expect(patches).toEqual([])
  })
  test('an older visit whose where line is the customer name opens with the address empty and never saves the name', async ({ context, page }) => {
    const patches: string[] = []
    page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes('/rest/v1/fh_clients')) patches.push(r.url()) })
    // Typed on the old screen, in any case and with a stray space.
    const old = visit({ id: 'est-old', lead_id: DANA_LEAD, title: 'Estimate', description: 'dana whitfield ', start_at: at(3, 9), end_at: at(3, 10) })
    await openForm(context, page, '/schedule/est-old/edit', { rows: [...VISITS, old], tables: { fh_clients: [{ ...DANA, user_id: USER.id }], fh_leads: [danaLead(null)] } })
    // A place field never opens holding a person's name.
    const field = form(page).getByLabel('Address', { exact: true })
    await expect(field).toHaveValue('')
    await expect(form(page).getByText('Saves to Dana Whitfield', { exact: true })).toBeVisible()
    const saved = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().includes('/rest/v1/fh_schedule'))
    await form(page).getByRole('button', { name: 'Save changes', exact: true }).click()
    expect(((await saved).postDataJSON() as { description: unknown }).description).toBeNull()
    await expect(page).toHaveURL(/\/schedule(\?|$)/)
    expect(patches).toEqual([])
  })

  test('an older visit whose where line is a real address saves it to the customer on Save changes', async ({ context, page }) => {
    const sent: Record<string, unknown>[] = []
    page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes('/rest/v1/fh_clients')) sent.push(r.postDataJSON() as Record<string, unknown>) })
    const old = visit({ id: 'est-addr', lead_id: DANA_LEAD, title: 'Estimate', description: '88 Mill Creek Rd, Smyrna', start_at: at(3, 9), end_at: at(3, 10) })
    await openForm(context, page, '/schedule/est-addr/edit', { rows: [...VISITS, old], tables: { fh_clients: [{ ...DANA, user_id: USER.id }], fh_leads: [danaLead(null)] } })
    await expect(form(page).getByLabel('Address', { exact: true })).toHaveValue('88 Mill Creek Rd, Smyrna')
    // The line under the field says it saves to her, and Save does.
    await expect(form(page).getByText('Saves to Dana Whitfield', { exact: true })).toBeVisible()
    await form(page).getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(page).toHaveURL(/\/schedule(\?|$)/)
    expect(sent).toEqual([expect.objectContaining({ address: '88 Mill Creek Rd, Smyrna' })])
  })
})

test.describe('flows-ops-19: a booked crew member says which visit is in the way', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone visit form')

  test('the row names the visit, links to it, and offers a start after it', async ({ context, page }) => {
    const rows = VISITS.map((v) => v.id === 's-1' ? { ...v, assigned_to: 'u-luis', assigned_user_ids: ['u-luis'] } : v)
    await openForm(context, page, '/schedule/new?date=2026-12-01', { rows })
    // 9:00 am now, so the visit starts at 10:00, inside Luis's 7:00 to 11:30.
    await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('10:00')
    const crew = form(page).getByRole('region', { name: 'Crew allocation' })
    const luis = crew.locator('.fhev-crew__member').filter({ hasText: 'Luis Ortega' })
    await expect(luis).toContainText('Booked 7 to 11:30 am on Pour driveway, crew A')
    await expect(luis.getByRole('link', { name: 'Pour driveway, crew A' })).toHaveAttribute('href', '/schedule/s-1/edit')
    // A booked person can be ticked; Save books them on both (flows-ops-19).
    await expect(luis.getByRole('checkbox')).toBeEnabled()
    const after = luis.getByRole('button', { name: 'Start at 11:30 am', exact: true })
    expect((await after.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await after.click()
    await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('11:30')
    await expect(luis.getByRole('checkbox')).toBeEnabled()
    await luis.getByRole('checkbox').check()
    await expect(crew).toContainText('1 assigned')
  })
})

test.describe('craft-wide-11: a click on an empty hour adds a visit there', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop Schedule board')

  test('at 1440 by 900 the click opens Add event on that day and hour', async ({ context, page }) => {
    await signIn(context, { tables: { fh_schedule: VISITS } })
    await feedSchedule(context)
    await page.clock.setFixedTime(NOW)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('.fh-build-weekplan')).toBeVisible({ timeout: 30_000 })
    // A week other than this one, so coming back to it says something.
    await main(page).getByRole('button', { name: 'Next week', exact: true }).click()
    await expect(page.getByText('Dec 6 to 12, 2026', { exact: true })).toBeVisible()
    const slot = page.locator('[data-slot="2026-12-09T14"]')
    expect(await slot.evaluate((el) => getComputedStyle(el).cursor)).toBe('pointer')
    await slot.click()
    await expect(page).toHaveURL(/\/schedule\/new\?date=2026-12-09&time=14%3A00$/)
    await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-09')
    await expect(page.getByLabel('Time', { exact: true })).toHaveValue('14:00')
    // Back returns to the same week, not to this week.
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.locator('.fh-build-weekplan')).toBeVisible()
    await expect(page.getByText('Dec 6 to 12, 2026', { exact: true })).toBeVisible()
    await expect(page.locator('[data-slot="2026-12-09T14"]')).toBeVisible()
  })

  test('an hour clicked after an unsaved visit was left opens at that hour, and the left one waits at its own', async ({ context, page }) => {
    await signIn(context, { tables: { fh_schedule: VISITS } })
    await feedSchedule(context)
    await page.clock.setFixedTime(NOW)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('.fh-build-weekplan')).toBeVisible({ timeout: 30_000 })
    const title = page.getByLabel('Title', { exact: true })
    const date = page.getByLabel('Date', { exact: true })
    const time = page.getByLabel('Time', { exact: true })
    const back = page.getByRole('button', { name: 'Back', exact: true })

    // Friday at 10, a title and a later time typed, then left unsaved.
    await page.locator('[data-slot="2026-12-04T10"]').click()
    await expect(time).toHaveValue('10:00')
    await title.fill('Pour pad')
    await time.fill('11:00')
    await back.click()
    await expect(page.locator('.fh-build-weekplan')).toBeVisible()

    // Saturday at 2: the form is at the hour clicked, and empty.
    await page.locator('[data-slot="2026-12-05T14"]').click()
    await expect(page).toHaveURL(/\/schedule\/new\?date=2026-12-05&time=14%3A00$/)
    await expect(date).toHaveValue('2026-12-05')
    await expect(time).toHaveValue('14:00')
    await expect(title).toHaveValue('')
    await back.click()
    await expect(page.locator('.fh-build-weekplan')).toBeVisible()

    // Friday at 10 again: what was typed there is still there.
    await page.locator('[data-slot="2026-12-04T10"]').click()
    await expect(title).toHaveValue('Pour pad')
    await expect(date).toHaveValue('2026-12-04')
    await expect(time).toHaveValue('11:00')
  })


  test.describe('on an iPad in landscape', () => {
    test.use({ hasTouch: true })
    test('a tap on an empty hour opens Add event there too', async ({ context, page }) => {
      await signIn(context, { tables: { fh_schedule: VISITS } })
      await feedSchedule(context)
      await page.clock.setFixedTime(NOW)
      await page.setViewportSize({ width: 1180, height: 820 })
      await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await expect(page.locator('.fh-build-weekplan')).toBeVisible({ timeout: 30_000 })
      await page.locator('[data-slot="2026-12-04T10"]').tap()
      await expect(page).toHaveURL(/\/schedule\/new\?date=2026-12-04&time=10%3A00$/)
      await expect(page.getByLabel('Time', { exact: true })).toHaveValue('10:00')
    })
  })
})

// Pre-existing, found in review: the wide board offered New event to a
// foreman or a crew member, who cannot add a visit (OPS-04).
test('only those who plan the schedule see New event on the wide board', async ({ context, page, isMobile }) => {
  test.skip(isMobile, 'Desktop Schedule board')
  await signIn(context, { role: 'foreman', tables: { fh_schedule: VISITS } })
  await feedSchedule(context)
  await page.clock.setFixedTime(NOW)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/schedule', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-build-weekplan')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.fhsch-event').filter({ hasText: TUESDAY[0] }).first()).toBeVisible()
  // A foreman cannot add a visit by an hour, so no button offers one.
  await expect(main(page).getByRole('button', { name: 'New visit', exact: true })).toHaveCount(0)
  expect(await page.locator('[data-slot="2026-12-05T14"]').evaluate((el) => getComputedStyle(el).cursor)).not.toBe('pointer')
})
