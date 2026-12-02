// Turning an iPad between 820 and 1180 px wide, or dragging a window or a
// split view across 900 px, swaps a screen's phone layout for its desktop
// one (useIsDesktop). The field being typed in is taken off the page with
// the old layout, and the focus with it, so the caret is gone and the
// keyboard closes (craft-wide-13). What was typed is kept by the screen;
// this puts the focus and the caret back on the same field in the new
// layout once it is drawn.
//
// The same field is found by its name: data-focus-key when the two layouts
// word it differently, else its aria-label, its label's words, its name or
// its placeholder.

type Field = HTMLInputElement | HTMLTextAreaElement

const TYPED = new Set(['text', 'search', 'email', 'tel', 'url', 'number', 'password'])

/** How long the new layout may take to draw (a lazy desktop build), in ms. */
export const SWAP_WATCH_MS = 2000

export type FieldFacts = {
  tag: string
  type?: string
  focusKey?: string | null
  ariaLabel?: string | null
  labelText?: string | null
  name?: string | null
  placeholder?: string | null
}

/** The name two layouts share for one field, or null for anything that is not a typed field. */
export function fieldKey(facts: FieldFacts): string | null {
  const tag = facts.tag.toLowerCase()
  if (tag !== 'textarea' && !(tag === 'input' && TYPED.has((facts.type || 'text').toLowerCase()))) return null
  const words = [facts.focusKey, facts.ariaLabel, facts.labelText, facts.name, facts.placeholder]
    .map((w) => (w || '').replace(/\s+/g, ' ').trim())
    .find(Boolean)
  return words ? `${tag}|${words}` : null
}

function factsOf(el: Element): FieldFacts {
  const field = el as Field
  return {
    tag: el.tagName,
    type: el instanceof HTMLInputElement ? el.type : undefined,
    focusKey: el.getAttribute('data-focus-key'),
    ariaLabel: el.getAttribute('aria-label'),
    labelText: field.labels?.[0]?.textContent,
    name: el.getAttribute('name'),
    placeholder: el.getAttribute('placeholder')
  }
}

function twinOf(key: string): Field | null {
  for (const el of document.querySelectorAll<Field>('input, textarea')) {
    if (el.disabled || el.getClientRects().length === 0) continue
    if (fieldKey(factsOf(el)) === key) return el
  }
  return null
}

let watch = 0

/**
 * Call as the width crosses, before the new layout is drawn. When the
 * focused field leaves the page, its twin in the new layout takes the
 * focus and the caret. Nothing happens when the field stays, or when the
 * person moves on to something else first.
 */
export function holdFocusThroughSwap() {
  if (typeof document === 'undefined') return
  const field = document.activeElement
  if (!field || !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
  const key = fieldKey(factsOf(field))
  if (!key) return
  let start: number | null = null
  let end: number | null = null
  try { start = field.selectionStart; end = field.selectionEnd } catch { /* a field with no caret */ }
  const mine = ++watch
  const until = performance.now() + SWAP_WATCH_MS
  const step = () => {
    if (mine !== watch) return
    const now = document.activeElement
    const idle = !now || now === document.body
    if (field.isConnected) {
      // Still on the page: the layout has not changed yet, or kept it.
      if (now !== field && !idle) return
    } else {
      if (!idle) return
      const twin = twinOf(key)
      if (twin) {
        twin.focus({ preventScroll: false })
        try { if (start != null && end != null) twin.setSelectionRange(start, end) } catch { /* a field with no caret */ }
        return
      }
    }
    if (performance.now() < until) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
