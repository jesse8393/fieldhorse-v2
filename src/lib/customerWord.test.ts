// The owner's word for the person or company the work is for is Customer
// (docs/design/naming.md, 2026-12-02). No string a person reads in the web
// app calls them a client, a relationship or the book of business: not a
// label, a placeholder, an empty state, a toast or an error. Routes, tables,
// ids and other code keep client (/clients, fh_clients, client_id).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { sourceFiles, visibleStrings, type VisibleString } from './visibleCopyTestUtils.ts'

const srcDir = join(process.cwd(), 'src')
const OLD = /\b(clients?|relationships?|book of business)\b/i
// The glossary's Keep list: client where it means something else. The
// sample data's "GC subcontractor relationship" names the work arrangement,
// not the customer.
const KEEP = /\b(client side|email client|subcontractor relationship)\b/i

// The words of an error a screen shows: new Error('...'), toastError and
// plainError fallbacks, failureLine(e, '...'), and a sentence put into a
// form's errors ({ save: '...' }, next.client = '...').
function errorStrings(file: string): VisibleString[] {
  const source = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: ts.Node[] = []
  const words = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) found.push(node)
    else if (ts.isTemplateExpression(node)) { found.push(node.head); node.templateSpans.forEach((s) => found.push(s.literal)) }
    else if (ts.isConditionalExpression(node)) { words(node.whenTrue); words(node.whenFalse) }
  }
  const sentence = (node: ts.Node) => (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /\s.*\.$/.test(node.text)
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : ''
      if (/(Error|failureLine)$/.test(name)) for (const arg of node.arguments ?? []) words(arg)
    } else if (ts.isPropertyAssignment(node) && sentence(node.initializer)) found.push(node.initializer)
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && sentence(node.right)) found.push(node.right)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found.map((node) => ({
    file,
    line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
    text: (node as ts.StringLiteral).text
  }))
}

const files = sourceFiles(srcDir)
const where = (s: VisibleString) => `${s.file.slice(srcDir.length + 1)}:${s.line} ${JSON.stringify(s.text.trim())}`
const oldWords = (strings: VisibleString[]) => strings.filter((s) => OLD.test(s.text) && !KEEP.test(s.text)).map(where)

describe('the customer word', () => {
  it('reads the screens it is meant to read', () => {
    const shown = files.flatMap((file) => visibleStrings(file))
    expect(shown.some((s) => s.file.endsWith('Clients.tsx'))).toBe(true)
    expect(shown.some((s) => s.file.endsWith('SnowClientsBuild.tsx'))).toBe(true)
    expect(shown.length).toBeGreaterThan(3000)
  })

  it('no label, placeholder, empty state or toast calls a customer a client or a relationship', () => {
    expect(oldWords(files.flatMap((file) => visibleStrings(file)))).toEqual([])
  })

  it('no error a screen shows calls a customer a client', () => {
    expect(oldWords(files.flatMap((file) => errorStrings(file)))).toEqual([])
  })
})
