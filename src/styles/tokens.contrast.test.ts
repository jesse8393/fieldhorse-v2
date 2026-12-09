// Contrast contract for the redesign tokens (spec section 12).
//
// Reads tokens.css and redesign.css as text, resolves the var() chains
// for Day (:root) and Night (:root plus [data-theme='dark']) and for the
// onyx scope, and measures every pair the spec promises with the WCAG
// 2.x relative luminance formula. A token edit that drops a pair below
// its threshold fails here before it reaches a screen.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const stylesDir = join(process.cwd(), 'src', 'styles')
const tokensCss = readFileSync(join(stylesDir, 'tokens.css'), 'utf8')
const redesignCss = readFileSync(join(stylesDir, 'redesign.css'), 'utf8')

function block(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`No ${selector} block`)
  const open = css.indexOf('{', start)
  let depth = 0
  let end = open
  for (; end < css.length; end++) {
    if (css[end] === '{') depth++
    else if (css[end] === '}' && --depth === 0) break
  }
  const body = css.slice(open + 1, end).replace(/\/\*[\s\S]*?\*\//g, '')
  const vars: Record<string, string> = {}
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) vars[m[1]] = m[2].trim()
  return vars
}

const day = block(tokensCss, ':root')
const night = { ...day, ...block(tokensCss, "[data-theme='dark']") }
const onyxDay = { ...day, ...block(redesignCss, '.fh-onyx-scope') }

