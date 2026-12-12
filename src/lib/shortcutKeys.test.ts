import { describe, expect, it, vi } from 'vitest'
import { GO_TO, desktopShortcut, isFlowPath, isMacLike, isTypingTarget, setSingleKeyShortcuts, shellKeyAction, shortcutList, singleKeyShortcutsOn } from './shortcutKeys.ts'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0'

describe('isMacLike', () => {
  it('is true for a Mac and false elsewhere or when unknown', () => {
    expect(isMacLike({ userAgent: MAC })).toBe(true)
    expect(isMacLike({ userAgent: LINUX })).toBe(false)
    expect(isMacLike({ userAgent: WINDOWS })).toBe(false)
    expect(isMacLike()).toBe(false)
  })
})

describe('desktopShortcut', () => {
  it('prints Cmd J on a Mac and Ctrl J everywhere else, with a spoken form and the aria combo', () => {
    expect(desktopShortcut('J', { userAgent: MAC })).toEqual({ keys: '⌘J', spoken: 'Command J', combo: 'Meta+J' })
    expect(desktopShortcut('J', { userAgent: LINUX })).toEqual({ keys: 'Ctrl J', spoken: 'Control J', combo: 'Control+J' })
    expect(desktopShortcut('J', { userAgent: WINDOWS })).toEqual({ keys: 'Ctrl J', spoken: 'Control J', combo: 'Control+J' })
    expect(desktopShortcut('J')).toEqual({ keys: 'Ctrl J', spoken: 'Control J', combo: 'Control+J' })
  })

  it('upper cases the letter and serves the Search shortcut the same way', () => {
    expect(desktopShortcut('k', { userAgent: MAC })).toEqual({ keys: '⌘K', spoken: 'Command K', combo: 'Meta+K' })
    expect(desktopShortcut('k', { userAgent: LINUX }).keys).toBe('Ctrl K')
  })

  it('never prints a dash', () => {
    for (const ua of [MAC, LINUX]) {
      const s = desktopShortcut('J', { userAgent: ua })
      expect(`${s.keys} ${s.spoken}`).not.toMatch(/[-–—]/)
    }
  })
})

// D09: an app shortcut pressed while the person types in a field belongs to
// the field, so Control J or N never takes them off a half typed form.
describe('isTypingTarget', () => {
  const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, ...extra }) as unknown as EventTarget

  it('is true in a text input, a textarea, a select and editable text', () => {
    expect(isTypingTarget(el('INPUT', { type: 'text' }))).toBe(true)
    expect(isTypingTarget(el('INPUT', { type: 'search' }))).toBe(true)
    expect(isTypingTarget(el('INPUT', { type: 'email' }))).toBe(true)
    expect(isTypingTarget(el('INPUT', { type: 'date' }))).toBe(true)
    expect(isTypingTarget(el('INPUT', { type: '' }))).toBe(true)
    expect(isTypingTarget(el('TEXTAREA'))).toBe(true)
    expect(isTypingTarget(el('SELECT'))).toBe(true)
    expect(isTypingTarget(el('DIV', { isContentEditable: true }))).toBe(true)
  })

  it('is false on buttons, links, check boxes and the page itself', () => {
    expect(isTypingTarget(el('BUTTON'))).toBe(false)
    expect(isTypingTarget(el('A'))).toBe(false)
    expect(isTypingTarget(el('INPUT', { type: 'checkbox' }))).toBe(false)
    expect(isTypingTarget(el('INPUT', { type: 'radio' }))).toBe(false)
    expect(isTypingTarget(el('INPUT', { type: 'submit' }))).toBe(false)
    expect(isTypingTarget(el('BODY', { isContentEditable: false }))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
    expect(isTypingTarget({} as EventTarget)).toBe(false)
  })
})

