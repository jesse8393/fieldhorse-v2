import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  FilePenLine,
  ClipboardCheck,
  ReceiptText,
  PhoneCall,
  CalendarDays,
  ChevronRight,
  Cloud,
  CloudLightning,
  CloudRain,
  CloudSnow,
  LocateFixed,
  MapPin,
  Moon,
  Sun
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button, Chip, Icon, PhotoCard, Row, Skeleton } from '../../components/fh/index.ts'
import type { HomeDashboardBundle, HomeNextAction, HomeTodayOnSite, PendingTimesheets } from '../../lib/homeDashboard.ts'
import { detailRoute } from '../../lib/stages.ts'
import { recordRoute } from '../../lib/records.ts'
import { canAllocateCrew } from '../../lib/scheduleAllocation.ts'
import { toYmd } from '../../lib/dates.ts'
import { moneyCents } from '../../lib/format.ts'
import { canSeeFinancials, isOwnerOrAdmin } from '../../lib/permissions.ts'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import {
  answerButtonPath,
  answerCopy,
  navigateHref,
  saleVisitDetail,
  scheduleWeekPath,
  stopTime,
  tomorrowLine,
  visitRoute,
  waitingCopy
} from '../../lib/todayView.ts'
import type { GetStartedStep, TodayNextStop, TodayView, TodayWeather } from '../../lib/todayView.ts'
import './today.css'

// The pieces of Today that the phone (TodayPhone.tsx) and the desktop
// (components/desktop/SnowHomeBuild.tsx) draw the same way: the stage's
// hero and weather line, the next stop card, the answer rows and the day's
// visit rows. Each one reads only what buildTodayView (lib/todayView.ts)
// gives it; the two screens decide where they sit.

/** What Home hands the phone and the desktop Today alike. */
export type TodayScreenProps = {
  bundle: HomeDashboardBundle | undefined
  loading: boolean
  /** Why the dashboard could not refresh, or empty. */
  error: string
  onRetry: () => void
  now: Date
  lat?: number | null
  lon?: number | null
  services?: string[] | null
  /** getWeather's Open Meteo response, or null while it loads. */
  forecast: unknown
  forecastError: string
  hasLocation: boolean
  onPinLocation: () => void
  /** The job page link for a next action, at the right tab and intent. */
  actionPath: (action: HomeNextAction) => string
  /** Shifts waiting for approval, for those who approve them; null when not read. */
  timesheets?: PendingTimesheets | null
  /** People on the team, for Invite your crew; null when not known yet. */
  teamSize?: number | null
}

/* ---------------- Small pieces ---------------- */

export function skyIcon(code: number | null | undefined): LucideIcon {
  if (code == null) return Cloud
  if (code <= 1) return Sun
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return CloudRain
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return CloudSnow
  if (code >= 95) return CloudLightning
  return Cloud
}

