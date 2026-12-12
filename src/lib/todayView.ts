// What the Today screen shows (spec 9.2), as plain data built from the
// home dashboard bundle, the clock and the forecast. Pure, so the screen
// stays a layout and every rule here is unit tested.
//
// Evening is decided by the sun at the company's location, not by the
// display mode: Night mode at noon still shows the day view, and the
// evening view shows in Day mode after sunset, once no visit is left.

import type { HomeDashboardBundle, HomeNextAction, HomeTodayOnSite, HomeWaitingQuote, PendingTimesheets } from './homeDashboard.ts'
import { clockTime, dayHeadline, nightHeadline, type LeftToDo } from './todayHeadline.ts'
import { dayWindows, resolveTheme } from './themeMode.ts'
import { hourlyStrip, weatherLabel, workWindow } from './weather.ts'
import { addDaysYmd } from './dates.ts'
import { moneyCents } from './format.ts'
import { shiftCount, shiftTotalsLine } from './shiftSummary.ts'
import { recordRoute } from './records.ts'
import { scheduleEstimateRoute } from './leadsView.ts'

const DAY_MS = 86_400_000

export type TodayWorkWindow = { status: 'go' | 'warn' | 'stop'; label: string }
export type TodayWeather = { tempF: number | null; code: number | null; window: TodayWorkWindow }

export type TodayNextStop = {
  /** A standalone visit has no linked record to open. */
  kind: 'job' | 'lead' | 'quote' | 'visit'
  /** The job's id, for its photo; null without a job. */
  jobId: string | null
  /** A standalone visit has an edit link only for planners. */
  path: string | null
  title: string
  jobTitle?: string
  startAt: string
  endAt: string | null
  /**
   * True from the visit's start until its end: the visit under way, which
   * the card calls Now, as the job page's visit summary calls it Current
   * visit (nav-copy-r4). False for one that has not started.
   */
  now: boolean
  address: string | null
  photoUrl: string | null
}

/** One first step a new company has not taken yet (first-impression-21). */
export type GetStartedStep = {
  key: 'customers' | 'quote' | 'job' | 'crew'
  title: string
  subline: string
  path: string
  /** A second way in, such as Import beside Add your first customer. */
  action?: { label: string; path: string; ariaLabel: string }
}

export type TodayView = {
  evening: boolean
  /**
   * Every visit of the day is over: the headline wraps up and the line
   * under it turns to tomorrow, in the evening and before it (flows-ops-7).
   */
  wrapUp: boolean
  title: [string, string]
  weatherLine: string | null
  nextStop: TodayNextStop | null
  /** The first three next actions, for the section as it opens. */
  answers: HomeNextAction[]
  /** Every next action the bundle keeps, most urgent first, for See all. */
  seeAll: HomeNextAction[]
  /** How many next actions there are in all, past what seeAll lists. */
  answersTotal: number
  day: HomeTodayOnSite[]
  done: HomeTodayOnSite[]
  tomorrow: HomeTodayOnSite[]
  /** On a day with no visits, the first steps the company has not taken. */
  getStarted: GetStartedStep[]
  /** How many first steps there are in all, done or not: 4 with the crew, else 3. */
  getStartedTotal: number
  /** Whether Plan the week has anything to plan: a job (first-impression-x1). */
  planWeek: boolean
  /**
   * On a day with no visits, the first three quotes waiting on a customer's
   * answer (first-impression-x1), and how many wait in all.
   */
  waiting: HomeWaitingQuote[]
  waitingTotal: number
}

const FIRST_STEPS: GetStartedStep[] = [
  {
    key: 'customers',
    title: 'Add your first customer',
    subline: 'Or bring your whole list in from a spreadsheet.',
    path: '/clients/new',
    action: { label: 'Import', path: '/import', ariaLabel: 'Import, bring your customers in from a spreadsheet' }
  },
  { key: 'quote', title: 'Make your first quote', subline: 'Price the work and send it for a yes.', path: '/quotes/new' },
  { key: 'job', title: 'Add your first job', subline: 'Work you have already won, with its price.', path: '/jobs/new' }
]

