import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('..', import.meta.url)))
const extensions = new Set(['.css', '.html', '.js', '.json', '.jsx', '.ts', '.tsx'])
// The October 2026 redesign palette (docs/design/2026-10-redesign/SPEC.md,
// section 5), Day and Night, plus the six legacy brand colors. Phase 7
// checked each one against the files this audit scans: all six are still
// named by the mobile app, the email and document templates, the customer
// pages and older screens, so they stay until those are rebuilt.
const allowedColors = new Set([
  // Workspace 06 neutral and copper palette.
  '#141414', '#171717', '#202020', '#222222', '#242424', '#262626', '#292929', '#303030', '#352723', '#383838', '#454545', '#4A4A4A', '#545454', '#626262', '#858585', '#923620', '#ABABAB', '#AD4029', '#C9C9C9', '#D4D4D4', '#DEDEDE', '#E3957F', '#EBA58A', '#EEEEEE', '#F5F5F5', '#F6EAE6', '#FFFFFF',
  // Approved light-glass palette. Legacy colors remain for customer documents.
  '#F3F1ED', '#FFFEFC', '#F7F5F1', '#DFDDD8', '#ECEAE6', '#D4D0C9',
  '#202126', '#505158', '#65666D', '#A53D1E', '#BA4824', '#BD4C28',
  '#9E3A1C', '#C6502A', '#B84421', '#FFFFFF', '#EBA58A', '#FBECE5',
  '#EAE2D7', '#3A2821', '#25221C',
  // Legacy brand colors
  '#C9963A', '#141414', '#F2EDE4', '#5C5C5C', '#C0392B', '#2D7A4F',
  // Day ground and ink
  '#EDE8DF', '#FBF9F5', '#F5F1EA', '#DAD3C7', '#EAE5DC', '#C7BFB1', '#8B8375',
  '#1B1A16', '#4F4B43', '#66615A', '#7A5A1F',
  // Gold
  '#E6C278', '#AD7E2E',
  // Onyx stage
  '#16140F', '#211F19', '#352F26', '#1E1C16', '#9A9183', '#24211B',
  // Status, Day
  '#2E7D4F', '#DCEADF', '#1D5536', '#3B5F85', '#DCE5EE', '#2C4A6B',
  '#B3362A', '#F2DCD8', '#7E2419',
  // Night ground and ink
  '#171611', '#2A2720', '#2C2821', '#4A443A', '#7A7366', '#C9C1B3',
  // Status, Night
  '#5FB37F', '#1F3A2B', '#9ED1B1', '#6E93BA', '#1E2F40', '#A9C4DE',
  '#D6735F', '#3A1F1A', '#E8B3A8',
  // Status green and blue the owner chose on 2026-12-02, Day then Night
  '#E2F0E4', '#1D6633', '#2E7D43', '#E3ECF8', '#1F4D8A', '#2F5E9E',
  '#17301F', '#9FD8AE', '#6DBB83', '#182840', '#A8C5EE', '#7FA6DE'
])
// Spacing: the 4 to 48 scale plus the 20 px phone and 28 px desktop
// gutters (spec 5.7).
const allowedSpacing = new Set([0, 4, 8, 12, 16, 20, 24, 28, 32, 48])
// Type: the role sizes in spec 5.6, plus the legacy 20 and 24.
const allowedType = new Set([12, 13, 14, 15, 16, 17, 18, 20, 24, 30, 34, 36, 38, 52])
// The one exception: the FIELDHORSE wordmark on the Welcome stage (spec 9.1,
// Phase 8 Task 16) is Bebas Neue at 68 px, the size the approved render
// shows. It is allowed in that one rule of that one file and nowhere else.
const wordmarkType = { file: 'src/screens/auth/auth.css', selector: '.fha-wordmark', size: 68 }

