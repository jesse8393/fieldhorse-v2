import { eventAssignees } from '../../../lib/scheduleAllocation.ts'
// The Day and Week board (spec 9.10): hourly slots on a paper panel, the
// today column tinted with a gold dot and a 2 px gold now line, and visit
// blocks laid out side by side with packDay. Every slot is a drop target
// for the Unscheduled tray's cards (@dnd-kit/core), and a click or a tap
// on one adds a visit at that day and hour (craft-wide-11).

import { useMemo, useRef, type CSSProperties, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { useDroppable } from '@dnd-kit/core'
import { Button, Chip, Skeleton } from '../../fh'
import {
  WEEKDAYS,
  boardHours,
  capDayColumns,
  dayLabel,
  dayLayout,
  eventStatus,
  eventsOnDay,
  hourLabel,
  slotId,
  timeRangeLabel,
  weekRangeLabel,
  ymdKey
} from '../../../lib/scheduleBoard.ts'
import { keepFocusOnRetry } from '../../../lib/retryFocus.ts'
import { useMediaQuery } from '../../../lib/useMediaQuery.ts'
import DataErrorState from '../../DataErrorState.tsx'
import { HOUR_PX, type BoardEvent } from './types.ts'

const FULL_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function sameDay(a: Date, b: Date) {
  return ymdKey(a) === ymdKey(b)
}

// A plain click: no key held, the main button. Any other click is the
// browser's (a new tab, a new window, the link's menu).
function plainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
}

/** Where a visit opens: its own screen, as the Schedule's plain click does. */
export function visitHref(event: Pick<BoardEvent, 'id'>): string {
  return `/schedule/${encodeURIComponent(String(event.id))}/edit`
}

function Slot({ day, hour, past, onAdd }: { day: Date; hour: number; past: boolean; onAdd?: () => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: slotId(day, hour), data: { day, hour } })
  // An empty hour takes a click or a tap, as a calendar's grid does, and
  // is not a button of its own: eighty empty hours would be eighty stops
  // for a screen reader on the way to the visits. A keyboard or a screen
  // reader adds a visit with New event.
  return (
    <div
      ref={setNodeRef}
      className={`fhsch-slot${past ? ' is-past' : ''}${isOver ? ' is-over' : ''}${onAdd ? ' is-addable' : ''}`}
      data-slot={`${ymdKey(day)}T${String(hour).padStart(2, '0')}`}
      onClick={onAdd}
    />
  )
}

type BoardGridProps = {
  days: Date[]
  view: 'day' | 'week'
  events: BoardEvent[]
  /** True while the range loads, a new week or day included: the board shows its loading state, never the empty hint. */
  loading: boolean
  /** No read of the range has worked and the last one failed: an error line with Try again stands where the empty hint would. A failed refresh is not this: what the range read stays. */
  failed?: boolean
  /** No signal and no read of the range saved on this device: a line that says so, with Try again, where a loading shape would never end (states-1). */
  offline?: boolean
  onRetry?: () => void
  now: Date
  onOpenEvent?: (event: BoardEvent) => void
  /** The address a visit opens, for a new tab or a copied link. Its own screen unless given. */
  eventHref?: (event: BoardEvent) => string
  onOpenDay: (day: Date) => void
  /** A click or a tap on an empty hour: add a visit then. */
  onAddAt?: (day: Date, hour: number) => void
}