// craft-wide-9: slash, question mark and Escape, never while typing.
describe('shellKeyAction', () => {
  const key = (k: string, extra: Partial<Parameters<typeof shellKeyAction>[0]> = {}) => ({ key: k, altKey: false, ctrlKey: false, metaKey: false, ...extra })
  const on = { pathname: '/jobs', typing: false, dialogOpen: false, singleKeys: true }

  it('opens search on slash and the shortcuts list on question mark', () => {
    expect(shellKeyAction(key('/'), on)).toBe('search')
    expect(shellKeyAction(key('?'), on)).toBe('shortcuts')
    expect(shellKeyAction(key('x'), on)).toBeNull()
  })

  // The rest of craft-wide-9: N starts New, G then a letter goes to a tab,
  // and J, K and the arrows move through a list's rows (Enter opens one,
  // as it opens any link).
  it('starts New on n and goes to a tab on g then a letter', () => {
    expect(shellKeyAction(key('n'), on)).toBe('new')
    expect(shellKeyAction(key('g'), on)).toBe('go-prefix')
    for (const [letter, place] of Object.entries(GO_TO)) {
      expect(shellKeyAction(key(letter), { ...on, goPending: true }), letter).toBe(`go:${place}`)
    }
    // A letter that names no tab ends the wait and does nothing.
    expect(shellKeyAction(key('x'), { ...on, goPending: true })).toBeNull()
    // Without the g first, j moves through the list instead.
    expect(shellKeyAction(key('j'), on)).toBe('next-row')
  })

  it('moves through a list on j and k, and on the arrows once a row has the focus', () => {
    expect(shellKeyAction(key('j'), on)).toBe('next-row')
    expect(shellKeyAction(key('k'), on)).toBe('prev-row')
    expect(shellKeyAction(key('ArrowDown'), { ...on, onRow: true })).toBe('next-row')
    expect(shellKeyAction(key('ArrowUp'), { ...on, onRow: true })).toBe('prev-row')
    // Off a row the arrows scroll the page as they always did.
    expect(shellKeyAction(key('ArrowDown'), on)).toBeNull()
    expect(shellKeyAction(key('ArrowUp'), on)).toBeNull()
    // Never while typing, nor with a modifier.
    for (const k of ['n', 'g', 'j', 'k']) {
      expect(shellKeyAction(key(k), { ...on, typing: true }), k).toBeNull()
      expect(shellKeyAction(key(k, { ctrlKey: true }), on), k).toBeNull()
      expect(shellKeyAction(key(k, { metaKey: true }), on), k).toBeNull()
    }
    expect(shellKeyAction(key('t'), { ...on, goPending: true, typing: true })).toBeNull()
    expect(shellKeyAction(key('ArrowDown'), { ...on, onRow: true, typing: true })).toBeNull()
  })

  it('leaves the keys alone while typing, with a modifier, in a dialog, mid composition or held down', () => {
    expect(shellKeyAction(key('/'), { ...on, typing: true })).toBeNull()
    expect(shellKeyAction(key('?'), { ...on, typing: true })).toBeNull()
    expect(shellKeyAction(key('/', { ctrlKey: true }), on)).toBeNull()
    expect(shellKeyAction(key('/', { metaKey: true }), on)).toBeNull()
    expect(shellKeyAction(key('/', { altKey: true }), on)).toBeNull()
    expect(shellKeyAction(key('/'), { ...on, dialogOpen: true })).toBeNull()
    expect(shellKeyAction(key('/', { isComposing: true }), on)).toBeNull()
    expect(shellKeyAction(key('/', { repeat: true }), on)).toBeNull()
    expect(shellKeyAction(key('/', { defaultPrevented: true }), on)).toBeNull()
  })

  it('honours single key shortcuts turned off, but keeps Escape and the arrows', () => {
    expect(shellKeyAction(key('/'), { ...on, singleKeys: false })).toBeNull()
    expect(shellKeyAction(key('?'), { ...on, singleKeys: false })).toBeNull()
    for (const k of ['n', 'g', 'j', 'k']) expect(shellKeyAction(key(k), { ...on, singleKeys: false }), k).toBeNull()
    expect(shellKeyAction(key('t'), { ...on, singleKeys: false, goPending: true })).toBeNull()
    expect(shellKeyAction(key('ArrowDown'), { ...on, singleKeys: false, onRow: true })).toBe('next-row')
    expect(shellKeyAction(key('Escape'), { ...on, pathname: '/leads/new', singleKeys: false })).toBe('back')
  })

  it('makes Escape act as Back on a flow, after leaving the field', () => {
    for (const pathname of ['/new', '/leads/new', '/quotes/q-1/preview', '/invoices/i-1/payment', '/jobs/c-1/payment', '/search', '/workspace', '/notifications', '/capture', '/schedule/new', '/quotes/q-1/terms', '/shortcuts', '/clients/cl-1/statement']) {
      expect(shellKeyAction(key('Escape'), { ...on, pathname }), pathname).toBe('back')
      expect(shellKeyAction(key('Escape'), { ...on, pathname, typing: true })).toBe('leave-field')
    }
    expect(shellKeyAction(key('Escape'), { ...on, pathname: '/leads/new', typing: true, expanded: true })).toBeNull()
    expect(shellKeyAction(key('Escape', { defaultPrevented: true }), { ...on, pathname: '/leads/new' })).toBeNull()
    expect(shellKeyAction(key('Escape'), { ...on, pathname: '/leads/new', dialogOpen: true })).toBeNull()
  })

  // A held Escape repeats; each repeat used to press Back again, so one
  // hold walked back through a chain of flows.
  it('ignores a held Escape after its first press', () => {
    expect(shellKeyAction(key('Escape', { repeat: true }), { ...on, pathname: '/new' })).toBeNull()
    expect(shellKeyAction(key('Escape', { repeat: true }), { ...on, pathname: '/leads/new', typing: true })).toBeNull()
  })

  it('leaves Escape alone on a list or a record', () => {
    for (const pathname of ['/', '/jobs', '/jobs/c-1', '/quotes/q-1', '/invoices/i-1', '/clients', '/schedule', '/settings']) {
      expect(isFlowPath(pathname), pathname).toBe(false)
      expect(shellKeyAction(key('Escape'), { ...on, pathname })).toBeNull()
    }
  })
})

