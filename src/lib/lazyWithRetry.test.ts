import { afterEach, describe, expect, it, vi } from 'vitest'
import { chunkUrl, isChunkLoadError, isScreenNotLoaded, isStaleNotLoaded, recoverFromChunkError, reloadOnceForStaleChunk, ScreenNotLoadedError } from './lazyWithRetry.ts'

describe('isChunkLoadError', () => {
  it('recognizes a stale chunk in every browser', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/Settings-a1b2.js'))).toBe(true)
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module: https://app.example/assets/Work-c3d4.js'))).toBe(true)
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/Bid-e5f6.css'))).toBe(true)
    expect(isChunkLoadError({ name: 'ChunkLoadError', message: 'Loading chunk 7 failed' })).toBe(true)
  })

  it('leaves ordinary errors alone', () => {
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'name')"))).toBe(false)
    expect(isChunkLoadError(new Error('Failed to fetch'))).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
    expect(isChunkLoadError(undefined)).toBe(false)
  })
})

describe('reloadOnceForStaleChunk', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubWindow(sessionStorage: unknown) {
    const reload = vi.fn()
    vi.stubGlobal('window', { sessionStorage, location: { reload } })
    return reload
  }

  it('reloads once per build, then leaves it to the error screen', () => {
    const store = new Map<string, string>()
    const reload = stubWindow({
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) }
    })
    expect(reloadOnceForStaleChunk()).toBe(true)
    expect(reloadOnceForStaleChunk()).toBe(false)
    expect(reloadOnceForStaleChunk()).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
    // Keyed by build, so the next deploy gets its own single attempt.
    expect([...store.keys()]).toEqual(['fh:chunk-reload:dev'])
  })

  it('never reloads when it cannot remember the attempt', () => {
    const blocked = () => { throw new Error('SecurityError') }
    const reload = stubWindow({ getItem: blocked, setItem: blocked })
    expect(reloadOnceForStaleChunk()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('does nothing outside the browser', () => {
    expect(reloadOnceForStaleChunk()).toBe(false)
  })

  it('never reloads while the browser reports no connection (states-2)', () => {
    const store = new Map<string, string>()
    const reload = stubWindow({
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) }
    })
    vi.stubGlobal('navigator', { onLine: false })
    expect(reloadOnceForStaleChunk()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    // The one attempt is still there for when the signal is back.
    expect(store.size).toBe(0)
  })
})

