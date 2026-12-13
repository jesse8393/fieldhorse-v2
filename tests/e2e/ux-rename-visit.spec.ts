// The owner chose Visit for one booked block of time on the schedule
// (docs/design/naming.md, 2026-12-02). Event, Stop and schedule item named
// the same thing on Today, the Schedule, the visit screens, the job, the
// crew home, the quick guides, the welcome page and the privacy page. Each
// test opens one of those screens, on a phone and on a desktop where the
// screen has both, reads what a person reads there (the text on the page,
// every aria label, title, placeholder and alt text, and the tab title) and
// fails on any of the old words. A picture of the app is read by what it is:
// each one that showed the old words is pinned by its fingerprint, and the
// welcome page fails if one of those comes back.
import { createHash } from 'node:crypto'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { installMock } from '../../scripts/qa-mock.mjs'
import { signIn, type SignInOptions } from './helpers/signIn.ts'

// The mock company is on Central time. Thursday, October 8, 2026.
test.use({ timezoneId: 'America/Chicago' })
const MORNING = new Date('2026-10-08T11:40:00Z') // 6:40 am
const EVENING = new Date('2026-10-09T00:40:00Z') // 7:40 pm
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1440, height: 900 }

// Three visits today, one of them with no title, and one tomorrow.
const VISIT = { user_id: 'qa-user-1', description: null, created_at: '2026-10-01T12:00:00Z', recurring: null, assigned_user_ids: null, assigned_to: null }
const DAY_VISITS = [
  { id: 's-pour', contact_id: 'c-job1', title: 'Pour driveway, crew A', start_at: '2026-10-08T12:30:00Z', end_at: '2026-10-08T16:00:00Z' },
  { id: 's-walk', contact_id: 'c-job2', title: 'Walkthrough', start_at: '2026-10-08T19:30:00Z', end_at: '2026-10-08T20:30:00Z' },
  { id: 's-blank', contact_id: 'c-job1', title: null, start_at: '2026-10-08T21:00:00Z', end_at: '2026-10-08T22:00:00Z' },
  { id: 's-next', contact_id: 'c-job1', title: 'Final slab inspection', start_at: '2026-10-09T14:00:00Z', end_at: '2026-10-09T15:00:00Z' }
].map((row) => ({ ...VISIT, ...row }))
// A job whose only visit is over: nothing coming up.
const PAST_ONLY = [{ ...VISIT, id: 's-old', contact_id: 'c-job2', title: 'Driveway forms', start_at: '2026-10-01T14:00:00Z', end_at: '2026-10-01T15:00:00Z' }]

// The old words, as a person would read them, in any case.
const OLD = /\b(events?|stops?|schedule items?)\b/gi
// What may stay. Stop as a verb keeps its meaning: the privacy page says
// turning notifications off stops them on that device.
const KEEP: RegExp[] = [
  /\bstops them\b/g
]

// Pictures of the app that showed the old words, by the SHA-256 of the
// file, with what they read. The scan cannot read the words in a picture,
// so it knows these by their bytes instead.
const OLD_PICTURES: Record<string, string> = {
  'b18724b416b5d5e8b633309c2ffcaa6e69b62506c9c469208bf52980ae1b74b0': 'Old phone navigation and sync badge',
  '3c80e1d6b0d73f836ddc02192abfa5e85217623f216c0556bd59b49d2fc5b85b': 'Previous desktop workspace',
  '21132756c61c5fb17bac4cffbbd4de770168ecde4ff958446a73dd92f2272b81': 'Previous Today panel',
  dd34f20200bd5bcbbb04f5a139da19c7e0e9d50dd8ac1df6526a4cbca7a4778b: 'Today on a phone: "Three stops." and "Next stop, 7:00 am"',
  '36699b40f034b01c1d4873f4fe4550d4fc248a3dafbc9407a2682b016f35389a': 'Today on a desktop: "Two stops." and "Next stop, 9:30 am"'
}

