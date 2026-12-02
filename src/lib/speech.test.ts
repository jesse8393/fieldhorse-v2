import { afterEach, describe, it, expect, vi } from 'vitest'
import { speechErrorFeedback } from './speech.ts'

describe('speechErrorFeedback', () => {
  it('stays quiet when the app aborted recognition itself', () => {
    expect(speechErrorFeedback('aborted')).toBeNull()
  })

  it('explains a blocked microphone', () => {
    expect(speechErrorFeedback('not-allowed')).toMatchObject({ title: 'Microphone blocked', tone: 'error' })
    expect(speechErrorFeedback('service-not-allowed')).toMatchObject({ title: 'Microphone blocked' })
  })

  it('treats silence as a gentle hint', () => {
    expect(speechErrorFeedback('no-speech')).toMatchObject({ tone: 'info' })
  })

  it('has a fallback for unknown codes', () => {
    expect(speechErrorFeedback('bad-grammar')).toMatchObject({ title: 'Voice stopped', tone: 'error' })
    expect(speechErrorFeedback(undefined)).toMatchObject({ title: 'Voice stopped' })
  })
})

// native-feel-13: inside the phone app there is no browser and no browser
// settings; the microphone is allowed in the phone's Settings.
describe('speechErrorFeedback inside the phone app', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('points at the phone\'s Settings, not a browser', () => {
    vi.stubGlobal('window', { FieldhorseNative: { platform: 'ios', version: '1.1.0' } })
    const blocked = speechErrorFeedback('not-allowed')
    expect(blocked?.description).toContain("phone's Settings")
    expect(blocked?.description).not.toMatch(/browser/i)
  })

  it('keeps the browser wording in a browser', () => {
    vi.stubGlobal('window', {})
    expect(speechErrorFeedback('not-allowed')?.description).toContain('browser settings')
  })
})
