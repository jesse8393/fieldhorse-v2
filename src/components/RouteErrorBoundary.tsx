import React from 'react'
import { isChunkLoadError, isScreenNotLoaded, isStaleNotLoaded, recoverFromChunkError } from '../lib/lazyWithRetry.ts'
import { reportClientError } from '../lib/reportClientError.ts'
import { warmFieldScreens } from '../lib/routePrefetch.ts'
import { deviceWord } from '../lib/connection.ts'
import NoSignal from './NoSignal.tsx'

/**
 * Screen-level error boundary. Wraps the routed <Outlet /> inside
 * AppShell so a crash in any single screen shows a v3-themed
 * fallback instead of unmounting the whole app (header + nav stay).
 *
 * Reset on navigation: parent passes the current location.key as
 * resetKey; when it changes, the boundary clears its error state so
 * the new route can render normally.
 *
 * A screen whose code could not be fetched is not a crash (see
 * lib/lazyWithRetry.ts). After a deploy the page reloads once for the new
 * build. With no signal the app stays up: the screen's place says it is
 * not on the phone yet, with Try again and Back, and it opens by itself
 * when the browser reports the signal back. Nothing reloads while there
 * is no signal, so nothing the person was doing is thrown away.
 *
 * The card shows plain words; the developer message sits behind the
 * Error details toggle, and the crash is reported to /api/client-error.
 */
type Phase =
  // A real error: the card.
  | 'crash'
  // A chunk failed; asking the server whether it is the build or the signal.
  | 'checking'
  // No signal: the screen is not on this device yet.
  | 'offline'
  // The page is reloading for the new build.
  | 'reloading'

type State = { error: any; phase: Phase; retrying: boolean; note: string }

const CLEAR: State = { error: null, phase: 'crash', retrying: false, note: '' }
const STILL_NO_SIGNAL = 'Still no signal.'

export default class RouteErrorBoundary extends React.Component<{ children?: React.ReactNode; resetKey?: any }, State> {
  // A Try again is in flight, so the next "not loaded" is its answer.
  private tried = false

  constructor(props: any) {
    super(props)
    this.state = CLEAR
  }

  static getDerivedStateFromError(error: any): Partial<State> {
    // Decided here, before anything paints, so a missing chunk never
    // flashes the crash card.
    // A not-loaded screen from an earlier visit, met again with a signal,
    // is asked for again at once (componentDidCatch): nothing meanwhile.
    const phase: Phase = isScreenNotLoaded(error)
      ? (isStaleNotLoaded(error) ? 'checking' : 'offline')
      : isChunkLoadError(error) ? 'checking' : 'crash'
    return { error, phase, retrying: false }
  }

  componentDidMount() {
    window.addEventListener('online', this.handleOnline)
    // While the signal is good, bring the screens a crew needs onto the
    // phone, so a later dead zone finds them there.
    warmFieldScreens()
  }

  componentWillUnmount() {
    window.removeEventListener('online', this.handleOnline)
  }

