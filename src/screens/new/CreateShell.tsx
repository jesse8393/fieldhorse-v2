// The frame every create screen shares (PHASE9_PLAN Task 8, SPEC D57 to
// D59): Back and the title in a header, the fields, one gold Save button
// at the end, and an error line that says what is wrong. The screen is
// phone first; the desktop shell shows the same column at 640 px.
//
// The draft hook keeps a half typed form in localStorage under
// fh:draft:<kind> for 24 hours, as the old lead sheet did, so a pocket tap
// or a dead battery loses nothing. It is cleared the moment a save lands.
// The storage, and who each draft belongs to, is lib/drafts.ts.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode, RefObject } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { Button, IconButton } from '../../components/fh'
import { FieldCheckContext, wrongPhones } from '../../components/fh/Field.tsx'
import { hapticTap } from '../../lib/haptics.ts'
import { clearDraft, readDraft, writeDraft } from '../../lib/drafts.ts'
import { useKeyboardInset, useKeyboardOpen } from '../../lib/useKeyboardOpen.ts'
import DraftRestored from '../../components/DraftRestored.tsx'
import { announceDiscard, holdsWork, isTouched, markTouched, markUntouched, publishDraft, useDraftSession } from './draftSession.ts'
import { fieldAfterReturn, labelReturnKey, touchKeyboard, typingFields } from './returnKey.ts'
import './new.css'

export { draftKey, readDraft, writeDraft, clearDraft } from '../../lib/drafts.ts'

/**
 * Form state that survives leaving the screen. `initial` is the empty form;
 * `prefill` (from the query string) wins over a saved draft, which is
 * restored only when the screen opens with nothing to prefill.
 *
 * Only the person's own work is a draft. What the screen fills in by itself
 * before the form is touched (the client a quote was opened for, a lead's
 * title) is kept apart as the clean form: a form that holds nothing else is
 * not stored, and Discard goes back to it. When work does come back the
 * shell says so, with Discard beside it (draftSession.ts).
 */
export function useDraft<T extends Record<string, unknown>>(kind: string, initial: T, prefill?: Partial<T> | null) {
  const [opened] = useState(() => {
    const prefilled = prefill && Object.keys(prefill).length > 0
    const clean: T = prefilled ? { ...initial, ...prefill } : initial
    const draft = prefilled ? null : readDraft<T>(kind)
    return { clean, form: draft ? { ...initial, ...draft } : clean, restored: !!draft && holdsWork(draft, initial) }
  })
  const [form, setForm] = useState<T>(opened.form)
  const [restored, setRestored] = useState(opened.restored)
  const clean = useRef(opened.clean)
  const latestKind = useRef(kind)
  latestKind.current = kind
  const saved = useRef(false)
  // The change the timer below has not written yet. Leaving the screen, or
  // the page going away, writes it at once, so the last words typed before
  // Back or a reload are kept (D23).
  const pending = useRef<{ kind: string; form: T } | null>(null)
  // Keeps the person's work, and forgets a form that holds none of it.
  function store(to: string, what: T) {
    if (holdsWork(what, clean.current)) writeDraft(to, what)
    else clearDraft(to)
  }
  const storeRef = useRef(store)
  storeRef.current = store
  useLayoutEffect(() => { markUntouched() }, [])
  useEffect(() => {
    if (saved.current) return
    const mine = { kind, form }
    pending.current = mine
    // A save, or a Discard, can land before the timer fires while the
    // screen is still mounted, so the timer checks it is still wanted.
    const t = setTimeout(() => {
      if (pending.current !== mine) return
      pending.current = null
      if (!saved.current) storeRef.current(kind, form)
    }, 400)
    return () => clearTimeout(t)
  }, [kind, form])
  useEffect(() => {
    function flush() {
      const last = pending.current
      pending.current = null
      if (last && !saved.current) storeRef.current(last.kind, last.form)
    }
    // A reload or a closed tab never unmounts the screen.
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])
  function apply(values: Partial<T>) {
    if (!isTouched()) clean.current = { ...clean.current, ...values }
    setForm((f) => ({ ...f, ...values }))
  }
  function set<K extends keyof T>(key: K, value: T[K]) {
    apply({ [key]: value } as unknown as Partial<T>)
  }
  function patch(values: Partial<T>) {
    apply(values)
  }
  function done() {
    saved.current = true
    pending.current = null
    clearDraft(kind)
  }
  const discard = useCallback(() => {
    pending.current = null
    clearDraft(latestKind.current)
    markUntouched()
    setForm(clean.current)
    setRestored(false)
    announceDiscard()
  }, [])
  useLayoutEffect(() => publishDraft({ restored, discard }), [restored, discard])
  return { form, set, patch, done, restored, discard }
}

