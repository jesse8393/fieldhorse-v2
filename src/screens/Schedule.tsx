import WorkspaceHelp from '../components/experience/WorkspaceHelp.tsx'
import { eventAssignees, canAllocateCrew } from '../lib/scheduleAllocation.ts'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Plus, Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react'
import Skeleton, { SkeletonRows } from '../components/fh/Skeleton.tsx'
import DataErrorState from '../components/DataErrorState.tsx'
import { ScreenCloser } from '../components/v3'
import { Button, Chip, EmptyState } from '../components/fh'
import type { ChipTone } from '../components/fh/Chip.tsx'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import {
  useScheduleEvents,
  useUpcomingEvents,
  useBookedVisits,
  useCompanyJobs
} from '../lib/queries.ts'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { getWeather } from '../lib/weather.ts'
import { assessWorkWindow } from '../lib/forecastAssessment.ts'
import { hapticTap } from '../lib/haptics.ts'
import { useFhMotion } from '../lib/motion.ts'
import { useIsDesktop } from '../lib/useMediaQuery.ts'
import { SCHEDULE_WEEK_START, startOfWeek } from '../lib/scheduleDates.ts'
import { jobLabel, trayJobs } from '../lib/scheduleBoard.ts'
import './schedule/schedule-event.css'
import { timeOfDay } from '../lib/dates.ts'
import { visitInRange } from '../lib/scheduleRange.ts'
import { takeScheduleJump } from './schedule/scheduleJump.ts'
const SnowSchedule = lazy(() => import('../components/desktop/SnowScheduleBuild.tsx'))

const VIEWS = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' }
]

function startOfDay(d: any) { const x = new Date(d); x.setHours(0,0,0,0); return x }
function addDays(d: any, n: any) { const x = new Date(d); x.setDate(x.getDate() + n); return x }
function sameDay(a: any, b: any) { return a.toDateString() === b.toDateString() }
function fmtDate(d: any) { return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) }
// The one clock time format, "7:00 am" (formats-12).
function fmtTime(iso: any) { return timeOfDay(iso) }

// Local-time year month day, NOT toISOString (which converts to UTC and
// can skew the date by one day for east-of-UTC locales like CDT/CST).
function dayKey(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
/** The local day a ?d= value names, or null when it is missing or not a date. */
function dayFromParam(value: string | null): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '')
  if (!match) return null
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isFinite(day.getTime()) ? startOfDay(day) : null
}

const WEATHERBAR_TONE: Record<string, string> = { go: 'good', warn: 'ok', stop: 'poor' }

