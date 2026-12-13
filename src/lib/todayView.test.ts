import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchHomeDashboard } from './homeDashboard.ts'
import type { HomeDashboardBundle, HomeNextAction, HomeTodayOnSite } from './homeDashboard.ts'
import { dayHeadline, nightHeadline } from './todayHeadline.ts'
import {
  answerButtonPath,
  answerCopy,
  answerRemindPath,
  answerTimesheetsPath,
  answerRepairPath,
  buildTodayView,
  currentForecast,
  forecastWindow,
  isEvening,
  navigateHref,
  navigateHrefHere,
  scheduleWeekPath,
  stopTime,
  todayWeather,
  tomorrowLine,
  visitRoute,
  waitingCopy,
  weatherLine,
  weekBounds,
  weekStrip
} from './todayView.ts'

// The phone and the company sit in Murfreesboro, Tennessee.
const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

// A stand in for the database behind fetchHomeDashboard, so the tests
// below read Today through the same queries the app sends. Each read
// returns the seeded rows of its table, kept by gte and lt and then cut by
// limit and range in the order the query calls them, as PostgREST does.
// Other calls (select, eq, in, not, order) pass every row.
const fakeDb = vi.hoisted(() => {
  type DbRow = Record<string, unknown>
  const tables: Record<string, DbRow[]> = {}
  const requests: { table: string; calls: [string, unknown[]][] }[] = []
  function from(table: string): unknown {
    const calls: [string, unknown[]][] = []
    requests.push({ table, calls })
    const respond = () => {
      let rows = tables[table] ?? []
      for (const [method, args] of calls) {
        const [column, value] = args
        if (method === 'gte') rows = rows.filter((row) => String(row[column as string]) >= String(value))
        else if (method === 'or' && table === 'fh_schedule') {
          const start = /start_at\.gte\."([^"]+)"/.exec(String(column))?.[1]
          if (start) rows = rows.filter(row => String(row.start_at) >= start || (!!row.end_at && String(row.end_at) > start))
        }
        else if (method === 'lt') rows = rows.filter((row) => String(row[column as string]) < String(value))
        else if (method === 'limit') rows = rows.slice(0, Number(args[0]))
        else if (method === 'range') rows = rows.slice(Number(args[0]), Number(args[1]) + 1)
      }
      return { data: rows, error: null }
    }
    const query: unknown = new Proxy({}, {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
            Promise.resolve(respond()).then(resolve, reject)
        }
        return (...args: unknown[]) => {
          calls.push([String(prop), args])
          return query
        }
      }
    })
    return query
  }
  return { tables, requests, from }
})
vi.mock('./supabase.ts', () => ({ supabase: { from: (table: string) => fakeDb.from(table) } }))

const LAT = 35.85
const LON = -86.39

/** Thursday, October 8, 2026, local time. */
function at(hours: number, minutes = 0, dayOffset = 0) {
  return new Date(2026, 9, 8 + dayOffset, hours, minutes)
}

function visit(id: string, contactId: string | null, start: Date, end: Date | null, extra: Partial<HomeTodayOnSite> = {}): HomeTodayOnSite {
  return {
    id,
    contactId,
    title: `Visit ${id}`,
    clientName: contactId ? `Job ${contactId}` : null,
    stage: 'job',
    startAt: start.toISOString(),
    endAt: end ? end.toISOString() : null,
    address: contactId ? `${id} Main St` : null,
    jobTitle: null,
    ...extra
  }
}

function action(n: number, extra: Partial<HomeNextAction> = {}): HomeNextAction {
  return {
    id: `a-${n}`,
    kind: 'followup',
    recordKind: 'lead',
    recordId: `lead-${n}`,
    contactId: '',
    verb: 'Follow up',
    contactName: `Lead ${n}`,
    contactAmount: 0,
    dueIso: at(9).toISOString(),
    dueKind: 'waited',
    title: `Follow up with Lead ${n}`,
    detail: 'Lead waiting 9 days',
    urgencyLabel: 'Follow up',
    urgencyTone: 'warn',
    urgency: n,
    tab: 'overview',
    intent: 'follow_up',
    ...extra
  }
}

function bundle(overrides: Partial<HomeDashboardBundle> = {}): HomeDashboardBundle {
  return {
    pipeline: 0,
    pipelinePrev: 0,
    dealsAtRisk: { count: 0, value: 0, followUps: 0, quotesAttention: 0 },
    jobsBehind: 0,
    invoicingWeek: 0,
    topPipeline: [],
    jobHealth: [],
    stageBreakdown: { won: 0, active: 0, lead: 0 },
    stageRail: [],
    todayOnSite: [],
    tomorrowOnSite: [],
    nextActions: [],
    photoUrlByJob: {},
    ...overrides
  }
}

function threeStops() {
  return [
    visit('v1', 'job-1', at(7, 30), at(11), { title: 'Pour slab, crew A', clientName: 'Whitcomb garage slab', address: '2210 Ridgecrest Dr' }),
    visit('v2', 'job-2', at(13, 30), at(16), { title: 'Site visit' }),
    visit('v3', 'job-3', at(16, 30), at(17, 30), { title: 'Walkthrough' })
  ]
}

function headlineStops(rows: HomeTodayOnSite[]) {
  return rows.map((row) => ({ startAt: row.startAt as string, title: row.title }))
}

describe('isEvening', () => {
  it('is true after sunset and after noon', () => {
    expect(isEvening(at(19, 40), LAT, LON)).toBe(true)
  })

  it('is false before sunrise, because it is morning', () => {
    expect(isEvening(at(5), LAT, LON)).toBe(false)
  })

  it('is false in daylight', () => {
    expect(isEvening(at(12, 30), LAT, LON)).toBe(false)
  })

  it('uses 7 pm when there is no location', () => {
    expect(isEvening(at(18, 30))).toBe(false)
    expect(isEvening(at(19, 30))).toBe(true)
  })
})