type Read = { where: string; text: string }

// Everything a person reads on the page, and where it came from.
async function readable(page: Page): Promise<Read[]> {
  return page.evaluate(() => {
    const out: { where: string; text: string }[] = [
      { where: 'tab title', text: document.title },
      { where: 'page text', text: document.body.innerText }
    ]
    for (const el of Array.from(document.querySelectorAll('[aria-label], [title], [placeholder], [alt]'))) {
      for (const name of ['aria-label', 'title', 'placeholder', 'alt']) {
        const value = el.getAttribute(name)
        if (value) out.push({ where: `${name} on ${el.tagName.toLowerCase()}`, text: value })
      }
    }
    return out
  })
}

// Each old word found, with the words around it.
function oldWords(reads: Read[]): string[] {
  const found = new Set<string>()
  for (const { where, text } of reads) {
    let kept = text
    for (const keep of KEEP) kept = kept.replace(keep, ' ')
    for (const m of kept.matchAll(OLD)) {
      const at = m.index ?? 0
      const around = kept.slice(Math.max(0, at - 30), at + m[0].length + 30).replace(/\s+/g, ' ').trim()
      found.add(`${where}: "${m[0]}" in "${around}"`)
    }
  }
  return [...found]
}

async function expectVisitWords(page: Page) {
  expect(oldWords(await readable(page)), `old words on ${page.url()}`).toEqual([])
}

// Every picture the page shows at this size, loaded as a person scrolls to
// it, and any of them that is one of the old pictures.
async function expectNoOldPictures(page: Page) {
  const shown: string[] = []
  for (const img of await page.locator('img').all()) {
    if (!(await img.isVisible())) continue
    await img.scrollIntoViewIfNeeded()
    const src = await img.evaluate(async (el: HTMLImageElement) => {
      if (!el.complete) await new Promise((done) => { el.addEventListener('load', done, { once: true }); el.addEventListener('error', done, { once: true }) })
      return el.currentSrc || el.src
    })
    if (src) shown.push(src)
  }
  expect(shown.length, `pictures on ${page.url()}`).toBeGreaterThan(0)
  const old: string[] = []
  for (const src of shown) {
    const response = await page.request.get(src)
    expect(response.ok(), src).toBe(true)
    const reads = OLD_PICTURES[createHash('sha256').update(await response.body()).digest('hex')]
    if (reads) old.push(`${new URL(src).pathname} shows ${reads}`)
  }
  expect(old, `old pictures on ${page.url()}`).toEqual([])
}

const sizeFor = (isMobile: boolean) => isMobile ? PHONE : DESKTOP

async function open(
  context: BrowserContext,
  page: Page,
  path: string,
  { at = MORNING, schedule = DAY_VISITS, role, tables = {}, routes, isMobile }: { at?: Date; schedule?: object[]; role?: string; tables?: SignInOptions['tables']; routes?: () => Promise<unknown>; isMobile: boolean }
) {
  await signIn(context, { role, tables: { fh_schedule: schedule, ...tables } })
  // No forecast: the weather is not what these tests are about.
  await context.route('https://api.open-meteo.com/**', (route) => route.abort('internetdisconnected'))
  // A test's own answers go in after the mock's, so they are asked first.
  await routes?.()
  await page.setViewportSize(sizeFor(isMobile))
  await page.clock.setFixedTime(at)
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}

test.describe('Today', () => {
  test('the morning headline and the next visit card', async ({ context, page, isMobile }) => {
    await open(context, page, '/', { isMobile })
    await expect(page.getByRole('heading', { level: 1 })).toContainText('First pour at 7:30 am', { timeout: 30_000 })
    await expect(page.getByText(/, 7:30\s+am/).first()).toBeVisible()
    await expectVisitWords(page)
  })

  test('the evening once every visit is over', async ({ context, page, isMobile }) => {
    await open(context, page, '/', { isMobile, at: EVENING })
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/^Three \w+ done\./, { timeout: 30_000 })
    await expectVisitWords(page)
  })
})