type Props = {
  title: string
  /** The gold button's label, such as "Save lead". */
  saveLabel: string
  saving?: boolean
  /** Block submission without presenting a save as already in progress. */
  saveDisabled?: boolean
  error?: string
  /** Where Back goes when there is no history, such as the New screen. */
  backTo?: string
  onSave: () => void | Promise<void>
  /**
   * The form will not save past a wrong phone. This runs the screen's own
   * checks then, so every correction shows at once, not one per Save.
   */
  onRefused?: () => void
  children: ReactNode
}

/**
 * The Save band a form keeps in view (new.css), shared by the create
 * screens and the editors that open inside a record's page (EditShell).
 * With a phone keyboard up the band rides above the keyboard instead of
 * staying at the dock's height, which would leave it underneath, and the
 * form gains room below so its last fields can still be scrolled up clear
 * of the band. The band never covers the field being typed in: when focus
 * lands on a field behind it, or the keyboard lifts the band onto one, the
 * page moves up by what is hidden. The same goes for a button or a link
 * reached with the keyboard (a11y-r1); one pressed with a finger or a mouse
 * stays where it is, so the press is not moved from under it.
 */
export function useSaveBand(formRef: RefObject<HTMLFormElement | null>) {
  const bandRef = useRef<HTMLDivElement>(null)
  const keyboardOpen = useKeyboardOpen()
  const keyboardInset = useKeyboardInset()
  useEffect(() => {
    const form = formRef.current
    if (!form) return
    let frame = 0
    function clearOfBar() {
      const field = document.activeElement
      const bar = bandRef.current
      if (!bar || !form || !(field instanceof HTMLElement) || !form.contains(field) || bar.contains(field)) return
      if (!field.matches('input, textarea, select') && !field.matches(':focus-visible')) return
      // Every field comes before the bar, so one whose end is not above
      // the bar's top is behind it. 20 px keeps the focus ring out of the
      // bar's fade.
      const hidden = field.getBoundingClientRect().bottom + 20 - bar.getBoundingClientRect().top
      if (hidden > 0) window.scrollBy({ top: hidden, behavior: 'instant' })
    }
    // After the browser has brought the field into view itself.
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(clearOfBar) }
    later()
    form.addEventListener('focusin', later)
    return () => { cancelAnimationFrame(frame); form.removeEventListener('focusin', later) }
  }, [formRef, keyboardOpen, keyboardInset])
  return { bandRef, keyboardOpen, keyboardInset }
}