describe('buildTodayView', () => {
  it('at 6:40 am with three stops, shows the day headline and the first stop next', () => {
    const today = threeStops()
    const view = buildTodayView({
      bundle: bundle({ todayOnSite: today, photoUrlByJob: { 'job-1': 'https://example.test/slab.jpg' } }),
      now: at(6, 40),
      lat: LAT,
      lon: LON
    })
    expect(view.evening).toBe(false)
    expect(view.title).toEqual(dayHeadline(headlineStops(today)).title)
    expect(view.title).toEqual(['Three visits.', 'First pour at 7:30 am.'])
    expect(view.nextStop).toEqual({
      kind: 'job',
      jobId: 'job-1',
      path: '/jobs/job-1',
      title: 'Whitcomb garage slab',
      startAt: today[0].startAt,
      endAt: today[0].endAt,
      now: false,
      address: '2210 Ridgecrest Dr',
      photoUrl: 'https://example.test/slab.jpg'
    })
    expect(view.day.map((row) => row.id)).toEqual(['v1', 'v2', 'v3'])
    expect(view.done).toEqual([])
  })

  // flows-ops-7: once the last visit is over, the headline says what is
  // left by name, and the line under it turns to tomorrow without waiting
  // for sunset.
  it('wraps up by naming the shifts to approve and the reminders to send', () => {
    const dec = (hours: number, minutes = 0) => new Date(2026, 11, 1, hours, minutes)
    const today = [
      visit('w1', 'job-1', dec(7), dec(9), { title: 'Pour driveway, crew A' }),
      visit('w2', 'job-2', dec(10), dec(12), { title: 'Set forms and rebar' })
    ]
    const overdue = action(1, { id: 'inv-overdue-inv-1', kind: 'inv-overdue', urgency: 96 })
    const input = {
      bundle: bundle({ todayOnSite: today, nextActions: [overdue], nextActionsTotal: 1 }),
      lat: 35.84,
      lon: -86.36,
      timesheets: { count: 4, minutes: 2182, cost: 1018, flagged: 1, invalid: 0 }
    }
    const during = buildTodayView({ ...input, now: dec(11) })
    expect(during.wrapUp).toBe(false)
    const after = buildTodayView({ ...input, now: dec(13) })
    expect(after.evening).toBe(false)
    expect(after.wrapUp).toBe(true)
    expect(after.title).toEqual(['Two visits done.', 'Four shifts to approve, one reminder to send.'])
    const night = buildTodayView({ ...input, now: dec(18) })
    expect(night.evening).toBe(true)
    expect(night.wrapUp).toBe(true)
    expect(night.title).toEqual(['Two visits done.', 'Four shifts to approve, one reminder to send.'])
    // A day with no visits has nothing to wrap up.
    expect(buildTodayView({ ...input, bundle: bundle(), now: dec(13) }).wrapUp).toBe(false)
  })

  // nav-copy-r4: the card under "On site since 12:30 pm." said Next visit
  // for the visit under way. It is the visit now until it ends.
  it('marks the card\'s visit as now from its start until its end, and next before', () => {
    const today = threeStops()
    const before = buildTodayView({ bundle: bundle({ todayOnSite: today }), now: at(13), lat: LAT, lon: LON })
    expect(before.nextStop).toMatchObject({ jobId: 'job-2', now: false, startAt: today[1].startAt, endAt: today[1].endAt })
    const during = buildTodayView({ bundle: bundle({ todayOnSite: today }), now: at(14), lat: LAT, lon: LON })
    expect(during.nextStop).toMatchObject({ jobId: 'job-2', now: true })
    expect(during.title[1]).toBe('On site since 1:30 pm.')
    const atStart = buildTodayView({ bundle: bundle({ todayOnSite: today }), now: at(13, 30), lat: LAT, lon: LON })
    expect(atStart.nextStop?.now).toBe(true)
    const gap = buildTodayView({ bundle: bundle({ todayOnSite: today }), now: at(16, 10), lat: LAT, lon: LON })
    expect(gap.nextStop).toMatchObject({ jobId: 'job-3', now: false })
  })

  it('at 3:00 pm with the first stop finished, the second is next and the first is done', () => {
    const view = buildTodayView({ bundle: bundle({ todayOnSite: threeStops() }), now: at(15), lat: LAT, lon: LON })
    expect(view.nextStop?.jobId).toBe('job-2')
    expect(view.done.map((row) => row.id)).toEqual(['v1'])
  })

  it('at 7:40 pm in Murfreesboro in October, shows the evening headline', () => {
    const answers = [action(1), action(2)]
    const view = buildTodayView({
      bundle: bundle({
        todayOnSite: threeStops(),
        tomorrowOnSite: [visit('t1', 'job-4', at(9, 0, 1), at(10, 0, 1))],
        nextActions: answers
      }),
      now: at(19, 40),
      lat: LAT,
      lon: LON
    })
    expect(view.evening).toBe(true)
    expect(view.title).toEqual(nightHeadline({ stopsToday: 3, openAnswers: 2 }).title)
    expect(view.title).toEqual(['Three visits done.', 'Two items need attention.'])
    expect(view.done).toHaveLength(3)
    expect(view.nextStop).toBeNull()
    expect(view.tomorrow.map((row) => row.id)).toEqual(['t1'])
  })

  // flows-ops-7: in December the sun sets in Murfreesboro at about 4:35 pm.
  // A visit still ahead or under way after that keeps the day view: the
  // headline says what is next, and the next stop card stays.
  it('after a winter sunset, stays on the day while a visit is still ahead or under way', () => {
    const dec = (hours: number, minutes = 0) => new Date(2026, 11, 1, hours, minutes)
    const today = [
      visit('w1', 'job-1', dec(7), dec(9), { title: 'Pour driveway, crew A' }),
      visit('w2', 'job-2', dec(12, 30), dec(14), { title: 'Set forms and rebar' }),
      visit('w3', 'job-3', dec(17, 30), dec(18, 15), { title: 'Walk the lot' })
    ]
    const input = { bundle: bundle({ todayOnSite: today, nextActions: [action(1)] }), lat: 35.84, lon: -86.36 }
    expect(isEvening(dec(16, 45), input.lat, input.lon)).toBe(true)

    const ahead = buildTodayView({ ...input, now: dec(16, 45) })
    expect(ahead.evening).toBe(false)
    expect(ahead.nextStop).toMatchObject({ jobId: 'job-3', startAt: today[2].startAt })
    expect(ahead.title).toEqual(['Two of three visits done.', 'Next at 5:30 pm.'])

    const under = buildTodayView({ ...input, now: dec(17, 45) })
    expect(under.evening).toBe(false)
    expect(under.nextStop?.jobId).toBe('job-3')
    expect(under.title).toEqual(['Two of three visits done.', 'On site since 5:30 pm.'])

    // Once the last visit is over, the evening wrap up.
    const after = buildTodayView({ ...input, now: dec(18, 20) })
    expect(after.evening).toBe(true)
    expect(after.nextStop).toBeNull()
    expect(after.title).toEqual(['Three visits done.', 'One item needs attention.'])
  })

  it('at 5:00 am, before sunrise, is not the evening', () => {
    const view = buildTodayView({ bundle: bundle({ todayOnSite: threeStops() }), now: at(5), lat: LAT, lon: LON })
    expect(view.evening).toBe(false)
    expect(view.title).toEqual(['Three visits.', 'First pour at 7:30 am.'])
  })

  it('an empty bundle is a clear day with nothing next', () => {
    const view = buildTodayView({ bundle: bundle(), now: at(8), lat: LAT, lon: LON })
    expect(view.nextStop).toBeNull()
    expect(view.answers).toEqual([])
    expect(view.answersTotal).toBe(0)
    expect(view.title).toEqual(['Clear day.', 'Nothing on the schedule.'])
    expect(view.weatherLine).toBeNull()
  })

  it('shows three answers and counts all of them', () => {
    const actions = Array.from({ length: 8 }, (_, i) => action(i + 1))
    const view = buildTodayView({ bundle: bundle({ nextActions: actions }), now: at(8) })
    expect(view.answers).toHaveLength(3)
    expect(view.answers.map((a) => a.id)).toEqual(['a-1', 'a-2', 'a-3'])
    expect(view.answersTotal).toBe(8)
    expect(view.title).toEqual(['No visits scheduled.', 'Eight items need attention.'])
  })

  it('has no photo when the job has none', () => {
    const view = buildTodayView({ bundle: bundle({ todayOnSite: threeStops(), photoUrlByJob: { 'job-9': 'x.jpg' } }), now: at(6, 40) })
    expect(view.nextStop?.photoUrl).toBeNull()
  })

  it('keeps the earliest standalone visit on the card until its end, then advances to the job', () => {
    const pickup = visit('v0', null, at(7), at(8), { title: 'Supplier pickup', stage: null })
    const data = bundle({ todayOnSite: [visit('v1', 'job-1', at(9), at(10)), pickup] })
    const read = (now: Date) => buildTodayView({ bundle: data, now, mayPlan: true })
    const before = read(at(6, 40))
    expect(before.title[1]).toBe('First at 7:00 am.')
    expect(before.nextStop).toMatchObject({
      kind: 'visit', title: 'Supplier pickup', startAt: pickup.startAt, now: false,
      jobId: null, photoUrl: null, path: '/schedule/v0/edit'
    })
    expect(before.day[0]).toBe(pickup)
    expect(read(at(7, 30)).nextStop).toMatchObject({ title: 'Supplier pickup', now: true })
    expect(read(at(8)).nextStop).toMatchObject({ kind: 'job', jobId: 'job-1' })
  })

  it('keeps a standalone visit visible without exposing an edit link when unable to plan', () => {
    const pickup = visit('s/1', null, at(7), at(8), { title: 'Load trailer', stage: null })
    const data = bundle({ todayOnSite: [pickup] })
    const view = buildTodayView({ bundle: data, now: at(6) })
    expect(view.nextStop).toMatchObject({ kind: 'visit', title: 'Load trailer', path: null })
    expect(visitRoute(pickup, false)).toBeNull()
    expect(visitRoute(pickup, true)).toBe('/schedule/s%2F1/edit')
  })

  it('links to the requested week, including Sunday across a Saturday evening boundary', () => {
    expect(scheduleWeekPath()).toBe('/schedule?view=week')
    expect(scheduleWeekPath(new Date(2026, 9, 10, 22))).toBe('/schedule?view=week&d=2026-10-11')
    expect(scheduleWeekPath(new Date(2026, 11, 31, 23))).toBe('/schedule?view=week&d=2027-01-01')
  })

  // flows-sales-2: an estimate on a lead is a stop like any other. It can be
  // the next stop, and its card opens the lead.
  it('makes an estimate booked on a lead the next stop, opening the lead', () => {
    const estimate = visit('est', null, at(9), at(10), {
      leadId: 'lead-dana',
      title: 'Estimate',
      clientName: 'Dana Whitfield',
      stage: 'lead',
      address: '88 Mill Creek Rd, Smyrna',
      jobTitle: 'Driveway replacement'
    })
    const view = buildTodayView({ bundle: bundle({ todayOnSite: [estimate] }), now: at(6, 40) })
    expect(view.nextStop).toEqual({
      kind: 'lead',
      jobId: null,
      path: '/leads/lead-dana',
      title: 'Dana Whitfield',
      jobTitle: 'Estimate, Driveway replacement',
      startAt: estimate.startAt,
      endAt: estimate.endAt,
      now: false,
      address: '88 Mill Creek Rd, Smyrna',
      photoUrl: null
    })
  })

  it('opens the quote from a visit booked on a quote', () => {
    const walk = visit('walk', null, at(9), at(10), { quoteId: 'quote-deck', title: 'Quote walk', clientName: 'Pat Lindqvist', stage: 'quote' })
    expect(buildTodayView({ bundle: bundle({ todayOnSite: [walk] }), now: at(6, 40) }).nextStop).toMatchObject({ kind: 'quote', path: '/quotes/quote-deck' })
    expect(visitRoute(walk)).toBe('/quotes/quote-deck')
  })

  it('opens linked records directly and hides standalone edit links by default', () => {
    expect(visitRoute(visit('j', 'job-1', at(9), at(10)))).toBe('/jobs/job-1')
    expect(visitRoute(visit('l', null, at(9), at(10), { leadId: 'lead-1', stage: 'lead' }))).toBe('/leads/lead-1')
    expect(visitRoute(visit('n', null, at(9), at(10), { stage: null }))).toBeNull()
  })

  // first-impression-21: the first real steps, not "Plan the week" with
  // nothing to plan. A sent quote is not a job to plan (first-impression-x1):
  // Plan the week waits for the first job.
  it('offers the first steps not yet done on an empty day, and Plan the week only once a job exists', () => {
    const fresh = buildTodayView({ bundle: bundle({ setup: { customers: false, quotes: false, jobs: false } }), now: at(8) })
    expect(fresh.getStarted.map((step) => step.key)).toEqual(['customers', 'quote', 'job'])
    expect(fresh.getStarted[0]).toMatchObject({ path: '/clients/new', action: { label: 'Import', path: '/import' } })
    expect(fresh.getStarted[1]).toMatchObject({ path: '/quotes/new' })
    expect(fresh.getStarted[2]).toMatchObject({ path: '/jobs/new' })
    expect(fresh.planWeek).toBe(false)

    const quoted = buildTodayView({
      bundle: bundle({ setup: { customers: true, quotes: true, jobs: false }, stageRail: [{ key: 'quote', count: 1, total: 900 }] }),
      now: at(8)
    })
    expect(quoted.getStarted.map((step) => step.key)).toEqual(['job'])
    expect(quoted.planWeek).toBe(false)

    const done = buildTodayView({ bundle: bundle({ setup: { customers: true, quotes: true, jobs: true } }), now: at(8) })
    expect(done.getStarted).toEqual([])
    expect(done.planWeek).toBe(true)
  })

  // first-impression-21: Get started gains Invite your crew, which ticks
  // off once a second person is on the team. Unknown team, no step.
  it('asks to invite the crew until a second person is on the team', () => {
    const setup = { customers: true, quotes: true, jobs: false }
    const solo = buildTodayView({ bundle: bundle({ setup }), now: at(8), teamSize: 1 })
    expect(solo.getStarted.map((step) => step.key)).toEqual(['job', 'crew'])
    expect(solo.getStarted[1]).toMatchObject({ title: 'Invite your crew', path: '/team/invite' })
    expect(solo.getStartedTotal).toBe(4)
    const team = buildTodayView({ bundle: bundle({ setup }), now: at(8), teamSize: 2 })
    expect(team.getStarted.map((step) => step.key)).toEqual(['job'])
    expect(team.getStartedTotal).toBe(4)
    const unknown = buildTodayView({ bundle: bundle({ setup }), now: at(8) })
    expect(unknown.getStarted.map((step) => step.key)).toEqual(['job'])
    expect(unknown.getStartedTotal).toBe(3)
  })

  // Review of first-impression-21: a company of one that has long had its
  // customers, quotes and jobs got a Get started card for the crew alone on
  // every day with no visits, on every device it had not said Not now on.
  // The crew step goes with the other first steps, not on its own.
  it('does not ask a company of one with its first steps done to invite a crew', () => {
    const settled = buildTodayView({ bundle: bundle({ setup: { customers: true, quotes: true, jobs: true } }), now: at(8), teamSize: 1 })
    expect(settled.getStarted).toEqual([])
  })

  // first-impression-x1: once the first quote was sent, Today said nothing
  // about it. On a day with no visits it lists the quotes waiting on a yes.
  it('lists the quotes waiting on the customer on a day with no visits, three at most', () => {
    const waiting = ['q-1', 'q-2', 'q-3', 'q-4'].map((id, i) => ({
      id, title: `Quote ${i + 1}`, amount: 1000 * (i + 1), sentAt: at(9, 0, -i).toISOString(), clientName: `Customer ${i + 1}`, viewed: false
    }))
    const empty = buildTodayView({ bundle: bundle({ waitingQuotes: waiting, waitingQuotesTotal: 5 }), now: at(8) })
    expect(empty.waiting.map((q) => q.id)).toEqual(['q-1', 'q-2', 'q-3'])
    expect(empty.waitingTotal).toBe(5)
    const busy = buildTodayView({ bundle: bundle({ waitingQuotes: waiting, waitingQuotesTotal: 5, todayOnSite: threeStops() }), now: at(8) })
    expect(busy.waiting).toEqual([])
    // A bundle cached before it knew them lists none.
    expect(buildTodayView({ bundle: bundle(), now: at(8) }).waiting).toEqual([])
  })

  it('says when a waiting quote went out, whether it was opened, and who it waits on', () => {
    const quote = { id: 'q-deck', title: 'Deck rebuild', amount: 18500, sentAt: at(7, 10).toISOString(), clientName: 'Dana Whitfield', viewed: false }
    expect(waitingCopy(quote, at(9))).toEqual({ title: 'Deck rebuild', subline: 'Sent today, waiting on Dana Whitfield' })
    expect(waitingCopy({ ...quote, sentAt: at(16, 0, -1).toISOString(), viewed: true }, at(9))).toEqual({ title: 'Deck rebuild', subline: 'Sent yesterday, opened, waiting on Dana Whitfield' })
    expect(waitingCopy({ ...quote, title: '', sentAt: at(9, 0, -3).toISOString() }, at(9))).toEqual({ title: 'Dana Whitfield', subline: 'Sent 3 days ago, waiting on Dana Whitfield' })
    expect(waitingCopy({ ...quote, sentAt: null }, at(9)).subline).toBe('Waiting on Dana Whitfield')
  })

  // A yes from a customer is the first job, made from its quote, not typed
  // again on a blank job form.
  it('points the first job step at a quote the customer approved', () => {
    const yes = action(1, {
      id: 'quote-approved-q-dana',
      kind: 'quote-approved',
      recordKind: 'quote',
      recordId: 'q-dana',
      contactName: 'Dana Whitfield',
      urgency: -1,
      intent: 'make_job'
    })
    const view = buildTodayView({
      bundle: bundle({ setup: { customers: true, quotes: true, jobs: false }, nextActions: [yes] }),
      now: at(8)
    })
    expect(view.getStarted).toEqual([
      { key: 'job', title: 'Add your first job', subline: 'Dana Whitfield said yes. Make it a job.', path: '/quotes/q-dana' }
    ])
    // Without a yes, the step opens a new job as before.
    const none = buildTodayView({ bundle: bundle({ setup: { customers: true, quotes: true, jobs: false } }), now: at(8) })
    expect(none.getStarted[0]).toMatchObject({ key: 'job', path: '/jobs/new' })
  })

  it('keeps the first steps off a day with visits, and off a bundle cached before it knew them', () => {
    const busy = buildTodayView({ bundle: bundle({ setup: { customers: false, quotes: false, jobs: false }, todayOnSite: threeStops() }), now: at(8) })
    expect(busy.getStarted).toEqual([])
    const cached = buildTodayView({ bundle: bundle(), now: at(8) })
    expect(cached.getStarted).toEqual([])
    expect(cached.planWeek).toBe(true)
  })

  // nav-copy-17: crew hours waiting for approval are something waiting on
  // the owner, with the count, and they open Timesheets on what is waiting.
  it('lists the shifts waiting for approval among what needs an answer, and counts them', () => {
    const actions = [action(1, { urgency: -1, id: 'yes' }), action(2, { urgency: 3 })]
    const view = buildTodayView({ bundle: bundle({ nextActions: actions, nextActionsTotal: 2 }), now: at(8), timesheets: { count: 3, minutes: 1470, cost: 686, flagged: 1, invalid: 0 } })
    expect(view.answersTotal).toBe(3)
    expect(view.answers.map((a) => a.id)).toEqual(['yes', 'timesheets', 'a-2'])
    const row = view.answers[1]
    // The line Timesheets prints under its count, in its words (flows-ops-r3, nav-copy-r3).
    expect(answerCopy(row, at(8))).toMatchObject({ title: '3 shifts waiting for approval', subline: '24:30 total · $686 · 1 flagged', actionLabel: 'Review' })
    expect(answerTimesheetsPath(row)).toBe('/timesheets?window=all')
    expect(answerTimesheetsPath(actions[0])).toBeNull()
  })

  it('says nothing about timesheets when none wait, or they were not read', () => {
    expect(buildTodayView({ bundle: bundle(), now: at(8), timesheets: { count: 0, minutes: 0, cost: null, flagged: 0, invalid: 0 } }).answersTotal).toBe(0)
    expect(buildTodayView({ bundle: bundle(), now: at(8), timesheets: null }).answersTotal).toBe(0)
    // A manager reads no pay, so the line has no cost.
    const one = buildTodayView({ bundle: bundle(), now: at(8), timesheets: { count: 1, minutes: 45, cost: null, flagged: 0, invalid: 0 } }).answers[0]
    expect(answerCopy(one, at(8))).toMatchObject({ title: '1 shift waiting for approval', subline: '0:45 total' })
  })

  it('treats a visit with no end as over once it starts', () => {
    const view = buildTodayView({ bundle: bundle({ todayOnSite: [visit('v1', 'job-1', at(9), null)] }), now: at(9, 5) })
    expect(view.nextStop).toBeNull()
    expect(view.done.map((row) => row.id)).toEqual(['v1'])
  })

  it('keeps each list to its own day, even when the bundle is from yesterday', () => {
    const view = buildTodayView({
      bundle: bundle({
        todayOnSite: [visit('old', 'job-1', at(9, 0, -1), at(10, 0, -1)), visit('v1', 'job-2', at(9), at(10))],
        tomorrowOnSite: [visit('v1', 'job-2', at(9), at(10)), visit('t1', 'job-3', at(8, 0, 1), at(9, 0, 1))]
      }),
      now: at(6)
    })
    expect(view.day.map((row) => row.id)).toEqual(['v1'])
    expect(view.tomorrow.map((row) => row.id)).toEqual(['t1'])
  })

  it('after midnight, moves the visits a bundle listed as tomorrow onto today', () => {
    const view = buildTodayView({
      bundle: bundle({
        todayOnSite: threeStops(),
        tomorrowOnSite: [
          visit('t2', 'job-5', at(13, 0, 1), at(14, 0, 1), { title: 'Castellanos site measure' }),
          visit('t1', 'job-4', at(9, 0, 1), at(10, 0, 1), { title: 'Final slab inspection' })
        ]
      }),
      now: at(6, 30, 1),
      lat: LAT,
      lon: LON
    })
    expect(view.day.map((row) => row.id)).toEqual(['t1', 't2'])
    expect(view.title).toEqual(['Two visits.', 'First at 9:00 am.'])
    expect(view.nextStop?.jobId).toBe('job-4')
    expect(view.tomorrow).toEqual([])
  })

  it('reads a cached bundle that has no tomorrow yet', () => {
    const cached = bundle()
    delete (cached as Partial<HomeDashboardBundle>).tomorrowOnSite
    expect(buildTodayView({ bundle: cached, now: at(20), lat: LAT, lon: LON }).tomorrow).toEqual([])
  })

  it('builds the weather line from the temperature, the sky and the work window', () => {
    const view = buildTodayView({
      bundle: bundle(),
      now: at(6, 40),
      weather: { tempF: 71.4, code: 2, window: { status: 'go', label: 'Clear to work until 3 pm' } }
    })
    expect(view.weatherLine).toBe('71° and partly cloudy. Clear to work until 3 pm.')
  })
})

