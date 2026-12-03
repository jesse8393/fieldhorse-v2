import { forwardRef, useId, useState, type Ref } from 'react'
import { Field } from '../../components/fh'
import type { FieldInputProps } from '../../components/fh'

export type PasswordFieldProps = Omit<FieldInputProps, 'type' | 'multiline'>

// A password field with a Show button inside its right edge, on the field
// itself and never a pop up. Typing a password on a phone outdoors goes
// wrong often; one tap shows what was typed. The input keeps its
// autocomplete, so a password manager still fills and saves it, and the
// phone neither capitalizes nor corrects it while it shows as text.
const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(function PasswordField({ id, disabled, ...props }, ref) {
  const autoId = useId()
  const inputId = id ?? `fha-pw-${autoId}`
  const [shown, setShown] = useState(false)

  return (
    <div className="fha-pw">
      <Field
        ref={ref as Ref<HTMLInputElement | HTMLTextAreaElement>}
        id={inputId}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        disabled={disabled}
        {...props}
        type={shown ? 'text' : 'password'}
      />
      <button
        type="button"
        className="fha-pw__toggle"
        aria-controls={inputId}
        disabled={disabled}
        // A tap keeps the focus, and a phone's keyboard, in the field.
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => setShown((value) => !value)}
      >
        {shown ? 'Hide' : 'Show'}
        <span className="fhc-vh"> password</span>
      </button>
    </div>
  )
})

export default PasswordField
