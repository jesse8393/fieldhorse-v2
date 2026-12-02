import React from 'react'
import { isChunkLoadError, isScreenNotLoaded } from '../lib/lazyWithRetry.ts'

/**
 * Wraps an extra the page can do without (the desktop search palette):
 * when its code is not on this device and there is no signal it draws
 * nothing, so it never takes the app down, and it tries again when the
 * browser reports the signal back. Any other error goes on up to the
 * next boundary as before.
 */
export default class OptionalPart extends React.Component<{ children?: React.ReactNode }, { error: unknown }> {
  state = { error: null as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  componentDidMount() {
    window.addEventListener('online', this.handleOnline)
  }

  componentWillUnmount() {
    window.removeEventListener('online', this.handleOnline)
  }

  handleOnline = () => {
    const { error } = this.state
    if (!error) return
    if (isScreenNotLoaded(error)) error.retry()
    this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (isScreenNotLoaded(error) || isChunkLoadError(error)) return null
    throw error
  }
}