function isWordmarkType(file, text, index, value) {
  if (value !== wordmarkType.size) return false
  if (relative(root, file).replaceAll('\\', '/') !== wordmarkType.file) return false
  const ruleStart = text.lastIndexOf('{', index)
  const selectorStart = text.lastIndexOf('}', ruleStart) + 1
  const selector = text.slice(selectorStart, ruleStart).replace(/\/\*[\s\S]*?\*\//g, '').trim()
  return selector === wordmarkType.selector
}
// Radius: chips 7, legacy 10, controls 12, cards 14, photos 18, vault
// and sheets 22, dock 28, pills 999 (spec 5.7).
const allowedRadius = new Set([7, 10, 12, 14, 18, 22, 28, 999])
const allowedRgb = new Set([
  '173,64,41', '32,32,32', '23,23,23', '245,245,245', '201,150,58', '186,72,36', '255,254,252', '255,255,255', '51,43,30', '33,31,25',
  '20,20,20',
  '242,237,228',
  '92,92,92',
  '192,57,43',
  '45,122,79',
  // Redesign: gold edge light and shade, onyx scrim and overlay shadow,
  // warm raised shadow, ink wash, plaster and night veils, night shadow.
  '255,244,214',
  '80,52,12',
  '22,20,15',
  '60,40,10',
  '27,26,22',
  '237,232,223',
  '23,22,17',
  '10,9,6'
])
const violations = new Map()

function add(file, line, message) {
  const key = relative(root, file).replaceAll('\\', '/')
  const entries = violations.get(key) || []
  entries.push(`${line}: ${message}`)
  violations.set(key, entries)
}

function walk(directory) {
  return readdirSync(directory)
    .flatMap((name) => {
      const path = join(directory, name)
      if (name === 'node_modules' || name === 'dist' || name === 'test-results') return []
      return statSync(path).isDirectory() ? walk(path) : [path]
    })
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length
}

const auditedFiles = [
  ...['src', 'mobile', 'netlify', 'public'].flatMap((base) => walk(join(root, base))),
  join(root, 'index.html'),
  // The PWA manifest colors live here; they drifted off palette before.
  join(root, 'vite.config.js')
]

for (const file of auditedFiles) {
    if (!extensions.has(extname(file)) || file.endsWith('database.types.ts')) continue
    const text = readFileSync(file, 'utf8')

    for (const match of text.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)) {
      const color = match[0].length === 4
        ? `#${[...match[0].slice(1)].map((digit) => digit.repeat(2)).join('')}`.toUpperCase()
        : match[0].toUpperCase()
      if (!allowedColors.has(color)) add(file, lineAt(text, match.index), `off palette color ${match[0]}`)
    }

    for (const match of text.matchAll(/borderRadius:\s*(\d+)|border-radius:\s*(\d+)px/gi)) {
      const value = Number(match[1] || match[2])
      if (!allowedRadius.has(value)) add(file, lineAt(text, match.index), `raw radius ${value}`)
    }

    for (const match of text.matchAll(/fontSize:\s*(\d+(?:\.\d+)?)|font-size:\s*(\d+(?:\.\d+)?)px/gi)) {
      const value = Number(match[1] || match[2])
      if (!allowedType.has(value) && !isWordmarkType(file, text, match.index, value)) {
        add(file, lineAt(text, match.index), `off scale type ${value}`)
      }
    }

    for (const match of text.matchAll(/fontSize:\s*['"]clamp\(|font-size:\s*clamp\(/gi)) {
      add(file, lineAt(text, match.index), `responsive type ${match[0]}`)
    }

    for (const match of text.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi)) {
      const tuple = `${match[1]},${match[2]},${match[3]}`
      if (!allowedRgb.has(tuple)) add(file, lineAt(text, match.index), `off palette rgb ${tuple}`)
    }

    const spacingPattern = /\b(?:padding(?:Top|Right|Bottom|Left|Horizontal|Vertical)?|gap|rowGap|columnGap):\s*(\d+(?:\.\d+)?)/gi
    for (const match of text.matchAll(spacingPattern)) {
      const value = Number(match[1])
      if (!allowedSpacing.has(value)) add(file, lineAt(text, match.index), `off scale spacing ${value}`)
    }

    const cssSpacingPattern = /\b(?:padding(?:-(?:top|right|bottom|left))?|gap|row-gap|column-gap):\s*([^;,}\r\n]+)/gi
    for (const match of text.matchAll(cssSpacingPattern)) {
      for (const px of match[1].matchAll(/(\d+(?:\.\d+)?)px/g)) {
        const value = Number(px[1])
        if (!allowedSpacing.has(value)) add(file, lineAt(text, match.index), `off scale spacing ${value}px`)
      }
    }

    const isBadgeFile = /(?:^|[\\/])(?:Badge|StatusPill)\.(?:tsx?|jsx?)$/i.test(file)
    for (const match of text.matchAll(/\brounded(?:-[trbl])?-(full|sm|md|lg|xl|2xl|3xl)\b/g)) {
      if (match[1] !== 'full' || !isBadgeFile) {
        add(file, lineAt(text, match.index), `non token radius utility ${match[0]}`)
      }
    }

    for (const match of text.matchAll(/\btext-\[(\d+(?:\.\d+)?)px\]|\btext-(lg|[3-9]xl)\b/g)) {
      add(file, lineAt(text, match.index), `off scale type utility ${match[0]}`)
    }

    for (const match of text.matchAll(/\b(?:p[trblxy]?|gap(?:-[xy])?)-(0\.5|1\.5|2\.5|3\.5|5|7)\b/g)) {
      add(file, lineAt(text, match.index), `off scale spacing utility ${match[0]}`)
    }

    for (const match of text.matchAll(/\btracking-(?!\[0px\])(?:tight|tighter|wide|wider|widest)\b/g)) {
      add(file, lineAt(text, match.index), `nonzero tracking utility ${match[0]}`)
    }

    for (const match of text.matchAll(/letterSpacing:\s*['"]?(-?\d+(?:\.\d+)?)(?:px|em)?|letter-spacing:\s*(-?\d+(?:\.\d+)?)(?:px|em)?/gi)) {
      const value = Number(match[1] || match[2])
      if (value !== 0) add(file, lineAt(text, match.index), `nonzero letter spacing ${value}`)
    }
}

// No monospace type anywhere a person can read it: screens, the App Store
// shell, emails, PDFs (the owner, 2026-12-02). Numbers, ids and codes use
// the body face; tabular-nums keeps digits lined up where that matters.
const monoFace = /\b(?:ui-monospace|monospace|SFMono[\w-]*|SF Mono|Menlo|Monaco|Consolas|Courier(?: New)?|Lucida Console|Liberation Mono|DejaVu Sans Mono|Roboto Mono|Fira (?:Code|Mono)|JetBrains Mono|Source Code Pro|IBM Plex Mono|Space Mono|Ubuntu Mono|Cascadia (?:Code|Mono)|Inconsolata)\b/i
const monoFiles = [...auditedFiles, ...walk(join(root, 'supabase/functions'))]
for (const file of monoFiles) {
  if (!extensions.has(extname(file)) || file.endsWith('database.types.ts')) continue
  const text = readFileSync(file, 'utf8')
  const declarations = /(?:font-family|fontFamily|--font[\w-]*|(?<![\w-])font)\s*:\s*([^;}\n]*)/gi
  for (const match of text.matchAll(declarations)) {
    if (monoFace.test(match[1])) add(file, lineAt(text, match.index), `monospace font ${match[1].trim().slice(0, 60)}`)
  }
  for (const match of text.matchAll(/setFont\(\s*['"]([^'"]+)['"]/g)) {
    if (monoFace.test(match[1])) add(file, lineAt(text, match.index), `monospace PDF font ${match[1]}`)
  }
  for (const match of text.matchAll(/(?<![\w-])(?:[\w-]+:)?font-mono\b/g)) {
    add(file, lineAt(text, match.index), `monospace utility ${match[0]}`)
  }
}

// Browsers and the Tailwind base layer draw code, kbd, samp and pre in a
// monospace face unless a rule outside any layer says otherwise.
const globalCss = readFileSync(join(root, 'src/styles/global.css'), 'utf8')
if (!/(?:^|\})\s*code,\s*kbd,\s*samp,\s*pre\s*\{[^}]*font-family:\s*var\(--font-body\)/m.test(globalCss)) {
  add(join(root, 'src/styles/global.css'), 1, 'code, kbd, samp and pre must use the body font (no monospace)')
}

const v3Css = readFileSync(join(root, 'src/styles/v3.css'), 'utf8')
const buttonContracts = [
  [/\.v3-btn\s*\{[\s\S]*?height:\s*40px;[\s\S]*?font-size:\s*14px;/, 'md button must be 40px and 14px'],
  [/\.v3-btn--sm\s*\{[^}]*height:\s*32px;[^}]*font-size:\s*12px;/, 'sm button must be 32px and 12px'],
  [/\.v3-btn--lg\s*\{[^}]*height:\s*44px;[^}]*font-size:\s*16px;/, 'lg button must be 44px and 16px']
]

for (const [pattern, message] of buttonContracts) {
  if (!pattern.test(v3Css)) add(join(root, 'src/styles/v3.css'), 1, message)
}

if (violations.size > 0) {
  for (const [file, entries] of [...violations].sort(([a], [b]) => a.localeCompare(b))) {
    console.error(`${file}\t${entries.length}`)
    for (const entry of entries.slice(0, 8)) console.error(`  ${entry}`)
    if (entries.length > 8) console.error(`  and ${entries.length - 8} more`)
  }
  process.exitCode = 1
} else {
  console.log('Design system audit passed')
}