describe('Today past six, read through the dashboard queries', () => {
  beforeEach(() => {
    for (const table of Object.keys(fakeDb.tables)) delete fakeDb.tables[table]
    fakeDb.requests.length = 0
  })

  async function todayAt(now: Date) {
    return buildTodayView({ bundle: await fetchHomeDashboard('user-1', now, 'org-1'), now, lat: LAT, lon: LON })
  }

  // Eight visits on one day, 7:30 am to 4:00 pm, each 45 minutes, with the
  // job embedded as the schedule query reads it.
  function eightVisits(dayOffset: number) {
    const starts = [[7, 30], [8, 30], [9, 30], [10, 30], [11, 30], [12, 30], [14, 30], [16, 0]]
    return starts.map(([hours, minutes], i) => ({
      id: `d${dayOffset}-v${i + 1}`,
      contact_id: `job-${i + 1}`,
      start_at: at(hours, minutes, dayOffset).toISOString(),
      end_at: at(hours, minutes + 45, dayOffset).toISOString(),
      title: i === 0 ? 'Pour slab, crew A' : `Visit ${i + 1}`,
      fh_contacts: { name: `Job ${i + 1}`, stage: 'job', address: `${i + 1} Main St`, job_title: null }
    }))
  }

  // Leads (fh_leads rows) whose follow up fell due ten days ago or more,
  // each one a call to make. The last one is the most overdue.
  function quietLeads(count: number) {
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return Array.from({ length: count }, (_, i) => ({
      id: `lead-${i + 1}`,
      client_id: `client-${i + 1}`,
      title: 'Driveway',
      status: 'open',
      follow_up_on: ymd(at(9, 0, -(10 + i))),
      last_contact: null,
      created_at: at(9, 0, -60).toISOString(),
      updated_at: at(9, 0, -(10 + i)).toISOString(),
      fh_clients: { name: `Lead ${i + 1}` }
    }))
  }

  it.each([
    { orgId: 'org-1', column: 'org_id', value: 'org-1' },
    { orgId: null, column: 'user_id', value: 'user-1' }
  ])('reads the lead phone inside the existing $column scope and offers contact repair', async ({ orgId, column, value }) => {
    fakeDb.tables.fh_leads = [{
      ...quietLeads(1)[0],
      client_id: 'client-1',
      fh_clients: { name: 'Rosa Delgado', phone: '  ' }
    }]
    const now = at(8)
    const loaded = await fetchHomeDashboard('user-1', now, orgId)
    const item = buildTodayView({ bundle: loaded, now }).answers[0]
    expect(item).toMatchObject({ clientId: 'client-1', contactPhone: null, verb: 'Add phone' })
    expect(answerCopy(item, now)).toMatchObject({ title: 'Add phone for Rosa Delgado', actionLabel: 'Add phone' })
    expect(answerRepairPath(item)).toBe('/clients/client-1?edit=contact')
    const reads = fakeDb.requests.filter((request) => request.table === 'fh_leads')
    expect(reads.length).toBeGreaterThan(0)
    for (const read of reads) {
      expect(read.calls).toContainEqual(['eq', [column, value]])
      expect(read.calls.some(([method, args]) => method === 'select' && String(args[0]).includes('fh_clients!fh_leads_client_id_fkey(name, phone, address)'))).toBe(true)
    }
  })

  it('keeps an overnight job on Today across a fresh read and a cached midnight rollover', async () => {
    const lastNight = { ...eightVisits(-1)[0], start_at: at(22, 0, -1).toISOString(), end_at: at(2).toISOString() }
    const midnight = { ...lastNight, id: 'ends-at-midnight', end_at: at(0).toISOString() }
    const first = eightVisits(0)[0]
    fakeDb.tables.fh_schedule = [lastNight, midnight, first]
    const old = await fetchHomeDashboard('user-1', at(23, 0, -1), 'org-1')
    const cached = buildTodayView({ bundle: old, now: at(1) })
    const fresh = await todayAt(at(1))
    for (const screen of [cached, fresh]) {
      expect(screen.day.map(row => row.id)).toEqual([lastNight.id, first.id])
      expect(screen.nextStop).toMatchObject({ now: true, startAt: lastNight.start_at })
      expect(screen.tomorrow).toEqual([])
    }
    const after = await todayAt(at(2))
    expect(after.done.map(row => row.id)).toEqual([lastNight.id])
    expect(after.nextStop?.startAt).toBe(first.start_at)
    const strip = weekStrip([lastNight, midnight, first], at(1))
    expect(strip.filter(day => day.count).map(day => day.count)).toEqual([2, 2])
  })

  it('with eight visits counts all eight, and at 2 pm the seventh is next in the headline and the card', async () => {
    fakeDb.tables.fh_schedule = [...eightVisits(0), ...eightVisits(1)]
    expect((await todayAt(at(6, 40))).title).toEqual(['Eight visits.', 'First pour at 7:30 am.'])
    const view = await todayAt(at(14))
    expect(view.evening).toBe(false)
    // flows-ops-7: not "First pour at 7:30 am." at 2 pm.
    expect(view.title).toEqual(['Six of eight visits done.', 'Next at 2:30 pm.'])
    expect(view.day).toHaveLength(8)
    expect(view.done).toHaveLength(6)
    expect(view.nextStop).toMatchObject({ jobId: 'job-7', title: 'Job 7', address: '7 Main St' })
  })

  it('in the evening "Today, done" counts all eight, and tomorrow lists all eight', async () => {
    fakeDb.tables.fh_schedule = [...eightVisits(0), ...eightVisits(1)]
    const view = await todayAt(at(19, 40))
    expect(view.evening).toBe(true)
    expect(view.title[0]).toBe('Eight visits done.')
    expect(`${view.done.length} of ${view.day.length}`).toBe('8 of 8')
    expect(view.tomorrow).toHaveLength(8)
  })

  it('a bundle fetched at 9:00 pm shows the right visits at 6:30 the next morning', async () => {
    // Eight visits yesterday, three today.
    fakeDb.tables.fh_schedule = [...eightVisits(0), ...eightVisits(1).slice(0, 3)]
    const cached = await fetchHomeDashboard('user-1', at(21), 'org-1')
    const view = buildTodayView({ bundle: cached, now: at(6, 30, 1), lat: LAT, lon: LON })
    expect(view.evening).toBe(false)
    expect(view.title).toEqual(['Three visits.', 'First pour at 7:30 am.'])
    expect(view.day.map((row) => row.id)).toEqual(['d1-v1', 'd1-v2', 'd1-v3'])
    expect(view.done).toEqual([])
    expect(view.nextStop).toMatchObject({ jobId: 'job-1', startAt: at(7, 30, 1).toISOString(), address: '1 Main St' })
    // The bundle never read the day after, so tomorrow waits for a refresh.
    expect(view.tomorrow).toEqual([])
  })

  // flows-sales-2: an estimate on a lead whose customer has no address on
  // file still says where it is, from the Where line typed on the visit.
  it('reads the Where line of an estimate whose customer has no address, for its Navigate', async () => {
    fakeDb.tables.fh_leads = [{ ...quietLeads(1)[0], id: 'lead-pat', follow_up_on: null, fh_clients: { name: 'Pat Lindqvist', phone: null, address: null } }]
    fakeDb.tables.fh_schedule = [{
      id: 'est', contact_id: null, lead_id: 'lead-pat', quote_id: null, title: 'Estimate', description: 'Pat Lindqvist, 12 Oak St',
      start_at: at(10).toISOString(), end_at: at(11).toISOString(), fh_contacts: null
    }]
    const view = await todayAt(at(8))
    expect(view.day[0]).toMatchObject({ leadId: 'lead-pat', clientName: 'Pat Lindqvist', address: '12 Oak St' })
    expect(view.nextStop).toMatchObject({ kind: 'lead', path: '/leads/lead-pat', address: '12 Oak St' })
    const reads = fakeDb.requests.filter((request) => request.table === 'fh_schedule')
    const selects = reads.flatMap((read) => read.calls.filter(([method]) => method === 'select').map(([, args]) => String(args[0])))
    // The reads of today's and tomorrow's visits, the ones that carry a title.
    const dayReads = selects.filter((columns) => /\btitle\b/.test(columns))
    expect(dayReads).toHaveLength(2)
    for (const columns of dayReads) expect(columns).toMatch(/\bdescription\b/)
  })

  it('with 14 actions the Needs an answer count reads 14', async () => {
    fakeDb.tables.fh_leads = quietLeads(14)
    const view = await todayAt(at(8))
    expect(view.answers).toHaveLength(3)
    expect(view.answersTotal).toBe(14)
  })

  it('in the evening with 14 actions, says 14 items need attention', async () => {
    fakeDb.tables.fh_leads = quietLeads(14)
    const view = await todayAt(at(19, 40))
    expect(view.title).toEqual(['No visits scheduled.', '14 items need attention.'])
  })

  it('See all lists every action in urgency order', async () => {
    fakeDb.tables.fh_leads = quietLeads(25)
    const view = await todayAt(at(8))
    expect(view.answersTotal).toBe(25)
    expect(view.seeAll).toHaveLength(25)
    expect(view.seeAll[0].recordId).toBe('lead-25')
    expect(view.answers.map((a) => a.id)).toEqual(view.seeAll.slice(0, 3).map((a) => a.id))
  })

  it('a bundle that carries a total counts past its list', () => {
    const view = buildTodayView({
      bundle: bundle({ nextActions: Array.from({ length: 20 }, (_, i) => action(i + 1)), nextActionsTotal: 34 }),
      now: at(19, 40),
      lat: LAT,
      lon: LON
    })
    expect(view.answersTotal).toBe(34)
    expect(view.seeAll).toHaveLength(20)
    expect(view.title[1]).toBe('34 items need attention.')
  })

  it('a bundle cached before the total existed counts its own list', () => {
    const cached = bundle({ nextActions: [action(1), action(2), action(3), action(4)] })
    delete (cached as Partial<HomeDashboardBundle>).nextActionsTotal
    const view = buildTodayView({ bundle: cached, now: at(19, 40), lat: LAT, lon: LON })
    expect(view.answersTotal).toBe(4)
    expect(view.seeAll).toHaveLength(4)
    expect(view.title[1]).toBe('Four items need attention.')
  })
})

