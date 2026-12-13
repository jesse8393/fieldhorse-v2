// Keep a payment and the remaining instructions together. A lost response
// followed by a reload must replay the exact confirmed card, not ask the
// model to invent a new one or charge a second payment against this job.
import type { CaptureStep } from './captureIntelligence.ts'
import { readDraft, writeDraft } from './drafts.ts'
import { createUuid } from './uuid.ts'

export type PaymentAttempt = {
  id: string
  paidOn: string
  orgId: string | null
  steps: CaptureStep[]
}
export type CaptureDraft = { text: string; attempt?: PaymentAttempt }

export function paymentAttempt(previous: PaymentAttempt | undefined, orgId: string | null, steps: CaptureStep[], paidOn: string): PaymentAttempt {
  const intent = steps[0]?.intent
  if (intent?.kind !== 'payment' || !intent.job_id || !intent.amount) throw new Error('Choose a job and enter a payment amount.')
  if (previous) {
    const saved = previous.steps[0].intent
    if (previous.orgId !== orgId || saved.job_id !== intent.job_id || saved.amount !== intent.amount ||
        saved.method !== intent.method || saved.payment_kind !== intent.payment_kind) {
      throw new Error('Check the original payment before changing its details.')
    }
    return previous
  }
  return { id: createUuid(), orgId, paidOn, steps }
}

// React's draft effect runs after render. Store the checkpoint synchronously
// before the upsert and verify it, including in private browsing or on quota errors.
export function checkpointCapture(key: string, draft: CaptureDraft): boolean {
  if (draft.attempt) {
    // A second tab may already have moved on, or started saving this
    // payment. Never replace its retry ID with a newly generated one.
    const current = readDraft<CaptureDraft>(key)
    if (current?.text !== draft.text || (current.attempt && current.attempt.id !== draft.attempt.id)) return false
  }
  writeDraft(key, draft, 'capture')
  const saved = readDraft<CaptureDraft>(key)
  return saved?.text === draft.text && saved?.attempt?.id === draft.attempt?.id
}