// Ticks off once a second person is on the team (first-impression-21).
const CREW_STEP: GetStartedStep = {
  key: 'crew',
  title: 'Invite your crew',
  subline: 'So they can clock in and see their visits.',
  path: '/team/invite'
}

/**
 * The first steps still to take, on a day with no visits so they never push
 * the day's visits down. A bundle cached before it knew them shows none.
 * Invite your crew is a step once the team's size is known, while another
 * first step is still open.
 */
function firstSteps(bundle: HomeDashboardBundle, dayIsEmpty: boolean, teamSize: number | null | undefined): GetStartedStep[] {
  const setup = bundle.setup
  if (!setup || !dayIsEmpty) return []
  const done = { customers: setup.customers, quote: setup.quotes, job: setup.jobs }
  // A quote the customer approved is the first job, made on its own screen
  // with the customer and price already there, not typed again on a blank
  // job form. Make job in Needs an answer goes to the same place.
  const yes = (bundle.nextActions ?? []).find((action) => action.kind === 'quote-approved' && action.recordId)
  const steps = FIRST_STEPS.filter((step) => !done[step.key as keyof typeof done]).map((step) => step.key === 'job' && yes
    ? {
        ...step,
        subline: `${yes.contactName.trim() || 'Your customer'} said yes. Make it a job.`,
        path: recordRoute('quote', yes.recordId)
      }
    : step)
  // The crew step comes with the other first steps, never alone: a company
  // of one that has had its customers, quotes and jobs for a while is not
  // asked on every quiet day, on every device.
  return steps.length > 0 && knownTeam(teamSize) && teamSize < 2 ? [...steps, CREW_STEP] : steps
}

function knownTeam(teamSize: number | null | undefined): teamSize is number {
  return typeof teamSize === 'number' && Number.isFinite(teamSize) && teamSize > 0
}

/**
 * Something to put on the schedule: a job. A lead or a sent quote is not
 * yet work to plan (first-impression-x1). A bundle cached before it knew
 * the first steps keeps Plan the week.
 */
function hasWorkToPlan(bundle: HomeDashboardBundle): boolean {
  return !bundle.setup || bundle.setup.jobs
}

/** When a quote went out, by local calendar day: "today", "yesterday", "3 days ago". */
function sentAgo(iso: string, now: Date): string | null {
  const ms = parse(iso)
  if (Number.isNaN(ms)) return null
  const sent = new Date(ms)
  const days = Math.max(0, Math.round((
    new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    - new Date(sent.getFullYear(), sent.getMonth(), sent.getDate()).getTime()
  ) / DAY_MS))
  if (days === 0) return 'sent today'
  if (days === 1) return 'sent yesterday'
  return `sent ${days} days ago`
}

/**
 * A quote waiting on the customer, in the screen's words: what it is for
 * (or who), and "Sent today, waiting on Dana Whitfield" (first-impression-x1).
 * The money prints on the row's right, in cents.
 */
export function waitingCopy(quote: HomeWaitingQuote, now: Date): { title: string; subline: string } {
  const sent = quote.sentAt ? sentAgo(quote.sentAt, now) : null
  return {
    title: quote.title.trim() || quote.clientName,
    subline: sentence([sent, quote.viewed && 'opened', `waiting on ${quote.clientName}`])
  }
}

export type TodayViewInput = {
  mayPlan?: boolean
  bundle: HomeDashboardBundle
  now: Date
  lat?: number | null
  lon?: number | null
  weather?: TodayWeather | null
  /** Shifts waiting for approval, for those who approve them; null when not read. */
  timesheets?: PendingTimesheets | null
  /** People on the team, for Invite your crew; null or missing when not known. */
  teamSize?: number | null
}

