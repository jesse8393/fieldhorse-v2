import { clearDraft, readDraft, writeDraft } from '../../lib/drafts.ts'
import type { PaymentInput } from './PaymentForm.tsx'

// An invoice and its job can open the same receipt. Share the retry key,
// never the selected invoice. Draft ownership, sign out and expiry follow
// the same rules as other saved field work.
export function receiptKey(jobId: string | null | undefined, invoiceId?: string) {
  return jobId ? 'receipt:job:' + jobId : 'receipt:invoice:' + invoiceId
}

export function pendingReceipt(key: string): PaymentInput | null {
  const value = readDraft<PaymentInput>(key)
  if (!value || typeof value.id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value.id)) return null
  if (value.invoiceId !== null && typeof value.invoiceId !== 'string') return null
  if (typeof value.amount !== 'number' || !Number.isFinite(value.amount) || value.amount <= 0) return null
  return [value.paid_on, value.method, value.reference, value.kind].every(field => typeof field === 'string') ? value : null
}

export function storeReceipt(key: string, input: PaymentInput, retry: boolean) {
  const current = pendingReceipt(key)
  if (current ? current.id !== input.id || current.invoiceId !== input.invoiceId : retry) return false
  writeDraft(key, input)
  return JSON.stringify(pendingReceipt(key)) === JSON.stringify(input)
}

export function forgetReceipt(key: string, id: string) {
  if (pendingReceipt(key)?.id === id) clearDraft(key)
}