describe('weatherLine', () => {
  it('leaves out what it does not know', () => {
    expect(weatherLine({ tempF: null, code: 0, window: { status: 'go', label: 'Clear to work all day' } })).toBe('Clear. Clear to work all day.')
    expect(weatherLine({ tempF: 58, code: null, window: { status: 'stop', label: '' } })).toBe('58°.')
    expect(weatherLine(null)).toBeNull()
  })
})

// Open Meteo as getWeather returns it, trimmed to what Today reads.
function forecast({ rainFrom }: { rainFrom?: number } = {}) {
  const hours = Array.from({ length: 48 }, (_, i) => i)
  const time = hours.map((i) => `2026-10-${String(8 + Math.floor(i / 24)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00`)
  return {
    current: { time: '2026-10-08T06:45', temperature_2m: 71, weather_code: 2, precipitation: 0, wind_speed_10m: 5, relative_humidity_2m: 50 },
    hourly: {
      time,
      temperature_2m: hours.map(() => 68),
      precipitation: hours.map((i) => (rainFrom != null && i % 24 >= rainFrom ? 0.3 : 0)),
      precipitation_probability: hours.map(() => 10),
      wind_speed_10m: hours.map(() => 5),
      relative_humidity_2m: hours.map(() => 50),
      weather_code: hours.map((i) => (i === 36 ? 0 : 2))
    },
    daily: { time: ['2026-10-08', '2026-10-09'], temperature_2m_max: [74, 67.6], temperature_2m_min: [52, 50] }
  }
}

