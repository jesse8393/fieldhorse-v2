import { expect, test } from '@playwright/test'
import { signIn } from './helpers/signIn'

// The owner, 2026-12-02: never a monospace font, anywhere a person reads.
// Browsers and the Tailwind base layer draw pre, code, kbd and samp in a
// monospace face by default, so the app has to say otherwise.
const MONO = /mono|courier|menlo|consolas|monaco|inconsolata/i

test('pre, code, kbd and samp use the body font', async ({ page }) => {
  await page.goto('/privacy')
  await page.waitForLoadState('networkidle')
  const fonts = await page.evaluate(() => {
    const host = document.createElement('div')
    host.innerHTML = '<pre>pre</pre><code>code</code><kbd>kbd</kbd><samp>samp</samp>'
    document.body.appendChild(host)
    return {
      body: getComputedStyle(document.body).fontFamily,
      tags: Array.from(host.children).map((el) => [el.tagName, getComputedStyle(el).fontFamily] as const)
    }
  })
  for (const [tag, family] of fonts.tags) {
    expect(family, tag).not.toMatch(MONO)
    expect(family, tag).toBe(fonts.body)
  }
})

for (const route of ['/', '/settings', '/compose', '/import', '/notes', '/workspace', '/inbox']) {
  test(`no text on ${route} is drawn in a monospace font`, async ({ page, context }) => {
    await signIn(context)
    await page.goto(route)
    await page.waitForLoadState('networkidle')
    const hits = await page.evaluate((source) => {
      const re = new RegExp(source, 'i')
      return Array.from(document.querySelectorAll('body *'))
        .filter((el) => (el.textContent || '').trim() && re.test(getComputedStyle(el).fontFamily))
        .slice(0, 5)
        .map((el) => `${el.tagName.toLowerCase()} ${getComputedStyle(el).fontFamily}`)
    }, MONO.source)
    expect(hits).toEqual([])
  })
}
