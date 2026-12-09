import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ChevronLeft, MapPin, Wind, Droplets, CloudSun, AlertTriangle, Check, X } from 'lucide-react'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { getWeather, weatherLabel, reverseGeocode, WEATHER_FRESH_MS } from '../lib/weather.ts'
import { assessWorkWindow, assessTrade, assessedHourlyStrip } from '../lib/forecastAssessment.ts'
import ForecastBasis from '../components/ForecastBasis.tsx'
import { hapticTap, hapticMedium } from '../lib/haptics.ts'
import { useGoBack } from '../lib/useGoBack.ts'
import { isNativeShell } from '../lib/nativeShell.ts'
import { useFhMotion } from '../lib/motion.ts'
import { useIsDesktop } from '../lib/useMediaQuery.ts'
import { Eyebrow } from '../components/v3'
import LoadingValue from '../components/LoadingValue.tsx'
import { Button, EmptyState } from '../components/fh'
const SnowForecast = lazy(() => import('../components/desktop/SnowForecastBuild.tsx'))

// Status token → brand palette mapping used across the whole screen.
// All three statuses get a solid hex fallback so the strip doesn't render
// transparent if a CSS var fails to resolve.
// `fg` paints dots and bars (it must stay hex for the glow alpha suffix);
// `ink` is the text safe shade for labels in both themes.
const TONE: Record<string, any> = {
  go:   { fg: '#454545', ink: 'var(--v3-text)', bg: 'var(--surface-2)', border: 'var(--rule)', label: 'Within configured limits' },
  warn: { fg: '#C9963A', ink: 'var(--v3-primary-text)', bg: 'rgba(201,150,58,0.14)', border: 'rgba(201,150,58,0.35)', label: 'Tight window' },
  stop: { fg: '#C0392B', ink: 'var(--v3-danger-text)',  bg: 'rgba(192,57,43,0.15)',  border: 'rgba(192,57,43,0.35)',  label: 'Stand down' }
}

function statusTone(status: any) { return TONE[status] || NEUTRAL_TONE }

// Before a forecast arrives (loading, or the request failed) the screen must
// not wear the green "clear to work" tone.
const NEUTRAL_TONE = { fg: '#5C5C5C', ink: 'var(--v3-text-muted)', bg: 'var(--surface-2)', border: 'var(--rule)', label: '' }

const EMPTY_SERVICES: string[] = []

const FORECAST_ERROR = "Couldn't load the forecast. Check your connection and try again."

function fmtTemp(t: any) {
  return t == null ? '\u2003' : `${Math.round(t)}°`
}
function fmtHour(iso: any) {
  try {
    const d = new Date(iso)
    const h = d.getHours()
    const ampm = h >= 12 ? 'P' : 'A'
    const twelve = ((h + 11) % 12) + 1
    return `${twelve}${ampm}`
  } catch { return '\u2003' }
}
// Open-Meteo daily.time is `year month day` with no zone. `new Date("2026-04-26")`
// parses as UTC midnight, which lands on the *previous* day in any
// timezone west of UTC. Append T00:00 so it parses in the local zone.
function asLocalDate(iso: any) {
  if (!iso) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number)
    return new Date(y, m - 1, d)
  }
  return new Date(iso)
}
function fmtDay(iso: any) {
  try {
    const d = asLocalDate(iso)
    return d!.toLocaleDateString(undefined, { weekday: 'short' })
  } catch { return '\u2003' }
}
function fmtDate(iso: any) {
  try {
    const d = asLocalDate(iso)
    return d!.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  } catch { return '\u2003' }
}

