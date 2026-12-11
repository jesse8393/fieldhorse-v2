// Desktop shortcut labels that follow the keyboard in front of the person
// (PHASE8_PLAN.md Task 13, D33), and the shell's own keys (craft-wide-9). The command key is ⌘ on a Mac and Ctrl
// everywhere else, so the sidebar prints "⌘J" or "Ctrl J" (no dash, per
// the copy rules), says "Command J" or "Control J" to a screen reader,
// and declares "Meta+J" or "Control+J" in aria-keyshortcuts. The handlers
// themselves (the Capture screen for J, CommandPalette for K) accept either
// modifier, so only the label changes by platform. The palette's job
// shortcuts (lib/paletteActions.ts) read the same platform test: Control
// plus Option on a Mac, Alt elsewhere. The older desktop search bars
// print their K the same way (components/desktop/PaletteKeyCap.tsx).

import { isNativeShell } from './nativeShell.ts'

export type ShortcutEnv = { userAgent?: string }

export type DesktopShortcut = {
  /** The keys as printed on the key cap, such as "⌘J" or "Ctrl J". */
  keys: string
  /** What a screen reader says, such as "Command J" or "Control J". */
  spoken: string
  /** The aria-keyshortcuts value, such as "Meta+J" or "Control+J". */
  combo: string
}

/** The browser's environment, or nothing outside a browser (tests, SSR). */
export function browserEnv(): ShortcutEnv {
  return typeof navigator === 'undefined' ? {} : { userAgent: navigator.userAgent }
}

/** True on a Mac, or an iPad or iPhone, where the command key is ⌘. */
export function isMacLike(env: ShortcutEnv = {}): boolean {
  return /Macintosh|iPad|iPhone|iPod/.test(env.userAgent ?? '')
}

/** The command key plus one letter, labelled for the platform in `env`. */
export function desktopShortcut(letter: string, env: ShortcutEnv = {}): DesktopShortcut {
  const key = letter.toUpperCase()
  return isMacLike(env)
    ? { keys: `⌘${key}`, spoken: `Command ${key}`, combo: `Meta+${key}` }
    : { keys: `Ctrl ${key}`, spoken: `Control ${key}`, combo: `Control+${key}` }
}

/**
 * A label with its keys, such as "Search (⌘K)", or with `form` 'spoken'
 * "Capture (Command J)". Inside the phone app it is the label alone: there
 * is no keyboard to press them on, and a phone that names a computer's
 * keys reads as a web page (native-feel-13).
 */
export function withKeys(label: string, shortcut: DesktopShortcut, form: 'keys' | 'spoken' = 'keys'): string {
  return isNativeShell() ? label : `${label} (${shortcut[form]})`
}

/**
 * A label with its single keys, such as "New (N)" or "Jobs (G then J)",
 * while the single key shortcuts are on; the label alone inside the phone
 * app or with them off (craft-wide-9).
 */
export function withLetters(label: string, letters: string): string {
  return isNativeShell() || !singleKeyShortcutsOn() ? label : `${label} (${letters})`
}

/** The aria-keyshortcuts value, or none inside the phone app (see withKeys). */
export function keysCombo(shortcut: DesktopShortcut): string | undefined {
  return isNativeShell() ? undefined : shortcut.combo
}

// Input types that take no typing; a shortcut pressed on one still runs.
const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])

/**
 * True when a key press lands where the person is typing: a text input, a
 * textarea, a select or editable text. The app's own shortcuts stay out of
 * those, so Control J never takes someone off a half typed form (D09).
 */
export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  const el = target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null | undefined
  if (!el || typeof el.tagName !== 'string') return false
  const tag = el.tagName.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') return !NON_TEXT_INPUTS.has(String(el.type || 'text').toLowerCase())
  return el.isContentEditable === true
}

// ---- The shell's keys (craft-wide-9) ---------------------------------------
// Slash opens search, question mark opens the list of shortcuts (a screen,
// /shortcuts, never a pop up), and Escape leaves a full screen flow the
// way its Back control does. N starts New, G then a letter goes to a tab
// (GO_TO), and J and K, or the arrows once a row has the focus, move
// through a list's rows; Enter opens the row, as it opens any link. The
// app shell listens; shellKeyAction() below is the whole rule, so it is
// unit tested. None of them fires while the person types in a field:
// there Escape first leaves the field, and the next Escape leaves the
// screen. What was typed into a create form stays in its draft
// (lib/drafts.ts), so Escape never costs typing.