describe('chunkUrl', () => {
  it('asks for the file the browser named, at an address no cache holds', () => {
    const url = new URL(chunkUrl(new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/Work-c3d4.js'), 'https://app.example', 'https://app.example/assets/index-a1.js'))
    expect(url.origin + url.pathname).toBe('https://app.example/assets/Work-c3d4.js')
    expect(url.searchParams.get('fh-signal')).toMatch(/^\d+$/)
  })

  it('reads a path from a failed CSS preload', () => {
    const url = new URL(chunkUrl(new Error('Unable to preload CSS for /assets/Bid-e5f6.css'), 'https://app.example', 'https://app.example/assets/index-a1.js'))
    expect(url.pathname).toBe('/assets/Bid-e5f6.css')
  })

  it('falls back to its own file when the browser names none (Safari)', () => {
    const url = new URL(chunkUrl(new TypeError('Importing a module script failed.'), 'https://app.example', 'https://app.example/assets/index-a1.js'))
    expect(url.pathname).toBe('/assets/index-a1.js')
  })

  it('falls back to the site when there is no web address to ask for', () => {
    expect(chunkUrl(new TypeError('Importing a module script failed.'), 'https://app.example', 'file:///src/lib/lazyWithRetry.ts')).toMatch(/^https:\/\/app\.example\/\?fh-signal=\d+$/)
  })
})

describe('recoverFromChunkError (states-2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const failed = new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/Work-c3d4.js')

  function stubBrowser({ online = true, answers = true, stored = false }: { online?: boolean; answers?: boolean; stored?: boolean } = {}) {
    const reload = vi.fn()
    const store = new Map<string, string>(stored ? [['fh:chunk-reload:dev', '1']] : [])
    vi.stubGlobal('window', {
      sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } },
      location: { reload, origin: 'https://app.example' }
    })
    vi.stubGlobal('navigator', { onLine: online })
    const fetchMock = vi.fn(async () => {
      if (!answers) throw new TypeError('Failed to fetch')
      return { status: 404 }
    })
    vi.stubGlobal('fetch', fetchMock)
    return { reload, fetchMock }
  }

  it('stays in the app when the browser reports no connection, and asks nothing', async () => {
    const { reload, fetchMock } = stubBrowser({ online: false })
    await expect(recoverFromChunkError(failed)).resolves.toBe('offline')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('stays in the app when the browser says online but the server does not answer', async () => {
    const { reload, fetchMock } = stubBrowser({ answers: false })
    await expect(recoverFromChunkError(failed)).resolves.toBe('offline')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('https://app.example/assets/Work-c3d4.js?fh-signal=')
    expect(init.method).toBe('HEAD')
    expect(init.cache).toBe('no-store')
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads once for a new build when the server answers, even with a 404', async () => {
    const { reload } = stubBrowser()
    await expect(recoverFromChunkError(failed)).resolves.toBe('reloading')
    expect(reload).toHaveBeenCalledTimes(1)
    // The reload is under way: every later caller gets the same answer.
    await expect(recoverFromChunkError(failed)).resolves.toBe('reloading')
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('recoverFromChunkError after a reload was already used', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  async function fresh(stored: boolean) {
    vi.resetModules()
    const reload = vi.fn()
    const store = new Map<string, string>(stored ? [['fh:chunk-reload:dev', '1']] : [])
    vi.stubGlobal('window', {
      sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } },
      location: { reload, origin: 'https://app.example' }
    })
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200 })))
    const mod = await import('./lazyWithRetry.ts')
    return { reload, recover: mod.recoverFromChunkError }
  }

  const failed = new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/Work-c3d4.js')

  it('is a real error, shown as one', async () => {
    const { reload, recover } = await fresh(true)
    await expect(recover(failed)).resolves.toBe('failed')
    expect(reload).not.toHaveBeenCalled()
  })

  it('still reloads when a person asked with Try again', async () => {
    const { reload, recover } = await fresh(true)
    await expect(recover(failed, { asked: true })).resolves.toBe('reloading')
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('ScreenNotLoadedError', () => {
  it('is told apart from a crash and carries its retry', () => {
    const retry = vi.fn()
    const err = new ScreenNotLoadedError(new TypeError('Importing a module script failed.'), retry)
    expect(isScreenNotLoaded(err)).toBe(true)
    expect(isChunkLoadError(err)).toBe(false)
    expect(isScreenNotLoaded(new TypeError('Importing a module script failed.'))).toBe(false)
    expect(isScreenNotLoaded(null)).toBe(false)
    err.retry()
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe('isStaleNotLoaded (states-2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('treats an old no-signal answer met with a signal as one to ask again', () => {
    vi.stubGlobal('navigator', { onLine: true })
    const err = new ScreenNotLoadedError(new TypeError('Importing a module script failed.'), () => {})
    expect(isStaleNotLoaded(err, err.at + 1000)).toBe(false)
    expect(isStaleNotLoaded(err, err.at + 6000)).toBe(true)
    expect(isStaleNotLoaded(new TypeError('Importing a module script failed.'))).toBe(false)
  })

  it('never while the browser still reports no connection', () => {
    vi.stubGlobal('navigator', { onLine: false })
    const err = new ScreenNotLoadedError(new TypeError('Importing a module script failed.'), () => {})
    expect(isStaleNotLoaded(err, err.at + 60_000)).toBe(false)
  })
})