export function longDate(now: Date) {
  return now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

export function eveningDate(now: Date) {
  const time = stopTime(now.toISOString())
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' })
  return time ? `${weekday}, ${time.time} ${time.suffix}` : weekday
}

export function SectionHead({ id, title, end, link = false }: { id: string; title: string; end?: ReactNode; link?: boolean }) {
  return (
    <div className="fht-head">
      <h2 id={id} className="fht-head__title">{title}</h2>
      {end != null && <div className={`fht-head__end${link ? ' fht-head__end--link' : ''}`}>{end}</div>}
    </div>
  )
}

export function WeekLink({ tomorrowFrom }: { tomorrowFrom?: Date }) {
  return <Button variant="quiet" size="mini" to={scheduleWeekPath(tomorrowFrom)}>Week</Button>
}

export function useCanPlanVisits() {
  const membership = useMembership()
  return !membership.loading && canAllocateCrew(membership.role)
}

function stageChip(stage: string | null) {
  if (stage === 'lead') return <Chip label="Lead" />
  if (stage === 'quote') return <Chip label="Quote" />
  return null
}

/** Directions for an address: Apple Maps on iPhone and iPad, Google Maps elsewhere. */
export function deviceMaps() {
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const touchPoints = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0
  return (address: string) => navigateHref(address, userAgent, touchPoints)
}

/* ---------------- Stage ---------------- */

/** The hero sentence, or its loading shape, or plain "Today" when nothing could load. */
export function StageHero({ view, loading }: { view: TodayView | null; loading: boolean }) {
  if (view && !view.evening && !view.day.length && view.planWeek) {
    return <h1 id="fht-title" className="fht-hero">Today<span className="fhc-vh">. No visits scheduled.</span></h1>
  }
  // On a one stop day the card already states the start and current status.
  if (view?.nextStop && view.day.length === 1 && !view.evening) {
    // Include the same summary as a busy day for screen reader heading navigation.
    return <h1 id="fht-title" className="fht-hero">Today<span className="fhc-vh">. {view.title.join(' ')}</span></h1>
  }
  if (view) {
    return (
      <h1 id="fht-title" className="fht-hero">
        <span className="fht-hero__line">{view.title[0]}</span>{' '}
        <span className="fht-hero__line">{view.title[1]}</span>
      </h1>
    )
  }
  if (loading) {
    return (
      <>
        <h1 id="fht-title" className="fhc-vh">Today</h1>
        <div className="fht-hero fht-hero--loading" aria-hidden="true">
          <Skeleton width="56%" height={32} />
          <Skeleton width="80%" height={32} />
        </div>
      </>
    )
  }
  return <h1 id="fht-title" className="fht-hero">Today</h1>
}

type StageLineProps = {
  view: TodayView | null
  loading: boolean
  hasLocation: boolean
  /** getWeather's Open Meteo response, or null while it loads. */
  forecast: unknown
  forecastError: string
  weather: TodayWeather | null
  onPinLocation: () => void
}

/**
 * The line under the hero: tomorrow once the day's visits are over (in the
 * evening, and before it once the last visit has ended, flows-ops-7), the
 * forecast prompt with no location, the weather and work window, or the
 * forecast on its way.
 */
export function StageLine({ view, loading, hasLocation, forecast, forecastError, weather, onPinLocation }: StageLineProps) {
  if (view?.evening || view?.wrapUp) {
    return (
      <p className="fht-line">
        <Icon icon={view.evening ? Moon : CalendarDays} size={22} />
        <span>{tomorrowLine(view.tomorrow, hasLocation ? forecast : null)}</span>
      </p>
    )
  }
  if (!hasLocation) {
    return (
      <div className="fht-line fht-line--pin">
        <Button variant="secondary" size="mini" icon={LocateFixed} onClick={onPinLocation}>
          Use my location for the forecast
        </Button>
        {forecastError && <span className="fht-line__note" role="status">{forecastError}</span>}
      </div>
    )
  }
  if (view?.weatherLine) {
    return (
      <p className="fht-line">
        <Icon icon={skyIcon(weather?.code)} size={22} />
        <span>{view.weatherLine}</span>
      </p>
    )
  }
  if (forecastError) {
    return <p className="fht-line fht-line--quiet">Forecast unavailable right now.</p>
  }
  if (forecast == null && (view || loading)) {
    // The forecast is still on its way.
    return (
      <p className="fht-line" aria-hidden="true">
        <Skeleton width="78%" height={14} />
      </p>
    )
  }
  return null
}

/* ---------------- Next stop ---------------- */

/** "7:30\u00a0am": a no break space keeps the time whole in a narrow column. */
function wholeTime(iso: string | null | undefined): string | null {
  const time = stopTime(iso)
  return time ? `${time.time}\u00a0${time.suffix}` : null
}

/**
 * The card's eyebrow: "Next visit, 12:30 pm" before the visit starts, and
 * "Now, 12:30 pm to 4:00 pm" while it is under way, under a headline that
 * says "On site since 12:30 pm." (nav-copy-r4).
 */
export function nextStopEyebrow(next: Pick<TodayNextStop, 'startAt' | 'endAt' | 'now'>): string {
  const start = wholeTime(next.startAt)
  if (next.now) {
    const end = wholeTime(next.endAt)
    return start ? `Now, ${start}${end ? ` to ${end}` : ''}` : 'Now'
  }
  return start ? `Next visit, ${start}` : 'Next visit'
}

export function NextStopCard({ next, maps, ratio }: { next: TodayNextStop; maps: (address: string) => string; ratio?: string }) {
  const shared = {
    emptyTone: 'onyx' as const,
    eyebrow: nextStopEyebrow(next),
    title: next.path ? <Link className="fht-next__link" to={next.path}>{next.title}</Link> : next.title,
    titleAs: 'p' as const,
    eager: true,
    ...(ratio ? { ratio } : {}),
    detail: [next.jobTitle, next.address].filter(Boolean).join(' · ') || undefined,
    action: next.path || next.address ? <div className="fh-next-actions">
      {next.path && <Button variant="primary" to={next.path} trailingIcon={ArrowRight}>{`Open ${next.kind}`}</Button>}
      {next.address && <Button variant="secondary" href={maps(next.address)} target="_blank" rel="noopener noreferrer">Navigate</Button>}
    </div> : null
  }
  return (
    <section className="fht-card fht-next" aria-label={next.now ? 'Visit now' : 'Next visit'}>
      {next.photoUrl
        ? <PhotoCard {...shared} src={next.photoUrl} alt={`Latest photo from ${next.title}`} />
        : <PhotoCard {...shared} />}
    </section>
  )
}

/* ---------------- Needs an answer ---------------- */

// A compact summary of issued bills, kept out of field roles. Older cached
// dashboards can lack the overdue subtotal, so omit it until refreshed.
export function TodayReceivables({ bundle }: { bundle: HomeDashboardBundle }) {
  const { role, loading } = useMembership()
  const invoices = bundle.stageRail?.find(stage => stage.key === 'invoice')
  if (loading || !canSeeFinancials(role) || !invoices?.count) return null
  const late = bundle.overdueBalance
  return (
    <section className="fht-section fht-receivables" aria-labelledby="fht-money">
      <SectionHead id="fht-money" title="Money" end={
        <Link className="fht-money-link" to="/invoices">View money <Icon icon={ArrowUpRight} size={18} /></Link>
      } />
      <Link className="fht-money-open" to="/invoices?panel=open">
        <span>Open invoices</span>
        <strong>{moneyCents(invoices.total)}</strong>
      </Link>
      {late != null && late > 0 && invoices.total > 0 && (
        <div className="fht-money-meter" aria-hidden="true">
          <span style={{ width: `${Math.min(100, 100 * late / invoices.total)}%` }} />
        </div>
      )}
      <dl className="fht-money-facts">
        {late != null && <div><dt>Overdue</dt><dd>{moneyCents(late)}</dd></div>}
        <div><dt>Received this week</dt><dd>{moneyCents(bundle.invoicingWeek)}</dd></div>
      </dl>
    </section>
  )
}

function actionIcon(kind: HomeNextAction['kind']) {
  switch (kind) {
    case 'invoice':
    case 'inv-overdue': return ReceiptText
    case 'reschedule': return CalendarClock
    case 'timesheets':
    case 'quote-approved': return ClipboardCheck
    case 'quote-changes':
    case 'co-unsigned': return FilePenLine
    default: return PhoneCall
  }
}

/** Keep each action separate from its linked record for keyboard and touch. */
export function AnswerList({ answers, now, actionPath }: { answers: HomeNextAction[]; now: Date; actionPath: (action: HomeNextAction) => string }) {
  return (
    <ul className="fht-list">
      {answers.map((action) => {
        const copy = answerCopy(action, now)
        const path = actionPath(action)
        return (
          <Row
            key={action.id}
            as="li"
            to={path}
            leading={<span className={`fht-decision fht-decision--${copy.dot}`}><Icon icon={actionIcon(action.kind)} size={18} /></span>}
            title={copy.title}
            subline={copy.subline}
            action={
              <Button size="mini" to={answerButtonPath(action) ?? path} aria-label={`${copy.actionLabel}, ${copy.title}`}>
                {copy.actionLabel}
              </Button>
            }
          />
        )
      })}
    </ul>
  )
}

/**
 * See all and Show fewer under the answers. While See all is open and more
 * wait than the dashboard keeps, a quiet line says how many it lists.
 */
export function AnswersMore({ view, showAll }: { view: TodayView; showAll: boolean }) {
  if (view.answersTotal <= 3) return null
  const listed = view.seeAll.length
  return (
    <div className="fht-more">
      <Button variant="quiet" size="mini" to={{ search: showAll ? '' : '?answers=all' }} replace>
        {showAll ? 'Show fewer' : 'See all'}
      </Button>
      {showAll && listed < view.answersTotal && (
        <p className="fht-more__note">{`Showing ${listed} of ${view.answersTotal}, most urgent first.`}</p>
      )}
    </div>
  )
}

/* ---------------- First steps ---------------- */

// Not now on Invite your crew, kept on this device: a contractor who works
// alone should not be asked again on every quiet day.
const CREW_LATER_KEY = 'fh:today:crew-step-later'

function readCrewLater(): boolean {
  try {
    return window.localStorage.getItem(CREW_LATER_KEY) === '1'
  } catch {
    return false
  }
}

function saveCrewLater() {
  try {
    window.localStorage.setItem(CREW_LATER_KEY, '1')
  } catch {
    // Private mode: the step leaves for this visit only.
  }
}

/**
 * A new company's first steps on an empty day (first-impression-21): add a
 * customer or import them, make a quote, add a job, invite the crew. Each
 * row leaves once its record exists, or the second person joins, and the
 * card leaves with the last. Invite your crew has Not now for someone who
 * works alone. For the owner and admins, who set the company up.
 */
export function GetStarted({ steps, total = 3 }: { steps: GetStartedStep[]; total?: number }) {
  const { role } = useMembership()
  const [crewLater, setCrewLater] = useState(readCrewLater)
  const skipped = crewLater && steps.some((step) => step.key === 'crew')
  const shown = skipped ? steps.filter((step) => step.key !== 'crew') : steps
  const all = skipped ? total - 1 : total
  if (shown.length === 0 || !isOwnerOrAdmin(role)) return null
  return (
    <section className="fht-section fht-section--start" aria-labelledby="fht-start">
      <SectionHead id="fht-start" title="Get started" end={<span className="fht-head__count">{`${all - shown.length} of ${all} done`}</span>} />
      <div className="fht-start-meter" aria-hidden="true">
        {Array.from({ length: all }, (_, i) => <span key={i} className={i < all - shown.length ? 'is-complete' : undefined} />)}
      </div>
      <ul className="fht-list">
        {shown.map((step) => (
          <Row
            key={step.key}
            as="li"
            to={step.path}
            title={step.title}
            subline={step.subline}
            next={step.action || step.key === 'crew' ? undefined : <Icon icon={ChevronRight} size={18} className="fht-start__chevron" />}
            action={step.key === 'crew'
              ? (
                  <Button size="mini" onClick={() => { saveCrewLater(); setCrewLater(true) }} aria-label="Not now, invite your crew later">
                    Not now
                  </Button>
                )
              : step.action && (
                  <Button size="mini" to={step.action.path} aria-label={step.action.ariaLabel}>{step.action.label}</Button>
                )}
          />
        ))}
      </ul>
    </section>
  )
}

/* ---------------- Waiting on customers ---------------- */

/**
 * The quotes out with a customer and not answered yet, on a day with no
 * visits (first-impression-x1): "Deck rebuild, $18,500.00, Sent today,
 * waiting on Dana Whitfield". Each row opens its quote.
 */
export function WaitingOn({ view, now }: { view: TodayView; now: Date }) {
  if (view.waiting.length === 0) return null
  return (
    <section className="fht-section" aria-labelledby="fht-waiting">
      <SectionHead id="fht-waiting" title="Waiting on customers" end={<span className="fht-head__count">{view.waitingTotal}</span>} />
      <ul className="fht-list">
        {view.waiting.map((quote) => {
          const copy = waitingCopy(quote, now)
          return (
            <Row
              key={quote.id}
              as="li"
              to={recordRoute('quote', quote.id)}
              dot="info"
              title={copy.title}
              subline={copy.subline}
              money={quote.amount}
            />
          )
        })}
      </ul>
      {view.waitingTotal > view.waiting.length && (
        <div className="fht-more">
          <Button variant="quiet" size="mini" to="/quotes">All quotes</Button>
        </div>
      )}
    </section>
  )
}

/* ---------------- The day ---------------- */

/**
 * The job name, and what happens there, for a visit row. A visit booked on
 * a lead or a quote names the client, then the visit and what they want:
 * "Estimate, Driveway replacement".
 */
function visitText(item: HomeTodayOnSite): { name: string; detail: string | null } {
  const name = item.clientName || item.title
  if (!item.contactId && (item.leadId || item.quoteId)) return { name, detail: saleVisitDetail(item) }
  const detail = item.clientName && item.title !== item.clientName ? item.title : item.jobTitle
  return { name, detail: detail || null }
}

export type VisitVariant = 'day' | 'done' | 'tomorrow'

export function Visit({ item, variant, over, maps, featured }: { item: HomeTodayOnSite; variant: VisitVariant; over: boolean; featured?: boolean; maps: (address: string) => string }) {
  const time = stopTime(item.startAt)
  const { name, detail } = visitText(item)
  const visitOnly = featured && item.contactId && item.title
  const overnight = !!item.startAt && !!item.endAt && toYmd(item.startAt) !== toYmd(item.endAt)
  const chip = variant === 'done'
    ? (over ? <Chip tone="success" label="Done" /> : <Chip tone="info" label="Scheduled" />)
    : over ? <Chip tone="success" label="Done" /> : stageChip(item.stage)

  const body = (
    <>
      <span className="fht-visit__time">
        {time ? (
          <>
            <span className="fht-visit__clock">{time.time}</span>
            {/* A no break space keeps "7:00 am" on one line (craft-phone-x2). */}
            {variant !== 'done' && <>{'\u00a0'}<span className="fht-visit__ampm">{time.suffix}</span></>}
          </>
        ) : (
          <span className="fht-visit__ampm">Any time</span>
        )}
      </span>
      <span className="fht-visit__body">
        <span className="fht-visit__title">{visitOnly || name}</span>
        {visitOnly && item.endAt
          ? <span className="fht-visit__detail">{overnight && 'Overnight · '}Until {wholeTime(item.endAt)}</span>
          : !visitOnly && (detail || overnight) && <span className="fht-visit__detail">{[overnight && 'Overnight', detail].filter(Boolean).join(' · ')}</span>}
      </span>
      {chip && <span className="fht-visit__chip">{chip}</span>}
    </>
  )

  const address = variant === 'day' && !over && !visitOnly ? item.address : null
  const mayPlan = useCanPlanVisits()
  const to = item.contactId ? detailRoute({ id: item.contactId, stage: item.stage }) : visitRoute(item, mayPlan)
  return (
    <li className={`fht-visit fht-visit--${variant}`}>
      {to ? (
        <Link className="fht-visit__main is-interactive" to={to}>
          {body}
        </Link>
      ) : (
        <div className="fht-visit__main">{body}</div>
      )}
      {address && (
        <div className="fht-visit__where">
          <div className="fht-visit__wherein">
            <span className="fht-visit__pin"><Icon icon={MapPin} size={18} /></span>
            <span className="fht-visit__address">{address}</span>
            <Button
              variant="quiet"
              size="mini"
              href={maps(address)}
              target="_blank"
              rel="noopener noreferrer"
              trailingIcon={ChevronRight}
              aria-label={`Navigate to ${address}`}
            >
              Navigate
            </Button>
          </div>
        </div>
      )}
    </li>
  )
}
