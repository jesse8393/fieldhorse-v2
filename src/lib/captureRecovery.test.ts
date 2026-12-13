import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readDraft, setDraftOwner } from './drafts.ts'
import { checkpointCapture, paymentAttempt, type CaptureDraft } from './captureRecovery.ts'
import { addReview, offlineReviews, updateReview } from './captureReviews.ts'
import type { CaptureStep } from './captureIntelligence.ts'

const store = new Map<string, string>()
const key = 'capture:job-a'
const text = 'Got a deposit'
const steps: CaptureStep[] = [{
  words: text,
  intent: { kind: 'payment', confidence: 1, job_id: 'job-a', summary: 'Deposit', amount: 1250, method: 'check', payment_kind: 'deposit' }
}, {
  words: 'Call supplier',
  intent: { kind: 'todo', confidence: 1, job_id: 'job-a', summary: 'Order parts', text: 'Call supplier' }
}]

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    get length() { return store.size },
    key: (index: number) => [...store.keys()][index],
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key)
  })
  setDraftOwner('user-a')
  checkpointCapture(key, { text })
})

describe('Capture payment checkpoints', () => {
  it('reuses the original payment ID, date, edits and remaining actions across reloads', () => {
    const first = paymentAttempt(undefined, 'org-a', steps, '2026-12-11')
    expect(checkpointCapture(key, { text, attempt: first })).toBe(true)
    const restored = readDraft<CaptureDraft>(key)!.attempt!
    expect(paymentAttempt(restored, 'org-a', restored.steps, '2026-12-12')).toEqual(first)
    expect(checkpointCapture(key, { text: steps[1].words })).toBe(true)
    expect(readDraft<CaptureDraft>(key)?.attempt).toBeUndefined()
    expect(paymentAttempt(undefined, 'org-a', steps, '2026-12-11').id).not.toBe(first.id)
  })

  it('does not replay an ID against a different workspace, job or amount', () => {
    const first = paymentAttempt(undefined, 'org-a', steps, '2026-12-11')
    expect(() => paymentAttempt(first, 'org-b', steps, '2026-12-11')).toThrow()
    for (const edit of [{ job_id: 'job-b' }, { amount: 1500 }]) {
      const changed = [{ ...steps[0], intent: { ...steps[0].intent, ...edit } }]
      expect(() => paymentAttempt(first, 'org-a', changed, '2026-12-11')).toThrow()
    }
    checkpointCapture(key, { text, attempt: first })
    setDraftOwner('user-b')
    expect(readDraft(key)).toBeNull()
  })

  it('blocks a stale tab from replacing a payment ID or recreating a completed payment', () => {
    const first = paymentAttempt(undefined, 'org-a', steps, '2026-12-11')
    const stale = paymentAttempt(undefined, 'org-a', steps, '2026-12-11')
    expect(checkpointCapture(key, { text, attempt: first })).toBe(true)
    expect(checkpointCapture(key, { text, attempt: stale })).toBe(false)
    expect(readDraft<CaptureDraft>(key)?.attempt?.id).toBe(first.id)
    store.clear()
    expect(checkpointCapture(key, { text, attempt: stale })).toBe(false)
  })

  it('fails closed when the checkpoint could not be stored', () => {
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key), setItem() { throw new Error('Quota exhausted') } })
    expect(checkpointCapture(key, { text, attempt: paymentAttempt(undefined, 'org-a', steps, '2026-12-11') })).toBe(false)
  })

  it('keeps an offline payment ID until review advances without overwriting typed work', () => {
    const attempt = paymentAttempt(undefined, 'org-a', steps, '2026-12-11')
    checkpointCapture(key, { text: 'Different work' })
    addReview({ id: 'note-1', user_id: 'user-a', org_id: 'org-a', job_id: 'job-a', text, captured_at: '2026-12-11T14:00:00Z' })
    updateReview(offlineReviews('user-a', 'org-a')[0], { text, attempt })
    const [reopened] = offlineReviews('user-a', 'org-a')
    expect(reopened.attempt).toEqual(attempt)
    updateReview(reopened, { text: steps[1].words })
    expect(offlineReviews('user-a', 'org-a')[0].attempt).toBeUndefined()
    expect(readDraft(key)).toEqual({ text: 'Different work' })
  })
})