function resolve(vars: Record<string, string>, name: string, seen: string[] = []): string {
  if (seen.includes(name)) throw new Error(`Cycle at ${name}`)
  const raw = vars[name]
  if (raw === undefined) throw new Error(`Undefined token ${name}`)
  const ref = raw.match(/^var\((--[a-z0-9-]+)\)$/i)
  if (ref) return resolve(vars, ref[1], [...seen, name])
  if (!/^#[0-9a-f]{6}$/i.test(raw)) throw new Error(`${name} is ${raw}, not a plain hex color`)
  return raw.toUpperCase()
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  const channel = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

function ratio(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

type Pair = [fg: string, bg: string, min: number]

function check(vars: Record<string, string>, pairs: Pair[]) {
  for (const [fg, bg, min] of pairs) {
    const value = ratio(resolve(vars, fg), resolve(vars, bg))
    expect(value, `${fg} on ${bg} is ${value.toFixed(2)}:1, needs ${min}:1`).toBeGreaterThanOrEqual(min)
  }
}

const TEXT = 4.5
const UI = 3

// Pairs that must hold in both Day and Night.
const shared: Pair[] = [
  ['--fh-ink', '--fh-plaster', TEXT],
  ['--fh-ink', '--fh-paper', TEXT],
  ['--fh-ink', '--fh-tray', TEXT],
  ['--fh-ink-2', '--fh-plaster', TEXT],
  ['--fh-ink-2', '--fh-paper', TEXT],
  ['--fh-ink-2', '--fh-tray', TEXT],
  ['--fh-ink-3', '--fh-plaster', TEXT],
  ['--fh-ink-3', '--fh-paper', TEXT],
  ['--fh-ink-3', '--fh-tray', TEXT],
  ['--fh-gold-ink', '--fh-plaster', TEXT],
  ['--fh-gold-ink', '--fh-paper', TEXT],
  ['--fh-success-ink', '--fh-success-fill', TEXT],
  ['--fh-info-ink', '--fh-info-fill', TEXT],
  ['--fh-danger-ink', '--fh-danger-fill', TEXT],
  ['--fh-ink-2', '--fh-paper', TEXT],
  // Input outlines, rail segments and focus rings (non text, 3:1)
  ['--fh-edge-strong', '--fh-paper', UI],
  ['--fh-edge-strong', '--fh-plaster', UI],
  ['--fh-ink-4', '--fh-plaster', UI],
  ['--fh-focus', '--fh-plaster', UI],
  ['--fh-focus', '--fh-paper', UI],
  // Onyx stage text and markers
  ['--fh-linen', '--fh-onyx', TEXT],
  ['--fh-smoke', '--fh-onyx', TEXT],
  ['--fh-smoke', '--fh-onyx-2', TEXT],
  ['--fh-linen', '--fh-dock', TEXT],
  ['--fh-smoke', '--fh-dock', TEXT],
  ['--fh-focus-on-onyx', '--fh-onyx', UI],
  ['--fh-gold', '--fh-onyx', UI],
  // Ink on brushed gold, across the whole gradient
  ['--fh-on-gold', '--fh-gold-hi', TEXT],
  ['--fh-on-gold', '--fh-gold', TEXT],
  ['--fh-on-gold', '--fh-gold-lo', TEXT],
  // Legacy names that older screens still read
  ['--v3-text', '--v3-bg', TEXT],
  ['--v3-text', '--v3-surface', TEXT],
  ['--v3-text-secondary', '--v3-surface', TEXT],
  ['--v3-text-muted', '--v3-bg', TEXT],
  ['--v3-text-muted', '--v3-surface', TEXT],
  ['--v3-text-muted', '--v3-surface-2', TEXT],
  ['--v3-text-muted', '--v3-surface-3', TEXT],
  ['--v3-primary-text', '--v3-bg', TEXT],
  ['--v3-primary-text', '--v3-surface', TEXT],
  ['--v3-danger-text', '--v3-bg', TEXT],
  ['--v3-danger-text', '--v3-danger-soft', TEXT],
  ['--v3-success-text', '--v3-bg', TEXT],
  ['--v3-success-text', '--v3-success-soft', TEXT],
  ['--ink-strong', '--surface-0', TEXT],
  ['--ink-muted', '--surface-1', TEXT],
  ['--ink-faint', '--surface-2', TEXT],
  ['--v3-on-primary', '--v3-primary', TEXT]
]

describe('redesign token contrast (spec section 12)', () => {
  it('holds every pair in Day', () => {
    check(day, shared)
  })

  it('holds every pair in Night', () => {
    check(night, shared)
  })

  it('keeps text readable inside the onyx scope', () => {
    const onyxPairs: Pair[] = [
      ['--v3-text', '--fh-onyx', TEXT],
      ['--v3-text-secondary', '--fh-onyx', TEXT],
      ['--v3-text-muted', '--fh-onyx', TEXT],
      ['--v3-text-muted', '--fh-onyx-2', TEXT],
      ['--ink-muted', '--fh-onyx', TEXT],
      ['--v3-primary-text', '--fh-onyx', TEXT],
      ['--v3-danger-text', '--fh-onyx', TEXT],
      ['--v3-success-text', '--fh-onyx', TEXT],
      ['--fh-focus', '--fh-onyx', UI]
    ]
    check(onyxDay, onyxPairs)
  })

  it('draws a switch, a secondary edge and an armed button that can be seen (a11y-r2, craft-phone-25, flows-ops-r1)', () => {
    const controls: Pair[] = [
      // A switch off: its edge against a paper or tray row, its thumb on the paper track.
      ['--fh-edge-strong', '--fh-tray', UI],
      ['--fh-edge-strong', '--fh-paper', UI],
      ['--fh-ink-3', '--fh-paper', UI],
      // A switch on: the copper ink edge against the row, the thumb on the copper.
      ['--fh-gold-ink', '--fh-tray', UI],
      ['--fh-gold-ink', '--fh-paper', UI],
      ['--fh-on-gold', '--fh-gold', UI],
      // A secondary button's edge on its paper fill and the grounds around it.
      ['--fh-edge-strong', '--fh-plaster', UI],
      // An armed button's words on its danger fill.
      ['--fh-danger-ink', '--fh-danger-fill', TEXT]
    ]
    check(day, controls)
    check(night, controls)
  })

  it('draws the Switch from the tokens measured above (a11y-r2)', () => {
    // The switch pairs above hold only while the Switch is painted with
    // them: its classes in components/ui/switch.tsx, and their rules in
    // fh-components.css naming those tokens. Before, the Switch drew its
    // own #DEDEDE track, 1.23 to 1 on its row.
    const componentsCss = readFileSync(join(stylesDir, 'fh-components.css'), 'utf8')
    const switchTsx = readFileSync(join(process.cwd(), 'src', 'components', 'ui', 'switch.tsx'), 'utf8')
    expect(switchTsx).toMatch(/"fhc-switch\s/)
    expect(switchTsx).toMatch(/"fhc-switch__thumb\s/)
    // The first rule written for exactly this selector, at the top level
    // (the forced colours rules sit indented inside their @media).
    const rule = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const found = componentsCss.match(new RegExp(`^${escaped} \\{([^}]*)\\}`, 'm'))
      if (!found) throw new Error(`No ${selector} rule`)
      const decls: Record<string, string> = {}
      for (const m of found[1].replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)) decls[m[1]] = m[2].trim()
      return decls
    }
    expect(rule('.fhc-switch')).toMatchObject({ 'border-color': 'var(--fh-edge-strong)', background: 'var(--fh-paper)' })
    expect(rule(".fhc-switch[data-state='checked']")).toMatchObject({ 'border-color': 'var(--fh-gold-ink)', background: 'var(--fh-gold)' })
    expect(rule('.fhc-switch__thumb')).toMatchObject({ background: 'var(--fh-ink-3)' })
    expect(rule(".fhc-switch[data-state='checked'] .fhc-switch__thumb")).toMatchObject({ background: 'var(--fh-on-gold)' })
  })

  it('night stage is lighter than the night ground', () => {
    const stage = resolve(night, '--fh-stage')
    const ground = resolve(night, '--fh-plaster')
    expect(luminance(stage)).toBeGreaterThan(luminance(ground))
    expect(ratio(stage, ground)).toBeGreaterThanOrEqual(1.12)
  })

  it('text on the night stage passes', () => {
    check(night, [
      ['--fh-linen', '--fh-stage', TEXT],
      ['--fh-smoke', '--fh-stage', TEXT]
    ])
  })

  it('gives done and booked their own colors (owner call 7, 2026-12-02)', () => {
    // The owner chose green for on site, paid, approved and done, and blue
    // for booked, so a glance finds what is finished. Danger keeps its red
    // and neutral stays plain grey.
    const tones = (vars: Record<string, string>) => ({
      success: ['--fh-success-fill', '--fh-success-ink', '--fh-success'].map((t) => resolve(vars, t)),
      info: ['--fh-info-fill', '--fh-info-ink', '--fh-info'].map((t) => resolve(vars, t))
    })
    expect(tones(day)).toEqual({
      success: ['#E2F0E4', '#1D6633', '#2E7D43'],
      info: ['#E3ECF8', '#1F4D8A', '#2F5E9E']
    })
    expect(tones(night)).toEqual({
      success: ['#17301F', '#9FD8AE', '#6DBB83'],
      info: ['#182840', '#A8C5EE', '#7FA6DE']
    })
    // The figures shown to the owner when he chose them.
    const at = (vars: Record<string, string>, a: string, b: string) =>
      Number(ratio(resolve(vars, a), resolve(vars, b)).toFixed(1))
    expect(at(day, '--fh-success-ink', '--fh-success-fill')).toBe(5.9)
    expect(at(day, '--fh-info-ink', '--fh-info-fill')).toBe(7.1)
    expect(at(night, '--fh-success-ink', '--fh-success-fill')).toBe(8.7)
    expect(at(night, '--fh-info-ink', '--fh-info-fill')).toBe(8.4)
    // The inks also stand alone on the page (a paid invoice total, the
    // next visit card), so they hold on every ground too.
    const grounds: Pair[] = ['--fh-plaster', '--fh-paper', '--fh-tray'].flatMap((bg) => [
      ['--fh-success-ink', bg, TEXT] as Pair,
      ['--fh-info-ink', bg, TEXT] as Pair
    ])
    check(day, grounds)
    check(night, grounds)
  })

  // a11y-12 and a11y-m2: seven rules in global.css painted copper and set
  // the text to --v3-surface, which is white by Day and #222 by Night, so
  // the selected Timesheets window and the selected filter on Activity and
  // Partners read at 2.68 to 1 in Night. Whatever a rule writes on a
  // --v3-primary ground has to pass on it in both themes.
  it('every legacy rule on a copper ground uses a text colour that passes on copper', () => {
    const globalCss = readFileSync(join(stylesDir, 'global.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const onCopper: Array<{ selector: string; token: string }> = []
    for (const rule of globalCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const body = rule[2]
      if (!/(?:^|;)\s*background(?:-color)?\s*:\s*var\(--v3-primary[,)]/.test(body)) continue
      const color = body.match(/(?:^|;)\s*color\s*:\s*var\((--[a-z0-9-]+)/i)
      if (color) onCopper.push({ selector: rule[1].trim().replace(/\s+/g, ' '), token: color[1] })
    }
    // The selected window toggle and the selected filter pill are among them.
    expect(onCopper.map((rule) => rule.selector)).toEqual(expect.arrayContaining([
      '.fh-build-view-toggle button.is-active',
      '.fh-build-pill.is-active'
    ]))
    for (const { selector, token } of onCopper) {
      for (const [theme, vars] of [['Day', day], ['Night', night]] as const) {
        const value = ratio(resolve(vars, token), resolve(vars, '--v3-primary'))
        expect(value, `${selector}: ${token} on --v3-primary is ${value.toFixed(2)}:1 in ${theme}, needs ${TEXT}:1`).toBeGreaterThanOrEqual(TEXT)
      }
    }
  })

  it('keeps the spec figures it quotes', () => {
    // Spot checks against the measurements documented in WORKSPACE_06_IMPLEMENTATION.md, so the
    // document and the tokens cannot drift apart unnoticed.
    const at = (vars: Record<string, string>, a: string, b: string) =>
      Number(ratio(resolve(vars, a), resolve(vars, b)).toFixed(1))
    expect(at(day, '--fh-ink', '--fh-plaster')).toBe(16.3)
    expect(at(day, '--fh-ink-3', '--fh-plaster')).toBe(6.1)
    expect(at(day, '--fh-on-gold', '--fh-gold-lo')).toBe(7.6)
    expect(at(day, '--fh-linen', '--fh-onyx')).toBe(16.9)
    expect(at(day, '--fh-smoke', '--fh-onyx')).toBe(8.0)
    expect(at(night, '--fh-ink-3', '--fh-tray')).toBe(6.3)
    expect(at(day, '--fh-edge-strong', '--fh-paper')).toBe(3.7)
  })
})