/** After sunset at the location (7 pm without one), and past noon. */
export function isEvening(now: Date, lat?: number | null, lon?: number | null): boolean {
  if (now.getHours() < 12) return false
  return resolveTheme('auto', now.getTime(), dayWindows(now, lat, lon)).theme === 'dark'
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

function parse(iso: string | null | undefined): number {
  return iso ? Date.parse(iso) : Number.NaN
}

function byStart(a: HomeTodayOnSite, b: HomeTodayOnSite): number {
  const x = parse(a.startAt)
  const y = parse(b.startAt)
  if (Number.isNaN(x)) return Number.isNaN(y) ? 0 : 1
  if (Number.isNaN(y)) return -1
  return x - y
}

// A visit with no end is over once it starts.
function isOver(item: HomeTodayOnSite, nowMs: number): boolean {
  const end = parse(item.endAt ?? item.startAt)
  return !Number.isNaN(end) && end <= nowMs
}

// Keep linked visits on their records. A planner can also open a standalone
// appointment, such as a supplier pickup, on its existing visit screen.
export function visitRoute(item: HomeTodayOnSite, mayPlan = false): string | null {
  if (item.contactId) return recordRoute('job', item.contactId)
  if (item.leadId) return recordRoute('lead', item.leadId)
  if (item.quoteId) return recordRoute('quote', item.quoteId)
  return mayPlan && item.id ? `/schedule/${encodeURIComponent(item.id)}/edit` : null
}

/** Tomorrow's Week link follows the local date even on Saturday night. */
export function scheduleWeekPath(tomorrowFrom?: Date): string {
  const day = tomorrowFrom && addDaysYmd(tomorrowFrom, 1)
  return day ? `/schedule?view=week&d=${day}` : '/schedule?view=week'
}

/**
 * What a visit with no job is for, under the client's name: "Estimate,
 * Driveway replacement". Null when it adds nothing.
 */
export function saleVisitDetail(item: HomeTodayOnSite): string | null {
  const parts: string[] = []
  for (const part of [item.title, item.jobTitle]) {
    const text = part?.trim()
    if (text && text !== item.clientName && !parts.includes(text)) parts.push(text)
  }
  return parts.length ? parts.join(', ') : null
}

// The queries ask for one local day each, from the clock at fetch time,
// so a bundle cached at 9 pm lists yesterday as today and today as
// tomorrow when it is read at 6:30 the next morning. Both lists are read
// as one here and every visit is placed by its own local start day: on
// today, on tomorrow, or nowhere. A visit with no start stays where its
// query put it, and one listed twice counts once.
function placeByDay(bundle: HomeDashboardBundle, now: Date): { day: HomeTodayOnSite[]; tomorrow: HomeTodayOnSite[] } {
  const todayKey = dayKey(now)
  const tomorrowKey = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const day: HomeTodayOnSite[] = []
  const tomorrow: HomeTodayOnSite[] = []
  const seen = new Set<string>()
  const place = (rows: HomeTodayOnSite[] | undefined, own: HomeTodayOnSite[]) => {
    for (const item of rows ?? []) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      const start = parse(item.startAt)
      const key = Number.isNaN(start) ? null : dayKey(new Date(start))
      if (key === null) own.push(item)
      else if (key === todayKey) day.push(item)
      else if (key === tomorrowKey) tomorrow.push(item)
    }
  }
  place(bundle.todayOnSite, day)
  // A bundle cached by an older build has no tomorrow yet.
  place(bundle.tomorrowOnSite, tomorrow)
  return { day: day.sort(byStart), tomorrow: tomorrow.sort(byStart) }
}

/** "71° and partly cloudy. Clear to work until 3 pm." */
export function weatherLine(weather: TodayWeather | null | undefined): string | null {
  if (!weather) return null
  const temp = weather.tempF != null && Number.isFinite(weather.tempF) ? `${Math.round(weather.tempF)}°` : ''
  const sky = weatherLabel(weather.code).trim().toLowerCase()
  const now = temp && sky ? `${temp} and ${sky}.`
    : temp ? `${temp}.`
    : sky ? `${sky.charAt(0).toUpperCase()}${sky.slice(1)}.`
    : ''
  const window = weather.window?.label?.trim().replace(/\.$/, '')
  const line = [now, window ? `${window}.` : ''].filter(Boolean).join(' ')
  return line || null
}

/**
 * The shifts waiting for approval as a row of Needs an answer
 * (nav-copy-17), after a yes from a customer and asked changes, before the
 * follow ups. Null when none wait.
 */
