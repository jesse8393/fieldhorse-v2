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

/**
 * An amount as a money field shows it when it is not being typed in:
 * 125000 reads 125,000.00 and 1240.5 reads 1,240.50. The figure itself is
 * never rounded, and anything that is not a plain figure shows as typed.
 */
export function groupMoney(raw: string): string {
  const parts = /^(-?)(\d*)(?:\.(\d*))?$/.exec(raw.trim())
  if (!parts || (!parts[2] && !parts[3])) return raw
  const whole = (parts[2].replace(/^0+(?=\d)/, '') || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${parts[1]}${whole}.${(parts[3] ?? '').padEnd(2, '0')}`
}

export type KeyboardHints = {
  autoCapitalize?: string
  autoCorrect?: string
  spellCheck?: boolean
  inputMode?: 'email' | 'tel' | 'url'
}

// Labels for a person's or a company's name, or a street address, whose
// every word starts with a capital (forms-21).
const PROPER = /\b(name|company|address|street|city)\b|\bapproved by\b|\bsigned by\b/i
const NOT_PROPER = /e-?mail|\bweb|\burl\b|\bsite\b(?! address)|\bfile\b/i

/**
 * What a field asks of the phone keyboard, from its type and label: words
 * capitalised for names, companies and addresses; the email, phone or web
 * keyboard, with no capitals and no correction, for those fields. A
 * screen's own props always win over these.
 */
export function keyboardHints(type: string | undefined, label: unknown): KeyboardHints {
  if (type === 'email') return { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, inputMode: 'email' }
  if (type === 'url') return { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, inputMode: 'url' }
  if (type === 'tel') return { autoCorrect: 'off', spellCheck: false, inputMode: 'tel' }
  if (type && type !== 'text' && type !== 'search') return {}
  const text = typeof label === 'string' ? label : ''
  return PROPER.test(text) && !NOT_PROPER.test(text) ? { autoCapitalize: 'words' } : {}
}
