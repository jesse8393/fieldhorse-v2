// What a create screen's draft tells the pieces around it. One create
// screen is open at a time; its draft hook (useDraft in CreateShell.tsx)
// publishes here, and the shell and the client field read it, so no screen
// has to pass anything along:
//
//   - whether the form opened with work brought back from an earlier visit,
//     and how to discard it (the shell shows the notice and the button);
//   - whether the person has touched the form yet. Until then whatever the
//     form holds was put there by the screen itself (the client a quote was
//     opened for), which is neither a draft worth keeping nor something
//     Discard should take away;
//   - each Discard, so the client field can go back to the client the
//     screen opened with.

import { useSyncExternalStore } from 'react'

export type DraftSession = {
  /** The form opened with unsaved work from an earlier visit. */
  restored: boolean
  /** Forgets that work and puts the form back as the screen opened it. */
  discard: () => void
}

let session: DraftSession | null = null
let touched = false
let discards = 0
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Publishes the open screen's draft. Returns the call that takes it down again. */
export function publishDraft(next: DraftSession) {
  session = next
  emit()
  return () => {
    if (session !== next) return
    session = null
    emit()
  }
}

/** The open create screen's draft, or null on a screen that keeps none. */
export function useDraftSession() {
  return useSyncExternalStore(subscribe, () => session, () => null)
}

/** The person typed, picked or chose something in the form. */
export function markTouched() {
  touched = true
}

/** A form just opened, or was just discarded: nothing in it is the person's yet. */
export function markUntouched() {
  touched = false
}

export function isTouched() {
  return touched
}

/** Counts a Discard, for the pieces that hold what the form shows outside the draft. */
export function announceDiscard() {
  discards += 1
  emit()
}

export function useDiscards() {
  return useSyncExternalStore(subscribe, () => discards, () => 0)
}

function blank(value: unknown) {
  return value == null || value === false || (typeof value === 'string' && value.trim() === '')
}

/**
 * True when a stored draft holds something the person would miss: a value
 * that is not blank and differs from the empty form. The ids a form mints
 * for a retried save (requestId, clientRequestId) differ on every visit and
 * are nobody's work.
 */
export function holdsWork(draft: Record<string, unknown>, initial: Record<string, unknown>) {
  return Object.keys(draft).some((key) => !/requestid$/i.test(key) && !blank(draft[key]) && draft[key] !== initial[key])
}
