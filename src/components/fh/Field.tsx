import { createContext, forwardRef, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import type { FocusEvent, InputHTMLAttributes, MouseEvent, ReactNode, Ref, TextareaHTMLAttributes } from 'react'
import { CircleAlert } from 'lucide-react'
import Icon from './Icon.tsx'
import { cx } from './cx.ts'
import { groupMoney, holdsNumber, keyboardHints, selectAll } from './fieldInput.ts'
import { formatPhone, isPhoneNumber } from '../../lib/utils.ts'

// Text field (spec section 7): label above, a 16 px input outlined in
// --fh-edge-strong (3.6 to 1 on paper) with radius 12, helper below.
// An error replaces the helper, turns the outline to danger, and is wired
// through aria-invalid and aria-describedby. Write errors that say what
// is wrong and how to fix it ("Enter an amount, such as 1240.00").
//
// Inputs stay 16 px so iOS never zooms on focus.
//
// A field that holds a number (type number, or inputMode decimal or
// numeric) selects what it holds when it takes focus, so a deposit typed
// over a prefilled balance replaces it instead of being added to the end
// (forms-m1).
//
// A money field (money) has a dollar sign inside its left edge and reads
// 125,000.00 when it is not being typed in. While it has focus it shows
// the plain figure, all selected, so the cursor never fights the commas
// and the value the screen holds is always the plain figure (forms-6).
//
// A phone field (type tel) reads (615) 555-0142 when it is not being typed
// in, through the app's one phone formatter, and shows the digits as typed
// while it has focus; the value saved is what was typed. Words or too few
// digits are refused at the field once it is left, or when the form is
// saved (forms-15). CreateShell will not save past one.
//
// A field the form cannot save without (required) says Required at the
// right of its label and is aria-required; an optional field carries no
// mark. One rule on every form (forms-16, a11y-7). The word is hidden from
// screen readers, which hear "required" from aria-required instead, so the
// field's name stays its label.
//
// A field asks the phone keyboard for what it holds (forms-21): capitals on
// every word of a name, a company or an address, read from its label, and
// the email, phone or web keyboard for those types. A screen's own
// autoCapitalize or inputMode wins.

export type FieldOwnProps = {
  label: ReactNode
  /** Help under the field. Hidden while there is an error. */
  helper?: ReactNode
  /** What is wrong and how to fix it. Replaces the helper. */
  error?: ReactNode
  id?: string
  className?: string
  /** A dollar amount: a $ inside the field, and the figure grouped when the field is left. */
  money?: boolean
  /** The form cannot save without it: Required beside the label, and aria-required. */
  required?: boolean
}

export type FieldInputProps = FieldOwnProps & { multiline?: false } &
  Omit<InputHTMLAttributes<HTMLInputElement>, keyof FieldOwnProps>
export type FieldTextareaProps = FieldOwnProps & { multiline: true } &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, keyof FieldOwnProps>

export type FieldProps = FieldInputProps | FieldTextareaProps

/**
 * How many times the form around a Field has tried to save. A Field checks
 * what it can check itself (a phone number) once this is above zero, even
 * if it was never left. CreateShell provides it.
 */
export const FieldCheckContext = createContext(0)

export const PHONE_ERROR = 'Enter a phone number, such as 615 555 0142.'

/** True when the form holds a field labelled Notes, where words about calling belong. */
function formHasNotes(el: HTMLInputElement | null): boolean {
  return !!el?.form && Array.from(el.form.querySelectorAll('label')).some((label) => label.textContent?.trim() === 'Notes')
}

const Field = forwardRef<HTMLInputElement | HTMLTextAreaElement, FieldProps>(function Field(props, ref) {
  const { label, helper, error, id, className, multiline, money: moneyProp, required, ...control } = props
  const autoId = useId()
  const controlId = id ?? `fhc-field-${autoId}`
  const messageId = `${controlId}-message`

  const typed = control as InputHTMLAttributes<HTMLInputElement>
  const money = !multiline && !!moneyProp
  const tel = !multiline && typed.type === 'tel'
  const input = { ...(multiline ? null : keyboardHints(typed.type, label)), ...(money ? { inputMode: 'decimal' as const } : null), ...typed }
  const controlled = typeof input.value === 'string' || typeof input.value === 'number'
  const plain = input.value == null ? '' : String(input.value)
  // A money or phone field shows its figure the usual way at rest and the
  // plain figure while it is being typed in.
  const [focused, setFocused] = useState(false)
  const shown = !controlled || focused ? input.value
    : money ? groupMoney(plain)
    : tel && isPhoneNumber(plain) ? formatPhone(plain)
    : input.value

  // A phone field's own check, once it has been left or the form saved.
  const attempts = useContext(FieldCheckContext)
  const [left, setLeft] = useState(false)
  const own = useRef<HTMLInputElement | null>(null)
  const [notesNearby, setNotesNearby] = useState(false)
  useEffect(() => { if (tel) setNotesNearby(formHasNotes(own.current)) }, [tel])
  const phoneWrong = tel && controlled && (left || attempts > 0) && !isPhoneNumber(plain)
  const ownError = phoneWrong ? `${PHONE_ERROR}${notesNearby ? ' Put notes in Notes.' : ''}` : null
  const screenError = error != null && error !== false && error !== ''
  const shownError = screenError ? error : ownError
  const hasError = screenError || !!ownError
  const message = hasError ? shownError : helper
  const describedBy = cx(control['aria-describedby'], message != null && message !== false ? messageId : undefined) || undefined

  const setRefs = useCallback((el: HTMLInputElement | null) => {
    own.current = el
    if (typeof ref === 'function') ref(el)
    else if (ref) ref.current = el
  }, [ref])

  // Selecting on focus is undone by the click that gave the focus, as the
  // button comes up and drops the caret where it was pressed. That one
  // button release is skipped; a later click places the caret as usual.
  const pressed = useRef(false)
  const selects = !multiline && (money || holdsNumber(input.type, input.inputMode))
  const formats = money || tel
  const events: Partial<InputHTMLAttributes<HTMLInputElement>> = {}
  if (selects) {
    events.onMouseDown = (e: MouseEvent<HTMLInputElement>) => {
      pressed.current = document.activeElement !== e.currentTarget
      input.onMouseDown?.(e)
    }
    events.onMouseUp = (e: MouseEvent<HTMLInputElement>) => {
      if (pressed.current) e.preventDefault()
      pressed.current = false
      input.onMouseUp?.(e)
    }
  }
  if (selects || formats) {
    events.onFocus = (e: FocusEvent<HTMLInputElement>) => {
      const el = e.currentTarget
      if (formats) {
        setFocused(true)
        // The plain figure goes in before it is selected, so the render
        // that follows finds it there and leaves the selection alone.
        // Putting it in moves the caret to the end, so a field the keyboard
        // reached all selected (Tab) is selected again: what is typed next
        // replaces the old number instead of joining it.
        if (controlled && el.value !== plain) {
          const whole = el.value !== '' && el.selectionStart === 0 && el.selectionEnd === el.value.length
          el.value = plain
          if (whole) selectAll(el)
        }
      }
      if (selects && el.value !== '' && !el.readOnly) {
        selectAll(el)
        // A phone places the caret after the focus lands; select again
        // once it has, unless typing has already begun.
        const held = el.value
        requestAnimationFrame(() => { if (document.activeElement === el && el.value === held) selectAll(el) })
      }
      input.onFocus?.(e)
    }
    events.onBlur = (e: FocusEvent<HTMLInputElement>) => {
      if (formats) setFocused(false)
      if (tel) setLeft(true)
      input.onBlur?.(e)
    }
  }

  const shared = {
    id: controlId,
    className: 'fhc-field__control',
    required: required || undefined,
    'aria-required': required ? true : undefined,
    'aria-invalid': hasError ? true : undefined,
    'aria-describedby': describedBy
  }

  return (
    <div className={cx('fhc-field', hasError && 'is-invalid', control.disabled && 'is-disabled', className)}>
      {required ? (
        // The mark sits beside the label, not in it, so the label reads
        // exactly the field's name wherever it is matched.
        <div className="fhc-field__head">
          <label className="fhc-field__label" htmlFor={controlId}>{label}</label>
          <span className="fhc-field__required" aria-hidden="true">Required</span>
        </div>
      ) : (
        <label className="fhc-field__label" htmlFor={controlId}>
          {label}
        </label>
      )}
      {multiline ? (
        <textarea
          ref={ref as Ref<HTMLTextAreaElement>}
          rows={3}
          {...(control as TextareaHTMLAttributes<HTMLTextAreaElement>)}
          {...shared}
          className={cx(shared.className, 'fhc-field__control--multiline')}
        />
      ) : (
        money ? (
          <div className="fhc-field__box">
            <span className="fhc-field__prefix" aria-hidden="true">$</span>
            <input
              ref={setRefs}
              type="text"
              {...input}
              value={shown}
              {...events}
              {...shared}
              className={cx(shared.className, 'fhc-field__control--money')}
            />
          </div>
        ) : (
          <input
            ref={setRefs}
            type="text"
            {...input}
            {...(controlled ? { value: shown } : null)}
            {...events}
            {...shared}
          />
        )
      )}
      {/* Polite, so an error that appears after a save attempt is read out
          without cutting off what the screen reader is saying. */}
      <div className="fhc-field__message" aria-live="polite">
        {hasError ? (
          <p id={messageId} className="fhc-field__error">
            <Icon icon={CircleAlert} size={18} />
            <span>{shownError}</span>
          </p>
        ) : message != null && message !== false ? (
          <p id={messageId} className="fhc-field__helper">{helper}</p>
        ) : null}
      </div>
    </div>
  )
})

export default Field
