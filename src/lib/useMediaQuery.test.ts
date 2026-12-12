import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// craft-wide-4: an iPad upright (744 to 899 px) got the phone app
// stretched. The content takes its wide composition from 744 px (the
// tablet tier, useIsWide); the chrome (the dock or the top bar) still
// switches at 900 px (useIsDesktop).

type Listener = () => void

/** A window whose width is `width`, answering min-width queries, that keeps the change listeners each query took. */
function fakeWindow(width: number) {
  const watched = new Map<string, Listener[]>()
  const matchMedia = (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    return {
      media: query,
      matches: min ? width >= Number(min[1]) : false,
      addEventListener: (_: string, listener: Listener) => watched.set(query, [...(watched.get(query) ?? []), listener]),
      removeEventListener: () => undefined
    }
  }
  return { window: { matchMedia }, watched }
}

async function load(width: number) {
  vi.resetModules()
  const fake = fakeWindow(width)
  vi.stubGlobal('window', fake.window)
  const mod = await import('./useMediaQuery.ts')
  return { ...mod, watched: fake.watched }
}

function answer(hook: () => boolean) {
  function Probe() { return createElement('i', null, String(hook())) }
  return renderToStaticMarkup(createElement(Probe))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the tablet tier', () => {
  it('is wide from 744 px and a desktop from 900 px', async () => {
    for (const [width, wide, desktop] of [[390, false, false], [743, false, false], [744, true, false], [820, true, false], [834, true, false], [899, true, false], [900, true, true], [1440, true, true]] as const) {
      const { useIsWide, useIsDesktop } = await load(width)
      expect(answer(useIsWide), `${width} wide`).toBe(`<i>${wide}</i>`)
      expect(answer(useIsDesktop), `${width} desktop`).toBe(`<i>${desktop}</i>`)
    }
  })

  it('names the two breakpoints once', async () => {
    const { WIDE_QUERY, DESKTOP_QUERY } = await load(820)
    expect(WIDE_QUERY).toBe('(min-width: 744px)')
    expect(DESKTOP_QUERY).toBe('(min-width: 900px)')
  })

  // A screen swaps layouts at 744 px now as well as at 900 px, so the field
  // being typed in is held through either swap (craft-wide-13).
  it('holds the focused field through a swap at either width', async () => {
    const { watched } = await load(820)
    expect(watched.get('(min-width: 744px)')?.length).toBe(1)
    expect(watched.get('(min-width: 900px)')?.length).toBe(1)
  })
})
