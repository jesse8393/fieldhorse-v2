// A job photo taken while the Photos section cannot open is kept in the
// outbox (UI and UX audit, states-m1).
import { afterEach, describe, expect, it, vi } from 'vitest'

const toasts: string[][] = []
const flushOutbox = vi.fn(async () => 0)
const queuePhoto = vi.fn(async (_args: Record<string, unknown>) => true)

vi.mock('./docIntelligence.ts', () => ({ compressImageToBlob: async () => new Blob(['jpeg']) }))
vi.mock('./outbox.ts', () => ({ flushOutbox: () => flushOutbox(), queuePhoto: (args: Record<string, unknown>) => queuePhoto(args) }))
vi.mock('./toast.ts', () => ({
  toastSuccess: (title: string, detail: string) => { toasts.push(['success', title, detail]) },
  toastError: (title: string, detail: string) => { toasts.push(['error', title, detail]) }
}))

import { codeOnPhone, keepJobPhotos, takeJobPhotos } from './jobPhotoKeep.ts'

const file = (name: string, size = 1200) => ({ name, size }) as unknown as File

afterEach(() => {
  toasts.length = 0
  flushOutbox.mockClear()
  queuePhoto.mockClear()
  queuePhoto.mockImplementation(async () => true)
})

describe('keepJobPhotos', () => {
  const deps = (over: Record<string, unknown> = {}) => ({
    compress: async () => new Blob(['12345']),
    queue: vi.fn(async (_args: Record<string, unknown>) => true),
    uuid: () => 'row-1',
    ...over
  }) as unknown as NonNullable<Parameters<typeof keepJobPhotos>[2]> & { queue: ReturnType<typeof vi.fn> }

  it('queues the re-encoded image with the same row and path the Photos section writes', async () => {
    const d = deps()
    const result = await keepJobPhotos([file('slab.png')], { jobId: 'job-9', userId: 'user-3' }, d)
    expect(result).toEqual({ kept: 1, tooLarge: [], unreadable: [], noRoom: [] })
    expect(d.queue).toHaveBeenCalledTimes(1)
    const sent = d.queue.mock.calls[0][0]
    expect(sent).toMatchObject({
      bucket: 'job-photos',
      path: 'user-3/job-9/row-1.jpg',
      contentType: 'image/jpeg',
      userId: 'user-3',
      row: { id: 'row-1', user_id: 'user-3', job_id: 'job-9', filename: 'slab.png', storage_path: 'user-3/job-9/row-1.jpg', mime_type: 'image/jpeg', size_bytes: 5, kind: 'photo' }
    })
    expect(sent.blob).toBeInstanceOf(Blob)
  })

  it('keeps the rest of a batch when one photo is too large, unreadable or does not fit', async () => {
    let n = 0
    const d = deps({
      uuid: () => `row-${++n}`,
      compress: async (f: File) => { if (f.name === 'torn.heic') throw new Error('Could not decode image'); return new Blob(['x']) },
      queue: vi.fn(async (args: { row: { filename: string } }) => args.row.filename !== 'last.jpg')
    })
    const result = await keepJobPhotos(
      [file('huge.jpg', 11 * 1024 * 1024), file('torn.heic'), file('good.jpg'), file('last.jpg')],
      { jobId: 'job-9', userId: 'user-3' },
      d
    )
    expect(result).toEqual({ kept: 1, tooLarge: ['huge.jpg'], unreadable: ['torn.heic'], noRoom: ['last.jpg'] })
  })

  it('never throws when the outbox does', async () => {
    const d = deps({ queue: vi.fn(async () => { throw new Error('IndexedDB is closed') }) })
    await expect(keepJobPhotos([file('a.jpg')], { jobId: 'j', userId: 'u' }, d)).resolves.toMatchObject({ kept: 0, noRoom: ['a.jpg'] })
  })
})

describe('codeOnPhone', () => {
  it('is true for code that loads, false for code that cannot, and never throws', async () => {
    await expect(codeOnPhone(async () => ({}))).resolves.toBe(true)
    await expect(codeOnPhone(async () => { throw new TypeError('Failed to fetch dynamically imported module') })).resolves.toBe(false)
  })

  it('stops waiting on a weak signal', async () => {
    await expect(codeOnPhone(() => new Promise(() => {}), 20)).resolves.toBe(false)
  })
})

describe('takeJobPhotos', () => {
  it('hands the photos to the Photos section when its code is on the phone', async () => {
    const open = vi.fn()
    const photos = [file('a.jpg')]
    await takeJobPhotos(photos, { jobId: 'job-9', userId: 'user-3', section: async () => ({}), open })
    expect(open).toHaveBeenCalledWith(photos)
    expect(queuePhoto).not.toHaveBeenCalled()
    expect(toasts).toEqual([])
  })

  it('keeps them in the outbox and says so when the section cannot load', async () => {
    const open = vi.fn()
    await takeJobPhotos([file('a.jpg'), file('b.jpg')], {
      jobId: 'job-9', userId: 'user-3', open,
      section: async () => { throw new TypeError('Failed to fetch dynamically imported module') }
    })
    expect(open).not.toHaveBeenCalled()
    expect(queuePhoto).toHaveBeenCalledTimes(2)
    expect(toasts).toEqual([['success', 'Saved offline', '2 photos will upload when signal returns']])
    expect(flushOutbox).toHaveBeenCalledTimes(1)
  })

  it('says which photo could not be kept', async () => {
    queuePhoto.mockImplementation(async () => false)
    await takeJobPhotos([file('a.jpg')], { jobId: 'job-9', userId: 'user-3', open: vi.fn(), section: async () => { throw new Error('offline') } })
    expect(toasts).toEqual([['error', "Couldn't save offline", 'a.jpg: offline storage is full']])
    expect(flushOutbox).not.toHaveBeenCalled()
  })
})
