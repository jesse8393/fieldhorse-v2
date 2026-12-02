import { afterEach, describe, it, expect, vi } from 'vitest'
import { canRecognizeSpeech, speechErrorFeedback, speechRecognitionCtor } from './speech.ts'

describe('speechRecognitionCtor', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('is null where there is no window, or none of the classes (Android WebView)', () => {
    expect(speechRecognitionCtor()).toBeNull()
    vi.stubGlobal('window', {})
    expect(speechRecognitionCtor()).toBeNull()
    expect(canRecognizeSpeech()).toBe(false)
  })

  it('finds the standard class or the prefixed one', () => {
    class Recognizer {}
    vi.stubGlobal('window', { webkitSpeechRecognition: Recognizer })
    expect(speechRecognitionCtor()).toBe(Recognizer)
    expect(canRecognizeSpeech()).toBe(true)
    class Standard {}
    vi.stubGlobal('window', { SpeechRecognition: Standard, webkitSpeechRecognition: Recognizer })
    expect(speechRecognitionCtor()).toBe(Standard)
  })
})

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
