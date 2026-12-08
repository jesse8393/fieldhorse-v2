// One wording for a failed read: "Couldn't load ...", as Today, the week
// and Quotes read. The component turns a leading "Could not" into
// "Couldn't" as it draws, and every screen's own title says it that way
// too, so the words in the code are the words on the screen. A failed
// state drawn without this component (a lede, a bold line, a banner) gets
// no rewrite, so its own words say Couldn't load as well.
//
// The scan reads the source as TypeScript, not line by line, so a title
// split over lines, held in a variable or picked by a condition is seen.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sourceFiles } from '../lib/visibleCopyTestUtils.ts'
import DataErrorState from './DataErrorState.tsx'

const srcDir = join(process.cwd(), 'src')

type Hit = { file: string; line: number; text: string; title: boolean }

// Where a string is drawn as the title of a state.
const TITLE_PROPS = new Set(['title', 'heading', 'emptyTitle'])
const TITLE_TAGS = new Set(['strong', 'h1', 'h2', 'h3'])

// Parents that pass a string through unchanged: a condition's arms, || and
// ??, a template, parentheses, a cast, a JSX expression.
function passesThrough(node: ts.Node, child: ts.Node): boolean {
  if (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node) || ts.isAsExpression(node)
    || ts.isTemplateSpan(node) || ts.isTemplateExpression(node)) return true
  if (ts.isConditionalExpression(node)) return child === node.whenTrue || child === node.whenFalse
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind
    return op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.PlusToken
  }
  return false
}

function nameOf(name: ts.Node | undefined): string {
  if (!name) return ''
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text
  if (ts.isJsxNamespacedName(name)) return name.name.text
  return ''
}

/** Whether a string lands where a state's title is drawn. */
function isTitle(literal: ts.Node): boolean {
  let child: ts.Node = literal
  let node = literal.parent
  while (node && passesThrough(node, child)) { child = node; node = node.parent }
  if (!node) return false
  if (ts.isJsxAttribute(node)) return TITLE_PROPS.has(nameOf(node.name))
  if (ts.isPropertyAssignment(node)) return TITLE_PROPS.has(nameOf(node.name))
  if (ts.isVariableDeclaration(node)) return /title|heading/i.test(nameOf(node.name))
  if (ts.isJsxElement(node)) return TITLE_TAGS.has(node.openingElement.tagName.getText())
  return false
}

/** Every string in a file that starts "Could not", and whether it is drawn as a title. */
function couldNot(file: string, source = readFileSync(file, 'utf8')): Hit[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const hits: Hit[] = []
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isJsxText(node)) {
      const text = node.text.trim()
      if (/^Could not\b/.test(text)) {
        hits.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text, title: isTitle(node) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}

// "Could not load" sentences left as they are on purpose: none of them is a
// title or the first line of a failed state. Each says why. The words after
// "load" may be another rename lane's, so they are not pinned here.
const KEPT: { file: string; text: RegExp; why: string }[] = [
  { file: 'components/ClientField.tsx', text: /^Could not load this \w+\. Check your connection and try again\.$/, why: 'why a create form could not save, not a failed read' },
  { file: 'contexts/MembershipContext.tsx', text: /^Could not load your workspace\.$/, why: 'never drawn: screens only read that the workspace failed' },
  { file: 'contexts/ProfileContext.tsx', text: /^Could not load profile\.$/, why: 'never drawn: screens only read that the profile failed' },
  { file: 'screens/Tasks.tsx', text: /^Could not load tasks\.$/, why: "the sentence under the title Couldn't load tasks" },
  { file: 'screens/SubPortalProfile.tsx', text: /^Could not load your profile\.$/, why: "the sentence under the title Couldn't load your profile" },
  { file: 'screens/OrgInvite.tsx', text: /^Could not load the invite\. Try again\.$/, why: 'the sentence under the title Something went wrong' },
]

const where = (h: Hit) => `${h.file.startsWith(srcDir) ? h.file.slice(srcDir.length + 1) : h.file}:${h.line} ${h.text.slice(0, 100)}`

describe('a failed read title', () => {
  const files = sourceFiles(srcDir)
  const all = files.flatMap((file) => couldNot(file))

  it('reads Couldn\'t in every screen\'s own words', () => {
    expect(files.some((f) => f.endsWith('Inbox.tsx'))).toBe(true)
    expect(all.filter((h) => h.title).map(where)).toEqual([])
  })

  it('reads Couldn\'t load on the first line of every failed state, drawn by this component or not', () => {
    const kept = (h: Hit) => KEPT.some((k) => h.file === join(srcDir, k.file) && k.text.test(h.text))
    expect(all.filter((h) => /^Could not load\b/.test(h.text) && !kept(h)).map(where)).toEqual([])
  })

  it('sees a title however the code writes it', () => {
    const source = [
      'const a = <DataErrorState',
      '  title={',
      '    "Could not load the yard"',
      '  } />',
      'const heading = failed ? `Could not load ${name}` : "Loaded"',
      'const b = <DataErrorState title={heading} />',
      'const c = { title: busy ? "Loading" : "Could not save the yard" }',
      'const d = <strong>Could not load the yard</strong>',
      'const e = plainError(error, "Could not load the yard. Try again.")',
    ].join('\n')
    const hits = couldNot('probe.tsx', source)
    expect(hits.map((h) => [h.line, h.title])).toEqual([[3, true], [5, true], [7, true], [8, true], [9, false]])
  })

  it('draws a title that still says Could not as Couldn\'t', () => {
    const html = renderToStaticMarkup(<DataErrorState title="Could not load this view" message="Check your connection and try again." />)
    expect(html).toContain('<strong>Couldn&#x27;t load this view</strong>')
  })
})

// The line under the header says "Can't reach Fieldhorse" while the phone
// says it has a signal and nothing answers. The card under it names the
// same cause, not a lost signal (states-r2 review).
describe('a read that got no answer', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const failedFetch = new TypeError('Failed to fetch')
  const sentenceOf = (html: string) => html.replace(/<[^>]+>/g, '|').split('|').filter(Boolean)

  it('says Fieldhorse could not be reached while the phone says it has a signal', () => {
    vi.stubGlobal('navigator', { onLine: true })
    const withError = sentenceOf(renderToStaticMarkup(<DataErrorState title="Couldn't load your jobs" error={failedFetch} />))
    expect(withError).toContain("Can&#x27;t reach Fieldhorse right now. Try again in a moment.")
    expect(withError.join(' ')).not.toMatch(/signal/i)
    // A screen that words the failure itself, as Today does.
    const worded = sentenceOf(renderToStaticMarkup(<DataErrorState title="Couldn't load Today" message="No signal right now. Try again when the signal is back." />))
    expect(worded).toContain("Can&#x27;t reach Fieldhorse right now. Try again in a moment.")
  })

  it('says there is no signal when the phone says so', () => {
    vi.stubGlobal('navigator', { onLine: false })
    const html = renderToStaticMarkup(<DataErrorState title="Couldn't load your jobs" error={failedFetch} />)
    expect(sentenceOf(html)).toContain('No signal right now. Try again when the signal is back.')
  })
})
