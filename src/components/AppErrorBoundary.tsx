import React from 'react'
import { isChunkLoadError, isScreenNotLoaded, isStaleNotLoaded, recoverFromChunkError } from '../lib/lazyWithRetry.ts'
import { reportClientError } from '../lib/reportClientError.ts'
import { deviceWord } from '../lib/connection.ts'
import NoSignal from './NoSignal.tsx'

/**
 * Top-level error boundary. Any render/runtime error below this point
 * surfaces as a visible fallback in plain words with a Reload button; the
 * developer message sits behind an Error details toggle, and the crash is
 * reported to /api/client-error.
 * Without this, a thrown error anywhere in the tree would unmount the
 * entire app and the user sees a blank white/dark screen.
 *
 * A page whose code could not be fetched is not a crash (a lazy page
 * outside the app shell, like onboarding, an invite, the privacy page or
 * a customer's link; see lib/lazyWithRetry.ts). After a deploy the page
 * reloads once for the new build. With no signal nothing reloads, because
 * a reload would end on the browser's error page: the page says it is not
 * on this device yet, with Try again and Back, and opens by itself when
 * the browser reports the signal back. It is not reported as a crash.
 */
type Phase = 'crash' | 'checking' | 'offline' | 'reloading'
type State = { error: any; phase: Phase; note: string }

const CLEAR: State = { error: null, phase: 'crash', note: '' }
const STILL_NO_SIGNAL = 'Still no signal.'

function browserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

export default class AppErrorBoundary extends React.Component<{ children?: React.ReactNode }, State> {
  // A Try again is in flight, so the next "not loaded" is its answer.
  private tried = false

  constructor(props: any) {
    super(props)
    this.state = CLEAR
  }

  static getDerivedStateFromError(error: any): Partial<State> {
    const phase: Phase = isScreenNotLoaded(error)
      ? (isStaleNotLoaded(error) ? 'checking' : 'offline')
      : isChunkLoadError(error) ? 'checking' : 'crash'
    return { error, phase }
  }

  componentDidMount() {
    window.addEventListener('online', this.handleOnline)
  }

  componentWillUnmount() {
    window.removeEventListener('online', this.handleOnline)
  }

  componentDidCatch(error: any, info: any) {
    if (isScreenNotLoaded(error)) {
      if (this.tried) {
        this.tried = false
        this.setState({ note: STILL_NO_SIGNAL })
        return
      }
      // The same failure from an earlier visit, met again with a signal:
      // ask again at once rather than say there is no signal.
      if (isStaleNotLoaded(error)) this.handleTryAgain()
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
          reportClientError('app', error)
        }
      })
      return
    }
    // eslint-disable-next-line no-console
    console.error('[fieldhorse] app crash', error, info)
    reportClientError('app', error)
  }

  handleOnline = () => {
    if (this.state.error && this.state.phase === 'offline') this.handleTryAgain()
  }

  handleTryAgain = () => {
    const { error } = this.state
    if (!error) return
    if (!browserOnline()) {
      this.setState({ note: STILL_NO_SIGNAL })
      return
    }
    if (isScreenNotLoaded(error)) {
      // Ask for the code again and draw the page; if the signal is still
      // gone it comes straight back here.
      this.tried = true
      error.retry()
      this.setState(CLEAR)
      return
    }
    this.setState({ note: '' })
    void recoverFromChunkError(error, { asked: true }).then((outcome) => {
      if (this.state.error !== error) return
      if (outcome === 'reloading') this.setState({ phase: 'reloading' })
      else this.setState({ note: STILL_NO_SIGNAL })
    })
  }

  // Back to the page the person came from; a cold open has none, so home.
  // The router sits under this boundary, so it reads the address afresh
  // when the page is drawn again.
  handleBack = () => {
    this.tried = false
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) {
      window.addEventListener('popstate', () => this.setState(CLEAR), { once: true })
      window.history.back()
      return
    }
    window.history.replaceState(null, '', '/')
    this.setState(CLEAR)
  }

  handleReload = () => {
    // With no signal a reload ends on the browser's error page.
    if (!browserOnline()) {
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
        <main className="fhc-page-away">
          <NoSignal
            testId="page-not-loaded"
            title={`This page is not on the ${deviceWord()} yet.`}
            sub="It will open when the signal is back."
            note={this.state.note}
            onRetry={this.handleTryAgain}
            onBack={this.handleBack}
          />
        </main>
      )
    }
    const msg = this.state.error?.message || String(this.state.error)
    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh',
          padding: 24,
          display: 'grid',
          placeItems: 'center',
          background: '#141414',
          // Always dark, so the ink is pinned to linen; the theme's ink
          // turns onyx in daylight and would vanish here.
          color: 'var(--linen)',
          fontFamily: 'var(--font-body)'
        }}
      >
        <div style={{ maxWidth: 420, width: '100%', textAlign: 'center' }}>
          <div style={{ fontFamily: 'var(--font-wordmark)', fontSize: 24, letterSpacing: 0, marginBottom: 12 }}>
            <span style={{ color: '#C9963A' }}>FIELD</span>HORSE
          </div>
          <h1 style={{ fontSize: 20, margin: '12px 0', color: '#C9963A' }}>Something went wrong loading this page.</h1>
          <p style={{ fontSize: 14, lineHeight: 1.5, margin: '0 0 12px' }}>Reload to try again. Your saved work is safe.</p>
          {this.state.note && <p role="status" style={{ fontSize: 14, lineHeight: 1.5, margin: '0 0 12px' }}>{this.state.note}</p>}
          <details style={{ textAlign: 'left', fontSize: 12 }}>
            <summary style={{ cursor: 'pointer', marginBottom: 6 }}>Error details</summary>
            <pre
              style={{
                textAlign: 'left',
                padding: 12,
                borderRadius: 10,
                background: 'rgba(192,57,43,0.12)',
                border: '1px solid rgba(192,57,43,0.35)',
                color: '#C9963A',
                fontSize: 12,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere'
              }}
            >{msg}</pre>
          </details>
          <button
            onClick={this.handleReload}
            style={{
              marginTop: 16,
              padding: '12px 16px',
              borderRadius: 10,
              border: 'none',
              background: 'var(--fh-gold, #AD4029)',
              minHeight: 44,
              color: 'var(--fh-on-gold, #FFFFFF)',
              fontFamily: 'var(--font-display)',
              fontSize: 14,
              letterSpacing: 0,
              cursor: 'pointer'
            }}
          >
            Reload
          </button>
        </div>
      </div>
    )
  }
}