describe('forecastWindow and todayWeather', () => {
  // flows-ops-7: a forecast read at 6:45 am still said "until 3 pm" at 4 pm,
  // and "Tight window until 10 am" at 1 pm and 5 pm. With the clock given,
  // the window and the conditions are read from the hour it is now.
  it('reads the window and the conditions from the hour on the clock, once it is past the forecast\'s own', () => {
    const rainy = forecast({ rainFrom: 15 })
    expect(forecastWindow(rainy, ['concrete'], at(13))).toEqual({ status: 'go', label: 'Clear to work until 3 pm' })
    expect(forecastWindow(rainy, ['concrete'], at(16))).toEqual({ status: 'stop', label: 'Stand down all day' })
    expect(todayWeather(rainy, ['concrete'], at(16))).toMatchObject({ tempF: 68, code: 2 })
    // Before the forecast's own hour, or with no clock, its current reading stands.
    expect(todayWeather(rainy, ['concrete'], at(6, 50))).toMatchObject({ tempF: 71, code: 2, window: { label: 'Clear to work until 3 pm' } })
    expect(todayWeather(rainy, ['concrete'])).toMatchObject({ tempF: 71 })
  })

  it('says how long the window holds today', () => {
    expect(forecastWindow(forecast({ rainFrom: 15 }), ['concrete'])).toEqual({ status: 'go', label: 'Clear to work until 3 pm' })
  })

  it('says all day when nothing changes before midnight', () => {
    expect(forecastWindow(forecast(), ['Concrete'])).toEqual({ status: 'go', label: 'Clear to work all day' })
  })

  it('reads the current conditions', () => {
    expect(todayWeather(forecast({ rainFrom: 15 }), ['concrete'])).toEqual({
      tempF: 71,
      code: 2,
      window: { status: 'go', label: 'Clear to work until 3 pm' }
    })
    expect(todayWeather(null, [])).toBeNull()
    expect(todayWeather({}, [])).toBeNull()
  })
})

