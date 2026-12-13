import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OutboxEntry, OutboxStore } from './outbox.ts'

const upload = vi.fn()
const remove = vi.fn()
const insert = vi.fn()
const upsert = vi.fn()
const compress = vi.fn()

vi.mock('./docIntelligence.ts', () => ({ compressImageToBlob: compress }))
vi.mock('./supabase.ts', () => ({
  getActiveOrgId: () => 'org-a',
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-a' } } } }) },
    storage: { from: () => ({ upload, remove }) },
    from: () => ({ insert, upsert })
  }
}))
vi.mock('./toast.ts', () => ({ toastSuccess: vi.fn(), toastError: vi.fn(), settleOfflineUndo: vi.fn() }))
vi.mock('./queryClient.ts', () => ({ queryClient: { invalidateQueries: vi.fn() } }))

const { startPhotoBatch } = await import('./jobPhotoUpload.ts')
const { fileJobPhotos } = await import('./capturePhotos.ts')
const { flushOutbox, queuePhoto, setOutboxStoreForTests, pendingPhotosFor, clearOutbox } = await import('./outbox.ts')
const rows = new Map<string, OutboxEntry>()
const storage: OutboxStore = {
  all: async () => structuredClone([...rows.values()]),
  put: async item => { rows.set(item.key, structuredClone(item)) },
  remove: async key => { rows.delete(key) },
  count: async () => rows.size,
  clear: async () => rows.clear()
}
const target = { jobId: 'job-a', userId: 'user-a' }
const uploadJobPhoto = (photo: File, job: typeof target) => startPhotoBatch(job)(photo)
const file = (name = 'site.jpg') => new File(['raw'], name, { type: 'image/jpeg' })

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true })
  setOutboxStoreForTests(storage)
  rows.clear()
  vi.resetAllMocks()
  compress.mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }))
  for (const operation of [upload, remove, insert, upsert]) operation.mockResolvedValue({ error: null })
})

afterEach(() => {
  setOutboxStoreForTests(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('job photo recovery', () => {
  it('queues a thrown transport failure and continues with later photos', async () => {
    upload.mockRejectedValueOnce(new TypeError('Load failed'))
    const result = await fileJobPhotos([file('one.jpg'), file('two.jpg')], target)
    expect(result).toEqual({ saved: 1, queued: 1, failed: [] })
    const [pending] = await pendingPhotosFor('job-a', 'user-a')
    expect(pending.row?.filename).toBe('one.jpg')
    expect(pending.row?.org_id).toBe('org-a')
    expect(await pending.blob?.text()).toBe('jpeg')
    expect(insert.mock.calls[0][0].filename).toBe('two.jpg')
    expect(await flushOutbox()).toBe(1)
    expect(upload.mock.calls[2][0]).toBe(upload.mock.calls[0][0])
    expect(upsert.mock.calls[0][0].storage_path).toBe(pending.path)
  })

  it('automatically retries a busy storage response even if the device stays online', async () => {
    vi.useFakeTimers()
    upload.mockResolvedValueOnce({ error: { status: 400, statusCode: '503', message: 'Busy' } })
    expect(await uploadJobPhoto(file(), target)).toEqual({ status: 'queued' })
    expect(rows.size).toBe(1)
    await vi.advanceTimersByTimeAsync(6100)
    expect(rows.size).toBe(0)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upsert).toHaveBeenCalledTimes(1)
  })

  it('replays metadata with the original ID after a lost insert response without uploading twice', async () => {
    insert.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
    expect(await uploadJobPhoto(file(), target)).toEqual({ status: 'queued' })
    expect([...rows.values()][0].uploaded).toBe(true)
    expect(await flushOutbox()).toBe(1)
    expect(upsert).toHaveBeenCalledWith(insert.mock.calls[0][0], { onConflict: 'id', ignoreDuplicates: true })
    expect(upload).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()
  })

  it('persists the storage checkpoint when metadata fails during replay', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    await uploadJobPhoto(file(), target)
    vi.stubGlobal('navigator', { onLine: true })
    upsert.mockResolvedValueOnce({ error: { message: 'busy' }, status: 503 })
    expect(await flushOutbox()).toBe(0)
    expect([...rows.values()][0].uploaded).toBe(true)
    expect(await flushOutbox({ ignoreBackoff: true })).toBe(1)
    expect(upload).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls[1][0].id).toBe(upsert.mock.calls[0][0].id)
  })

  it('keeps manual retries idempotent when there was no space to queue a lost reply', async () => {
    setOutboxStoreForTests({ ...storage, count: async () => 500 })
    const original = file()
    insert.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const first = await fileJobPhotos([original], target)
    expect(first.failed).toEqual([original])
    expect(await fileJobPhotos(first.failed, target)).toEqual({ saved: 1, queued: 0, failed: [] })
    expect(upload).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls[0][0]).toEqual(insert.mock.calls[0][0])
    expect(remove).not.toHaveBeenCalled()
  })

  it('coalesces double taps but treats different pictures with the same name separately', async () => {
    const first = file()
    const responses = await Promise.all([uploadJobPhoto(first, target), uploadJobPhoto(first, target)])
    expect(responses[0]).toEqual(responses[1])
    expect(upload).toHaveBeenCalledTimes(1)
    await uploadJobPhoto(file(), target)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload.mock.calls[1][0]).not.toBe(upload.mock.calls[0][0])
  })

  it('keeps one pending item per photo and never resurrects it after sign out', async () => {
    const payload = { bucket: 'job-photos', path: 'site.jpg', blob: new Blob(['jpeg']), contentType: 'image/jpeg',
      row: { id: 'one', job_id: 'job-a', user_id: 'user-a' } }
    await queuePhoto(payload)
    await queuePhoto(payload)
    expect(await pendingPhotosFor('job-a', 'user-a')).toHaveLength(1)
    upload.mockImplementationOnce(async () => { await clearOutbox(); return { error: null } })
    expect(await flushOutbox()).toBe(0)
    expect(upsert).not.toHaveBeenCalled()
    expect(rows.size).toBe(0)
  })

  it('does not park a late network failure or send the next photo after sign out', async () => {
    upload.mockImplementationOnce(async () => { await clearOutbox(); throw new TypeError('Failed to fetch') })
    const files = [file(), file()]
    expect(await fileJobPhotos(files, target)).toEqual({ saved: 0, queued: 0, failed: files })
    expect(rows.size).toBe(0)
    expect(upload).toHaveBeenCalledTimes(1)
    expect(insert).not.toHaveBeenCalled()
  })

  it('removes a refused first upload and leaves a retryable file without stopping the batch', async () => {
    insert.mockResolvedValueOnce({ error: { code: '42501', message: 'Rejected' }, status: 403 })
    const rejected = file('two.jpg')
    expect(await fileJobPhotos([rejected, file('three.jpg')], target)).toEqual({ saved: 1, queued: 0, failed: [rejected] })
    expect(remove).toHaveBeenCalledWith([upload.mock.calls[0][0]])
    expect(await uploadJobPhoto(rejected, target)).toMatchObject({ status: 'saved' })
    expect(upload.mock.calls[2][0]).toBe(upload.mock.calls[0][0])
  })
})
