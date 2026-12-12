import { Suspense, useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { weatherQuery } from '../lib/weather.ts'
import { answerRemindPath, answerRepairPath, answerTimesheetsPath, currentForecast } from '../lib/todayView.ts'
import { useMediaQuery } from '../lib/useMediaQuery.ts'
import { useHomeDashboard, useHomeDashboardRealtime, usePendingTimesheets } from '../lib/homeDashboard.ts'
import type { HomeNextAction } from '../lib/homeDashboard.ts'
import { lazyWithRetry } from '../lib/lazyWithRetry.ts'
import { recordRoute } from '../lib/records.ts'
import TodayPhone from './today/TodayPhone.tsx'
import { plainError } from '../lib/serviceErrors.ts'
// Lazy, desktop-only variant. Home itself is an eager route (loaded
// with the main bundle) so any static import here ships SnowHome to
// mobile users too even though they never render it. Lazy keeps the
// main bundle lean; desktop sees a near-instant suspense flash since
// the chunk fetches in parallel with first paint.
const SnowHome = lazyWithRetry(() => import('../components/desktop/SnowHomeBuild.tsx'))

/* ----------------- screen ----------------- */

export default function Home() {
  const { user } = useAuth()
  const { profile, loading: profileLoading, upsertProfile, refresh } = useProfile()

  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(id)
  }, [])

  // Weather, through the query cache: one request per location, fresh for
  // 30 minutes and read again on focus. The query waits for the profile
  // so it asks for the company's own spot, and with no pinned spot it asks
  // for nothing: the stage offers the location instead, never another
  // town's forecast (Phase 8, Task 15). A snapshot restored from last
  // night's cache is hours old, so currentForecast hides it until the
  // refetch lands; the pin errors are the screen's own.
  const hasCoords = profile?.location_lat != null && profile?.location_lon != null
  const weather = useQuery({
    ...weatherQuery(Number(profile?.location_lat ?? 0), Number(profile?.location_lon ?? 0)),
    enabled: !profileLoading && hasCoords
  })
  const forecast = currentForecast(weather.data, weather.dataUpdatedAt, now)
  const [pinError, setPinError] = useState('')
  const forecastError = pinError || (weather.error ? 'Forecast unavailable' : '')

  const membership = useMembership()
  const dashboard = useHomeDashboard(user?.id, membership.orgId)
  useHomeDashboardRealtime(user?.id, membership.orgId)
  // Shifts waiting for approval, for those who approve them (nav-copy-17).
  // The member row names the org and the role a round before the
  // membership settles, so this read starts with the dashboard (states-13).
  const pendingTimesheets = usePendingTimesheets(membership.orgId, !!membership.orgId && membership.canApproveTimesheets).data ?? null
  // People on the team, for Invite your crew; unknown until the count is read.
  const teamSize = !membership.loading && membership.memberCount > 0 ? membership.memberCount : null
  const dashboardData = dashboard.data
  // The thrown message names the query for the logs; the card says what
  // to do in plain words (raw-errors-5).
  const dashboardError = dashboard.error ? plainError(dashboard.error, 'Check your connection and tap Retry.') : ''

  function pinLocation() {
    if (!('geolocation' in navigator)) return setPinError('Geolocation not supported')
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setPinError('')
        await upsertProfile({ location_lat: pos.coords.latitude, location_lon: pos.coords.longitude })
        refresh()
      },
      () => setPinError('Location denied'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60 * 60 * 1000 }
    )
  }

  // The tablet tier and up draw Today in two columns (craft-wide-4); the
  // dock or the top bar around it still switches at 900 px.
  const wide = useMediaQuery('(min-width: 744px)')

  // Role-based redirect: foreman + crew don't see the owner dashboard
  // (no $ amounts, no AR, no pipeline). Send them straight to /crew,
  // which surfaces their own schedule + own punches + own tasks.
  // We wait for membership to resolve so the redirect doesn't fire
  // mid-fetch and flap the URL.
  //
  // The answer moves only a person still on this screen. One who tapped on
  // while it was read (the Capture coin on a cold open) has left already,
  // and the screen they chose is on its way: replacing it with Crew would
  // undo their tap. Nothing of the owner's shows here meanwhile.
  const leftAlready = typeof window !== 'undefined' && window.location.pathname !== '/'
  if (!membership.loading && (membership.role === 'crew' || membership.role === 'foreman')) {
    return leftAlready ? null : <Navigate to="/crew" replace />
  }

  // Sub-only redirect: an authenticated user with NO org membership
  // is, in practice, somebody who accepted a partner invite (or
  // signed up without onboarding). Land them on /sub-portal, the
  // owner dashboard would 403 every query they made. Only on a clean
  // answer: a failed membership fetch (offline cold open) also leaves
  // no role, and the cached dashboard is what that owner needs.
  if (!membership.loading && !membership.error && !membership.role && !membership.orgId) {
    return leftAlready ? null : <Navigate to="/sub-portal" replace />
  }

  // 744 px and wider: Today as a two column page (Phase 4, Task 4.5),
  // from the same bundle and the same buildTodayView as the phone.
  if (wide) {
    return (
      <Suspense fallback={null}>
        <SnowHome
          bundle={dashboardData}
          loading={dashboard.isPending}
          error={dashboardError}
          onRetry={() => { dashboard.refetch() }}
          now={now}
          lat={profile?.location_lat}
          lon={profile?.location_lon}
          services={profile?.services}
          forecast={forecast}
          forecastError={forecastError}
          hasLocation={hasCoords}
          onPinLocation={pinLocation}
          actionPath={nextActionPath}
          timesheets={pendingTimesheets}
          teamSize={teamSize}
        />
      </Suspense>
    )
  }

  // Phone, below 744 px: Today on its onyx stage (spec 9.2). The pipeline
  // numbers live in Reports; their routes are a tap away in the dock and
  // the workspace menu.
  return (
    <TodayPhone
      bundle={dashboardData}
      loading={dashboard.isPending}
      error={dashboardError}
      onRetry={() => { dashboard.refetch() }}
      now={now}
      lat={profile?.location_lat}
      lon={profile?.location_lon}
      services={profile?.services}
      forecast={forecast}
      forecastError={forecastError}
      hasLocation={hasCoords}
      onPinLocation={pinLocation}
      actionPath={nextActionPath}
      timesheets={pendingTimesheets}
      teamSize={teamSize}
    />
  )
}

/* ----------------- next action links ----------------- */

function jobActionPath(contactId: any, tab?: any, intent?: any) {
  if (!contactId) return '/jobs'
  const params = new URLSearchParams()
  if (tab) params.set('tab', String(tab))
  if (intent) params.set('action', String(intent))
  const query = params.toString()
  return `/jobs/${contactId}${query ? `?${query}` : ''}`
}

// A lead or a quote opens its own screen (D53); a job row keeps the tab
// and the action it asks for.
function nextActionPath(action: HomeNextAction) {
  const timesheets = answerTimesheetsPath(action)
  if (timesheets) return timesheets
  const repair = answerRepairPath(action)
  if (repair) return repair
  const remind = answerRemindPath(action)
  if (remind) return remind
  if (action?.recordKind === 'lead' || action?.recordKind === 'quote') return recordRoute(action.recordKind, action.recordId)
  if (!action?.contactId) return '/jobs'
  return jobActionPath(action.contactId, action.tab, action.intent)
}