/** The screens that took the place of pop ups and forms: Escape leaves them like Back. */
const FLOW_PATHS = new Set(['/new', '/search', '/workspace', '/notifications', '/capture', '/compose', '/shortcuts', '/clients/merge', '/team/invite', '/sub-portal/profile'])
const FLOW_PATTERNS = [
  /^\/[a-z-]+\/new$/,
  /^\/schedule\/[^/]+\/edit$/,
  /^\/quotes\/[^/]+\/(terms|preview|approve)$/,
  /^\/invoices\/[^/]+\/(payment|edit|remind)$/,
  /^\/jobs\/[^/]+\/(payment|complete|partner|more|follow-up)$/,
  /^\/clients\/[^/]+\/statement$/,
]

/** True on a full screen flow, where Escape acts as Back. */
export function isFlowPath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return FLOW_PATHS.has(path) || FLOW_PATTERNS.some((re) => re.test(path))
}

export type ShellKeyEvent = {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  repeat?: boolean
  isComposing?: boolean
  defaultPrevented?: boolean
}

/** G then one of these letters goes to that tab of the bar. */
export const GO_TO = {
  t: 'today',
  j: 'jobs',
  m: 'money',
  s: 'schedule',
  i: 'inbox',
  c: 'customers',
  r: 'reports',
} as const

export type GoPlace = (typeof GO_TO)[keyof typeof GO_TO]

/** How long the shell waits for the letter after G, in ms. */
export const GO_WAIT_MS = 1500

export type ShellKeyContext = {
  pathname: string
  /** The key landed in a field the person types in (isTypingTarget). */
  typing: boolean
  /** That field has a list open (aria-expanded), which Escape closes first. */
  expanded?: boolean
  /** A dialog (the command palette) is open and owns the keys. */
  dialogOpen: boolean
  /** The single key shortcuts are on (singleKeyShortcutsOn). */
  singleKeys: boolean
  /** G was pressed a moment ago (GO_WAIT_MS) and the shell waits for the letter. */
  goPending?: boolean
  /** The focus is on a row of a list (listRows), so the arrows move to the next one. */
  onRow?: boolean
}

export type ShellKeyAction = 'search' | 'shortcuts' | 'back' | 'leave-field' | 'new' | 'go-prefix' | `go:${GoPlace}` | 'next-row' | 'prev-row' | null

/** What the shell does with a key press, or null to leave it alone. */
export function shellKeyAction(e: ShellKeyEvent, ctx: ShellKeyContext): ShellKeyAction {
  // A held key repeats: only its first press counts, so a held Escape
  // leaves one screen, not a chain of them.
  if (e.defaultPrevented || e.isComposing || e.repeat || ctx.dialogOpen) return null
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  if (e.key === 'Escape') {
    if (!isFlowPath(ctx.pathname)) return null
    if (ctx.typing) return ctx.expanded ? null : 'leave-field'
    return 'back'
  }
  if (ctx.typing) return null
  // The arrows type no character, so they work with the single keys off.
  if (ctx.onRow && e.key === 'ArrowDown') return 'next-row'
  if (ctx.onRow && e.key === 'ArrowUp') return 'prev-row'
  if (!ctx.singleKeys) return null
  if (ctx.goPending) {
    const place = (GO_TO as Record<string, GoPlace | undefined>)[e.key]
    return place ? `go:${place}` : null
  }
  if (e.key === '/') return 'search'
  if (e.key === '?') return 'shortcuts'
  if (e.key === 'n') return 'new'
  if (e.key === 'g') return 'go-prefix'
  if (e.key === 'j') return 'next-row'
  if (e.key === 'k') return 'prev-row'
  return null
}

/**
 * The rows of the lists on the screen, in order: each list row's first
 * link (a row that opens a record is a link), a table row's included, and
 * every fh Row's main link. The bar, tab strips and the page header are
 * not lists. J, K and the arrows move the focus through these.
 */
