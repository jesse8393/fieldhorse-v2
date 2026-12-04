// The rename pass, Notes (docs/design/naming.md): what the crew writes down
// on a job is a note. No string a person reads says Field reports or Field
// notes, the Notes screens never call a note a report, and the App Store
// kit says notes too. Reports stays the name of the numbers screen.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { sourceFiles, visibleStrings } from './visibleCopyTestUtils.ts'

const root = process.cwd()
const srcDir = join(root, 'src')
const FIELD_WORDS = /\bfield\s+(reports?|notes?)\b/i

// Every string literal, template part and JSX text in a file: what a
// screen can show, wherever it is assembled (a setState, a count, a label).
function literals(file: string): { line: number; text: string }[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const out: { line: number; text: string }[] = []
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
      || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
      out.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: node.text })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

describe('Notes, not field reports', () => {
  // Parsing every file in src takes a couple of seconds, more on a busy
  // machine, so this test gets more time than the default, as the dash
  // scan in copyRules.test.ts does.
  it('no string a person reads says Field reports or Field notes', () => {
    const files = sourceFiles(srcDir)
    expect(files.some((f) => f.endsWith('navItems.ts'))).toBe(true)
    const hits = files.flatMap((file) => visibleStrings(file))
      .filter((s) => FIELD_WORDS.test(s.text))
      .map((s) => `${s.file.slice(srcDir.length + 1)}:${s.line} ${JSON.stringify(s.text.trim())}`)
    expect(hits).toEqual([])
  }, 60_000)

  // The draft keys ('field-report', its 'report' token) and the job
  // picker's id are stored or code, never shown.
  const KEYS = new Set(['field-report', 'report', 'report-job'])
  it('the Notes screens call a note a note', () => {
    const files = ['screens/Notes.tsx', 'components/desktop/SnowNotesBuild.tsx', 'components/ReportDetails.tsx', 'screens/ContactDetail/sections/Materials.tsx']
    const hits = files.flatMap((file) => literals(join(srcDir, file))
      .filter((s) => /\breports?\b/i.test(s.text) && !KEYS.has(s.text))
      .map((s) => `${file}:${s.line} ${JSON.stringify(s.text.trim())}`))
    expect(hits).toEqual([])
  })

  it('the menus name the Notes screen Notes', async () => {
    const { MENU_ITEMS, SIDEBAR_MORE } = await import('./navItems.ts')
    const labels = [...MENU_ITEMS, ...SIDEBAR_MORE.flatMap((g) => g.items)].filter((it) => it.to === '/notes').map((it) => it.label)
    expect(labels.length).toBeGreaterThan(0)
    expect(new Set(labels)).toEqual(new Set(['Notes']))
  })

  it('the App Store kit says notes', () => {
    const dir = join(root, 'docs', 'app-store')
    const hits = readdirSync(dir).filter((name) => name.endsWith('.md'))
      .flatMap((name) => readFileSync(join(dir, name), 'utf8').split('\n')
        .map((line, i) => ({ where: `${name}:${i + 1}`, line }))
        .filter(({ line }) => FIELD_WORDS.test(line)))
      .map(({ where, line }) => `${where} ${line.trim().slice(0, 120)}`)
    expect(hits).toEqual([])
  })
})
