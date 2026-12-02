import React from 'react'
import { isChunkLoadError, isScreenNotLoaded, isStaleNotLoaded, type ScreenNotLoadedError } from '../lib/lazyWithRetry.ts'
import { deviceWord } from '../lib/connection.ts'
import NoSignal from './NoSignal.tsx'

/**
 * Wraps one part of a screen whose code loads on demand (a tab of the job
 * page, the desktop search palette). When that code is not on this device
 * and there is no signal, only the part's own place says so, with Try
 * again, and the screen around it stays usable; `quiet` draws nothing
 * instead, for an extra the page can do without. Either way it tries
 * again when the browser reports the signal back. Any other error goes on
 * up to the next boundary as before. `resetKey` clears it when the screen
 * moves to another part.
 */
type Props = { children?: React.ReactNode; quiet?: boolean; resetKey?: unknown }
type State = { error: unknown; note: string }

export default class PartBoundary extends React.Component<Props, State> {
  state: State = { error: null, note: '' }
  // A Try again is in flight, so the next "not loaded" is its answer.
  private tried = false

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error }
  }

  componentDidMount() {
    window.addEventListener('online', this.handleOnline)
  }

  componentWillUnmount() {
    window.removeEventListener('online', this.handleOnline)
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.tried = false
      // eslint-disable-next-line react/no-did-update-set-state
      this.setState({ error: null, note: '' })
    }
  }

  componentDidCatch(error: unknown) {
    if (!isScreenNotLoaded(error)) return
    if (this.tried) {
      this.tried = false
      this.setState({ note: 'Still no signal.' })
      return
    }
    // The same failure from an earlier visit, met again with a signal.
    if (isStaleNotLoaded(error)) this.retry(error)
  }

  handleOnline = () => {
    const { error } = this.state
    if (isScreenNotLoaded(error)) this.retry(error)
    else if (error && isChunkLoadError(error)) this.setState({ error: null, note: '' })
  }

  handleTryAgain = () => {
    const { error } = this.state
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setState({ note: 'Still no signal.' })
      return
    }
    if (isScreenNotLoaded(error)) {
      this.tried = true
      this.retry(error)
    }
  }

  retry(error: ScreenNotLoadedError) {
    error.retry()
    this.setState({ error: null, note: '' })
  }

  render() {
    const { error, note } = this.state
    if (!error) return this.props.children
    // A quiet extra swallows any failed load. A part says only what is
    // true: its code is not here for want of a signal. A chunk that fails
    // with the server answering is a real error, for the screen's boundary.
    if (this.props.quiet && (isScreenNotLoaded(error) || isChunkLoadError(error))) return null
    if (!isScreenNotLoaded(error)) throw error
    return (
      <NoSignal
        testId="part-not-loaded"
        title={`This part is not on the ${deviceWord()} yet.`}
        sub="It will open when the signal is back."
        note={note}
        onRetry={isScreenNotLoaded(error) ? this.handleTryAgain : undefined}
      />
    )
  }
}