export function timesheetsAction(pending: PendingTimesheets | null | undefined, now: Date): HomeNextAction | null {
  if (!pending || pending.count <= 0) return null
  const shifts = shiftCount(pending.count)
  return {
    id: 'timesheets',
    kind: 'timesheets',
    recordKind: 'timesheets',
    recordId: '',
    contactId: '',
    verb: 'Review',
    contactName: '',
    contactAmount: 0,
    dueIso: now.toISOString(),
    dueKind: 'waited',
    title: `${shifts} waiting for approval`,
    // The line Timesheets prints under its count, so the two agree (flows-ops-r3).
    detail: shiftTotalsLine(pending),
    urgencyLabel: 'Timesheets',
    urgencyTone: 'warn',
    urgency: 0.75,
    intent: 'approve_timesheets'
  }
}

/** Review on the shifts waiting opens Timesheets on everything waiting, not this week alone. */
export function answerTimesheetsPath(action: HomeNextAction): string | null {
  return action.kind === 'timesheets' ? '/timesheets?window=all' : null
}

export function buildTodayView({ bundle, now, lat, lon, weather, timesheets, teamSize, mayPlan }: TodayViewInput): TodayView {
  const nowMs = now.getTime()
  const { day, tomorrow } = placeByDay(bundle, now)
  const done = day.filter((item) => isOver(item, nowMs))

  // The headline and card must agree even when the first appointment
  // has no linked record. Permissions affect actions, never the order.
  const next = day.find((item) => Number.isFinite(parse(item.startAt)) && !isOver(item, nowMs))
  // Not over and already started: the visit under way.
  const underWay = !!next && parse(next.startAt) <= nowMs
  let nextStop: TodayNextStop | null = null
  if (next?.contactId) {
    nextStop = {
      kind: 'job',
      jobId: next.contactId,
      path: recordRoute('job', next.contactId),
      title: next.clientName || next.title,
      ...(next.jobTitle ? { jobTitle: next.jobTitle } : {}),
      startAt: next.startAt as string,
      endAt: next.endAt ?? null,
      now: underWay,
      address: next.address ?? null,
      photoUrl: bundle.photoUrlByJob?.[next.contactId] ?? null
    }
  } else if (next) {
    const kind = next.leadId ? 'lead' : next.quoteId ? 'quote' : 'visit'
    const detail = kind === 'visit' ? null : saleVisitDetail(next)
    nextStop = {
      kind,
      jobId: null,
      path: visitRoute(next, mayPlan),
      title: next.clientName || next.title,
      ...(detail ? { jobTitle: detail } : {}),
      startAt: next.startAt as string,
      endAt: next.endAt ?? null,
      now: underWay,
      address: next.address ?? null,
      photoUrl: null
    }
  }

  const listed = bundle.nextActions ?? []
  const hours = timesheetsAction(timesheets, now)
  // The bundle keeps the most urgent few and counts them all. A bundle
  // cached by an older build has no total, so count what it lists.
  const answersTotal = Math.max(bundle.nextActionsTotal ?? 0, listed.length) + (hours ? 1 : 0)
  // The bundle's order is by urgency; the shifts waiting take their place in it.
  const actions = hours ? [...listed, hours].sort((a, b) => a.urgency - b.urgency) : listed
  // The evening wrap up waits for the last visit too (flows-ops-7): a
  // winter sunset at 4:35 pm leaves the day view while a visit is still
  // ahead or under way, so the headline and the next stop card say so.
  const visitsLeft = day.some((item) => item.startAt && !isOver(item, nowMs))
  const evening = isEvening(now, lat, lon) && !visitsLeft
  // What is left once the visits are over, by name (flows-ops-7).
  const left: LeftToDo = {
    openAnswers: answersTotal,
    shifts: hours ? timesheets?.count ?? 0 : 0,
    invoices: listed.filter((action) => action.kind === 'invoice').length,
    reminders: listed.filter((action) => action.kind === 'inv-overdue').length
  }
  const title = evening
    ? nightHeadline({ ...left, stopsToday: done.length }).title
    : dayHeadline(day.map((item) => ({ startAt: item.startAt ?? '', endAt: item.endAt, title: item.title })), now, left).title

  return {
    evening,
    wrapUp: day.length > 0 && done.length === day.length && !visitsLeft,
    title,
    weatherLine: weatherLine(weather),
    nextStop,
    answers: actions.slice(0, 3),
    seeAll: actions,
    answersTotal,
    day,
    done,
    tomorrow,
    getStarted: firstSteps(bundle, day.length === 0, teamSize),
    getStartedTotal: FIRST_STEPS.length + (knownTeam(teamSize) ? 1 : 0),
    planWeek: hasWorkToPlan(bundle),
    // A bundle cached by an older build has none.
    waiting: day.length === 0 ? (bundle.waitingQuotes ?? []).slice(0, 3) : [],
    waitingTotal: day.length === 0 ? Math.max(bundle.waitingQuotesTotal ?? 0, (bundle.waitingQuotes ?? []).length) : 0
  }
}

