// One wording for a failed read's title: "Couldn't load ...", as Today, the
// week and Quotes read. The component turns a leading "Could not" into
// "Couldn't" as it draws, and every screen's own title says it that way
// too, so the words in the code are the words on the screen.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { sourceFiles } from '../lib/visibleCopyTestUtils.ts'
import DataErrorState from './DataErrorState.tsx'

const srcDir = join(process.cwd(), 'src')

describe('a failed read title', () => {
  it('reads Couldn\'t in every screen\'s own words', () => {
    const files = sourceFiles(srcDir)
    expect(files.some((f) => f.endsWith('Inbox.tsx'))).toBe(true)
    const hits = files.flatMap((file) => readFileSync(file, 'utf8').split('\n')
      .map((line, i) => ({ file, line: i + 1, text: line }))
      .filter(({ text }) => /\btitle\s*[=:]\s*\{?\s*["'`]Could not\b/.test(text)))
      .map(({ file, line, text }) => `${file.slice(srcDir.length + 1)}:${line} ${text.trim().slice(0, 100)}`)
    expect(hits).toEqual([])
  })

  it('draws a title that still says Could not as Couldn\'t', () => {
    const html = renderToStaticMarkup(<DataErrorState title="Could not load this view" message="Check your connection and try again." />)
    expect(html).toContain('<strong>Couldn&#x27;t load this view</strong>')
  })
})
