import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Share link on a quote, an invoice, a job's money and a client statement.
// Inside the phone app the phone's share sheet takes the link. In a browser
// the link is copied, and when the browser refuses the copy the person gets
// a Copy link button, never the raw address in a toast (it could not be
// tapped or copied there, and it left with the toast).

const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  plain: vi.fn(),
}))
const native = vi.hoisted(() => ({ shareNatively: vi.fn() }))

vi.mock('./toast.ts', () => ({
  toastSuccess: toasts.success,
  toastError: toasts.error,
  sonnerToast: toasts.plain,
}))
vi.mock('./nativeShell.ts', () => native)

const URL_ = 'https://app.fieldhorse.test/p/6Mig4kQ2'
const WORDS = { copied: 'Share link copied', hint: 'Send it however you want, text, email, anything.', ready: 'Share link ready' }

type Action = { label: string; onClick: () => unknown }
const offered = () => toasts.plain.mock.calls[0] as [string, { description?: string; action?: Action; duration?: number }]
const everyToastWord = () => JSON.stringify([toasts.success.mock.calls, toasts.error.mock.calls, toasts.plain.mock.calls.map(([title, o]) => [title, o?.description, o?.action?.label])])

function fakeClipboard(writeText: (text: string) => Promise<void>) {
  vi.stubGlobal('navigator', { clipboard: { writeText } })
}

async function load() {
  vi.resetModules()
  return import('./shareLink.ts')
}

beforeEach(() => {
  toasts.success.mockReset()
  toasts.error.mockReset()
  toasts.plain.mockReset()
  native.shareNatively.mockReset().mockReturnValue(false)
})
afterEach(() => vi.unstubAllGlobals())

describe('shareOrCopyLink', () => {
  it('opens the share sheet inside the phone app, and copies nothing', async () => {
    native.shareNatively.mockReturnValue(true)
    const written: string[] = []
    fakeClipboard(async (text) => { written.push(text) })
    const { shareOrCopyLink } = await load()
    await expect(shareOrCopyLink({ url: URL_, title: 'Invoice for Jeff Roy' }, WORDS)).resolves.toBe('shared')
    expect(native.shareNatively).toHaveBeenCalledWith({ url: URL_, title: 'Invoice for Jeff Roy' })
    expect(written).toEqual([])
    expect(toasts.success).not.toHaveBeenCalled()
    expect(toasts.plain).not.toHaveBeenCalled()
  })

  it('copies the link in a browser and says so', async () => {
    const written: string[] = []
    fakeClipboard(async (text) => { written.push(text) })
    const { shareOrCopyLink } = await load()
    await expect(shareOrCopyLink({ url: URL_ }, WORDS)).resolves.toBe('copied')
    expect(written).toEqual([URL_])
    expect(toasts.success).toHaveBeenCalledWith('Share link copied', 'Send it however you want, text, email, anything.')
  })

  it('offers a Copy link button when the browser refuses the copy, and never shows the address', async () => {
    fakeClipboard(async () => { throw new DOMException('not allowed', 'NotAllowedError') })
    const { shareOrCopyLink } = await load()
    await expect(shareOrCopyLink({ url: URL_ }, WORDS)).resolves.toBe('offered')
    const [title, options] = offered()
    expect(title).toBe('Share link ready')
    expect(options.action?.label).toBe('Copy link')
    expect(options.duration).toBe(Infinity)
    expect(everyToastWord()).not.toContain('http')
    expect(toasts.success).not.toHaveBeenCalled()
  })

  it('copies on the Copy link tap, which the browser allows', async () => {
    const written: string[] = []
    let refuse = true
    fakeClipboard(async (text) => { if (refuse) throw new DOMException('not allowed', 'NotAllowedError'); written.push(text) })
    const { shareOrCopyLink } = await load()
    await shareOrCopyLink({ url: URL_ }, WORDS)
    refuse = false
    await offered()[1].action!.onClick()
    expect(written).toEqual([URL_])
    expect(toasts.success).toHaveBeenCalledWith('Share link copied', 'Send it however you want, text, email, anything.')
  })

  it('says plainly when the copy is refused even on the tap, without the address', async () => {
    fakeClipboard(async () => { throw new DOMException('not allowed', 'NotAllowedError') })
    const { shareOrCopyLink } = await load()
    await shareOrCopyLink({ url: URL_ }, WORDS)
    await offered()[1].action!.onClick()
    expect(toasts.error).toHaveBeenCalledTimes(1)
    expect(everyToastWord()).not.toContain('http')
  })

  it('treats a browser with no clipboard at all as a refusal', async () => {
    vi.stubGlobal('navigator', {})
    const { shareOrCopyLink } = await load()
    await expect(shareOrCopyLink({ url: URL_ }, WORDS)).resolves.toBe('offered')
    expect(everyToastWord()).not.toContain('http')
  })
})

describe('copyLink', () => {
  it('copies without asking the app, for a caller that already offered the share sheet', async () => {
    native.shareNatively.mockReturnValue(true)
    const written: string[] = []
    fakeClipboard(async (text) => { written.push(text) })
    const { copyLink } = await load()
    await expect(copyLink(URL_, { copied: 'Statement link copied' })).resolves.toBe('copied')
    expect(native.shareNatively).not.toHaveBeenCalled()
    expect(written).toEqual([URL_])
    expect(toasts.success).toHaveBeenCalledWith('Statement link copied', undefined)
  })
})