test.describe('Schedule', () => {
  test('the day, with its visits', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule?d=2026-10-08', { isMobile })
    await expect(page.getByRole('main').getByText('Pour driveway, crew A').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Walkthrough').first()).toBeVisible()
    await expectVisitWords(page)
  })

  test('an empty week', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule?d=2026-10-08', { isMobile, schedule: [] })
    await expect(page.getByRole('heading', { level: 1, name: 'Schedule' }).or(page.getByText(/Nothing scheduled this (day|week)/)).first()).toBeVisible({ timeout: 30_000 })
    if (!isMobile) await expect(page.getByText(/Nothing scheduled this (day|week)/)).toBeVisible()
    await expect(page.getByRole('button', { name: /^New / }).first()).toBeVisible()
    await expectVisitWords(page)
  })

  test('the week', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule?d=2026-10-08', { isMobile })
    await page.getByRole(isMobile ? 'tab' : 'button', { name: 'Week', exact: true }).first().click()
    await expect(page.getByText('Final slab inspection').first()).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('the month', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule?d=2026-10-08', { isMobile })
    await expect(page.getByText('Pour driveway, crew A').first()).toBeVisible({ timeout: 30_000 })
    await page.getByRole(isMobile ? 'tab' : 'button', { name: 'Month', exact: true }).first().click()
    // The day's count is in, on the phone's grid and on the desktop's.
    await expect(page.locator('.fh-month__count, .fhsch-month__chip').first()).toBeVisible()
    await expectVisitWords(page)
  })
})

