// The owner chose Visit for one booked block of time on the schedule
// (docs/design/naming.md, 2026-12-02). Event, Stop and schedule item named
// the same thing on Today, the Schedule, the visit screens, the job, the
// crew home, the quick guides, the welcome page and the privacy page. Each
// test opens one of those screens, on a phone and on a desktop where the
// screen has both, reads what a person reads there (the text on the page,
// every aria label, title, placeholder and alt text, and the tab title) and
// fails on any of the old words.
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
// What may stay. Schedule estimate on a lead is the quote lane's to rename
// (to Schedule visit). Stop as a verb keeps its meaning: the privacy page
// says turning notifications off stops them on that device.
const KEEP: RegExp[] = [
  /\bSchedule estimate\b/g,
  /\bstops them\b/g
]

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

const sizeFor = (isMobile: boolean) => isMobile ? PHONE : DESKTOP

async function open(
  context: BrowserContext,
  page: Page,
  path: string,
  { at = MORNING, schedule = DAY_VISITS, role, tables = {}, isMobile }: { at?: Date; schedule?: object[]; role?: string; tables?: SignInOptions['tables']; isMobile: boolean }
) {
  await signIn(context, { role, tables: { fh_schedule: schedule, ...tables } })
  // No forecast: the weather is not what these tests are about.
  await context.route('https://api.open-meteo.com/**', (route) => route.abort('internetdisconnected'))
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
    await expect(page.getByRole('heading', { level: 1, name: 'Schedule estimate' })).toBeVisible({ timeout: 30_000 })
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
    await expect(page.getByText(/ is gone\./)).toBeVisible({ timeout: 30_000 })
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
  })

  test('the privacy page', async ({ page, isMobile }) => {
    await page.setViewportSize(sizeFor(isMobile))
    await page.goto('/privacy', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByText(/Customer and job data/)).toBeVisible({ timeout: 30_000 })
    await expectVisitWords(page)
  })
})
