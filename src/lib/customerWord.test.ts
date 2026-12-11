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
// "Account" only where it counts customers ("8 accounts on file", "Loading
// your accounts"), as in tests/e2e/ux-rename-customer.spec.ts. The person's
// own account (Delete my account) stays.
const OLD = /\b(clients?|relationships?|book of business)\b|\b(\d+|no) accounts?\b|\byour accounts\b|\baccounts? on file\b/i
// The noun countNoun() counts: any of the old words alone is a customer.
const OLD_NOUN = /^(active |recent )?(clients?|accounts?|relationships?)$/i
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

// Words visibleStrings() does not read: props it has no name for (ariaLabel,
// searchPlaceholder, subline, recordLabel, backLabel, a table column's
// header, a next step, a list's items), given in JSX, in an object, as a
// default value or in a local of that name; a
// name a screen falls back to (name || 'Client'); a sentence a function
// returns for the screen to show; a count shown in JSX or a prop, with the
// number put back (`${n} accounts on file` reads "8 accounts on file"); and
// the header row of a CSV a person downloads.
const MORE_PROPS = new Set(['ariaLabel', 'searchPlaceholder', 'subline', 'recordLabel', 'backLabel', 'header', 'next', 'actionLabel', 'emptyLabel'])
// Props a person reads, where a count is put together from parts.
const SHOWN_PROPS = new Set([...MORE_PROPS, 'title', 'subtitle', 'sub', 'label', 'hint', 'placeholder', 'aria-label', 'alt', 'description',
  'message', 'helper', 'caption', 'eyebrow', 'heading', 'text', 'body', 'detail', 'note', 'items'])

function literal(node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
}

// The literal words of an expression shown as text: both arms of a
// condition, both sides of || and ??, a template with its numbers put back.
function shownText(node: ts.Node): string[] {
  if (literal(node)) return [node.text]
  if (ts.isParenthesizedExpression(node)) return shownText(node.expression)
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(shownText)
  if (ts.isConditionalExpression(node)) return [...shownText(node.whenTrue), ...shownText(node.whenFalse)]
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) {
    return [...shownText(node.left), ...shownText(node.right)]
  }
  if (ts.isTemplateExpression(node)) {
    // Each way the template can read: a span that is words reads as each of
    // them, a count reads as 8, a call to countNoun as its noun.
    let readings = [node.head.text]
    for (const span of node.templateSpans) {
      const words = ts.isCallExpression(span.expression) && /countNoun$/.test(span.expression.expression.getText())
        ? span.expression.arguments.slice(1, 2).flatMap(shownText)
        : shownText(span.expression)
      const parts = words.length ? words : ['8']
      readings = readings.flatMap((r) => parts.map((p) => r + p + span.literal.text))
    }
    return readings
  }
  return []
}

function moreStrings(file: string): VisibleString[] {
  const source = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: { node: ts.Node; text: string }[] = []
  const add = (node: ts.Node, texts: string[]) => { for (const text of texts) found.push({ node, text }) }
  const sentence = (text: string) => /\s/.test(text.trim()) && /[.?]$/.test(text.trim())
  const nameOf = (name: ts.Node | undefined) => name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : ''
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && SHOWN_PROPS.has(node.name.getText(sf)) && node.initializer) {
      const value = node.initializer
      add(value, literal(value) ? [value.text] : ts.isJsxExpression(value) && value.expression ? shownText(value.expression) : [])
    } else if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      add(node, shownText(node.expression))
    } else if (ts.isPropertyAssignment(node) && MORE_PROPS.has(nameOf(node.name))) {
      add(node.initializer, shownText(node.initializer))
    } else if ((ts.isBindingElement(node) || ts.isVariableDeclaration(node)) && node.initializer && SHOWN_PROPS.has(nameOf(node.name))) {
      // A default value ({ label = 'Client' }) or a local the screen shows
      // (const helper = ..., const title = ...).
      add(node.initializer, shownText(node.initializer))
    } else if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)
      && literal(node.right) && /^[A-Z]|\s/.test(node.right.text)) {
      add(node.right, [node.right.text])
    } else if (ts.isReturnStatement(node) && node.expression) {
      add(node.expression, shownText(node.expression).filter(sentence))
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf)
      if (/countNoun$/.test(callee)) {
        add(node, node.arguments.slice(1, 2).flatMap(shownText).filter((noun) => OLD_NOUN.test(noun)).map((noun) => `${noun} (counted)`))
      } else if (/Csv$/.test(callee)) {
        // The header row, and the name of the file a person saves.
        for (const arg of node.arguments) add(arg, shownText(arg))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found.map(({ node, text }) => ({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text }))
}

const files = sourceFiles(srcDir)
const where = (s: VisibleString) => `${s.file.slice(srcDir.length + 1)}:${s.line} ${JSON.stringify(s.text.trim())}`
const oldWords = (strings: VisibleString[]) => strings.filter((s) => OLD.test(s.text) && !KEEP.test(s.text)).map(where)
// Each source file is read once, when the file loads, and the tests share
// what was read. Reading every file again in each test made the first one
// slow enough to time out while the whole suite ran.
const shown = files.flatMap((file) => visibleStrings(file))
const errors = files.flatMap((file) => errorStrings(file))
const more = files.flatMap((file) => moreStrings(file))

describe('the customer word', () => {
  it('reads the screens it is meant to read', () => {
    expect(shown.some((s) => s.file.endsWith('Clients.tsx'))).toBe(true)
    expect(shown.some((s) => s.file.endsWith('SnowClientsBuild.tsx'))).toBe(true)
    expect(shown.length).toBeGreaterThan(3000)
  })

  it('no label, placeholder, empty state or toast calls a customer a client or a relationship', () => {
    expect(oldWords(shown)).toEqual([])
  })

  it('no error a screen shows calls a customer a client', () => {
    expect(oldWords(errors)).toEqual([])
  })

  it('reads the words the first scan misses', () => {
    const at = (end: string, text: string) => more.some((s) => s.file.endsWith(end) && s.text === text)
    // A default prop, a record label, a fallback name, a returned sentence,
    // a count with its number back, and a CSV header, each read here.
    expect(at('BuildTopbar.tsx', 'Search jobs, customers, invoices, notes…')).toBe(true)
    expect(at('useInvoiceScreen.ts', 'Open customer')).toBe(true)
    expect(at('JobMoney.tsx', 'Customer')).toBe(true)
    expect(at('waiting.ts', 'This customer is no longer on file in this company.')).toBe(true)
    expect(at('SnowClientsBuild.tsx', '8 customer on file')).toBe(true)
    expect(at('DeskPanels.tsx', 'Customer')).toBe(true)
  })

  it('no prop, fallback name, returned sentence, count or CSV header calls a customer something else', () => {
    expect(oldWords(more)).toEqual([])
  })
})