export default function BoardGrid({ days, view, events, loading, failed = false, offline = false, onRetry, now, onOpenEvent, eventHref = visitHref, onOpenDay, onAddAt }: BoardGridProps) {
  const { first, last } = useMemo(() => boardHours(days, events), [days, events])
  // A visit is drawn at least 40 minutes long so its two lines fit; with a
  // finger (an iPad on its side) at least 44, so even a short visit takes
  // a tap on 44 px (a11y-m1). The longer length packs too, so it never
  // hides a neighbour.
  const coarse = useMediaQuery('(pointer: coarse)')
  const minMinutes = Math.ceil(((coarse ? 44 : 40) / HOUR_PX) * 60)
  const hours = useMemo(() => Array.from({ length: last - first }, (_, i) => first + i), [first, last])

  // Every day a visit touches, so one that runs past midnight shows its
  // rest on the next day too.
  const byDay = useMemo(() => {
    const map = new Map<string, BoardEvent[]>()
    for (const day of days) map.set(ymdKey(day), eventsOnDay(day, events))
    return map
  }, [days, events])

  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const nowTop = ((nowMinutes - first * 60) / 60) * HOUR_PX
  const nowInRange = nowMinutes >= first * 60 && nowMinutes < last * 60
  const empty = !loading && events.length === 0
  const bodyHeight = hours.length * HOUR_PX
  // The board is named for its range, and Try again leaves focus on it
  // while the range is read again.
  const boardRef = useRef<HTMLDivElement>(null)
  const rangeName = view === 'day' ? dayLabel(days[0]) : weekRangeLabel(days[0], days[days.length - 1])

  return (
    <div
      ref={boardRef}
      className="fhsch-board"
      data-view={view}
      aria-busy={loading || undefined}
      role="group"
      aria-label={rangeName}
      tabIndex={-1}
    >
      <div className="fhsch-gutter" aria-hidden="true">
        <div className="fhsch-gutter__head" />
        <div className="fhsch-gutter__hours" style={{ height: bodyHeight }}>
          {hours.map((h) => (
            <span key={h} className="fhsch-gutter__hour" style={{ height: HOUR_PX }}>{hourLabel(h, first)}</span>
          ))}
        </div>
      </div>

      <div
        className={`fhsch-cols${view === 'week' ? ' fh-build-weekplan' : ''}`}
        style={{ '--fhsch-cols': days.length } as CSSProperties}
      >
        {days.map((day) => {
          const key = ymdKey(day)
          const isToday = sameDay(day, now)
          const dayEvents = byDay.get(key) || []
          // The week's narrow columns hold two visits side by side; the
          // rest fold into a "+N more" link to the day view.
          const laid = dayLayout(day, dayEvents, first, HOUR_PX, minMinutes)
          const { shown: items, more } = view === 'week' ? capDayColumns(laid, 2) : { shown: laid, more: [] }
          const byId = new Map(dayEvents.map((e) => [e.id, e]))
          const headName = `${WEEKDAYS[day.getDay()]} ${day.getDate()}${isToday ? ', today' : ''}`
          return (
            <section
              key={key}
              className={`fhsch-day fh-build-weekplan__day${isToday ? ' is-today' : ''}`}
              aria-label={`${FULL_WEEKDAYS[day.getDay()]}, ${MONTHS[day.getMonth()]} ${day.getDate()}`}
            >
              <button
                type="button"
                className="fhsch-day__head"
                aria-label={`${headName}, open day view`}
                onClick={() => onOpenDay(day)}
                disabled={view === 'day'}
              >
                <span>{WEEKDAYS[day.getDay()]} {day.getDate()}</span>
                {isToday && (
                  <span className="fhsch-day__today" aria-hidden="true">
                    <span className="fhsch-day__dot" />
                    Today
                  </span>
                )}
              </button>
              <div className="fhsch-day__body" style={{ height: bodyHeight }}>
                {hours.map((h) => (
                  <Slot key={h} day={day} hour={h} past={new Date(day.getFullYear(), day.getMonth(), day.getDate(), h).getTime() < now.getTime()}
                    onAdd={onAddAt ? () => onAddAt(day, h) : undefined} />
                ))}
                {isToday && nowInRange && (
                  <div className="fhsch-now" style={{ top: nowTop }} aria-hidden="true">
                    <span>now</span>
                  </div>
                )}
                {items.map((item) => {
                  const event = byId.get(item.id)!
                  const start = new Date(event.start_at as string)
                  const rawEnd = event.end_at ? new Date(event.end_at) : null
                  const end = rawEnd && rawEnd.getTime() > start.getTime() ? rawEnd : new Date(start.getTime() + 3_600_000)
                  const status = eventStatus({ start_at: event.start_at ?? null, end_at: event.end_at ?? null }, event.fh_contacts?.stage, now)
                  const assignedCount = eventAssignees(event).length
                  const title = event.title?.trim() || 'Untitled visit'
                  const range = timeRangeLabel(start, end)
                  const job = event.fh_contacts?.name?.trim()
                  // A lead's estimate or a quote's visit has no job behind it (D60).
                  const kind = event.lead_id ? 'Lead' : event.quote_id ? 'Quote' : null
                  // A visit is a link (craft-wide-10): a plain click does what
                  // the Schedule asks, and Command click, a middle click and
                  // Open in new tab open the visit's screen in a new tab.
                  return (
                    <Link
                      key={item.id}
                      to={eventHref(event)}
                      state={{ fromSchedule: true }}
                      className={`fhsch-event fhsch-event--${status.tone}${item.height < 56 ? ' is-short' : item.height >= 80 ? ' is-tall' : ''}`}
                      style={{
                        top: item.top,
                        height: item.height,
                        left: `calc(${item.column} * 100% / ${item.columns} + 2px)`,
                        width: `calc(100% / ${item.columns} - 4px)`
                      }}
                      aria-label={`${title}, ${status.word}, ${range}${job && job !== title ? `, ${job}` : ''}${kind ? `, ${kind.toLowerCase()}` : ''}${assignedCount ? `, ${assignedCount} crew assigned` : ''}`}
                      title={`${title}, ${status.word}, ${range}`}
                      onClick={(e) => {
                        if (!onOpenEvent || !plainClick(e)) return
                        e.preventDefault()
                        onOpenEvent(event)
                      }}
                    >
                      <span className="fhsch-event__title">
                        {title}
                        {kind && <Chip className="fhsch-event__kind" label={kind} />}
                      </span>
                      <span className="fhsch-event__meta">
                        <span className="fhsch-event__word">{status.word}</span>
                        <span className="fhsch-event__comma">, </span>
                        <span className="fhsch-event__time">{range}</span>
                      </span>
                      {assignedCount > 0 && item.height >= 80 && <span className="fhsch-event__meta">{assignedCount} crew assigned</span>}
                    </Link>
                  )
                })}
                {more.map((link) => (
                  <button
                    key={link.ids.join(',')}
                    type="button"
                    className="fhsch-more"
                    style={{ top: link.top }}
                    aria-label={`${link.count} more ${link.count === 1 ? 'visit' : 'visits'} on ${FULL_WEEKDAYS[day.getDay()]}, open day view`}
                    onClick={() => onOpenDay(day)}
                  >
                    +{link.count} more
                  </button>
                ))}
              </div>
            </section>
          )
        })}
      </div>

      {loading && (
        <div className="fhsch-loading" role="status" aria-live="polite">
          <span className="fhc-vh">Loading schedule</span>
          <Skeleton shape="block" width="12%" height={96} />
          <Skeleton shape="block" width="12%" height={64} />
          <Skeleton shape="block" width="12%" height={120} />
        </div>
      )}
      {empty && offline && (
        <div className="fhsch-hint" role="alert">
          {view === 'day' ? 'No signal. This day is not saved on this device yet.' : 'No signal. This week is not saved on this device yet.'}{' '}
          <span style={{ pointerEvents: 'auto' }}>
            <Button
              variant="quiet"
              size="mini"
              onClick={() => {
                keepFocusOnRetry(boardRef.current)
                onRetry?.()
              }}
            >
              Try again
            </Button>
          </span>
        </div>
      )}
      {empty && !offline && (failed ? (
        <div className="fhsch-hint">
          {/* The hint lets clicks fall through to the slots; the error takes them. */}
          <div className="fhsch-hint__error">
            <DataErrorState
              compact
              title={view === 'day' ? "Couldn't load this day" : "Couldn't load this week"}
              onRetry={() => {
                keepFocusOnRetry(boardRef.current)
                onRetry?.()
              }}
            />
          </div>
        </div>
      ) : (
        <p className="fhsch-hint">
          {view === 'day' ? 'Nothing scheduled this day.' : 'Nothing scheduled this week.'}{onAddAt ? ' Drag a job in from the tray, or choose New visit.' : ''}
        </p>
      ))}
    </div>
  )
}
