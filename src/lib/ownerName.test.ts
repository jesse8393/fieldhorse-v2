// Fieldhorse is sold to any contractor, so no word a person reads names the
// first company that used it or its owner. Sample data on the design sheet
// uses made up names, the same as everywhere else on that page. Comments and
// test fixtures may still name them; this scans only the strings in the
// shipped code.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { sourceFiles } from './visibleCopyTestUtils.ts'

const root = process.cwd()
const OWNER = /\b(Jesse|Parker)\b/

// Every string literal, template part and JSX text in a file. Broader than
// the visible strings helper on purpose: a line returned from a function
// (a reason, a status) is read too.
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

describe('no shipped string names the first customer or its owner', () => {
  for (const dir of ['src', 'mobile/native-screens']) {
    it(`in ${dir}`, () => {
      const base = join(root, dir)
      const files = sourceFiles(base)
      expect(files.length).toBeGreaterThan(0)
      const hits = files.flatMap((file) => literals(file)
        .filter((s) => OWNER.test(s.text))
        .map((s) => `${file.slice(base.length + 1)}:${s.line} ${JSON.stringify(s.text.trim())}`))
      expect(hits).toEqual([])
    }, 60_000)
  }
})
