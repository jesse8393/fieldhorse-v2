import PlanAhead from '../../screens/today/PlanAhead.tsx'
import OpenDay from '../../screens/today/OpenDay.tsx'
import WorkspaceHelp from '../experience/WorkspaceHelp.tsx'
// SnowHomeBuild, desktop Today (spec 9.2 and the Phase 4 plan, Task 4.5).
// There is no desktop render; it is the phone Today laid out for a wide
// screen, from the same buildTodayView.
//
// The visit, day and week share a column. Decisions and receivables
// sit together, above the shortcuts. After sunset show tomorrow's work.

import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Button, OnyxStage, Skeleton, SkeletonRows } from '../fh/index.ts'
import DataErrorState from '../DataErrorState.tsx'
import TodayQuickActions from '../experience/TodayQuickActions.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useScheduleEvents } from '../../lib/queries.ts'
import { weekRangeLabel } from '../../lib/scheduleBoard.ts'
import { buildTodayView, todayWeather, weekBounds, weekStrip } from '../../lib/todayView.ts'
import type { HomeTodayOnSite } from '../../lib/homeDashboard.ts'
import {
  AnswerList,
  AnswersMore,
  GetStarted,
  NextStopCard,
  SectionHead,
  StageHero,
  StageLine,
  TodayReceivables,
  Visit,
  WaitingOn,
  WeekLink,
  deviceMaps,
  eveningDate,
  longDate,
  useCanPlanVisits
} from '../../screens/today/todayParts.tsx'
import type { TodayScreenProps } from '../../screens/today/todayParts.tsx'
import '../../screens/today/today.css'
import './today-desktop.css'

/* ---------------- The week strip ---------------- */