export default function Schedule() {
  const { user } = useAuth()
  const { profile } = useProfile()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  // The day on screen lives in the address, /schedule?d=2026-12-03, and
  // today is the plain /schedule (nav-copy-11, states-m2). Opening a
  // visit, adding one, saving or coming Back returns to that history
  // entry, so the Schedule is on the day it was left on, not on today.
  // Picking a day replaces the entry instead of adding one, so Back still
  // leaves the Schedule in one step.
  const dayParam = params.get('d')
  const todayParam = dayKey(new Date())
  const cursor = useMemo(() => dayFromParam(dayParam) ?? dayFromParam(todayParam) as Date, [dayParam, todayParam])
  const setCursor = useCallback((update: Date | ((day: Date) => Date)) => {
    setParams((previous) => {
      const current = dayFromParam(previous.get('d')) ?? startOfDay(new Date())
      const day = startOfDay(typeof update === 'function' ? update(current) : update)
      const next = new URLSearchParams(previous)
      if (sameDay(day, new Date())) next.delete('d')
      else next.set('d', dayKey(day))
      return next
    }, { replace: true })
  }, [setParams])
  // A visit just saved on another day than it was planned on: open that
  // day, where it is listed (nav-copy-11). Taken once, as the Schedule shows.
  useEffect(() => {
    const day = dayFromParam(takeScheduleJump())
    if (day) setCursor(day)
  }, [setCursor])
  // Persist last-used calendar view per user. Most contractors live in
  // one mode (Day for the foreman, Week for the owner) and don't want
  // to keep clicking back to it after every session.
  // A Week link asks for that view once, without replacing the preference
  // used when someone opens Schedule from the dock.
  const weekLink = params.get('view') === 'week'
  const [view, setView] = useState(() => {
    if (weekLink) return 'week'
    if (typeof window === 'undefined') return 'day'
    try {
      const v = window.localStorage.getItem('fh:schedule:view')
      if (v === 'day' || v === 'week' || v === 'month') return v
      return window.matchMedia('(min-width: 900px)').matches ? 'week' : 'day'
    } catch { return 'day' }
  })
  useEffect(() => {
    if (weekLink || typeof window === 'undefined') return
    try { window.localStorage.setItem('fh:schedule:view', view) } catch {}
  }, [view, weekLink])
  // Wait for both the view and selected date to change before removing
  // the override, so tapping a day in the week never loses its date.
  useEffect(() => {
    if (!weekLink || view === 'week') return
    const next = new URLSearchParams(params)
    next.delete('view')
    setParams(next, { replace: true })
  }, [params, setParams, view, weekLink])
  const isDesktop = useIsDesktop()
  const weekStripRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = weekStripRef.current
    const selected = strip?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!strip || !selected) return
    const frame = strip.getBoundingClientRect()
    const cell = selected.getBoundingClientRect()
    if (cell.left < frame.left) strip.scrollLeft -= frame.left - cell.left + 16
    else if (cell.right > frame.right) strip.scrollLeft += cell.right - frame.right + 16
  }, [cursor, isDesktop])

  // Range bounds for the current day/week/month grid. Only depends on
  // view + cursor; feeds the scheduled-events query below.
  const range = useMemo(() => {
    if (view === 'day') return { start: cursor, end: addDays(cursor, 1) }
    if (view === 'week') {
      // Both responsive layouts show and fetch the same Sunday week.
      const s = startOfWeek(cursor, SCHEDULE_WEEK_START)
      return { start: s, end: addDays(s, 7) }
    }
    const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
    const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
    const gridStart = addDays(monthStart, -monthStart.getDay())
    const gridEnd = addDays(gridStart, 42)
    return { start: gridStart, end: gridEnd, monthStart, monthEnd }
  }, [view, cursor])

  // The visits of the range on screen. While that range's own read is out
  // the hook gives only what an earlier read of a wider range already
  // holds for it (a day inside a week that was read), never the rows of
  // the range that was on screen before. events is null until something is
  // known, so the skeleton, the empty day and the failed read stay apart.
  // The board says a range could not be read only when no read of it has
  // worked (isLoadingError). After a failed refresh the visits it read stay
  // on screen, and a range that read as empty keeps saying so.
  const {
    data: events = null,
    isPending: eventsPending,
    isPlaceholderData: eventsPlaceholder,
    isLoadingError: eventsFailed,
    fetchStatus: eventsFetchStatus,
    refetch: refetchEvents
  } = useScheduleEvents(
    user?.id,
    range.start.toISOString(),
    range.end.toISOString()
  )
  // With no signal the read waits instead of failing. With nothing saved
  // for the range either, the screen says so rather than loading forever.
  const eventsWaitingForSignal = events == null && eventsPending && eventsFetchStatus === 'paused'
  // Up next keeps its read's state, so the desktop rail can show a
  // skeleton while it is out and an error when it fails, and says nothing
  // is scheduled only after a read that found nothing.
  const upcomingQuery = useUpcomingEvents(user?.id)
  const upcoming = upcomingQuery.data ?? []
  const loading = eventsPending
  // The desktop board also waits while a new week or day loads, even when
  // an earlier read already holds some of its visits. With no signal the
  // read is paused rather than out, so the board does not wait on it: it
  // shows what an earlier read holds, or says there is no signal.
  const boardPaused = eventsFetchStatus === 'paused'
  const boardLoading = (eventsPending || eventsPlaceholder) && !boardPaused

  const [weather, setWeather] = useState<any>(null)
  const [weatherFailed, setWeatherFailed] = useState(false)
  // Adding and editing a visit are screens of their own (Phase 9, Task 13,
  // D57): /schedule/new, with ?job= and ?title= when the desktop tray's
  // Schedule button names the visit after its job, and /schedule/:id/edit.
  // Only the roles that plan crew add, change or remove visits (OPS-04).
  // Crew and foremen see the schedule and open the work.
  const membership = useMembership()
  const mayPlan = canAllocateCrew(membership.role)
  const mayOpenSales = membership.canSeeFinancials

  function openNewEvent(preset?: { contactId: string; title: string }, at?: { day: Date; hour: number }) {
    const sp = new URLSearchParams()
    // The day picked on the Schedule (OPS-10), or the day and hour clicked
    // on the desktop board (craft-wide-11).
    sp.set('date', dayKey(at?.day ?? cursor))
    if (at) sp.set('time', `${String(at.hour).padStart(2, '0')}:00`)
    if (preset) {
      sp.set('job', preset.contactId)
      if (preset.title) sp.set('title', preset.title)
    }
    const qs = sp.toString()
    navigate(`/schedule/new${qs ? `?${qs}` : ''}`, { state: { fromSchedule: true } })
  }
  function openEditEvent(event: any) {
    if (event?.id) navigate(`/schedule/${encodeURIComponent(event.id)}/edit`, { state: { fromSchedule: true } })
  }
  // The record a visit is for: the job, the lead or the quote.
  function recordRouteFor(event: any): string | null {
    if (event?.contact_id) return `/jobs/${encodeURIComponent(event.contact_id)}`
    if (event?.lead_id && mayOpenSales) return `/leads/${encodeURIComponent(event.lead_id)}`
    if (event?.quote_id && mayOpenSales) return `/quotes/${encodeURIComponent(event.quote_id)}`
    return null
  }
  // A row is one tap target (craft-phone-4). For those who plan it opens
  // the visit: its own screen, where the visit is changed or deleted and
  // which links to the job, lead or quote it is for (OPS-17). Crew and
  // foremen cannot change a visit, so their tap goes straight to the job.
  function openVisit(event: any) {
    if (mayPlan) { openEditEvent(event); return }
    const to = recordRouteFor(event)
    if (to) navigate(to)
  }
  const canOpenVisit = (event: any) => mayPlan || !!recordRouteFor(event)

  const hasCoords = profile?.location_lat != null && profile?.location_lon != null

  useEffect(() => {
    if (!hasCoords) return
    setWeatherFailed(false)
    getWeather(profile.location_lat as any, profile.location_lon as any)
      .then(setWeather)
      .catch(() => setWeatherFailed(true))
  }, [hasCoords, profile?.location_lat, profile?.location_lon])

  function shift(n: any) {
    if (view === 'day') setCursor((d) => addDays(d, n))
    else if (view === 'month') shiftMonth(n)
    else setCursor((d) => addDays(d, 7 * n))
  }

  // Month nav (header chevrons) shifts the cursor by N months while
  // keeping the day-of-month if it exists in the new month, else the last
  // day. The week strip below the nav re-anchors automatically because
  // cursor changed.
  function shiftMonth(n: any) {
    setCursor((d) => {
      const next = new Date(d.getFullYear(), d.getMonth() + n, 1)
      const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()
      next.setDate(Math.min(d.getDate(), lastDay))
      next.setHours(0, 0, 0, 0)
      return next
    })
  }

  const windowRead = useMemo(
    () => assessWorkWindow(weather?.current, profile?.services || []),
    [weather, profile?.services]
  )

  // 5/17, daily forecast map keyed by year month day so the Week strip
  // can render a tiny high/precip badge under each date. Addresses the
  // 5/13 audit's "Schedule should have a weather overlay (you already
  // have the forecast data!)" complaint. getWeather now fetches 7
  // days (was 3) so a full visible week has data. Cells outside the
  // forecast horizon fall back to no badge, silent, not "\u2003".
  const dailyForecast = useMemo(() => {
    const d = weather?.daily
    if (!d?.time?.length) return {}
    const out: Record<string, any> = {}
    for (let i = 0; i < d.time.length; i++) {
      out[d.time[i]] = {
        high: d.temperature_2m_max?.[i],
        low: d.temperature_2m_min?.[i],
        precipProb: d.precipitation_probability_max?.[i] ?? 0,
        precipIn: d.precipitation_sum?.[i] ?? 0
      }
    }
    return out
  }, [weather])

  const { stagger, item } = useFhMotion()

  // The one visit still to come today that starts first. Only it is
  // called Up next (OPS-21), in the day list and in the week.
  const now = new Date()
  const nextId = (events || [])
    .filter((e: any) => deriveStatus(e, now) === 'Upcoming')
    .sort((a: any, b: any) => Date.parse(a.start_at) - Date.parse(b.start_at))[0]?.id ?? null

  // The day list shows the selected day and nothing else, whatever the
  // read handed back: a visit that starts on the day, or one still running
  // into it from the night before.
  const dayStartIso = cursor.toISOString()
  const dayEndIso = addDays(cursor, 1).toISOString()
  const dayEvents = useMemo(
    () => (events ? events.filter((e: any) => visitInRange(e, dayStartIso, dayEndIso)) : null),
    [events, dayStartIso, dayEndIso]
  )
  // The line under the title names what is on screen, the day, the week
  // or the month, and how many visits it holds once that is known.
  const rangeLabel = view === 'day'
    ? fmtDate(cursor)
    : view === 'week'
      ? `Week of ${startOfWeek(cursor, SCHEDULE_WEEK_START).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
      : cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const rangeCount = view === 'day'
    ? dayEvents?.length ?? 0
    : (events || []).filter((e: any) => {
      const start = new Date(e.start_at)
      return view === 'week'
        ? start >= range.start && start < range.end
        : start.getFullYear() === cursor.getFullYear() && start.getMonth() === cursor.getMonth()
    }).length

  // Phase 7, desktop-first composition. At >=900px the planner +
  // upcoming rail workspace replaces the narrow mobile dispatch
  // board. Mobile <900px keeps every feature of the existing
  // motion.div.v3-screen--schedule flow (month grid, week / day
  // toggles, weather strip, FAB add-event) verbatim.
  if (isDesktop) {
    return (
      <>
        <Suspense fallback={null}>
          <SnowSchedule
            events={events}
            loading={boardLoading}
            failed={eventsFailed}
            waitingForSignal={eventsWaitingForSignal}
            onRetry={() => { void refetchEvents() }}
            upcoming={upcomingQuery.data ?? null}
            upcomingLoading={upcomingQuery.isPending}
            upcomingFailed={upcomingQuery.isError}
            onRetryUpcoming={() => { void upcomingQuery.refetch() }}
            cursor={cursor}
            setCursor={setCursor}
            view={view}
            setView={setView}
            weather={hasCoords && !weatherFailed ? weather : undefined}
            onAddEvent={mayPlan ? () => openNewEvent() : undefined}
            onNewJob={() => navigate('/jobs/new')}
            onScheduleJob={(job) => openNewEvent({ contactId: job.id, title: jobLabel(job) })}
            onOpenEvent={openEditEvent}
            onAddAt={mayPlan ? (day, hour) => openNewEvent(undefined, { day, hour }) : undefined}
          />
        </Suspense>
      </>
    )
  }

  return (
    <motion.div className="v3-screen v3-screen--schedule" variants={stagger} initial={false} animate="show" style={{ position: 'relative', background: 'var(--v3-bg)' }}>
      {/* Visits come before controls (craft-phone-3): a title row, the
          week, one row of controls, then the list. The day's weather and
          the count of upcoming visits sit under the list. */}
      <motion.div variants={item} className="fhev-head">
        <div className="fhs-screen-head">
          <div className="fhev-head__text">
            <h1>Schedule</h1>
            <p className="fhev-head__meta">
              {rangeLabel}
              {/* A count and its noun never part over two lines. */}
              {rangeCount > 0 && <> · {rangeCount}{'\u00a0'}{rangeCount === 1 ? 'visit' : 'visits'}</>}
            </p>
          </div>
          {mayPlan && (
            <Button variant="primary" size="mini" icon={Plus} onClick={() => openNewEvent()}>
              New visit
            </Button>
          )}
        </div>
      </motion.div>

      {/* One week of dates, Sunday first; selecting a date opens its
          daily agenda. Every cell keeps the same height whether or not
          the forecast has arrived. Month view has the whole month under
          the controls instead, so the week is not drawn twice
          (craft-phone-m2). */}
      {view !== 'month' && <motion.div variants={item}>
        <div ref={weekStripRef} className="dispatch-strip fhev-week-strip" aria-label="Selected calendar week">
          {Array.from({ length: 7 }, (_, i) => {
            const today = startOfDay(new Date())
            const day = addDays(startOfWeek(cursor, SCHEDULE_WEEK_START), i)
            const isSelected = sameDay(day, cursor)
            const isToday = sameDay(day, today)
            const dayName = day.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 3)
            const dayNum = day.getDate()
            const forecastFor = dailyForecast[dayKey(day)] || null
            const rainLikely = forecastFor && forecastFor.precipProb >= 50
            return (
              <button
                key={day.toISOString()}
                type="button"
                onClick={() => { hapticTap(); setCursor(startOfDay(day)); setView('day') }}
                aria-label={day.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
                aria-pressed={isSelected}
                className={`dispatch-day${isToday ? ' is-today' : ''}${isSelected && !isToday ? ' is-selected' : ''}`}
              >
                <span className="dispatch-day__dow">{dayName}</span>
                <span className="dispatch-day__num">{dayNum}</span>
                {/* A space holds the line until the forecast lands, at any text size. */}
                <span className="dispatch-day__temp">
                  {forecastFor && forecastFor.high != null ? <>{Math.round(forecastFor.high)}°</> : '\u00a0'}
                  {rainLikely && !isToday && <span className="dispatch-day__pip" />}
                </span>
              </button>
            )
          })}
        </div>
      </motion.div>}

      {/* One row of controls: the view, and moving through the calendar. */}
      <motion.div variants={item} className="fhev-view-controls">
        <div className="dispatch-state" role="tablist" aria-label="Calendar view">
          {VIEWS.map((opt) => {
            const on = view === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={on}
                className={`dispatch-state__opt${on ? ' is-on' : ''}`}
                onClick={() => {
                  if (!on) hapticTap()
                  setView(opt.value)
                }}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
        <div className="fhev-nav" role="group" aria-label="Move through the calendar">
          <button
            type="button"
            className="fhev-nav__btn"
            onClick={() => view === 'month' ? shiftMonth(-1) : setCursor((d) => addDays(d, -7))}
            aria-label={view === 'month' ? 'Previous month' : 'Previous week'}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button type="button" className="fhev-nav__btn fhev-nav__today" onClick={() => setCursor(startOfDay(new Date()))}>Today</button>
          <button
            type="button"
            className="fhev-nav__btn"
            onClick={() => view === 'month' ? shiftMonth(1) : setCursor((d) => addDays(d, 7))}
            aria-label={view === 'month' ? 'Next month' : 'Next week'}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </motion.div>

      {/* The list. A sideways swipe past 60 px moves one day, week or
          month, as calendar apps do; scrolling up and down still works. */}
      <SwipeShell onShift={shift}>
        <motion.div variants={item} className={`fhev-list${view === 'month' ? ' fhev-list--month' : ''}`}>
          {loading && events == null && !eventsWaitingForSignal && view !== 'month' && <VisitsLoading />}
          {eventsWaitingForSignal && (
            <DataErrorState
              title={`No signal. This ${view} is not saved on this phone yet.`}
              message=""
              actionLabel="Try again"
              onRetry={() => { void refetchEvents() }}
            />
          )}
          {/* A failed first read says so, never a blank day (OPS-18). */}
          {eventsFailed && events == null && (
            <DataErrorState
              title="Couldn't load the schedule"
              message="Check your connection and try again."
              actionLabel="Try again"
              onRetry={() => { void refetchEvents() }}
            />
          )}
          {dayEvents != null && view === 'day' && (
            <DayView
              events={dayEvents}
              now={now}
              nextId={nextId}
              onOpen={openVisit}
              canOpen={canOpenVisit}
              onAdd={mayPlan ? () => openNewEvent() : undefined}
            />
          )}
          {events != null && view === 'week' && (
            <WeekView
              start={range.start}
              events={events}
              now={now}
              nextId={nextId}
              onOpen={openVisit}
              canOpen={canOpenVisit}
              onDay={(day: Date) => { setCursor(startOfDay(day)); setView('day') }}
            />
          )}
          {view === 'month' && (
            // The days of a month are known before its visits are, so the
            // grid is there from the start and the counts fill in. The
            // range read covers the six weeks of the grid, so days of the
            // months either side show their counts too. Tapping a day
            // opens that day.
            <MonthView
              cursor={cursor}
              events={events}
              onDay={(d: any) => { hapticTap(); setCursor(startOfDay(d)); setView('day') }}
            />
          )}
        </motion.div>
      </SwipeShell>

      {/* Under the visits: whether the weather suits the work right now,
          and how busy the next week is. The stylesheet names the weather
          tones good, ok and poor; the work window reports go, warn and
          stop, so map them, and stay neutral until a forecast has loaded. */}
      {(hasCoords || upcoming.length > 0) && (
        <motion.div variants={item} className="fhev-context">
          {hasCoords && (
            <div className={`fh-weatherbar${weather?.current ? ` fh-weatherbar--${WEATHERBAR_TONE[windowRead.status] || 'neutral'}` : ''}`}>
              <span className="fh-weatherbar__dot" aria-hidden="true" />
              <span className="fh-weatherbar__label">{weather?.current ? windowRead.label : weatherFailed ? 'Forecast unavailable' : 'Loading forecast'}</span>
              {windowRead.reasons.length > 0 && <span className="fh-weatherbar__reason">{windowRead.reasons.slice(0, 2).join(' · ')}</span>}
            </div>
          )}
          {upcoming.length > 0 && <p className="fhev-context__upcoming">{upcoming.length} upcoming in next 7 days</p>}
        </motion.div>
      )}

      {mayPlan && <MobileUnscheduledJobs onSchedule={(job) => openNewEvent({ contactId: job.id, title: jobLabel(job) })} />}
      <ScreenCloser caption="Tap a day above to plan the week ahead." />
      <div style={{ margin: '0 20px' }}><WorkspaceHelp topic="schedule" /></div>
    </motion.div>
  )
}

// The loading shape of the list: rows the size of a visit row, so the
// list does not jump when the visits land.
function VisitsLoading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="fhev-skel" role="status" aria-live="polite" aria-busy="true">
      <span className="fhc-vh">Loading visits</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="fhev-skel__row" aria-hidden="true">
          <span className="fhev-skel__time">
            <Skeleton width={48} height={14} />
            <Skeleton width={40} height={12} />
          </span>
          <span className="fhev-skel__body">
            <Skeleton width="56%" height={16} />
            <Skeleton width="72%" height={12} />
            <Skeleton width="44%" height={12} />
          </span>
        </div>
      ))}
    </div>
  )
}

// Compact stat for the cockpit summary panel, tabular display number
// over a small uppercase label. Tone "gold" for the primary today figure,
// "muted" for secondary reads.
function SummaryStat({ label, value, tone = 'muted' }: any) {
  const valueColor = tone === 'gold' ? 'var(--v3-primary-text)' : 'var(--v3-text)'
  return (
    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 8 }}>
      <span style={{
        fontFamily: 'var(--font-display)',
        fontSize: 20, lineHeight: 1, letterSpacing: 0,
        color: valueColor,
        fontVariantNumeric: 'tabular-nums'
      }}>
        {value}
      </span>
      <span className="v3-eyebrow">
        {label}
      </span>
    </span>
  )
}

// Lightweight pointer-based horizontal swipe wrapper. Plain pointer events
// because framer-motion's drag swallows the page scroll on mobile. Vertical
// motion ignores; horizontal past 60 px fires onShift(direction).
function SwipeShell({ onShift, children }: any) {
  const startRef = useRef<any>(null)
  function onPointerDown(e: any) {
    startRef.current = { x: e.clientX, y: e.clientY, time: Date.now() }
  }
  function onPointerUp(e: any) {
    const start = startRef.current
    startRef.current = null
    if (!start) return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    const elapsed = Date.now() - start.time
    if (elapsed > 800) return
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.4) return
    onShift(dx < 0 ? 1 : -1)
    hapticTap()
  }
  return (
    <div onPointerDown={onPointerDown} onPointerUp={onPointerUp} style={{ touchAction: 'pan-y' }}>
      {children}
    </div>
  )
}

// 44 px hits the WCAG / iOS Human Interface tap-target minimum so a work
// glove or sloppy thumb won't trigger the "Month" pill by accident when
// shifting day cursor.
const iconBtnStyle = {
  width: 44,
  height: 44,
  borderRadius: 10,
  border: '1px solid var(--v3-border-strong)',
  background: 'var(--v3-surface)',
  color: 'var(--v3-text)',
  display: 'grid',
  placeItems: 'center',
  cursor: 'pointer',
  WebkitTapHighlightColor: 'transparent'
}

// A day needs its status filter only when it holds more visits than fit
// on one screen. On a quieter day each row already says its status, and
// the space goes to the visits (craft-phone-3).
const FILTER_FROM = 5

function DayView({ events, now, nextId, onOpen, canOpen, onAdd }: any) {
  const [picked, setPicked] = useState('all')
  const showFilter = events.length >= FILTER_FROM
  // A filter that is not on screen is not applied.
  const stateFilter = showFilter ? picked : 'all'

  const counts = useMemo(() => {
    const c = { all: events.length, live: 0, upcoming: 0, done: 0 }
    for (const e of events) {
      const s = deriveStatus(e, now)
      if (s === 'On Site' || s === 'In Progress') c.live++
      else if (s === 'Done') c.done++
      else c.upcoming++
    }
    return c
  }, [events, now])

  const filtered = useMemo(() => {
    if (stateFilter === 'all') return events
    return events.filter((e: any) => {
      const s = deriveStatus(e, now)
      if (stateFilter === 'live') return s === 'On Site' || s === 'In Progress'
      if (stateFilter === 'done') return s === 'Done'
      return s === 'Upcoming' || s === 'Scheduled'
    })
  }, [events, stateFilter, now])

  return (
    <>
      {/* All, Live, Upcoming, Done, with a count each. */}
      {showFilter && (
        <div className="dispatch-state" role="tablist" aria-label="Filter schedule by status">
          {[
            { id: 'all',      label: 'All',      count: counts.all },
            { id: 'live',     label: 'Live',     count: counts.live },
            { id: 'upcoming', label: 'Upcoming', count: counts.upcoming },
            { id: 'done',     label: 'Done',     count: counts.done }
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={stateFilter === opt.id}
              className={`dispatch-state__opt${stateFilter === opt.id ? ' is-on' : ''}`}
              onClick={() => { hapticTap(); setPicked(opt.id) }}
            >
              {opt.label} <b>{opt.count}</b>
            </button>
          ))}
        </div>
      )}

      {filtered.length === 0 ? (
        events.length === 0 ? (
          <EmptyState
            className="fhev-empty-day"
            icon={CalendarIcon}
            title="Day’s clear."
          />
        ) : (
          // Filtered-empty (events exist, just none in this bucket).
          <p className="fhev-none">Nothing in <strong>{stateFilter}</strong> for this day.</p>
        )
      ) : (
        <ul className="fh-timeline fhev-day" aria-label="Daily agenda">
          {filtered.map((e: any) => (
            <VisitRow key={e.id} event={e} now={now} upNext={e.id === nextId} onOpen={canOpen(e) ? () => onOpen(e) : undefined} />
          ))}
        </ul>
      )}
    </>
  )
}

/* What a visit is doing now:
     On Site    , happening now, for a job
     In Progress, happening now, for no job (office, an estimate)
     Upcoming   , later today
     Scheduled  , on a day still to come
     Done       , over */
function deriveStatus(e: any, now: any) {
  const start = e.start_at ? new Date(e.start_at).getTime() : null
  const end = e.end_at ? new Date(e.end_at).getTime() : null
  const t = now.getTime()
  if (end && end < t) return 'Done'
  if (start && start <= t && end && t <= end) {
    return e.contact_id ? 'On Site' : 'In Progress'
  }
  if (start && start > t && sameDay(new Date(start), now)) return 'Upcoming'
  return 'Scheduled'
}

// The word, and the chip tone, a status shows on a row. Later today is
// every visit still to come today; only the first of them is the next
// visit, and the row says Up next for it (OPS-21). A visit on a day still
// to come says nothing: its date already does.
const STATUS_CHIP: Record<string, { label: string; tone: ChipTone; dot?: boolean } | undefined> = {
  'On Site':     { label: 'Live', tone: 'success', dot: true },
  'In Progress': { label: 'Live', tone: 'success', dot: true },
  'Upcoming':    { label: 'Later today', tone: 'neutral' },
  'Done':        { label: 'Done', tone: 'success' }
}

// What a row says about a visit: who it is for, what it is, and where.
function visitWords(e: any) {
  const who = (e.fh_contacts?.name || '').trim()
  const title = (e.title || '').trim()
  const primary = who || title || 'Untitled'
  const what = who && title && title !== who ? title : ''
  // The job's address, or the where line typed on the visit when it says
  // more than the row already does.
  const typed = (e.description || '').trim()
  const where = (e.fh_contacts?.address || '').trim() || (typed && typed !== primary ? typed : '')
  return { primary, what, where }
}

// One visit, in the day list and in the week (craft-phone-4): the time,
// who, what and where, and its status. The whole row is the one thing to
// tap. Changing and deleting a visit live on the visit's own screen.
function VisitRow({ event, now, upNext, onOpen }: { event: any; now: Date; upNext: boolean; onOpen?: () => void }) {
  const status = deriveStatus(event, now)
  const chip = upNext ? { label: 'Up next', tone: 'info' as ChipTone, dot: false } : STATUS_CHIP[status]
  const { primary, what, where } = visitWords(event)
  // A lead's estimate or a quote's visit has no job behind it (D60).
  const kind = event.lead_id ? 'Lead' : event.quote_id ? 'Quote' : null
  const crew = eventAssignees(event).length
  const detail = [what, crew > 0 ? `${crew} crew assigned` : ''].filter(Boolean).join(' · ')
  // Read in this order by a screen reader. On screen the end time sits
  // under the start time (schedule-event.css).
  const body = (
    <>
      <span className="fhev-visit__start">{fmtTime(event.start_at)}</span>
      <span className="fhev-visit__body">
        <span className="fhev-visit__head">
          <span className="fhev-visit__title">{primary}</span>
          {kind && <Chip label={kind} />}
          {chip && <Chip label={chip.label} tone={chip.tone} dot={chip.dot} />}
        </span>
        {detail && <span className="fhev-visit__detail">{detail}</span>}
        {where && <span className="fhev-visit__where">{where}</span>}
      </span>
      {event.end_at && <span className="fhev-visit__end"><span className="fhc-vh">Ends </span>{fmtTime(event.end_at)}</span>}
    </>
  )
  return (
    <li className="fhev-visit">
      {onOpen
        ? <button type="button" className="fhev-visit__main is-interactive" onClick={onOpen}>{body}</button>
        : <div className="fhev-visit__main">{body}</div>}
    </li>
  )
}

// On a phone a week is an agenda: a week grid reduced each appointment to
// 30 px. Each day lists its visits in the same rows the day list uses.
function WeekView({ start, events, now, nextId, onOpen, canOpen, onDay }: any) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
    .filter(day => events.some((event: any) => sameDay(new Date(event.start_at), day)))
  if (!days.length) return <EmptyState icon={CalendarIcon} title="No visits this week. Choose a day above to plan one." />
  return (
    <div className="fhev-agenda" aria-label="Weekly agenda">
      {days.map((day) => {
        const dayEvents = events
          .filter((event: any) => sameDay(new Date(event.start_at), day))
          .sort((a: any, b: any) => Date.parse(a.start_at) - Date.parse(b.start_at))
        const label = day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
        return (
          <section className="fhev-agenda__day" key={day.toISOString()} aria-label={label}>
            <button type="button" className="fhev-agenda__date" onClick={() => onDay(day)}>
              <span>{label}</span>
              <span>{dayEvents.length ? `${dayEvents.length} ${dayEvents.length === 1 ? 'visit' : 'visits'}` : 'No visits'}</span>
            </button>
            {dayEvents.length > 0 && <ul className="fhev-agenda__events">
              {dayEvents.map((event: any) => (
                <VisitRow key={event.id} event={event} now={now} upNext={event.id === nextId} onOpen={canOpen(event) ? () => onOpen(event) : undefined} />
              ))}
            </ul>}
          </section>
        )
      })}
    </div>
  )
}

function MonthView({ cursor, events, onDay }: any) {
  // 6-week grid (always 42 cells) so the layout is stable across
  // months. Days from the prev/next month are rendered dimmed instead
  // of as blank slots, matches every standard calendar app. `events` is
  // null while the month's visits are still being read.
  const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
  const gridStart = addDays(monthStart, -monthStart.getDay())
  const today = startOfDay(new Date())
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  const currentMonth = cursor.getMonth()

  return (
    <div className="fh-month" aria-busy={events == null ? true : undefined}>
      {['S','M','T','W','T','F','S'].map((d, i) => <span key={i} className="fh-month__dow" aria-hidden="true">{d}</span>)}
      {cells.map((d) => {
        const count = (events || []).filter((e: any) => sameDay(new Date(e.start_at), d)).length
        const inMonth = d.getMonth() === currentMonth
        const isToday = sameDay(d, today)
        const cls = [
          'fh-month__cell',
          count ? 'has-events' : '',
          inMonth ? '' : 'is-out',
          isToday ? 'is-today' : ''
        ].filter(Boolean).join(' ')
        const name = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
        return (
          <button key={d.toISOString()} type="button" className={cls} onClick={() => onDay(d)}
            aria-label={count ? `${name}, ${count} ${count === 1 ? 'visit' : 'visits'}` : name}>
            <span className="fh-month__num">{d.getDate()}</span>
            {count > 0 && <span className="fh-month__count">{count}</span>}
          </button>
        )
      })}
    </div>
  )
}


function MobileUnscheduledJobs({ onSchedule }: { onSchedule: (job: import('../lib/queries.ts').JobRow) => void }) {
  const { user } = useAuth()
  const jobs = useCompanyJobs()
  const from = startOfDay(new Date()).toISOString()
  const booked = useBookedVisits(user?.id, from)
  const available = jobs.data && booked.data ? trayJobs(jobs.data, booked.data.map((row) => row.contact_id), new Set()) : null
  const failed = jobs.isError || booked.isError
  // A company with no jobs at all is not one whose jobs all have dates.
  const hasAnyJob = (jobs.data ?? []).some((job) => ['job', 'invoice', 'closed', 'lost'].includes(job.stage || ''))
  return (
    <section className="fhev-unscheduled" aria-label="Unscheduled jobs">
      <h2>Unscheduled jobs</h2>
      {jobs.isPending || booked.isPending ? <SkeletonRows rows={2} label="Loading unscheduled jobs" away /> : <>
        {failed && <DataErrorState compact title="Couldn't load unscheduled jobs" onRetry={() => { void jobs.refetch(); void booked.refetch() }} />}
        {available && available.length === 0 && (hasAnyJob
          ? <p>Every active job has a date.</p>
          : <div><p>No jobs yet.</p><Button variant="secondary" size="mini" to="/jobs/new">New job</Button></div>)}
        {available && available.length > 0 && <details><summary>Show {available.length} unscheduled jobs</summary><ul>{available.map((job) => <li key={job.id}><div><strong>{jobLabel(job)}</strong>{job.address && <p>{job.address}</p>}</div><Button variant="secondary" size="mini" aria-label={`Schedule ${jobLabel(job)}`} onClick={() => onSchedule(job)}>Schedule</Button></li>)}</ul></details>}
      </>}
    </section>
  )
}