/* ---------------- The week strip (desktop) ---------------- */

export type WeekStripDay = {
  /** The local day as "2026-10-08", for keys and the Schedule link. */
  key: string
  weekday: string
  dayOfMonth: number
  count: number
  today: boolean
  /** "3 visits", "1 visit" or "None", for the cell. */
  countText: string
  /** The whole cell for a screen reader: "Thursday, October 8, today, 3 visits". */
  label: string
}

function startOfWeekSunday(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay())
}

/**
 * The week the desktop strip draws and the range to fetch for it: local
 * midnight on Sunday up to the next Sunday, the same seven days as the
 * desktop Schedule board.
 */
export function weekBounds(now: Date): { start: Date; end: Date } {
  const start = startOfWeekSunday(now)
  return { start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7) }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Seven days, Sunday to Saturday around today, each with its number of
 * visits. A visit counts on the local day it starts; rows with no start
 * or from another week are left out, so a range query that returns more
 * than the week still counts right.
 */
export function weekStrip(visits: { start_at?: string | null }[], now: Date): WeekStripDay[] {
  const first = startOfWeekSunday(now)
  const todayKey = dayKey(now)
  const counts = new Map<string, number>()
  for (const visit of visits) {
    const start = parse(visit.start_at)
    if (Number.isNaN(start)) continue
    const key = dayKey(new Date(start))
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i)
    const count = counts.get(dayKey(date)) ?? 0
    const today = dayKey(date) === todayKey
    const countText = count === 0 ? 'None' : `${count} ${count === 1 ? 'visit' : 'visits'}`
    const spoken = count === 0 ? 'no visits' : countText
    const long = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
    return {
      key: `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`,
      weekday: date.toLocaleDateString('en-US', { weekday: 'short' }),
      dayOfMonth: date.getDate(),
      count,
      today,
      countText,
      label: `${long}, ${today ? 'today, ' : ''}${spoken}`
    }
  })
}

/* ---------------- Times ---------------- */

/** "7:30" and "am", for the time column and the next stop label. */
export function stopTime(iso: string | null | undefined): { time: string; suffix: 'am' | 'pm' } | null {
  const ms = parse(iso)
  if (Number.isNaN(ms)) return null
  const date = new Date(ms)
  return { time: clockTime(date), suffix: date.getHours() < 12 ? 'am' : 'pm' }
}

/* ---------------- Forecast ---------------- */

type ForecastSnapshot = {
  time?: string
  temperature_2m?: number | null
  weather_code?: number | null
  precipitation?: number | null
  wind_speed_10m?: number | null
  relative_humidity_2m?: number | null
}

// The parts of getWeather's Open Meteo response that Today reads.
type Forecast = {
  current?: ForecastSnapshot
  hourly?: { time?: string[]; weather_code?: (number | null)[] } & Record<string, unknown>
  daily?: { time?: string[]; temperature_2m_max?: (number | null)[] }
}

function asForecast(value: unknown): Forecast | null {
  return value && typeof value === 'object' ? (value as Forecast) : null
}

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n)
}

/** How long a fetched forecast counts as the weather now: 90 minutes. */
export const FORECAST_CURRENT_MS = 90 * 60_000