function WeekSection({ now }: { now: Date }) {
  const { user } = useAuth()
  const { start, end } = weekBounds(now)
  const week = useScheduleEvents(user?.id, start.toISOString(), end.toISOString())
  const days = useMemo(() => weekStrip(week.data ?? [], now), [week.data, now])
  const last = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6)

  return (
    <section className="fht-section fhtd-week" aria-labelledby="fhtd-week">
      <SectionHead
        id="fhtd-week"
        title="This week"
        end={<span className="fht-head__count">{weekRangeLabel(start, last)}</span>}
      />
      {week.data ? (
        <ol className="fhtd-week__strip">
          {days.map((day) => (
            <li key={day.key} className={`fhtd-day${day.today ? ' is-today' : ''}${day.count === 0 ? ' is-empty' : ''}`}>
              <Link
                className="fhtd-day__link"
                to={`/schedule?d=${day.key}`}
                aria-label={day.label}
                aria-current={day.today ? 'date' : undefined}
              >
                {/* In a narrow column (an iPad held upright) a day reads
                    Tue, 12, 3: the link's own name still says it all. */}
                <span className="fhtd-day__week">
                  {day.today && <span className="fhtd-day__dot" aria-hidden="true" />}
                  <span className="fhtd-day__wide">{day.today ? 'Today' : day.weekday}</span>
                  <span className="fhtd-day__narrow">{day.weekday}</span>
                </span>
                <span className="fhtd-day__num">{day.dayOfMonth}</span>
                <span className="fhtd-day__count">
                  <span className="fhtd-day__wide">{day.countText}</span>
                  <span className="fhtd-day__narrow">{day.count}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      ) : week.isError ? (
        <p className="fht-quiet">
          {"Couldn't load the week."} <Link className="fhtd-inline-link" to="/schedule">Open the schedule</Link>
        </p>
      ) : (
        <ol className="fhtd-week__strip" aria-busy="true" aria-label="Loading the week">
          {days.map((day) => (
            <li key={day.key} className="fhtd-day">
              <span className="fhtd-day__link" aria-hidden="true">
                <Skeleton width={28} height={12} />
                <Skeleton width={20} height={22} />
                <Skeleton width={36} height={12} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/* ---------------- Screen ---------------- */

export default function SnowHomeBuild({
  bundle,
  loading,
  error,
  onRetry,
  now,
  lat,
  lon,
  services,
  forecast,
  forecastError,
  hasLocation,
  onPinLocation,
  actionPath,
  timesheets,
  teamSize
}: TodayScreenProps) {
  const [params] = useSearchParams()
  const showAllAnswers = params.get('answers') === 'all'

  const weather = hasLocation ? todayWeather(forecast, services, now) : null
  const mayPlan = useCanPlanVisits()
  const view = bundle ? buildTodayView({ bundle, now, lat, lon, weather, timesheets, teamSize, mayPlan }) : null
  const evening = view?.evening ?? false
  const maps = deviceMaps()

  const next = view && !evening ? view.nextStop : null
  const hasCard = next != null || (!view && loading)

  /* ----- Stage ----- */
  const stage = (
    <OnyxStage tone="paper" className="fhtd-stage" aria-labelledby="fht-title">
      <div className="fht-stage__meta">
        <p className="fht-date">{evening ? eveningDate(now) : longDate(now)}</p>
        {/* No sync pill: the line under the header says Offline (ConnectionLine). */}
        <div className="fhtd-stage__tools">
          <Button variant="secondary" size="mini" icon={Plus} to="/leads/new">New lead</Button>
          <Button variant="secondary" size="mini" icon={Plus} to="/jobs/new">New job</Button>
        </div>
      </div>
      <StageHero view={view} loading={loading} />
      <StageLine
        view={view}
        loading={loading}
        hasLocation={hasLocation}
        forecast={forecast}
        forecastError={forecastError}
        weather={weather}
        onPinLocation={onPinLocation}
      />
    </OnyxStage>
  )

  /* ----- Right column ----- */
  let answersSection
  if (view) {
    const answers = showAllAnswers ? view.seeAll : view.answers
    answersSection = (
      <section className="fht-section fht-section--answers" aria-labelledby="fht-answers">
        <SectionHead id="fht-answers" title="Needs an answer" end={<span className="fht-head__count">{view.answersTotal}</span>} />
        {view.answersTotal > 0 ? (
          <AnswerList answers={answers} now={now} actionPath={actionPath} />
        ) : (
          <p className="fht-quiet">Nothing needs an answer right now.</p>
        )}
        <AnswersMore view={view} showAll={showAllAnswers} />
      </section>
    )
  } else if (loading) {
    answersSection = (
      <section className="fht-section" aria-hidden="true">
        <SkeletonRows rows={3} label="Loading what needs an answer" />
      </section>
    )
  }

  const side = (
    <div className="fhtd-side">
      {answersSection}
      {bundle && <TodayReceivables bundle={bundle} />}
      {view && <><TodayQuickActions showNewJob={false} /><WorkspaceHelp topic="today" /></>}
    </div>
  )

  /* ----- Loading and error with nothing cached ----- */
  if (!view) {
    return (
      <div className={`fhtd fh-build-page${hasCard ? ' has-card' : ''}`} data-build-screen="SnowHomeBuild" data-build-route="/">
        {stage}
        <div className="fhtd-grid">
          <div className="fhtd-main">
            {loading ? (
              <>
                <div className="fht-card" aria-hidden="true">
                  <div className="fht-card__tray">
                    <div className="fht-card__frame">
                      <Skeleton width="40%" height={12} />
                      <Skeleton width="64%" height={22} />
                    </div>
                  </div>
                </div>
                <SkeletonRows rows={3} label="Loading today" />
              </>
            ) : (
              <DataErrorState
                title="Couldn't load Today"
                message={error || 'Check your connection and try again.'}
                onRetry={onRetry}
              />
            )}
          </div>
          {side}
        </div>
      </div>
    )
  }

  /* ----- Left column sections ----- */
  const isOver = (item: HomeTodayOnSite) => view.done.includes(item)

  let daySections
  if (evening) {
    daySections = (
      <>
        {view.day.length > 0 && (
          <section className="fht-section" aria-labelledby="fht-done">
            <SectionHead
              id="fht-done"
              title="Today, done"
              end={<span className="fht-head__count">{`${view.done.length} of ${view.day.length}`}</span>}
            />
            <ul className="fht-list">
              {view.day.map((item) => <Visit key={item.id} item={item} variant="done" over={isOver(item)} maps={maps} />)}
            </ul>
          </section>
        )}
        <section className="fht-section" aria-labelledby="fht-tomorrow">
          <SectionHead id="fht-tomorrow" title="Tomorrow" end={<WeekLink tomorrowFrom={now} />} link />
          {view.tomorrow.length > 0 ? (
            <ul className="fht-list">
              {view.tomorrow.map((item) => <Visit key={item.id} item={item} variant="tomorrow" over={false} maps={maps} />)}
            </ul>
          ) : (
            <p className="fht-quiet">Nothing on the schedule tomorrow.</p>
          )}
        </section>
      </>
    )
  } else if (view.day.length > 0) {
    daySections = (
      <section className="fht-section" aria-labelledby="fht-day">
        <SectionHead id="fht-day" title="Your day" end={<WeekLink />} link />
        <ul className="fht-list">
          {view.day.map((item) => <Visit key={item.id} item={item} variant="day" featured={!!next && view.day.length === 1} over={isOver(item)} maps={maps} />)}
        </ul>
      </section>
    )
  }

  return (
    <div className={`fhtd fh-build-page${next ? ' has-card' : ''}`} data-build-screen="SnowHomeBuild" data-build-route="/">
      {error && (
        <DataErrorState compact className="fhtd-error" title="Couldn't refresh Today" message={error} onRetry={onRetry} />
      )}
      {stage}
      <div className="fhtd-grid">
        <div className="fhtd-main">
          {next && <NextStopCard next={next} maps={maps} ratio="21 / 8" />}
          <OpenDay view={view} now={now} mayPlan={mayPlan} />
          {mayPlan && !error && (
            <PlanAhead view={view} quotes={bundle?.waitingQuotes} now={now} teamSize={teamSize}
              forecast={hasLocation && !forecastError ? forecast : null} services={services} />
          )}
          <GetStarted steps={view.getStarted} total={view.getStartedTotal} />
          <WaitingOn view={view} now={now} />
          {daySections}
          <WeekSection now={now} />
        </div>
        {side}
      </div>
    </div>
  )
}
