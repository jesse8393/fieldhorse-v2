import { beforeEach, describe, expect, it, vi } from 'vitest'

type NoteRow = { id?: string; user_id: string; contact_id: string | null; text: string; category: string }
const inserted: NoteRow[] = []
const failTexts = new Set<string>()
// Jobs the database no longer has: a note filed on one breaks the foreign key.
const goneJobs = new Set<string>()
let sessionUser: string | null = 'user-a'
// The next inserts save, and then their answer is lost on a weak signal.
let loseAnswers = 0

vi.mock('./supabase.ts', () => ({
  getActiveOrgId: () => 'org-a',
  supabase: {
    from: () => ({
      insert: async (row: NoteRow) => {
        if ([...failTexts].some((t) => row.text.startsWith(t))) return { error: { message: 'rejected' } }
        if (row.contact_id && goneJobs.has(row.contact_id)) {
          return { error: { code: '23503', message: 'insert or update on table "fh_notes" violates foreign key constraint' } }
        }
        if (row.id && inserted.some((r) => r.id === row.id)) {
          return { error: { code: '23505', message: 'duplicate key value violates unique constraint "fh_notes_pkey"' } }
        }
        inserted.push(row)
        if (loseAnswers > 0) { loseAnswers -= 1; return { error: { message: 'TypeError: Failed to fetch' } } }
        return { error: null }
      },
    }),
    auth: {
      getSession: async () => ({ data: { session: sessionUser ? { user: { id: sessionUser } } : null } }),
    },
  },
}))

const storage = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)) },
  removeItem: (key: string) => { storage.delete(key) },
})

const capture = await import('./captureOutbox.ts')

function queued(): { id?: string; text: string; user_id?: string; job_id?: string }[] {
  return JSON.parse(storage.get('fh:capture-outbox') || '[]')
}

beforeEach(() => {
  storage.clear()
  inserted.length = 0
  failTexts.clear()
  goneJobs.clear()
  sessionUser = 'user-a'
  loseAnswers = 0
})

describe('pushOutbox', () => {
  it('tags the capture with the user who took it', () => {
    expect(capture.pushOutbox('call the tile guy', 'user-a')).toBe(true)
    expect(queued()).toMatchObject([{ text: 'call the tile guy', user_id: 'user-a' }])
  })

  it('tags from the session when the caller passes no user', async () => {
    expect(capture.pushOutbox('measure the deck')).toBe(true)
    await vi.waitFor(() => expect(queued()[0]?.user_id).toBe('user-a'))
  })

  it('refuses a capture once 100 are queued instead of dropping the newest', () => {
    for (let i = 0; i < 100; i += 1) expect(capture.pushOutbox(`capture ${i}`, 'user-a')).toBe(true)
    expect(capture.pushOutbox('capture 100', 'user-a')).toBe(false)
    const items = queued()
    expect(items).toHaveLength(100)
    expect(items[0].text).toBe('capture 0')
    expect(items[99].text).toBe('capture 99')
  })

  it('reports a capture it could not store', () => {
    expect(capture.pushOutbox('   ', 'user-a')).toBe(false)
  })
})

describe('flushOutbox', () => {
  it("lands only the flushing user's captures and keeps the others", async () => {
    capture.pushOutbox('mine', 'user-a')
    capture.pushOutbox('theirs', 'user-b')
    // A capture queued before tagging existed goes to whoever flushes.
    storage.set('fh:capture-outbox', JSON.stringify([...queued(), { text: 'legacy', captured_at: new Date().toISOString() }]))

    expect(capture.outboxCount('user-a')).toBe(2)
    expect(capture.outboxCount()).toBe(3)
    expect(await capture.flushOutbox('user-a')).toBe(2)
    expect(inserted.map((r) => [r.user_id, r.text.split(' (')[0]])).toEqual([['user-a', 'mine'], ['user-a', 'legacy']])
    expect(queued()).toMatchObject([{ text: 'theirs', user_id: 'user-b' }])
  })

  it('counts only successful inserts and keeps failures queued', async () => {
    capture.pushOutbox('lands', 'user-a')
    capture.pushOutbox('bounces', 'user-a')
    failTexts.add('bounces')
    expect(await capture.flushOutbox('user-a')).toBe(1)
    expect(queued()).toMatchObject([{ text: 'bounces' }])
  })
})

