// The frame of an editor that opens inside a record's page: Edit job
// details on the job, the customer's details on the customer (forms-11).
// It is the create screens' form in place: the same fh Field rows in the
// same 640 px column, a phone that holds words refused at the field, and
// Cancel and Save in a band that stays in view while the form is on screen
// and rides above the keyboard (forms-5, the band is useSaveBand). It is
// not a route and nothing floats over the page: the band is part of the
// form and scrolls away with its end.
//
// While an editor is open the page's own bottom bar steps aside (the dock,
// and a job's action capsule, new.css), so Cancel and Save take its place.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode, Ref } from 'react'
import { X } from 'lucide-react'
import { Button, IconButton } from '../../components/fh'
import { cx } from '../../components/fh/cx.ts'
import { FieldCheckContext, wrongPhones } from '../../components/fh/Field.tsx'
import { useHideDock } from '../../lib/dockVisibility.ts'
import { useSaveBand } from './CreateShell.tsx'
import { fieldAfterReturn, labelReturnKey, touchKeyboard } from './returnKey.ts'
import './new.css'

type Props = {
  /** The heading, and the form's name: "Edit job details". */
  title: string
  saveLabel?: string
  saving?: boolean
  /** Save is held back, such as while a customer is being added. */
  saveDisabled?: boolean
  /** What went wrong with the last save, said above the band. */
  error?: string
  onSave: () => void | Promise<void>
  onCancel: () => void
  /**
   * The form will not save past a wrong phone. This runs the screen's own
   * checks then, so every correction shows at once, not one per Save.
   */
  onRefused?: () => void
  /**
   * When the editor opens, its heading comes to the top of the screen
   * ('scroll'), and takes the focus too ('focus'), so the fields are in
   * view at once and not under the page above them.
   */
  onOpen?: 'focus' | 'scroll'
  headingRef?: Ref<HTMLHeadingElement>
  /** Above the fields: a restored draft's notice, a status line. */
  notice?: ReactNode
  className?: string
  children: ReactNode
}

export default function EditShell({
  title, saveLabel = 'Save changes', saving = false, saveDisabled = false, error, onSave, onCancel, onRefused,
  onOpen, headingRef, notice, className, children
}: Props) {
  const formRef = useRef<HTMLFormElement>(null)
  const ownHeading = useRef<HTMLHeadingElement | null>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const [attempt, setAttempt] = useState(0)
  const { bandRef, keyboardOpen, keyboardInset } = useSaveBand(formRef)
  useHideDock()

  useEffect(() => {
    if (!onOpen) return
    const frame = requestAnimationFrame(() => {
      if (onOpen === 'focus') ownHeading.current?.focus({ preventScroll: true })
      ownHeading.current?.scrollIntoView({ block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
    // Once, as the editor opens.
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // After a refused save the first correction takes focus, in view; a
  // failed save's message takes it instead, so it is read out.
  useLayoutEffect(() => {
    if (!attempt) return
    if (error) {
      errorRef.current?.focus({ preventScroll: true })
      errorRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
      return
    }
    const target = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
    if (!target) return
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (saving || saveDisabled) return
    // A phone field holding words is refused at the field (Field.tsx), as
    // on the create screens (forms-15).
    if (wrongPhones(formRef.current).length > 0) {
      onRefused?.()
      setAttempt((n) => n + 1)
      return
    }
    await onSave()
    setAttempt((n) => n + 1)
  }

  // On a phone, Return moves to the next field instead of saving a form
  // that is half done, as on the create screens (returnKey.ts).
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing) return
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || !touchKeyboard()) return
    const next = fieldAfterReturn(e.target)
    if (!next) return
    e.preventDefault()
    next.focus()
  }

  function setHeading(el: HTMLHeadingElement | null) {
    ownHeading.current = el
    if (typeof headingRef === 'function') headingRef(el)
    else if (headingRef) (headingRef as { current: HTMLHeadingElement | null }).current = el
  }

  return (
    <form
      ref={formRef}
      aria-label={title}
      className={cx('fhedit', className)}
      onSubmit={submit}
      onKeyDown={onKeyDown}
      onFocus={(e) => labelReturnKey(e.target)}
      onInput={() => labelReturnKey(document.activeElement)}
      style={keyboardOpen ? { paddingBottom: '50vh' } : undefined}
      noValidate
    >
      <fieldset className="fhedit-body" disabled={saving}>
        <div className="fhedit-head">
          <h2 ref={setHeading} tabIndex={-1} className="fhedit-title">{title}</h2>
          <IconButton aria-label="Cancel edit" icon={X} variant="plain" size={44} onClick={onCancel} />
        </div>
        {notice}
        <FieldCheckContext.Provider value={attempt}>{children}</FieldCheckContext.Provider>
      </fieldset>
      {error && <p ref={errorRef} className="fhnew-error fhedit-error" role="alert" tabIndex={-1}>{error}</p>}
      <div ref={bandRef} className={cx('fhedit-save', keyboardOpen && 'is-lifted')} style={keyboardOpen ? { bottom: keyboardInset } : undefined}>
        <Button type="button" variant="secondary" size="lg" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" size="lg" loading={saving} disabled={saveDisabled}>{saveLabel}</Button>
      </div>
    </form>
  )
}
