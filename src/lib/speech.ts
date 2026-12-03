// src/lib/speech.ts
//
// Plain feedback for Web Speech API failures. Without it a blocked
// microphone or a silent timeout just snapped the mic button back to idle
// with no hint of what went wrong.

import { isNativeShell } from './nativeShell.ts'

/**
 * The browser's speech recognition class, or null where the browser or
 * web view has none (Android's WebView has none). Screens ask when they
 * draw, so a microphone that cannot work is never offered (native-feel-m3).
 */
export function speechRecognitionCtor<T = unknown>(): (new () => T) | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: new () => T; webkitSpeechRecognition?: new () => T }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

export function canRecognizeSpeech(): boolean {
  return speechRecognitionCtor() !== null
}

/** A touch screen, where the on screen keyboard has its own microphone. */
export function hasKeyboardDictation(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
}

export type SpeechErrorFeedback = {
  title: string
  description: string
  tone: 'error' | 'info'
}

/**
 * Toast copy for a SpeechRecognition error code (event.error). Returns
 * null for 'aborted', which fires when the app stops recognition itself.
 */
export function speechErrorFeedback(code: unknown): SpeechErrorFeedback | null {
  switch (code) {
    case 'aborted':
      return null
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        title: 'Microphone blocked',
        description: isNativeShell()
          ? "Allow the microphone for Fieldhorse in your phone's Settings, then try again."
          : 'Allow microphone access in your browser settings, then try again.',
        tone: 'error'
      }
    case 'no-speech':
      return {
        title: "Didn't catch that",
        description: 'No speech was heard. Tap the mic and try again.',
        tone: 'info'
      }
    case 'audio-capture':
      return {
        title: 'No microphone found',
        description: 'Check that a microphone is connected and not in use by another app.',
        tone: 'error'
      }
    case 'network':
      return {
        title: 'Voice needs a connection',
        description: 'Speech recognition could not reach the network. Type it instead.',
        tone: 'error'
      }
    default:
      return {
        title: 'Voice stopped',
        description: 'Something interrupted voice capture. Try again or type it instead.',
        tone: 'error'
      }
  }
}
