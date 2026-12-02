// What the Return key does in a create form on a phone. A form saves when
// Return is pressed in any one line field, which on a phone keyboard turned
// a half typed name into a saved record. Here Return moves to the next field
// to type in, as the keyboard's Next key does in other apps, and saves only
// from the last one, or when every field already holds something. A desk
// keyboard keeps Enter to save. A box of several lines keeps Return as a new
// line.

const NOT_ONE_LINE = ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']
const TYPED = ['text', 'search', 'tel', 'url', 'email', 'password', 'number']

type TypingField = HTMLInputElement | HTMLTextAreaElement

/** True when the person types on glass: a phone or a tablet. */
export function touchKeyboard(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
}

function oneLine(el: EventTarget | null): el is HTMLInputElement {
  return el instanceof HTMLInputElement && !NOT_ONE_LINE.includes(el.type)
}

/** The fields of a form a keyboard types into, in the order they are shown. */
export function typingFields(form: HTMLFormElement): TypingField[] {
  return Array.from(form.querySelectorAll<TypingField>('input, textarea')).filter((el) => {
    if (el.disabled || el.readOnly || el.getClientRects().length === 0) return false
    return el instanceof HTMLTextAreaElement || TYPED.includes(el.type)
  })
}

/** The next field to type in after this one, filled or not. */
export function fieldAfter(target: HTMLInputElement): TypingField | null {
  if (!target.form) return null
  return typingFields(target.form).find((field) => target.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING) ?? null
}

/**
 * The field Return moves to from this one, or null when Return does what
 * it always did: save from the last field or from a form with nothing left
 * to fill, and start a new line in a box of several lines.
 */
export function fieldAfterReturn(target: EventTarget | null): TypingField | null {
  if (!oneLine(target) || !target.form) return null
  if (typingFields(target.form).every((field) => field.value.trim() !== '')) return null
  return fieldAfter(target)
}

// The fields this file labelled, so a field that names its own key (a
// search box) keeps it.
const labelled = new WeakSet<Element>()

/** Labels the phone keyboard's Return key for what it will do now: next, or done. */
export function labelReturnKey(target: EventTarget | null) {
  if (!oneLine(target) || !target.form || !touchKeyboard()) return
  if (target.hasAttribute('enterkeyhint') && !labelled.has(target)) return
  labelled.add(target)
  target.enterKeyHint = fieldAfterReturn(target) ? 'next' : 'done'
}
