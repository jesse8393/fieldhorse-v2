// A number field that starts filled (Quantity 1, Rate 0) is typed over, not
// typed after: its content is selected when it takes focus, so 12 reads 12
// and not 112, and 850 reads 850 and not 0850 (forms-3).
//
// select() inside the focus event is not enough on its own. A tap or click
// places the caret after focus has run, which drops the selection, and iOS
// does the same a moment later. So the field is selected again once the
// focus event is over, and the first pointer release after focus keeps the
// selection instead of placing a caret. A second tap in a field that already
// has focus places the caret as usual.

import type { FocusEvent, MouseEvent } from 'react'

const focusedAt = new WeakMap<HTMLInputElement, number>()
// A release this long after the focus belongs to a later tap.
const SAME_TAP_MS = 600

function selectAll(el: HTMLInputElement) {
  try { el.select() } catch { /* a field that cannot hold a selection */ }
}

function onFocus(e: FocusEvent<HTMLInputElement>) {
  const el = e.currentTarget
  focusedAt.set(el, Date.now())
  selectAll(el)
  // Once a key is down the person is typing over it: leave the field be.
  let typed = false
  const typing = () => { typed = true; focusedAt.delete(el) }
  el.addEventListener('keydown', typing, { once: true })
  window.setTimeout(() => {
    el.removeEventListener('keydown', typing)
    if (!typed && document.activeElement === el) selectAll(el)
  }, 0)
}

function onMouseUp(e: MouseEvent<HTMLInputElement>) {
  const el = e.currentTarget
  const at = focusedAt.get(el)
  focusedAt.delete(el)
  if (at === undefined || Date.now() - at > SAME_TAP_MS) return
  e.preventDefault()
  selectAll(el)
}

/** Spread on an input: its content is selected on focus by tap, click or Tab. */
export const selectOnFocus = { onFocus, onMouseUp }
