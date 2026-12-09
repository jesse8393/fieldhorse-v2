// The one look kit's type scale (craft-phone-10): six steps, three
// weights, the body face only. Reads tokens.css and fh-components.css as
// text, so a step that drifts, a fourth weight or a step without its class
// fails here before it reaches a screen.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const stylesDir = join(process.cwd(), 'src', 'styles')
const tokens = readFileSync(join(stylesDir, 'tokens.css'), 'utf8')
const components = readFileSync(join(stylesDir, 'fh-components.css'), 'utf8')

function rootVars(css: string): Record<string, string> {
  const start = css.indexOf(':root {')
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

const vars = rootVars(tokens)
const resolve = (value: string): string => {
  const ref = value.match(/^var\((--[a-z0-9-]+)\)$/i)
  return ref ? resolve(vars[ref[1]]) : value
}

const STEPS = {
  title: ['30px', '600'],
  section: ['20px', '600'],
  body: ['16px', '400'],
  label: ['14px', '600'],
  meta: ['13px', '500'],
  figure: ['20px', '600']
} as const

describe('the type scale', () => {
  it('has six steps, each a size, a line, a weight and a tracking', () => {
    for (const [step, [size, weight]] of Object.entries(STEPS)) {
      expect(resolve(vars[`--fh-text-${step}-size`] ?? ''), step).toBe(size)
      expect(resolve(vars[`--fh-text-${step}-weight`] ?? ''), step).toBe(weight)
      expect(vars[`--fh-text-${step}-line`], `${step} line`).toMatch(/^\d+px$/)
      expect(vars[`--fh-text-${step}-tracking`], `${step} tracking`).toBeDefined()
      expect(vars[`--fh-text-${step}`], `${step} shorthand`).toContain('var(--fh-font-body)')
    }
  })

  it('uses three weights and no others', () => {
    const weights = new Set(Object.keys(STEPS).map((step) => resolve(vars[`--fh-text-${step}-weight`] ?? '')))
    expect([...weights].sort()).toEqual(['400', '500', '600'])
  })

  it('gives each step a class that sets the step and its tracking', () => {
    for (const step of Object.keys(STEPS)) {
      const rule = components.match(new RegExp(`\\.fhc-type-${step}\\s*\\{([^}]*)\\}`))
      expect(rule, `.fhc-type-${step}`).not.toBeNull()
      expect(rule![1]).toContain(`font: var(--fh-text-${step})`)
      expect(rule![1]).toContain(`letter-spacing: var(--fh-text-${step}-tracking)`)
    }
    expect(components).toMatch(/\.fhc-type-figure\s*\{[^}]*font-variant-numeric:\s*tabular-nums/)
  })

})