test.describe('The visit screens', () => {
  test('adding a visit', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule/new', { isMobile })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByLabel('Title')).toBeVisible()
    await expect(page).toHaveTitle(/· Fieldhorse$/)
    await expectVisitWords(page)
  })

  test('adding a visit for a lead', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule/new?lead=l-lead1', { isMobile })
    // From a lead the form is titled Schedule visit, now that the quote
    // lane's Schedule estimate is gone.
    await expect(page.getByRole('heading', { level: 1, name: /^Schedule visit$/ })).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('adding a visit, saved', async ({ context, page, isMobile }) => {
    // The mock does not answer an upsert with its rows; the server would.
    const routes = () => context.route('**/rest/v1/fh_schedule*', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const sent = [route.request().postDataJSON()].flat() as { id: string }[]
      return route.fulfill({ status: 201, json: sent.map((row) => ({ id: row.id })) })
    })
    await open(context, page, '/schedule/new', { isMobile, routes })
    await page.getByLabel('Title', { exact: true }).fill('Form footings')
    await page.getByLabel('Date', { exact: true }).fill('2026-10-08')
    await page.getByLabel('Time', { exact: true }).fill('09:00')
    await page.getByRole('button', { name: /^Save / }).click()
    await expect(page.getByText('Added to schedule').first()).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('changing a visit, saved', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule/s-pour/edit', { isMobile })
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Pour driveway, crew A', { timeout: 30_000 })
    await page.getByLabel('Title', { exact: true }).fill('Pour driveway, crew B')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText(/^\w+ saved$/).first()).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('a visit still loading', async ({ context, page, isMobile }) => {
    let release = () => {}
    const held = new Promise<void>((done) => { release = done })
    const routes = () => context.route('**/rest/v1/fh_schedule?*', async (route) => { await held; return route.fallback() })
    try {
      await open(context, page, '/schedule/s-pour/edit', { isMobile, routes })
      await expect(page.getByRole('status').filter({ hasText: /^Loading the / })).toBeVisible({ timeout: 30_000 })
      await expectVisitWords(page)
    } finally {
      release()
    }
  })

  test('a visit that would not load', async ({ context, page, isMobile }) => {
    const routes = () => context.route('**/rest/v1/fh_schedule?*', (route) => route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { message: 'Temporarily unavailable' } })
      : route.fallback())
    await open(context, page, '/schedule/s-pour/edit', { isMobile, routes })
    await expect(page.getByText(/^Couldn't load this /)).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('crew already booked on a visit with no title', async ({ context, page, isMobile }) => {
    const busy = { ...VISIT, id: 's-busy', org_id: 'org-1', contact_id: 'c-job2', title: null, assigned_to: 'crew-alice', assigned_user_ids: ['crew-alice'], start_at: '2026-10-08T13:00:00Z', end_at: '2026-10-08T15:00:00Z' }
    const members = [{ id: 'm1', user_id: 'crew-alice', name: 'Alice Crew', role: 'crew' }, { id: 'm2', user_id: 'crew-riley', name: 'Riley Foreman', role: 'foreman' }]
    const routes = () => context.route('**/api/org-members-list', (route) => route.fulfill({ json: { ok: true, org_id: 'org-1', members, invites: [], caller_role: 'owner' } }))
    await open(context, page, '/schedule/new', { isMobile, schedule: [busy], routes })
    await page.getByLabel('Title', { exact: true }).fill('Form footings')
    await page.getByLabel('Date', { exact: true }).fill('2026-10-08')
    await page.getByLabel('Time', { exact: true }).fill('08:00')
    // Alice is booked then, on a visit with no title, which her row names.
    // Once her availability is read she can still be ticked, with that
    // warning; the box is only off while it is being read (flows-ops-19).
    const crew = page.getByRole('region', { name: 'Crew allocation' })
    await expect(crew.getByRole('checkbox', { name: /Alice Crew/ })).toBeEnabled({ timeout: 30_000 })
    await expect(crew.getByRole('link', { name: /^Scheduled \w+$/ })).toBeVisible()
    await expectVisitWords(page)
  })

  test('changing a visit, with Delete under it', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule/s-pour/edit', { isMobile })
    await expect(page.getByLabel('Title')).toHaveValue('Pour driveway, crew A', { timeout: 30_000 })
    await expect(page.getByRole('button', { name: /^Delete / })).toBeVisible()
    await expectVisitWords(page)
  })

  test('a visit that is gone', async ({ context, page, isMobile }) => {
    await open(context, page, '/schedule/s-missing/edit', { isMobile })
    await expect(page.getByRole('heading', { level: 1, name: 'This visit is not here any more' })).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })
})