  componentDidUpdate(prevProps: any) {
    // Reset when the user navigates to a new route, otherwise a
    // crashed screen would leave the boundary stuck even after the
    // user clicks away to a healthy route.
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.tried = false
      // eslint-disable-next-line react/no-did-update-set-state
      this.setState(CLEAR)
    }
  }

  componentDidCatch(error: any, info: any) {
    if (isScreenNotLoaded(error)) {
      if (this.tried) {
        this.setState({ note: STILL_NO_SIGNAL })
        this.tried = false
        return
      }
      // The same failure from an earlier visit, met again now that the
      // browser reports a signal: an old answer, so ask again at once
      // rather than say there is no signal.
      if (isStaleNotLoaded(error)) void this.handleTryAgain()
      return
    }
    if (isChunkLoadError(error)) {
      // The build changed (reload once) or there is no signal (stay).
      void recoverFromChunkError(error).then((outcome) => {
        if (this.state.error !== error) return
        if (outcome === 'reloading') this.setState({ phase: 'reloading' })
        else if (outcome === 'offline') this.setState({ phase: 'offline' })
        else {
          this.setState({ phase: 'crash' })
          reportClientError('route', error)
        }
      })
      return
    }
    // eslint-disable-next-line no-console
    console.error('[fieldhorse] route crash', error, info)
    reportClientError('route', error)
  }

  handleOnline = () => {
    if (this.state.error && this.state.phase === 'offline') void this.handleTryAgain()
  }

  handleTryAgain = async () => {
    const { error, retrying } = this.state
    if (!error || retrying) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setState({ note: STILL_NO_SIGNAL })
      return
    }
    if (isScreenNotLoaded(error)) {
      // Ask for the code again and render the screen; if the signal is
      // still gone it comes straight back here.
      this.tried = true
      error.retry()
      this.setState({ ...CLEAR })
      return
    }
    this.setState({ retrying: true, note: '' })
    const outcome = await recoverFromChunkError(error, { asked: true })
    if (this.state.error !== error) return
    if (outcome === 'reloading') this.setState({ phase: 'reloading', retrying: false })
    else this.setState({ retrying: false, note: STILL_NO_SIGNAL })
  }

  // Back to the screen the person came from; a cold open has none, so home.
  handleBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) window.history.back()
    else window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/' } }))
  }

  handleHome = () => {
    // A full load clears whatever crashed. With no signal that load would
    // end on the browser's error page, so go home inside the app instead.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/' } }))
      return
    }
    this.setState({ error: null })
    if (typeof window !== 'undefined') {
      window.location.assign('/')
    }
  }

  handleReload = () => {
    // With no signal a reload ends on the browser's error page.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setState({ note: 'No signal right now. Reload when it is back.' })
      return
    }
    this.setState({ error: null })
    if (typeof window !== 'undefined') window.location.reload()
  }

  render() {
    if (!this.state.error) return this.props.children
    if (this.state.phase === 'reloading' || this.state.phase === 'checking') return null
    if (this.state.phase === 'offline') {
      return (
        <NoSignal
          testId="screen-not-loaded"
          title={`This screen is not on the ${deviceWord()} yet.`}
          sub="It will open when the signal is back."
          note={this.state.note}
          retrying={this.state.retrying}
          onRetry={() => { void this.handleTryAgain() }}
          onBack={this.handleBack}
        />
      )
    }

    const msg = this.state.error?.message || String(this.state.error)

    return (
      <div
        role="alert"
        style={{
          minHeight: 'calc(100dvh - 200px)',
          display: 'grid',
          placeItems: 'center',
          padding: '32px var(--v3-gutter)'
        }}
      >
        <div
          className="v3-section"
          style={{
            maxWidth: 480,
            width: '100%',
            textAlign: 'center'
          }}
        >
          <div className="v3-eyebrow" style={{ color: 'var(--v3-danger-text)' }}>
            Screen error
          </div>
          <h2 className="v3-h1" style={{ marginTop: 8 }}>
            Something went wrong <em>loading this screen.</em>
          </h2>
          <p
            className="v3-caption"
            style={{ marginTop: 8, lineHeight: 1.5 }}
          >
            The rest of the app is still working. Try reloading or jump back home.
          </p>
          {this.state.note && (
            <p className="v3-caption" role="status" style={{ marginTop: 8, lineHeight: 1.5 }}>{this.state.note}</p>
          )}

          <details
            style={{
              marginTop: 14,
              textAlign: 'left',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 12,
              color: 'var(--v3-text-muted)'
            }}
          >
            <summary style={{ cursor: 'pointer', marginBottom: 6 }}>
              Error details
            </summary>
            <pre
              style={{
                margin: 0,
                padding: 12,
                borderRadius: 10,
                background: 'var(--v3-danger-soft)',
                border: '1px solid color-mix(in srgb, var(--v3-danger) 40%, transparent)',
                color: 'var(--v3-danger-text)',
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere'
              }}
            >
              {msg}
            </pre>
          </details>

          <div style={{ marginTop: 18, display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={this.handleHome}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '12px 16px',
                borderRadius: 10,
                border: '1px solid color-mix(in srgb, var(--v3-primary) 60%, transparent)',
                background: 'linear-gradient(180deg, var(--v3-primary-hot) 0%, var(--v3-primary) 100%)',
                color: 'var(--v3-on-primary)',
                fontFamily: 'var(--font-body)',
                fontSize: 14,
                fontWeight: 700,
                letterSpacing: 0,
                cursor: 'pointer',
                boxShadow: '0 0 0 3px rgba(201, 150, 58, 0.16), 0 4px 12px rgba(201, 150, 58, 0.30), 0 1px 0 var(--v3-border-strong) inset'
              }}
            >
              Go home
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '12px 16px',
                borderRadius: 10,
                border: '1px solid var(--v3-border-strong)',
                background: 'var(--v3-surface-2)',
                color: 'var(--v3-text)',
                fontFamily: 'var(--font-body)',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Reload
            </button>
          </div>
        </div>
      </div>
    )
  }
}
