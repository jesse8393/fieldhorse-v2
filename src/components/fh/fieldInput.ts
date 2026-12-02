// How a Field's input behaves, kept apart from the component so it can be
// tested without a browser. Field.tsx reads these; screens never need to.

/** A field that holds a number: an amount, a count, a length in minutes. */
export function holdsNumber(type: string | undefined, inputMode: string | undefined): boolean {
  return type === 'number' || inputMode === 'decimal' || inputMode === 'numeric'
}

/**
 * Selects everything in a field, so what is typed next replaces it. A
 * number input has no selection range of its own, so it takes select().
 */
export function selectAll(el: HTMLInputElement) {
  try {
    el.setSelectionRange(0, el.value.length)
  } catch {
    el.select()
  }
}