test.describe('The job', () => {
  test('More, with its delete warning', async ({ context, page, isMobile }) => {
    await open(context, page, '/jobs/c-job1/more', { isMobile })
    await expect(page.getByText(/This cannot be undone\./)).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('the reschedule prompt from Today', async ({ context, page, isMobile }) => {
    await open(context, page, '/jobs/c-job1?action=reschedule', { isMobile })
    await expect(page.getByText('Reschedule this job')).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('the schedule section, with visits', async ({ context, page, isMobile }) => {
    await open(context, page, '/jobs/c-job1?tab=schedule', { isMobile })
    await expect(page.getByText('Final slab inspection').first()).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('the schedule section, with none', async ({ context, page, isMobile }) => {
    const elsewhere = DAY_VISITS.filter((visit) => visit.contact_id !== 'c-job2')
    await open(context, page, '/jobs/c-job2?tab=schedule', { isMobile, schedule: elsewhere })
    await expect(page.getByText(/Nothing scheduled for this job/)).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('the activity, with a visit that has no title', async ({ context, page, isMobile }) => {
    await open(context, page, '/jobs/c-job1', { isMobile })
    // The visits sit under the newest few entries.
    const more = page.getByRole('button', { name: /^Show \d+ more$/ }).first()
    await expect(more).toBeVisible({ timeout: 30_000 })
    await more.click()
    await expect(page.getByText(/^Scheduled \w+$/).first()).toBeVisible()
    await expectVisitWords(page)
  })

  test('a job whose visits are all over', async ({ context, page, isMobile }) => {
    test.skip(isMobile, 'The facts panel is on the desktop job page')
    await open(context, page, '/jobs/c-job2', { isMobile, schedule: PAST_ONLY })
    await expect(page.getByText(/^No upcoming \w+$/)).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })
})

test.describe('The crew home', () => {
  test('for the owner', async ({ context, page, isMobile }) => {
    await open(context, page, '/crew', { isMobile })
    await expect(page.getByText(/^Today's /).first()).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('for a crew member', async ({ context, page, isMobile }) => {
    await open(context, page, '/crew', { isMobile, role: 'crew' })
    await expect(page.getByText(/^Today's /).first()).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('while today\'s visits are loading', async ({ context, page, isMobile }) => {
    let release = () => {}
    const held = new Promise<void>((done) => { release = done })
    const routes = () => context.route('**/rest/v1/fh_schedule?*', async (route) => { await held; return route.fallback() })
    try {
      await open(context, page, '/crew', { isMobile, routes })
      await expect(page.getByRole('status').filter({ hasText: /^Loading today's / }).first()).toBeAttached({ timeout: 30_000 })
      await expectVisitWords(page)
    } finally {
      release()
    }
  })
})

test.describe('Search', () => {
  test('finds visits, one with no title', async ({ context, page, isMobile }) => {
    if (isMobile) {
      await open(context, page, '/search?q=pour', { isMobile })
      await expect(page.getByText('Pour driveway, crew A').first()).toBeVisible({ timeout: 30_000 })
    } else {
      await open(context, page, '/', { isMobile })
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 })
      await page.keyboard.press('Control+k')
      const palette = page.getByRole('dialog', { name: 'Command palette' })
      await expect(palette).toBeVisible()
      await palette.getByRole('combobox').fill('pour')
      await expect(palette.getByText('Pour driveway, crew A').first()).toBeVisible({ timeout: 30_000 })
    }
    // The mock answers every title, so the visit with none is listed too.
    await expect(page.getByText(/^Untitled \w+$/).first()).toBeVisible()
    await expectVisitWords(page)
  })
})

test.describe('Pages about the app', () => {
  test('the quick guide to the day', async ({ context, page, isMobile }) => {
    await open(context, page, '/learn?guide=day', { isMobile })
    await expect(page.getByText('Plan your next visit').first()).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('the welcome page', async ({ context, page, isMobile }) => {
    await installMock(context, { supabaseHosts: ['qa-mock.supabase.co', 'pnmhblvslftdzfcdezbw.supabase.co'] })
    await page.setViewportSize(sizeFor(isMobile))
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('img[src="/media/app-today-phone.webp"]')).toHaveCount(1, { timeout: 30_000 })
    await expectVisitWords(page)
    await expectNoOldPictures(page)
  })

  test('the welcome page on an iPad', async ({ context, page, isMobile }) => {
    test.skip(isMobile, 'One iPad size is enough; the phone runs the welcome page above')
    await installMock(context, { supabaseHosts: ['qa-mock.supabase.co', 'pnmhblvslftdzfcdezbw.supabase.co'] })
    await page.setViewportSize({ width: 820, height: 1180 })
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.locator('img[src="/media/app-today-phone.webp"]')).toHaveCount(1, { timeout: 30_000 })
    await expectVisitWords(page)
    await expectNoOldPictures(page)
  })

  test('the design sheet', async ({ context, page, isMobile }) => {
    await open(context, page, '/design', { isMobile })
    await expect(page.getByText(/^Today, with the next /).first()).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })

  test('the privacy page', async ({ page, isMobile }) => {
    await page.setViewportSize(sizeFor(isMobile))
    await page.goto('/privacy', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByText(/Customer and job data/)).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })
})