export function listRows(root: ParentNode): HTMLElement[] {
  const rows: HTMLElement[] = []
  const seen = new Set<Element>()
  for (const link of Array.from(root.querySelectorAll<HTMLElement>('a[href]'))) {
    const row = link.matches('.fhc-row__main') ? link : link.closest('li, tr, [role="row"]')
    if (!row || seen.has(row)) continue
    if (link.closest('nav, [role="tablist"], [role="toolbar"], header, thead')) continue
    if (link.getClientRects().length === 0) continue
    seen.add(row)
    rows.push(link)
  }
  return rows
}

// A key that types a character can fire by accident for someone who
// speaks to their computer (WCAG 2.1.4), so the single key shortcuts can
// be turned off on the shortcuts screen. Kept per device.
const SINGLE_KEYS = 'fh:single-key-shortcuts'

/** True unless the person turned the single key shortcuts off on this device. */
export function singleKeyShortcutsOn(): boolean {
  try { return localStorage.getItem(SINGLE_KEYS) !== 'off' } catch { return true }
}

export function setSingleKeyShortcuts(on: boolean): void {
  try {
    if (on) localStorage.removeItem(SINGLE_KEYS)
    else localStorage.setItem(SINGLE_KEYS, 'off')
  } catch { /* storage blocked: the setting lasts for this page only */ }
}

export type ShortcutRow = { keys: { text: string; label?: string }[]; what: string; detail?: string }
export type ShortcutGroup = { title: string; rows: ShortcutRow[] }

/** Every key the app answers, as the shortcuts screen lists them, printed for this keyboard. */
export function shortcutList(env: ShortcutEnv = {}): ShortcutGroup[] {
  const k = desktopShortcut('K', env)
  const j = desktopShortcut('J', env)
  const mac = isMacLike(env)
  const mod = mac ? { text: '⌃⌥', label: 'Control Option' } : { text: 'Alt' }
  return [
    {
      title: 'Anywhere',
      rows: [
        { keys: [{ text: '/', label: 'Slash' }], what: 'Search' },
        { keys: [{ text: '?', label: 'Question mark' }], what: 'This list of shortcuts' },
        { keys: [{ text: k.keys, label: k.spoken }], what: 'Search everything', detail: 'Works while you type, too.' },
        { keys: [{ text: j.keys, label: j.spoken }], what: 'Capture' },
        { keys: [{ text: 'esc', label: 'Escape' }], what: 'Leave this screen, like Back', detail: 'On a form or a full screen step. In a field, the first press leaves the field. What you typed stays in the draft.' },
        { keys: [{ text: 'N' }], what: 'New', detail: 'A lead, a quote, a job, an invoice or a customer.' },
      ],
    },
    {
      title: 'Go to',
      rows: [
        { keys: [{ text: 'G' }, { text: 'T' }], what: 'Go to Today' },
        { keys: [{ text: 'G' }, { text: 'J' }], what: 'Go to Jobs' },
        { keys: [{ text: 'G' }, { text: 'M' }], what: 'Go to Money' },
        { keys: [{ text: 'G' }, { text: 'S' }], what: 'Go to Schedule' },
        { keys: [{ text: 'G' }, { text: 'I' }], what: 'Go to Inbox' },
        { keys: [{ text: 'G' }, { text: 'C' }], what: 'Go to Customers' },
        { keys: [{ text: 'G' }, { text: 'R' }], what: 'Go to Reports' },
      ],
    },
    {
      title: 'In a list',
      rows: [
        { keys: [{ text: 'J' }, { text: 'K' }], what: 'Move through a list', detail: 'Down and up. Once a row is highlighted, the arrows move too.' },
        { keys: [{ text: '↵', label: 'Enter' }], what: 'Open the highlighted row' },
      ],
    },
    {
      title: 'In search',
      rows: [
        { keys: [{ text: '↑', label: 'Up arrow' }, { text: '↓', label: 'Down arrow' }], what: 'Move through the results' },
        { keys: [{ text: '↵', label: 'Enter' }], what: 'Open the highlighted result' },
        { keys: [{ text: 'esc', label: 'Escape' }], what: 'Close search' },
        { keys: [mod, { text: 'I' }], what: 'Create an invoice for the highlighted job' },
        { keys: [mod, { text: 'M' }], what: 'Message the highlighted job' },
        { keys: [mod, { text: 'N' }], what: 'Add a note to the highlighted job' },
      ],
    },
  ]
}