export default function PourWindow() {
  const { profile, loading: profileLoading, upsertProfile, refresh } = useProfile()
  const { canEditSettings } = useMembership()
  const navigate = useNavigate()
  // Opened first (a link, a notification), there is nothing behind the
  // Forecast: Back opens Today in its place rather than leaving the app
  // (nav-copy-10).
  const goBack = useGoBack('/')
  const [weather, setWeather] = useState<any>(null)
  const [receivedAt, setReceivedAt] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  // True when the forecast request itself failed (not a location error), so
  // the screen can offer a retry and stop showing a work status.
  const [forecastFailed, setForecastFailed] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  const [cityName, setCityName] = useState('')

  const hasCoords = profile?.location_lat != null && profile?.location_lon != null
  // The forecast is only ever for the pinned spot. With none there is
  // nothing to forecast: the screen asks for the location and never shows
  // another town's weather as if it were theirs.
  const noLocation = !profileLoading && !hasCoords
  const services = profile?.services || EMPTY_SERVICES

  useEffect(() => {
    let cancelled = false
    const lat = profile?.location_lat
    const lon = profile?.location_lon
    setErr(''); setForecastFailed(false); setWeather(null); setReceivedAt(null)
    if (lat == null || lon == null) { setLoading(false); return }
    setLoading(true)
    getWeather(lat, lon)
      .then((d) => { if (!cancelled) { setWeather(d); setReceivedAt(Date.now()) } })
      .catch(() => {
        if (cancelled) return
        setErr(FORECAST_ERROR)
        setForecastFailed(true)
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [profile?.location_lat, profile?.location_lon, reloadTick])

  function retryForecast() { setReloadTick((n) => n + 1) }
  useEffect(() => {
    const timer = window.setInterval(() => setReloadTick((n) => n + 1), WEATHER_FRESH_MS)
    return () => window.clearInterval(timer)
  }, [])
useEffect(() => {
    let cancelled = false
    const lat = profile?.location_lat
    const lon = profile?.location_lon
    setCityName('')
    if (lat == null || lon == null) return
    reverseGeocode(lat, lon).then((name) => {
      if (!cancelled && name) setCityName(name)
    })
    return () => { cancelled = true }
  }, [profile?.location_lat, profile?.location_lon])


  function pinLocation() {
    if (!('geolocation' in navigator)) return setErr("This device can't share its location.")
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await upsertProfile({ location_lat: pos.coords.latitude, location_lon: pos.coords.longitude })
        refresh()
      },
      () => setErr(isNativeShell() ? "Location access is off. Allow location for Fieldhorse in your phone's Settings to pin your spot." : 'Location access is off. Allow it for this site to pin your spot.'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60 * 60 * 1000 }
    )
  }

  const currentWindow = useMemo(
    () => assessWorkWindow(weather?.current, services),
    [weather, services]
  )
  // Anchor "Next 24 hours" on the forecast's own clock (current.time is
  // local to the forecast spot) so it starts at the hour in progress.
  const strip = useMemo(
    () => assessedHourlyStrip(weather?.hourly, services, weather?.current?.time),
    [weather, services]
  )
  const daily = useMemo(() => {
    const d = weather?.daily
    if (!d?.time) return []
    return d.time.map((t: any, i: any) => ({
      time: t,
      tMax: d.temperature_2m_max?.[i],
      tMin: d.temperature_2m_min?.[i],
      rainPct: d.precipitation_probability_max?.[i],
      rainSum: d.precipitation_sum?.[i],
      windMax: d.wind_speed_10m_max?.[i]
    }))
  }, [weather])

  // Per-trade breakdown against *current* snapshot, what can and can't go today.
  // Dedupe services first because the profile.services array can hold duplicates
  // from older onboarding flows (saw concrete/roofing/paint/framing each twice).
  const tradeRows = useMemo(() => {
    const snap = weather?.current
    if (!snap) return []
    const seen = new Set()
    const list = (services.length ? services : ['gc']).filter((t) => {
      const k = String(t || '').toLowerCase().trim()
      if (!k || seen.has(k)) return false
      seen.add(k)
      return true
    })
    return list.map((t) => ({ trade: t, ...assessTrade(t, snap) }))
  }, [weather, services])

  const tone = weather ? statusTone(currentWindow?.status || 'go') : NEUTRAL_TONE
  const statusLabel = weather
    ? (currentWindow.label || tone.label)
    : loading ? 'Loading forecast' : forecastFailed ? 'Forecast unavailable' : 'Awaiting forecast'
  const currentCode = weather?.current?.weather_code
  const currentTemp = weather?.current?.temperature_2m
  const currentWind = weather?.current?.wind_speed_10m
  const currentHumidity = weather?.current?.relative_humidity_2m
  // Null until a forecast arrives, so the tile stays blank instead of
  // claiming 0.00 in/h of rain.
  const currentRain = weather?.current ? (weather.current.precipitation ?? null) : null

  const { stagger, item } = useFhMotion()
  const isDesktop = useIsDesktop()

  // The location is on each person's own profile, so anyone can pin it
  // here. Settings holds the same control for those who can open it.
  const askForLocation = noLocation ? (
    <EmptyState
      icon={MapPin}
      title="Pin your location to see the forecast."
      // A refused pin has to say why here: the strip that shows errors
      // once a location is set is not on screen yet.
      sub={err ? <span role="alert" style={{ color: 'var(--v3-danger-text)' }}>{err}</span> : undefined}
      action={
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Button variant="primary" size="md" onClick={() => { hapticMedium(); pinLocation() }}>Pin location</Button>
          {canEditSettings && <Button variant="secondary" size="md" to="/settings#location">Set location</Button>}
        </div>
      }
    />
  ) : null

  if (isDesktop) {
    return (
      <Suspense fallback={null}>
        <SnowForecast
          loading={loading}
          err={err}
          hasCoords={hasCoords}
          cityName={cityName}
          weather={weather}
          receivedAt={receivedAt}
          currentWindow={currentWindow}
          daily={daily}
          tradeRows={tradeRows}
          onPinLocation={pinLocation}
          onRetry={forecastFailed ? retryForecast : undefined}
          onGoToSchedule={() => navigate('/schedule')}
          empty={askForLocation}
        />
      </Suspense>
    )
  }

  return (
    <motion.div className="fh-screen fh-forecast-phone" variants={stagger} initial="hidden" animate="show" style={{ paddingBottom: 48, position: 'relative' }}>
      {/* HEADER */}
      <motion.div variants={item} style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '12px 24px 12px' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <button
            type="button"
            onClick={goBack}
            aria-label="Back"
            style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, gap: 4, padding: '8px 12px 8px 8px', marginLeft: -8, marginBottom: 4, borderRadius: 10, background: 'transparent', border: 'none', color: 'var(--ink-muted)', fontFamily: 'var(--font-body)', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
          >
            <ChevronLeft size={14} />
            Back
          </button>
          <h1 style={{ margin: '0', fontSize: 30, lineHeight: 1.1, letterSpacing: '-.03em', fontWeight: 650, color: 'var(--ink-strong)' }}>
            Forecast
          </h1>
        </div>
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          onClick={() => { hapticMedium(); pinLocation() }}
          aria-label={hasCoords ? 'Update weather location' : 'Pin location for weather'}
          style={{
            flexShrink: 0,
            width: 44,
            height: 44,
            borderRadius: 10,
            border: hasCoords ? '1px solid rgba(201,150,58,0.3)' : '1px solid var(--rule)',
            background: hasCoords ? 'rgba(201,150,58,0.1)' : 'var(--surface-2)',
            color: hasCoords ? 'var(--v3-primary-text)' : 'var(--ink-strong)',
            display: 'grid',
            placeItems: 'center',
            cursor: 'pointer'
          }}
        >
          <MapPin size={20} />
        </motion.button>
      </motion.div>

      {askForLocation && <motion.div variants={item} style={{ padding: '0 24px' }}>{askForLocation}</motion.div>}

      {!askForLocation && <>
      {/* LOCATION / ERROR STRIP */}
      <motion.div variants={item} style={{ padding: '0 24px 12px' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--ink-muted)', fontFamily: 'var(--font-body)', fontSize: 14 }}>
          <MapPin size={11} color="var(--field-gold-bright)" />
          {hasCoords
            ? (cityName || `${(profile.location_lat as any).toFixed(2)}, ${(profile.location_lon as any).toFixed(2)}`)
            : ''}
        </div>
        {err && (
          <div role="alert" style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 12, color: 'var(--v3-danger-text)', fontFamily: 'var(--font-body)' }}>
            <span>{err}</span>
            {forecastFailed && (
              <button
                type="button"
                onClick={() => { hapticTap(); retryForecast() }}
                disabled={loading}
                style={{ minHeight: 44, padding: '0 16px', borderRadius: 10, border: '1px solid var(--rule-bold)', background: 'var(--surface-2)', color: 'var(--ink-strong)', fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700, cursor: loading ? 'wait' : 'pointer' }}
              >
                {loading ? 'Trying again' : 'Try again'}
              </button>
            )}
          </div>
        )}
      </motion.div>

      {/* Current readings lead; source and assessment details follow them. */}
      <motion.section variants={item} aria-label="Current conditions" className="fh-forecast-current">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', position: 'relative', gap: 12 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <Eyebrow as="div" style={{ color: 'var(--ink-muted)' }}>
              {currentCode == null ? 'Today' : `Today · ${weatherLabel(currentCode)}`}
            </Eyebrow>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 10 }}>
              {loading ? (
                <LoadingValue label="Loading the temperature" width={88} height={52} />
              ) : currentTemp == null ? (
                <span style={{ fontFamily: 'var(--font-body)', fontSize: 15, color: 'var(--ink-muted)' }}>No reading</span>
              ) : (
                <>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 52, letterSpacing: '-.04em', lineHeight: 1, color: 'var(--ink-strong)' }}>
                    {Math.round(currentTemp)}
                  </span>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 24, color: 'var(--ink-muted)', marginTop: 6 }}>°F</span>
                </>
              )}
            </div>
          </div>
          <div
            aria-hidden="true"
            style={{ flexShrink: 0, width: 56, height: 56, display: 'grid', placeItems: 'center', color: 'var(--ink-muted)' }}
          >
            <CloudSun size={36} />
          </div>
        </div>

        {/* Status banner */}
        <div
          style={{
            marginTop: 16,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '12px 0',
            position: 'relative'
          }}
        >
          <span
            aria-hidden="true"
            style={{ width: 8, height: 8, flexShrink: 0, borderRadius: '50%', background: tone.fg }}
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <Eyebrow as="div" style={{ color: tone.ink }}>
              {statusLabel}
            </Eyebrow>
            {currentWindow.reasons?.length > 0 && (
              <div style={{ marginTop: 2, fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--ink-muted)' }}>
                {currentWindow.reasons.slice(0, 3).join(' · ')}
              </div>
            )}
          </div>
        </div>

        {/* Metric trio. With no forecast at all the status line above already
            says so, so the trio stays out of the way. */}
        {(weather || loading) && (
          <div className="fh-forecast-readings">
            <Metric label="Wind" loading={loading} value={currentWind != null ? `${Math.round(currentWind)}` : null} unit="mph" />
            <Metric label="Rain now" loading={loading} value={currentRain == null ? null : currentRain.toFixed(2)} unit='in/h' />
            <Metric label="Humidity" loading={loading} value={currentHumidity != null ? `${Math.round(currentHumidity)}` : null} unit="%" />
          </div>
        )}
      </motion.section>
      <div style={{ margin: '0 24px' }}><ForecastBasis weather={weather} receivedAt={receivedAt} trades={tradeRows.map((r) => r.trade)} /></div>

      {/* 24-HOUR STRIP */}
      {strip.length > 0 && (
        <motion.section variants={item} style={{ padding: '0 0 16px' }}>
          <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 24px 12px' }}>
            <Eyebrow style={{ color: 'var(--ink-muted)' }}>
              Next 24 hours
            </Eyebrow>
            <span style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--ink-faint)' }}>· swipe</span>
          </header>
          <div
            style={{
              display: 'flex',
              gap: 8,
              padding: '4px 24px 4px',
              overflowX: 'auto',
              scrollbarWidth: 'none',
              WebkitOverflowScrolling: 'touch'
            }}
          >
            {strip.map((h, i) => {
              const t = statusTone(h.status)
              const hr = new Date(h.time).getHours()
              const isMarker = hr === 0 || hr === 6 || hr === 12 || hr === 18
              const markerLabel = hr === 0 ? '12A' : hr === 6 ? '6A' : hr === 12 ? '12P' : '6P'
              return (
                <div
                  key={i}
                  style={{
                    flexShrink: 0,
                    width: 48,
                    padding: '12px 4px 12px',
                    borderRadius: 10,
                    background: 'var(--surface-2)',
                    border: '1px solid var(--rule)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 8,
                    position: 'relative'
                  }}
                >
                  {isMarker && (
                    <span
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        width: '2px',
                        height: '2px',
                        background: 'rgba(201,150,58,0.2)'
                      }}
                    />
                  )}
                  {/* Single time label per cell. The previous render had
                      both fmtHour and a markerLabel that printed "12A" /
                      "6A" / "12P" / "6P" twice, stacked vertically.
                      Marker hours now just get a slightly bolder color. */}
                  <span style={{ fontSize: 12, fontWeight: isMarker ? 800 : 700, color: isMarker ? 'var(--v3-primary-text)' : 'var(--ink-muted)', fontFamily: 'var(--font-body)', letterSpacing: 0 }}>
                    {fmtHour(h.time)}
                  </span>
                  <span
                    aria-hidden="true"
                    style={{ width: 8, height: 8, borderRadius: 10, background: t.fg }}
                  />
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 14, color: 'var(--ink-strong)', letterSpacing: 0 }}>
                    {fmtTemp(h.temp)}
                  </span>
                  <span style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--ink-faint)' }}>
                    {Math.round(h.rain || 0)}%
                  </span>
                </div>
              )
            })}
          </div>
        </motion.section>
      )}

      {/* 3-DAY CARDS */}
      {daily.length > 0 && (
        <motion.section variants={item} className="v3-section" style={{ margin: '0 var(--v3-gutter) 14px' }}>
          <header style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <Eyebrow style={{ color: 'var(--ink-muted)' }}>
              Forecast
            </Eyebrow>
          </header>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {daily.map((d: any, i: any) => {
              // Aggregate status for a given day: worst of midday-ish hours
              const dayStatus = dayAggregateStatus(weather, services, d.time)
              const t = statusTone(dayStatus)
              return (
                <div
                  key={d.time}
                  style={{
                    position: 'relative',
                    overflow: 'hidden',
                    padding: '12px 16px 12px 24px',
                    borderRadius: 10,
                    background: 'transparent',
                    border: 'none',
                    borderBottom: '1px solid var(--rule)'
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{ position: 'absolute', left: 0, top: 10, bottom: 10, width: 3, borderRadius: '0 3px 3px 0', background: t.fg }}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, letterSpacing: 0, color: i === 0 ? 'var(--v3-primary-text)' : 'var(--ink-strong)' }}>
                          {i === 0 ? 'Today' : fmtDay(d.time)}
                        </span>
                        <span style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--ink-muted)' }}>
                          {fmtDate(d.time)}
                        </span>
                      </div>
                      <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 12, fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--ink-muted)', flexWrap: 'wrap' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Droplets size={11} />
                          {d.rainPct == null ? 'Unknown' : `${Math.round(d.rainPct)}%`}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Wind size={11} />
                          {d.windMax == null ? 'Unknown' : `${Math.round(d.windMax)} mph`}
                        </span>
                        <Eyebrow style={{ gap: 4, padding: '4px 8px', borderRadius: 10, background: t.bg, border: `1px solid ${t.border}`, color: t.ink }}>
                          {dayStatus === 'go' ? 'Within limits' : dayStatus === 'warn' ? 'Caution' : dayStatus === 'stop' ? 'Review' : 'Unknown'}
                        </Eyebrow>
                      </div>
                    </div>
                    <div style={{ flexShrink: 0, textAlign: 'right' }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, letterSpacing: 0, color: 'var(--ink-strong)', lineHeight: 1 }}>
                        {fmtTemp(d.tMax)}
                      </div>
                      <div style={{ marginTop: 2, fontFamily: 'var(--font-display)', fontSize: 14, color: 'var(--ink-faint)', letterSpacing: 0 }}>
                        {fmtTemp(d.tMin)}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </motion.section>
      )}

      {/* PER-TRADE BREAKDOWN */}
      <motion.section variants={item} className="v3-section" style={{ margin: '0 var(--v3-gutter) 14px' }}>
        <header style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Eyebrow style={{ color: 'var(--ink-muted)' }}>
            Trades on your list · today
          </Eyebrow>
        </header>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {tradeRows.length === 0 && (
            <div style={{ padding: '12px 16px', borderRadius: 10, background: 'var(--surface-2)', border: '1px dashed var(--rule)', color: 'var(--ink-muted)', fontSize: 12, fontFamily: 'var(--font-body)' }}>
              Awaiting current conditions.
            </div>
          )}
          {tradeRows.map((r) => {
            const t = statusTone(r.status)
            const Glyph = r.status === 'go' ? Check : r.status === 'stop' ? X : AlertTriangle
            return (
              <div
                key={r.trade}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 12px',
                  borderRadius: 10,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--rule)'
                }}
              >
                <span
                  aria-hidden="true"
                  style={{ flexShrink: 0, width: 28, height: 28, borderRadius: 10, background: t.bg, border: `1px solid ${t.border}`, display: 'grid', placeItems: 'center', color: t.ink }}
                >
                  <Glyph size={14} strokeWidth={2.4} />
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, color: 'var(--ink-strong)', textTransform: 'capitalize' }}>
                    {r.trade}
                  </div>
                  {r.reasons?.length > 0 ? (
                    <div style={{ marginTop: 2, fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--ink-muted)' }}>
                      {r.trade.toLowerCase()}: {r.reasons[0].toLowerCase()}
                    </div>
                  ) : (
                    <div style={{ marginTop: 2, fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--ink-faint)' }}>
                      No configured limit triggered.
                    </div>
                  )}
                </div>
                <Eyebrow style={{ flexShrink: 0, padding: '4px 8px', borderRadius: 10, background: t.bg, border: `1px solid ${t.border}`, color: t.ink }}>
                  {r.status === 'go' ? 'Within limits' : r.status === 'warn' ? 'Caution' : r.status === 'stop' ? 'Review' : 'Unknown'}
                </Eyebrow>
              </div>
            )
          })}
        </div>
      </motion.section>
      </>}
    </motion.div>
  )
}

