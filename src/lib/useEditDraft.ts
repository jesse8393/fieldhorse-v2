// An edit that survives leaving the screen (D23 for edits). The form
// follows the saved record until the person changes something; from then
// on the changes are a draft stored under fh:draft:<kind> with the saved
// value they started from. Back, a reload, a stray tab tap or the phone's
// Back keep it, and the screen restores it when it opens again, unless the
// record was saved differently in the meantime, which makes it stale.
//
// kind names the record and the field, such as edit:quote-terms:<quoteId>.
// Pass null until the record has loaded, so a draft is never compared with
// a record that is not there yet. `from` is what decides staleness when it
// is not the form itself: a new record passes a constant, so a draft
// typed for it always comes back.
//
// Each change is stored as it is made, not on a timer. A screen drawn again
// in its other layout (an iPad turned across 900 px) builds its new form
// while the old one is still on the page, and reads the draft then: with a
// timer the last words typed were not stored yet, so they were lost and the
// new form cleared the draft (craft-wide-13). That new form takes the words
// over from the one still mounted; it does not call them restored.

import { useCallback, useEffect, useRef, useState } from 'react'
import { clearDraft, sameDraft, startEdit, writeDraft } from './drafts.ts'

// How many forms are mounted for each kind.
const mounted = new Map<string, number>()

/** A form for this kind is on the page: a new one takes its words over. */
export function holdEdit(kind: string): () => void {
  mounted.set(kind, (mounted.get(kind) ?? 0) + 1)
  return () => {
    const left = (mounted.get(kind) ?? 1) - 1
    if (left > 0) mounted.set(kind, left)
    else mounted.delete(kind)
  }
}

type State<T> = {
  kind: string | null
  /** The person's changes, or null while the form shows the saved record. */
  form: T | null
  /** The saved value the changes started from. */
  from: unknown
  /** The changes came back from storage when the screen opened. */
  restored: boolean
  /** Values the screen filled in itself, shown while nothing is typed. */
  auto: Partial<T>
}

/** Where a form starts: the stored changes, if any, and whether they came back from an earlier visit. */
export function startEditState<T extends Record<string, unknown>>(kind: string | null, base: T, from: unknown): State<T> {
  const start = kind ? startEdit(kind, base, from) : null
  return start
    ? { kind, form: start.form, from, restored: !mounted.has(kind as string), auto: {} }
    : { kind, form: null, from: null, restored: false, auto: {} }
}

/** Stores a form's changes the moment they are made, or forgets them once there are none. */
export function keepEdit<T extends Record<string, unknown>>(kind: string, form: T | null, base: T, from: unknown) {
  if (form) writeDraft(kind, changes(form, base), from)
  else clearDraft(kind)
}

/** Only what differs from the saved form, so a fresh default (a new visit's time) is not pinned. */
function changes<T extends Record<string, unknown>>(form: T, base: T): Partial<T> {
  const out: Partial<T> = {}
  for (const key of Object.keys(form) as (keyof T)[]) {
    if (!sameDraft(form[key], base[key])) out[key] = form[key]
  }
  return out
}

export function useEditDraft<T extends Record<string, unknown>>(kind: string | null, base: T, options: { from?: unknown } = {}) {
  const from = 'from' in options ? options.from : base
  const [state, setState] = useState<State<T>>(() => startEditState(kind, base, from))
  let current = state
  if (state.kind !== kind) {
    // Typed before the record finished loading: keep it. Another record:
    // start again from that one.
    current = state.kind === null && state.form
      ? { ...state, kind, from: state.from ?? from }
      : startEditState(kind, base, from)
    setState(current)
  }
  const clean = { ...base, ...current.auto }
  const form = current.form ?? clean

  const latest = useRef({ base, from, kind: current.kind })
  latest.current = { base, from, kind: current.kind }

  // Every change is stored as it is made, so Back, a reload or the other
  // layout drawn in this one's place always finds the last words typed.
  useEffect(() => {
    if (state.kind) keepEdit(state.kind, state.form, latest.current.base, state.from)
  }, [state.kind, state.form, state.from])
  useEffect(() => (state.kind ? holdEdit(state.kind) : undefined), [state.kind])

  /** A change the person made. */
  const update = useCallback((change: (f: T) => T) => {
    setState((s) => {
      const shown = { ...latest.current.base, ...s.auto }
      const next = change(s.form ?? shown)
      // Back to what is saved: nothing left to keep.
      if (sameDraft(next, shown)) return { ...s, form: null, from: null, restored: false }
      return { ...s, form: next, from: s.form ? s.from : latest.current.from }
    })
  }, [])
  const set = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    update((f) => ({ ...f, [key]: value }))
  }, [update])
  const patch = useCallback((values: Partial<T>) => {
    update((f) => ({ ...f, ...values }))
  }, [update])
  /** A value the screen fills in itself, such as a where line from the linked job. It never counts as typed. */
  const follow = useCallback((values: Partial<T>) => {
    setState((s) => s.form ? { ...s, form: { ...s.form, ...values } } : { ...s, auto: { ...s.auto, ...values } })
  }, [])

  /** Forget the changes: when the person discards them. */
  const reset = useCallback(() => {
    if (latest.current.kind) clearDraft(latest.current.kind)
    setState((s) => ({ ...s, form: null, from: null, restored: false }))
  }, [])
  /**
   * The changes were saved: forget the stored copy. With keep, the form
   * goes on showing them (a message sent that may be sent again), and only
   * new changes are stored.
   */
  const done = useCallback((options: { keep?: boolean } = {}) => {
    if (latest.current.kind) clearDraft(latest.current.kind)
    setState((s) => ({ ...s, form: null, from: null, restored: false, auto: options.keep && s.form ? { ...s.auto, ...s.form } : s.auto }))
  }, [])

  return {
    form,
    set,
    patch,
    update,
    follow,
    /** True while the form holds changes that are not saved. */
    dirty: current.form != null,
    /** The changes were brought back when the screen opened. */
    restored: current.restored && current.form != null,
    done,
    discard: reset,
  }
}
