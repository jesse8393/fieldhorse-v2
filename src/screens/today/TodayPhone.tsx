import PlanAhead from './PlanAhead.tsx'
import OpenDay from './OpenDay.tsx'
import WorkspaceHelp from '../../components/experience/WorkspaceHelp.tsx'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  OnyxStage,
  Skeleton,
  SkeletonRows
} from '../../components/fh/index.ts'
import DataErrorState from '../../components/DataErrorState.tsx'
import SampleDataRow from '../../components/experience/SampleDataRow.tsx'
import TodayQuickActions from '../../components/experience/TodayQuickActions.tsx'
import type { HomeTodayOnSite } from '../../lib/homeDashboard.ts'
import { buildTodayView, todayWeather } from '../../lib/todayView.ts'
import type { TodayScreenProps } from './todayParts.tsx'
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
} from './todayParts.tsx'
import './today.css'

// Today on a phone (spec 9.2, renders glamor/g-today.jpg and
// base/night.jpg). One onyx stage that runs under the header with the
// date, the hero sentence and the weather; the next stop on a photo card
// overlapping its edge; then hairline lists on plaster: what needs an
// answer and the day. After sunset at the company's location the same
// screen turns to the evening: today, done, and tomorrow.
//
// Everything shown comes from buildTodayView (lib/todayView.ts); this
// file only lays it out.

type TodayPhoneProps = TodayScreenProps

// v3-screen is the screen root hook the shell and its tests look for.
const ROOT = 'fht v3-screen v3-screen--today'

/* ---------------- Header over the stage ---------------- */

type HeaderMode = 'top' | 'stage' | 'page'

// The shared header is sticky with a plaster veil. While it sits over
// the stage it turns clear (at the top) or onyx (scrolled inside the
// stage) with linen icons; past the stage it is its usual self.
// today.css reads this through data-header on the screen root.
function useHeaderOverStage(stageRef: RefObject<HTMLElement | null>): HeaderMode {
  const [mode, setMode] = useState<HeaderMode>('top')
  useEffect(() => {
    let frame = 0
    const measure = () => {
      frame = 0
      const stage = stageRef.current
      const header = document.querySelector('.fhs-header')
      if (!stage || !header) return
      const next: HeaderMode = window.scrollY <= 2
        ? 'top'
        : stage.getBoundingClientRect().bottom > header.getBoundingClientRect().bottom ? 'stage' : 'page'
      setMode(next)
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [stageRef])
  return mode
}

/* ---------------- Screen ---------------- */

export default function TodayPhone({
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
}: TodayPhoneProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const headerMode = useHeaderOverStage(stageRef)
  const [params] = useSearchParams()
  const showAllAnswers = params.get('answers') === 'all'

  const weather = hasLocation ? todayWeather(forecast, services, now) : null
  const mayPlan = useCanPlanVisits()
  const view = bundle ? buildTodayView({ bundle, now, lat, lon, weather, timesheets, teamSize, mayPlan }) : null
  const evening = view?.evening ?? false

  const maps = deviceMaps()

  const stage = (
    <div ref={stageRef} className="fht-stagewrap">
      <OnyxStage tone="paper" className="fht-stage" aria-labelledby="fht-title">
        {/* No sync pill here: the line under the header says Offline, with
            what is saved on the phone, on every screen (ConnectionLine). */}
        <div className="fht-stage__meta">
          <p className="fht-date">{evening ? eveningDate(now) : longDate(now)}</p>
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
    </div>
  )

  /* ----- Loading and error with nothing cached ----- */
  if (!view) {
    return (
      <div className={`${ROOT}${loading ? ' has-card' : ''}`} data-header={headerMode}>
        {stage}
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
            <div className="fht-body">
              <SkeletonRows rows={3} label="Loading today" />
            </div>
          </>
        ) : (
          <div className="fht-body fht-body--flush">
            <DataErrorState
              title="Couldn't load Today"
              message={error || 'Check your connection and try again.'}
              onRetry={onRetry}
            />
          </div>
        )}
      </div>
    )
  }

  /* ----- Sections ----- */
  const isOver = (item: HomeTodayOnSite) => view.done.includes(item)
  const next = !evening ? view.nextStop : null
  const answers = showAllAnswers ? view.seeAll : view.answers

  const nextCard = next && <NextStopCard next={next} maps={maps} />

  const answersSection = view.answersTotal > 0 && (
    <section className="fht-section fht-section--answers" aria-labelledby="fht-answers">
      <SectionHead id="fht-answers" title="Needs an answer" end={<span className="fht-head__count">{view.answersTotal}</span>} />
      <AnswerList answers={answers} now={now} actionPath={actionPath} />
      <AnswersMore view={view} showAll={showAllAnswers} />
    </section>
  )

  let daySections: ReactNode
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
    <div className={`${ROOT}${next ? ' has-card' : ''}`} data-header={headerMode}>
      {stage}
      {nextCard}
      <OpenDay view={view} now={now} mayPlan={mayPlan} />
      <div className="fht-body">
        {error && (
          <DataErrorState compact title="Couldn't refresh Today" message={error} onRetry={onRetry} />
        )}
        <SampleDataRow />
        {answersSection}
        {mayPlan && !error && (
          <PlanAhead view={view} quotes={bundle?.waitingQuotes} now={now} teamSize={teamSize}
            forecast={hasLocation && !forecastError ? forecast : null} services={services} />
        )}
        <GetStarted steps={view.getStarted} total={view.getStartedTotal} />
        <WaitingOn view={view} now={now} />
        {daySections}
        {bundle && <TodayReceivables bundle={bundle} />}
        <TodayQuickActions showSample={false} />
        <WorkspaceHelp topic="today" />
      </div>
    </div>
  )
}