/**
 * The forecast when it was fetched within the last 90 minutes, else null,
 * so a snapshot restored from last night's cache never reads as the
 * weather now and no stale temperature shows. `fetchedAt` is the query's
 * dataUpdatedAt in epoch ms, 0 before the first fetch.
 */
export function currentForecast(forecast: unknown, fetchedAt: number | null | undefined, now: Date): unknown {
  if (forecast == null || !finite(fetchedAt) || fetchedAt <= 0) return null
  return now.getTime() - fetchedAt <= FORECAST_CURRENT_MS ? forecast : null
}

/** "3 pm" from an Open Meteo hour such as "2026-10-09T15:00", local to the forecast. */
function hourLabel(slot: string): string {
  const hour = Number(slot.slice(11, 13))
  return `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`
}

function trades(services: string[] | null | undefined): string[] {
  return (services ?? []).map((service) => String(service).toLowerCase())
}

/** "2026-10-08T16": a moment's local hour, as Open Meteo writes its hours. */
function localHour(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}`
}

/**
 * The conditions to read as now. The forecast's own current reading, or,
 * once the clock is past the hour it was read in, its hourly reading for
 * the hour on the clock, so a forecast fetched at 6:45 am does not say
 * "Tight window until 10 am" at 1 pm (flows-ops-7).
 */
function readingNow(f: Forecast, now?: Date): ForecastSnapshot | null {
  const current = f.current
  if (!current) return null
  const fetched = (current.time ?? '').slice(0, 13)
  if (!now || Number.isNaN(now.getTime()) || !fetched) return current
  const hour = localHour(now)
  if (hour <= fetched) return current
  const hourly = (f.hourly ?? {}) as Record<string, unknown>
  const index = (f.hourly?.time ?? []).findIndex((slot) => String(slot).slice(0, 13) === hour)
  if (index < 0) return current
  const at = (key: keyof ForecastSnapshot) => {
    const values = hourly[key]
    const value = Array.isArray(values) ? values[index] : null
    return finite(value) ? value : null
  }
  return {
    time: `${hour}:00`,
    temperature_2m: at('temperature_2m'),
    weather_code: at('weather_code'),
    precipitation: at('precipitation'),
    wind_speed_10m: at('wind_speed_10m'),
    relative_humidity_2m: at('relative_humidity_2m')
  }
}

/**
 * The work window right now for the company's trades, and how long it
 * holds today: "Clear to work until 3 pm", "Stand down all day". With the
 * clock, "now" is the hour on the clock once it is past the forecast's own.
 */
export function forecastWindow(forecast: unknown, services?: string[] | null, now?: Date): TodayWorkWindow | null {
  const f = asForecast(forecast)
  const reading = f ? readingNow(f, now) : null
  if (!f || !reading) return null
  const picked = trades(services)
  const current = workWindow(reading, picked)
  const strip = hourlyStrip(f.hourly, picked, 24, reading.time ?? Date.now())
  const today = (reading.time ?? strip[0]?.time ?? '').slice(0, 10)
  const change = strip.slice(1).find((slot) => slot.time.slice(0, 10) === today && slot.status !== current.status)
  return { status: current.status, label: change ? `${current.label} until ${hourLabel(change.time)}` : `${current.label} all day` }
}

/** The conditions now for the day view's weather line, read as forecastWindow reads them. */
export function todayWeather(forecast: unknown, services?: string[] | null, now?: Date): TodayWeather | null {
  const f = asForecast(forecast)
  const window = forecastWindow(f, services, now)
  const reading = f ? readingNow(f, now) : null
  if (!reading || !window) return null
  return {
    tempF: finite(reading.temperature_2m) ? reading.temperature_2m : null,
    code: finite(reading.weather_code) ? reading.weather_code : null,
    window
  }
}

/**
 * The wrap up's line under the headline: tomorrow's high and sky, then
 * the first two visits. "Tomorrow 68° and clear. Final slab inspection at
 * 9:00 am, then Castellanos site measure at 1:00 pm."
 */
export function tomorrowLine(tomorrow: HomeTodayOnSite[], forecast?: unknown): string {
  const f = asForecast(forecast)
  let sky = ''
  const date = f?.daily?.time?.[1]
  const high = f?.daily?.temperature_2m_max?.[1]
  if (date && finite(high)) {
    const noon = f?.hourly?.time?.indexOf(`${date}T12:00`) ?? -1
    const label = weatherLabel(noon >= 0 ? f?.hourly?.weather_code?.[noon] : null).trim().toLowerCase()
    sky = label ? `Tomorrow ${Math.round(high)}° and ${label}.` : `Tomorrow ${Math.round(high)}°.`
  }

  // With am or pm, as every other time on Today (formats-12).
  const stops = tomorrow.slice(0, 2).map((item) => {
    const start = stopTime(item.startAt)
    return start ? `${item.title} at ${start.time} ${start.suffix}` : item.title
  })
  const more = tomorrow.length - stops.length
  const plan = stops.length ? `${stops.join(', then ')}${more > 0 ? `, and ${more} more` : ''}.` : ''

  if (sky) return `${sky} ${plan || 'Nothing on the schedule.'}`
  return plan ? `Tomorrow, ${plan}` : 'Nothing on the schedule tomorrow.'
}

/* ---------------- Needs an answer ---------------- */

export type AnswerAction = 'Remind' | 'Remind again' | 'Nudge' | 'Reply' | 'Revise' | 'Schedule' | 'Close job' | 'Add phone' | 'Invoice' | 'Make job' | 'Review'
export type AnswerDot = 'danger' | 'neutral' | 'info'
export type AnswerCopy = { title: string; subline: string; actionLabel: AnswerAction; dot: AnswerDot }

const DOT: Record<HomeNextAction['urgencyTone'], AnswerDot> = {
  danger: 'danger',
  warn: 'neutral',
  success: 'info'
}

function dayCount(n: number): string {
  return n === 1 ? '1 day' : `${n} days`
}

function sentence(parts: (string | null | false)[]): string {
  const text = parts.filter(Boolean).join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Remind on a past due invoice opens that invoice's reminder screen, as
 * Money does. A row cached by an older build has the invoice only in its id.
 */
export function answerRemindPath(action: HomeNextAction): string | null {
  if (action.kind !== 'inv-overdue') return null
  const invoiceId = action.invoiceId || action.id.replace(/^inv-overdue-/, '')
  return invoiceId ? `/invoices/${encodeURIComponent(invoiceId)}/remind` : null
}

/**
 * Where a row's mini button goes when it is not where the row goes: Schedule
 * on a lead with no next step books its estimate, while the row opens the
 * lead. Null when the button and the row go to the same place.
 */
export function answerButtonPath(action: HomeNextAction): string | null {
  if (action.kind === 'lead-new' && action.recordId) return scheduleEstimateRoute(action.recordId)
  return null
}

/** When a lead came in, by local calendar day: "added today", "added yesterday", "added 3 days ago". */
function addedAgo(iso: string, now: Date): string {
  const ms = parse(iso)
  if (Number.isNaN(ms)) return ''
  const added = new Date(ms)
  const days = Math.max(0, Math.round((
    new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    - new Date(added.getFullYear(), added.getMonth(), added.getDate()).getTime()
  ) / DAY_MS))
  if (days === 0) return 'added today'
  if (days === 1) return 'added yesterday'
  return `added ${days} days ago`
}

/** Missing lead contact details open the existing customer editor. */
export function answerRepairPath(action: HomeNextAction): string | null {
  if (action.kind !== 'followup-due' || action.recordKind !== 'lead' || action.contactPhone?.trim() || !action.clientId) return null
  return `/clients/${encodeURIComponent(action.clientId)}?edit=contact`
}

/**
 * The row for one next action, in the screen's own words: a title, a
 * subline with money in cents, the one mini action and the status dot.
 * The bundle's own title and detail stay as they are for the desktop.
 */
export function answerCopy(action: HomeNextAction, now: Date): AnswerCopy {
  const name = action.contactName
  const money = action.contactAmount > 0 ? moneyCents(action.contactAmount) : null
  const elapsed = (now.getTime() - parse(action.dueIso)) / DAY_MS
  const days = dayCount(Math.max(1, Math.round(Number.isNaN(elapsed) ? 1 : elapsed)))
  const dot = DOT[action.urgencyTone] ?? 'neutral'

  switch (action.kind) {
    case 'inv-overdue': {
      const due = new Date(parse(action.dueIso))
      const dueOn = Number.isNaN(due.getTime()) ? null : `due ${due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
      // The debt stays on the list after a reminder; the row says when it
      // went, so the owner can tell who was already chased (flows-ops-11).
      const sent = action.remindedIso ? new Date(parse(action.remindedIso)) : null
      const reminded = !sent || Number.isNaN(sent.getTime()) ? null
        : `reminded ${sent.toDateString() === now.toDateString() ? 'today' : sent.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
      return { title: `${name} invoice is ${days} overdue`, subline: sentence([money, dueOn, reminded]), actionLabel: reminded ? 'Remind again' : 'Remind', dot }
    }
    case 'invoice':
      return { title: `${name} is ready to bill`, subline: sentence([money && `${money} contract balance`, 'work is done']), actionLabel: 'Invoice', dot }
    case 'followup':
      return { title: `Follow up with ${name}`, subline: sentence([money, `quiet for ${days}`]), actionLabel: 'Nudge', dot }
    case 'followup-due': {
      const late = Math.round(Number.isNaN(elapsed) ? 0 : elapsed)
      const hasPhone = !!action.contactPhone?.trim()
      const repair = answerRepairPath(action)
      return {
        title: hasPhone ? `Call ${name}` : repair ? `Add phone for ${name}` : `Follow up with ${name}`,
        subline: sentence([money, !hasPhone && 'no phone on file', late <= 0 ? 'follow up is due today' : `follow up was due ${dayCount(late)} ago`]),
        actionLabel: repair ? 'Add phone' : 'Nudge',
        dot
      }
    }
    case 'viewed-quiet':
      return { title: `${name} opened the quote, no reply`, subline: sentence([money, `viewed ${days} ago`]), actionLabel: 'Nudge', dot }
    case 'timesheets':
      return { title: action.title, subline: action.detail, actionLabel: 'Review', dot }
    case 'quote-approved':
      // The customer said yes; the quote's own screen makes the job.
      return { title: `${name} approved the quote`, subline: sentence([money, action.detail, 'no job yet']), actionLabel: 'Make job', dot }
    case 'lead-new':
      return { title: `${name} has no next step`, subline: sentence([action.detail, addedAgo(action.dueIso, now)]), actionLabel: 'Schedule', dot }
    case 'quote-changes':
      // The customer's own note, shown as they wrote it. The button opens
      // the quote, where the request is read and the quote revised and sent
      // again (flows-sales-m7), so it says Revise, not Reply.
      return { title: `${name} asked for quote changes`, subline: action.detail, actionLabel: 'Revise', dot }
    case 'co-unsigned':
      return { title: `${name} has not signed the change order`, subline: sentence([money, `sent ${days} ago`]), actionLabel: 'Nudge', dot }
    case 'reschedule':
      return { title: `${name} is behind schedule`, subline: 'Set a new date and tell the customer.', actionLabel: 'Schedule', dot }
    default:
      return { title: action.title, subline: action.detail, actionLabel: 'Review', dot }
  }
}

/* ---------------- Maps ---------------- */

/** Directions to an address: Apple Maps on iPhone and iPad, Google Maps elsewhere. */
export function navigateHref(address: string, userAgent = '', maxTouchPoints = 0): string {
  const destination = encodeURIComponent(address)
  const apple = /iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  return apple
    ? `https://maps.apple.com/?daddr=${destination}`
    : `https://www.google.com/maps/dir/?api=1&destination=${destination}`
}

/**
 * navigateHref for the device this page runs on, for a Navigate link drawn
 * by a screen: the phone job header and the desktop job page's facts panel,
 * which an iPad in landscape gets.
 */
export function navigateHrefHere(address: string): string {
  const device = typeof navigator === 'undefined' ? undefined : navigator
  return navigateHref(address, device?.userAgent ?? '', device?.maxTouchPoints ?? 0)
}