describe('currentForecast', () => {
  it('a weather snapshot three hours old gives no weather line', () => {
    const now = at(9, 40)
    const snapshot = currentForecast(forecast(), at(6, 40).getTime(), now)
    expect(snapshot).toBeNull()
    const view = buildTodayView({ bundle: bundle(), now, weather: todayWeather(snapshot, ['concrete']) })
    expect(view.weatherLine).toBeNull()
  })

  it('keeps a snapshot up to 90 minutes old', () => {
    const now = at(9, 40)
    const fresh = forecast()
    expect(currentForecast(fresh, at(8, 10).getTime(), now)).toBe(fresh)
    expect(currentForecast(fresh, at(8, 9).getTime(), now)).toBeNull()
    const view = buildTodayView({ bundle: bundle(), now, weather: todayWeather(currentForecast(fresh, at(9).getTime(), now), ['concrete']) })
    expect(view.weatherLine).toBe('71° and partly cloudy. Clear to work all day.')
  })

  it('keeps a snapshot fetched a moment after the clock last ticked', () => {
    const fresh = forecast()
    expect(currentForecast(fresh, at(9, 41).getTime(), at(9, 40))).toBe(fresh)
  })

  it('has nothing to show without a forecast or the time it was fetched', () => {
    expect(currentForecast(null, at(9).getTime(), at(9))).toBeNull()
    expect(currentForecast(undefined, at(9).getTime(), at(9))).toBeNull()
    expect(currentForecast(forecast(), 0, at(9))).toBeNull()
    expect(currentForecast(forecast(), undefined, at(9))).toBeNull()
  })
})