describe('shortcutList', () => {
  it('prints the keys for the keyboard in front of the person', () => {
    const mac = shortcutList({ userAgent: MAC }).flatMap((g) => g.rows)
    expect(mac.find((r) => r.what === 'Search everything')?.keys[0].text).toBe('⌘K')
    expect(mac.find((r) => r.what === 'Capture')?.keys[0].text).toBe('⌘J')
    expect(mac.find((r) => r.what.startsWith('Create an invoice'))?.keys[0].text).toBe('⌃⌥')
    const pc = shortcutList({ userAgent: WINDOWS }).flatMap((g) => g.rows)
    expect(pc.find((r) => r.what === 'Search everything')?.keys[0].text).toBe('Ctrl K')
    expect(pc.find((r) => r.what.startsWith('Create an invoice'))?.keys[0].text).toBe('Alt')
  })

  it('lists New, the tabs and moving through a list', () => {
    const rows = shortcutList({ userAgent: MAC }).flatMap((g) => g.rows)
    expect(rows.find((r) => r.what === 'New')?.keys.map((k) => k.text)).toEqual(['N'])
    expect(rows.find((r) => r.what === 'Go to Jobs')?.keys.map((k) => k.text)).toEqual(['G', 'J'])
    expect(rows.find((r) => r.what === 'Go to Today')?.keys.map((k) => k.text)).toEqual(['G', 'T'])
    expect(rows.find((r) => r.what === 'Move through a list')?.keys.map((k) => k.text)).toEqual(['J', 'K'])
    expect(rows.find((r) => r.what === 'Open the highlighted row')?.keys.map((k) => k.text)).toEqual(['↵'])
  })

  it('lists only the tabs the bar carries', () => {
    const rows = shortcutList({ userAgent: MAC }, [{ letter: 't', label: 'Crew' }, { letter: 'j', label: 'Jobs' }]).flatMap((g) => g.rows)
    expect(rows.filter((r) => r.what.startsWith('Go to')).map((r) => r.what)).toEqual(['Go to Crew', 'Go to Jobs'])
    expect(rows.find((r) => r.what === 'Go to Crew')?.keys.map((k) => k.text)).toEqual(['G', 'T'])
  })
})

describe('single key shortcuts setting', () => {
  it('is on by default, turns off and on, and survives blocked storage', () => {
    const items = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v) }, removeItem: (k: string) => { items.delete(k) } })
    expect(singleKeyShortcutsOn()).toBe(true)
    setSingleKeyShortcuts(false)
    expect(singleKeyShortcutsOn()).toBe(false)
    setSingleKeyShortcuts(true)
    expect(singleKeyShortcutsOn()).toBe(true)
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } })
    expect(singleKeyShortcutsOn()).toBe(true)
    expect(() => setSingleKeyShortcuts(false)).not.toThrow()
    vi.unstubAllGlobals()
  })
})

// native-feel-13: inside the phone app there is no keyboard to press, so
// a label that names the keys talks about a computer.
describe('labels that name the keys', () => {
  const MAC_KEYS = desktopShortcut('K', { userAgent: MAC })

  it('name the keys in a browser', async () => {
    vi.stubGlobal('window', {})
    const { withKeys, keysCombo } = await import('./shortcutKeys.ts')
    expect(withKeys('Search', MAC_KEYS)).toBe('Search (⌘K)')
    expect(withKeys('Capture', desktopShortcut('J', { userAgent: MAC }), 'spoken')).toBe('Capture (Command J)')
    expect(keysCombo(MAC_KEYS)).toBe('Meta+K')
    vi.unstubAllGlobals()
  })

  it('leave them out inside the phone app', async () => {
    vi.stubGlobal('window', { FieldhorseNative: { platform: 'ios', version: '1.1.0' } })
    const { withKeys, keysCombo } = await import('./shortcutKeys.ts')
    expect(withKeys('Search', MAC_KEYS)).toBe('Search')
    expect(withKeys('Capture', MAC_KEYS, 'spoken')).toBe('Capture')
    expect(keysCombo(MAC_KEYS)).toBeUndefined()
    vi.unstubAllGlobals()
  })
})