export default function CreateShell({ title, saveLabel, saving = false, saveDisabled = false, error, backTo = '/new', onSave, onRefused, children }: Props) {
  const navigate = useNavigate()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const [submitAttempt, setSubmitAttempt] = useState(0)
  const { bandRef: saveRef, keyboardOpen, keyboardInset } = useSaveBand(formRef)
  // The heading takes focus only when no field asked for it: a screen's
  // autoFocus field (the name on New lead) keeps it, so typing starts at
  // once (S20).
  useEffect(() => {
    if (formRef.current?.contains(document.activeElement)) return
    titleRef.current?.focus({ preventScroll: true })
  }, [])

  // Validation often happens above a phone's current scroll position. After
  // React renders the result, put the first correction back in view.
  useLayoutEffect(() => {
    if (!submitAttempt) return
    const target = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], .fhnew-error')
    if (!target) return
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [submitAttempt])

  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    // Opened as the first screen (a link, a notification): the parent takes
    // this screen's place in the history. Pushed on top instead, the
    // parent's own Back would come straight back here, for ever.
    else navigate(backTo, { replace: true })
  }

  // A draft that came back says so under the title (forms-7). Discard puts
  // the form back as it opened and starts again in the first field to type
  // in, where a fresh form starts.
  const draft = useDraftSession()
  function discardDraft() {
    draft?.discard()
    if (formRef.current) typingFields(formRef.current)[0]?.focus()
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (saving || saveDisabled) return
    // A phone field holding words ("call after 5") is not a number a Call
    // or Message link can use. The field says so (Field.tsx), and nothing
    // saves until it holds a number or nothing (forms-15). The screen's
    // own checks say their piece in the same Save.
    if (wrongPhones(formRef.current).length > 0) {
      onRefused?.()
      setSubmitAttempt(attempt => attempt + 1)
      return
    }
    await onSave()
    setSubmitAttempt(attempt => attempt + 1)
  }

  // On a phone, Return moves to the next field instead of saving a form
  // that is half filled in (returnKey.ts). The key is labelled to match as
  // each field takes focus, and again as typing changes what it will do.
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing) return
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || !touchKeyboard()) return
    const next = fieldAfterReturn(e.target)
    if (!next) return
    e.preventDefault()
    next.focus()
  }

  return (
    <form
      ref={formRef}
      className="fhnew"
      onSubmit={submit}
      onKeyDown={onKeyDown}
      onFocus={(e) => labelReturnKey(e.target)}
      onInput={() => labelReturnKey(document.activeElement)}
      style={keyboardOpen ? { paddingBottom: '50vh' } : undefined}
      noValidate
    >
      <header className="fhnew-head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
        <h1 className="fhnew-title" ref={titleRef} tabIndex={-1}>{title}</h1>
      </header>
      {draft?.restored && <DraftRestored className="fhnew-restored" onDiscard={discardDraft} />}
      {/* Typing, picking or choosing anything here is the person's own
          work; the draft hook keeps that, and nothing else. Caught on the
          way down, before the field's own handler changes the form. */}
      <div
        className="fhnew-body"
        onInputCapture={markTouched}
        onChangeCapture={markTouched}
        onClickCapture={(e) => { if ((e.target as Element).closest('button')) markTouched() }}
      >
        <FieldCheckContext.Provider value={submitAttempt}>{children}</FieldCheckContext.Provider>
      </div>
      {error && <p className="fhnew-error" role="alert" tabIndex={-1}>{error}</p>}
      <div ref={saveRef} className="fhnew-save" style={keyboardOpen ? { bottom: keyboardInset + 8 } : undefined}>
        <Button type="submit" variant="primary" size="lg" loading={saving} disabled={saveDisabled}>{saveLabel}</Button>
      </div>
    </form>
  )
}

/** A row of choices, one of which is picked (source, job type, due). */
export function Choices({ label, options, value, onChange }: {
  label: string
  options: { value: string; label: string }[]
  value: string
  onChange: (next: string) => void
}) {
  const id = useId()
  // Long lists belong in the phone's native picker, keeping the actual work
  // fields close together. The empty option retains the existing clear action.
  if (options.length > 5) return (
    <div className="fhc-field">
      <label className="fhc-field__label" htmlFor={id}>{label}</label>
      <select id={id} className="fhc-field__control fhnew-select" value={value} onChange={event => onChange(event.target.value)}>
        <option value="">Not selected</option>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  )
  return (
    <fieldset className="fhnew-choices">
      <legend className="fhnew-choices__label">{label}</legend>
      <div className="fhnew-choices__row">
        {options.map((o) => {
          const on = o.value === value
          return (
            <button
              key={o.value}
              type="button"
              className={`fhnew-choice${on ? ' is-on' : ''}`}
              aria-pressed={on}
              onClick={() => onChange(on ? '' : o.value)}
            >
              {o.label}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

export const LEAD_SOURCES = [
  { value: 'Referral', label: 'Referral' },
  { value: 'Google', label: 'Google' },
  { value: 'Website', label: 'Website' },
  { value: 'Repeat', label: 'Repeat customer' },
  { value: 'Drive by', label: 'Drive by' },
  { value: 'Other', label: 'Other' }
]

/** A price typed by hand: digits and one point, nothing else. */
export function moneyInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '')
  const [whole, ...rest] = cleaned.split('.')
  return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole
}