describe('tomorrowLine', () => {
  // Built inside each test, after the time zone is set.
  const tomorrowStops = () => [
    visit('t1', 'job-1', at(9, 0, 1), at(10, 0, 1), { title: 'Final slab inspection' }),
    visit('t2', 'job-2', at(13, 0, 1), at(14, 0, 1), { title: 'Castellanos site measure' }),
    visit('t3', 'job-3', at(15, 0, 1), at(16, 0, 1), { title: 'Walkthrough' })
  ]

  it('gives the weather and the first two stops', () => {
    // With am or pm, as every other time on Today (flows-ops-7, formats-12).
    expect(tomorrowLine(tomorrowStops().slice(0, 2), forecast())).toBe('Tomorrow 68° and clear. Final slab inspection at 9:00 am, then Castellanos site measure at 1:00 pm.')
  })

  it('counts the rest', () => {
    expect(tomorrowLine(tomorrowStops(), null)).toBe('Tomorrow, Final slab inspection at 9:00 am, then Castellanos site measure at 1:00 pm, and 1 more.')
  })

  it('says when tomorrow is clear', () => {
    expect(tomorrowLine([], forecast())).toBe('Tomorrow 68° and clear. Nothing on the schedule.')
    expect(tomorrowLine([], null)).toBe('Nothing on the schedule tomorrow.')
  })
})

describe('answerCopy', () => {
  const now = at(8)

  it('only recommends a call when a phone is known and has a repair path for missing details', () => {
    const due = action(1, { kind: 'followup-due', clientId: 'client-1', contactName: 'Rosa', contactPhone: '6155550101' })
    expect(answerCopy(due, now)).toMatchObject({ title: 'Call Rosa', actionLabel: 'Nudge' })
    expect(answerRepairPath(due)).toBeNull()
    for (const phone of [null, undefined, '', '   ']) {
      const missing = { ...due, contactPhone: phone }
      expect(answerCopy(missing, now)).toMatchObject({ title: 'Add phone for Rosa', actionLabel: 'Add phone' })
      expect(answerCopy(missing, now).subline).toContain('No phone on file')
      expect(answerRepairPath(missing)).toBe('/clients/client-1?edit=contact')
    }
    // Older cached rows have no client ID. Their existing lead route can
    // recover the details, so avoid promising a call or an editor URL.
    const cached = action(2, { kind: 'followup-due', contactName: 'Rosa' })
    expect(answerCopy(cached, now).title).toBe('Follow up with Rosa')
    expect(answerRepairPath(cached)).toBeNull()
  })

  it('turns an overdue invoice into a sentence with money in cents', () => {
    const copy = answerCopy(action(1, {
      kind: 'inv-overdue',
      contactName: 'Delgado',
      contactAmount: 1240,
      dueIso: at(8, 0, -6).toISOString(),
      urgencyTone: 'danger',
      title: 'Invoice 6d past due',
      detail: 'Concrete steps - $1,240 - Delgado'
    }), now)
    expect(copy).toEqual({ title: 'Delgado invoice is 6 days overdue', subline: '$1,240.00, due Oct 2', actionLabel: 'Remind', dot: 'danger' })
  })

  // dead-ends-1: Remind opens the invoice's own reminder screen, for a job
  // invoice and for one billed to the client with no job. A row cached by
  // an older build carries the invoice only in its id.
  it('sends Remind on a past due invoice to that invoice\'s reminder', () => {
    const job = action(7, { kind: 'inv-overdue', recordKind: 'job', recordId: 'c-job2', contactId: 'c-job2', id: 'inv-overdue-inv-job', invoiceId: 'inv-job' })
    expect(answerRemindPath(job)).toBe('/invoices/inv-job/remind')
    const clientOnly = action(8, { kind: 'inv-overdue', recordKind: 'job', recordId: '', contactId: '', id: 'inv-overdue-inv-client', invoiceId: 'inv-client' })
    expect(answerRemindPath(clientOnly)).toBe('/invoices/inv-client/remind')
    const cached = action(9, { kind: 'inv-overdue', recordKind: 'job', recordId: 'c-job2', contactId: 'c-job2', id: 'inv-overdue-inv-old' })
    expect(answerRemindPath(cached)).toBe('/invoices/inv-old/remind')
    expect(answerRemindPath(action(10))).toBeNull()
  })

  it('nudges a quote that was read and not answered', () => {
    const copy = answerCopy(action(2, {
      kind: 'viewed-quiet',
      contactName: 'Okafor',
      contactAmount: 3180,
      dueIso: at(8, 0, -4).toISOString(),
      urgencyTone: 'warn'
    }), now)
    expect(copy).toEqual({ title: 'Okafor opened the quote, no reply', subline: '$3,180.00, viewed 4 days ago', actionLabel: 'Nudge', dot: 'neutral' })
  })

  // flows-sales-m7: the button opens the quote to revise, so it says Revise.
  it('asks to revise the quote on a change request, with the customer note', () => {
    const copy = answerCopy(action(3, {
      kind: 'quote-changes',
      contactName: 'Taylor Reed',
      detail: 'Please separate the cabinet allowance.',
      urgencyTone: 'danger'
    }), now)
    expect(copy).toMatchObject({ title: 'Taylor Reed asked for quote changes', subline: 'Please separate the cabinet allowance.', actionLabel: 'Revise' })
  })

  // flows-sales-4: a yes from the customer, and a lead with nothing planned.
  it('asks to make a job of an approved quote, with its money and what it is for', () => {
    const approved = action(11, {
      kind: 'quote-approved',
      recordKind: 'quote',
      recordId: 'quote-yes',
      contactName: 'Dana Whitfield',
      contactAmount: 11925,
      detail: 'Deck rebuild',
      urgencyTone: 'success'
    })
    expect(answerCopy(approved, now)).toEqual({
      title: 'Dana Whitfield approved the quote',
      subline: '$11,925.00, Deck rebuild, no job yet',
      actionLabel: 'Make job',
      dot: 'info'
    })
    expect(answerButtonPath(approved)).toBeNull()
  })

  it('offers to schedule the estimate for a lead with no next step', () => {
    const fresh = action(12, { kind: 'lead-new', recordKind: 'lead', recordId: 'lead-pat', contactName: 'Pat Lindqvist', detail: 'Patio', dueIso: at(7, 0, -2).toISOString() })
    expect(answerCopy(fresh, now)).toMatchObject({ title: 'Pat Lindqvist has no next step', subline: 'Patio, added 2 days ago', actionLabel: 'Schedule' })
    expect(answerCopy({ ...fresh, dueIso: at(7).toISOString() }, now).subline).toBe('Patio, added today')
    // Yesterday evening is yesterday, though fewer than 24 hours have passed.
    expect(answerCopy({ ...fresh, dueIso: at(17, 0, -1).toISOString() }, now).subline).toBe('Patio, added yesterday')
    expect(answerButtonPath(fresh)).toBe('/schedule/new?lead=lead-pat')
  })

  it('maps every kind to one of the mini actions and every tone to a dot', () => {
    const labels = (['followup', 'followup-due', 'viewed-quiet', 'quote-changes', 'co-unsigned', 'reschedule', 'invoice', 'inv-overdue'] as const)
      .map((kind) => answerCopy(action(4, { kind }), now).actionLabel)
    expect(labels).toEqual(['Nudge', 'Nudge', 'Nudge', 'Revise', 'Nudge', 'Schedule', 'Invoice', 'Remind'])
    expect(answerCopy(action(5, { urgencyTone: 'success' }), now).dot).toBe('info')
    expect(answerCopy(action(5, { urgencyTone: 'danger' }), now).dot).toBe('danger')
    expect(answerCopy(action(5, { urgencyTone: 'warn' }), now).dot).toBe('neutral')
  })

  it('writes no dashes of its own', () => {
    for (const kind of ['followup', 'followup-due', 'viewed-quiet', 'co-unsigned', 'reschedule', 'invoice', 'inv-overdue'] as const) {
      const copy = answerCopy(action(6, { kind, contactAmount: 500, detail: 'x - y' }), now)
      expect(`${copy.title} ${copy.subline}`).not.toMatch(/[-–—]/)
    }
  })
})