describe('a capture taken on a job', () => {
  it('keeps the job on the queued capture and files the note on that job', async () => {
    expect(capture.pushOutbox('Rebar is four sticks short', 'user-a', 'c-job1')).toBe(true)
    expect(queued()).toMatchObject([{ text: 'Rebar is four sticks short', user_id: 'user-a', job_id: 'c-job1' }])

    expect(await capture.flushOutbox('user-a')).toBe(1)
    expect(inserted).toHaveLength(1)
    expect(inserted[0]).toMatchObject({ user_id: 'user-a', contact_id: 'c-job1', category: 'note' })
    expect(inserted[0].text.startsWith('Rebar is four sticks short (captured offline')).toBe(true)
    expect(queued()).toEqual([])
  })

  it('lands captures queued before the job was kept, with no job', async () => {
    const at = new Date().toISOString()
    storage.set('fh:capture-outbox', JSON.stringify([
      { text: 'tagged, no job', captured_at: at, user_id: 'user-a' },
      { text: 'untagged, no job', captured_at: at },
    ]))
    expect(await capture.flushOutbox('user-a')).toBe(2)
    expect(inserted.map((r) => [r.text.split(' (')[0], r.contact_id])).toEqual([
      ['tagged, no job', null],
      ['untagged, no job', null],
    ])
  })

  it('still lands the words when the job is gone, as a note on no job', async () => {
    capture.pushOutbox('Pump truck at seven', 'user-a', 'c-deleted')
    goneJobs.add('c-deleted')
    expect(await capture.flushOutbox('user-a')).toBe(1)
    expect(inserted).toHaveLength(1)
    expect(inserted[0]).toMatchObject({ contact_id: null })
    expect(inserted[0].text.startsWith('Pump truck at seven')).toBe(true)
    expect(queued()).toEqual([])
  })

  it('a capture with no job queues as before', () => {
    expect(capture.pushOutbox('measure the deck', 'user-a', null)).toBe(true)
    expect(queued()[0]).not.toHaveProperty('job_id')
  })
})

describe('clearCaptureOutbox', () => {
  it('drops every queued capture', () => {
    capture.pushOutbox('mine', 'user-a')
    capture.pushOutbox('theirs', 'user-b')
    capture.clearCaptureOutbox()
    expect(capture.outboxCount()).toBe(0)
  })
})

// DATA-12: a note the server saved whose answer was lost stays queued and
// is sent again on the next flush. It carries the id it was queued with,
// so the second try is the same note, not a second copy of it.
describe('a capture whose answer was lost', () => {
  it('lands once over two flushes', async () => {
    capture.pushOutbox('call the tile guy', 'user-a')
    loseAnswers = 1
    expect(await capture.flushOutbox('user-a')).toBe(0)
    expect(queued()).toHaveLength(1)
    expect(await capture.flushOutbox('user-a')).toBe(1)
    expect(inserted).toHaveLength(1)
    expect(queued()).toEqual([])
  })

  it('gives a capture queued before ids existed one id, kept between flushes', async () => {
    storage.set('fh:capture-outbox', JSON.stringify([{ text: 'measure the deck', captured_at: new Date().toISOString(), user_id: 'user-a' }]))
    loseAnswers = 1
    expect(await capture.flushOutbox('user-a')).toBe(0)
    expect(typeof queued()[0].id).toBe('string')
    expect(await capture.flushOutbox('user-a')).toBe(1)
    expect(inserted).toHaveLength(1)
    expect(inserted[0].id).toBeTruthy()
  })
})

const { offlineReviews, updateReview, reviewCurrent } = await import('./captureReviews.ts')

describe('review after reconnection', () => {
  it('retains a single review after a lost acknowledgement, preserving job and capture time', async () => {
    capture.pushOutbox('Schedule inspection tomorrow', 'user-a', 'job-1', 'org-a')
    const [original] = queued()
    loseAnswers = 1
    expect(await capture.flushOutbox('user-a')).toBe(0)
    expect(offlineReviews('user-a', 'org-a')).toEqual([])
    expect(await capture.flushOutbox('user-a')).toBe(1)
    expect(await capture.flushOutbox('user-a')).toBe(0)
    expect(capture.outboxCount()).toBe(0)
    expect(inserted).toHaveLength(1)
    expect(offlineReviews('user-a', 'org-a')).toMatchObject([original])
    expect(offlineReviews('user-b', 'org-a')).toEqual([])
    expect(offlineReviews('user-a', 'org-b')).toEqual([])
    capture.clearCaptureOutbox()
    expect(offlineReviews('user-a', 'org-a')).toEqual([])
  })

  it('does not send another workspace’s instructions into the active workspace', async () => {
    capture.pushOutbox('Call mason', 'user-a', null, 'org-b')
    expect(await capture.flushOutbox('user-a')).toBe(0)
    expect(capture.outboxCount()).toBe(1)
    expect(inserted).toEqual([])
  })

  it('preserves only remaining instructions and rejects stale review cards', async () => {
    goneJobs.add('deleted')
    capture.pushOutbox('Call supplier and check gate', 'user-a', 'deleted', 'org-a')
    await capture.flushOutbox('user-a')
    const [item] = offlineReviews('user-a', 'org-a')
    expect(item.job_id).toBeNull()
    const changed = updateReview(item, { text: 'check gate' })
    expect(reviewCurrent(item)).toBe(false)
    expect(() => updateReview(item, null)).toThrow()
    expect(offlineReviews('user-a', 'org-a')).toEqual([changed])
    updateReview(changed!, null)
    expect(offlineReviews('user-a', 'org-a')).toEqual([])
    expect(inserted).toHaveLength(1)
  })
})