// Aggregate a whole day's status by sampling the daylight window (08:00–18:00)
// out of the hourly array and taking the worst per-trade read. Falls back to
// daily max values when no hourly slice matches.
function dayAggregateStatus(weather: any, services: any, dayIso: any) {
  const h = weather?.hourly
  if (!h?.time || !dayIso) return 'unknown'
  const dayPrefix = dayIso.slice(0, 10) // "year month day"
  let worst = 'go'
  let samples = 0
  let unknown = false
  for (let i = 0; i < h.time.length; i++) {
    if (!String(h.time[i]).startsWith(dayPrefix)) continue
    const hr = new Date(h.time[i]).getHours()
    if (hr < 7 || hr > 18) continue
    const snap = {
      temperature_2m: h.temperature_2m?.[i],
      precipitation: h.precipitation?.[i],
      wind_speed_10m: h.wind_speed_10m?.[i],
      relative_humidity_2m: h.relative_humidity_2m?.[i]
    }
    samples++
    const w = assessWorkWindow(snap, services)
    if (w.status === 'unknown') unknown = true
    if (w.status === 'stop') return 'stop'
    if (w.status === 'warn' && worst !== 'stop') worst = 'warn'
  }
  return !samples || unknown ? 'unknown' : worst
}

// A reading that is loading shows a placeholder, and one the forecast did
// not include says No reading, never a dash.
function Metric({ label, value, unit, loading = false }: { label: string; value: string | null; unit: string; loading?: boolean }) {
  return (
    <div
      style={{
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 8
      }}
    >
      <span style={{ fontSize: 13, color: 'var(--ink-muted)', overflowWrap: 'anywhere' }}>
        {label}
      </span>
      <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 4 }}>
        {loading ? <LoadingValue label={`Loading ${label.toLowerCase()}`} width={40} height={20} /> : (
          <span style={{ fontFamily: value == null ? 'var(--font-body)' : 'var(--font-display)', fontSize: value == null ? 13 : 20, letterSpacing: 0, lineHeight: 1, color: value == null ? 'var(--ink-muted)' : 'var(--ink-strong)' }}>
            {value ?? 'No reading'}
          </span>
        )}
        {unit && !loading && value != null && (
          <span style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--ink-faint)', letterSpacing: 0 }}>
            {unit}
          </span>
        )}
      </span>
    </div>
  )
}