describe('stopTime and navigateHref', () => {
  it('splits a start into the time and am or pm', () => {
    expect(stopTime(at(7, 30).toISOString())).toEqual({ time: '7:30', suffix: 'am' })
    expect(stopTime(at(13, 5).toISOString())).toEqual({ time: '1:05', suffix: 'pm' })
    expect(stopTime(null)).toBeNull()
  })

  it('opens Apple Maps on an iPhone and Google Maps elsewhere', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'
    const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36'
    expect(navigateHref('412 Burkitt Station Rd', iphone)).toBe('https://maps.apple.com/?daddr=412%20Burkitt%20Station%20Rd')
    expect(navigateHref('412 Burkitt Station Rd', android)).toBe('https://www.google.com/maps/dir/?api=1&destination=412%20Burkitt%20Station%20Rd')
    // iPadOS reports a Mac, with touch.
    expect(navigateHref('A & B', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('https://maps.apple.com/?daddr=A%20%26%20B')
  })

  it('navigateHrefHere reads the device the page runs on', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
    try {
      // An iPad in landscape: the desktop job page, a Mac user agent, touch.
      vi.stubGlobal('navigator', { userAgent: mac, maxTouchPoints: 5 })
      expect(navigateHrefHere('412 Burkitt Station Rd')).toBe('https://maps.apple.com/?daddr=412%20Burkitt%20Station%20Rd')
      // A Mac with no touch screen.
      vi.stubGlobal('navigator', { userAgent: mac, maxTouchPoints: 0 })
      expect(navigateHrefHere('412 Burkitt Station Rd')).toBe('https://www.google.com/maps/dir/?api=1&destination=412%20Burkitt%20Station%20Rd')
      // No navigator at all (a server render).
      vi.stubGlobal('navigator', undefined)
      expect(navigateHrefHere('412 Burkitt Station Rd')).toBe('https://www.google.com/maps/dir/?api=1&destination=412%20Burkitt%20Station%20Rd')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('weekBounds and weekStrip', () => {
  const row = (start: Date | null) => ({ start_at: start ? start.toISOString() : null })

  it('runs Sunday to the next Sunday around today, as the desktop Schedule does', () => {
    const { start, end } = weekBounds(at(6, 40))
    expect(start.getFullYear()).toBe(2026)
    expect([start.getMonth(), start.getDate(), start.getHours()]).toEqual([9, 4, 0])
    expect([end.getMonth(), end.getDate(), end.getHours()]).toEqual([9, 11, 0])
  })

  it('has seven days, Sunday to Saturday, with today marked once', () => {
    const days = weekStrip([], at(6, 40))
    expect(days.map((d) => d.weekday)).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
    expect(days.map((d) => d.dayOfMonth)).toEqual([4, 5, 6, 7, 8, 9, 10])
    expect(days.filter((d) => d.today).map((d) => d.weekday)).toEqual(['Thu'])
    expect(days.map((d) => d.key)).toEqual(['2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10'])
  })

  it('counts the visits on each local day and ignores other weeks and rows with no start', () => {
    const days = weekStrip(
      [
        row(at(7, 30)),
        row(at(13, 30)),
        row(at(23, 50)),
        row(at(9, 0, 1)),
        row(at(9, 0, -5)),
        row(at(9, 0, 3)),
        row(null)
      ],
      at(6, 40)
    )
    expect(days.map((d) => d.count)).toEqual([0, 0, 0, 0, 3, 1, 0])
  })

  it('puts a late night visit on the day it starts in local time, not in UTC', () => {
    const days = weekStrip([row(at(21, 30))], at(6, 40))
    expect(days.find((d) => d.today)?.count).toBe(1)
    expect(days.find((d) => d.key === '2026-10-09')?.count).toBe(0)
  })

  it('words each day for a screen reader and for the cell', () => {
    const days = weekStrip([row(at(7, 30)), row(at(9, 0, 1)), row(at(13, 0, 1))], at(6, 40))
    const thu = days.find((d) => d.today)
    expect(thu?.label).toBe('Thursday, October 8, today, 1 visit')
    expect(thu?.countText).toBe('1 visit')
    const fri = days.find((d) => d.key === '2026-10-09')
    expect(fri?.label).toBe('Friday, October 9, 2 visits')
    expect(fri?.countText).toBe('2 visits')
    const sat = days.find((d) => d.key === '2026-10-10')
    expect(sat?.label).toBe('Saturday, October 10, no visits')
    expect(sat?.countText).toBe('None')
  })

  it('writes no dashes of its own', () => {
    for (const day of weekStrip([row(at(7, 30))], at(6, 40))) {
      expect(day.label).not.toMatch(/[-\u2013\u2014]/)
      expect(day.countText).not.toMatch(/[-\u2013\u2014]/)
    }
  })

  it('starts the week on Sunday when today is Sunday and ends it on Saturday when today is Saturday', () => {
    const sunday = weekStrip([], new Date(2026, 9, 4, 8))
    expect(sunday[0].today).toBe(true)
    const saturday = weekStrip([], new Date(2026, 9, 10, 8))
    expect(saturday[6].today).toBe(true)
    expect(saturday[0].dayOfMonth).toBe(4)
  })
})
