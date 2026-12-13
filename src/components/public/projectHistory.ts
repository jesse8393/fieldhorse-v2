import { toYmd } from '../../lib/dates.ts'
import { portalStatus, type PublicDocPayload, type PublicDocPhoto } from '../../lib/portalView.ts'
import { publicInvoiceView } from './invoiceView.ts'

export type ProjectEvent = {
  day: string
  title: string
  detail?: string
  amount?: number
}

// Compare a timestamp to a payment's bare calendar date in the company's
// zone. Using UTC midnight for the payment can put the days out of order.
function calendarDay(value: unknown, zone?: string | null) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return ''
  const day = value.slice(0, 10)
  if (toYmd(day) !== day || !Number.isFinite(Date.parse(value))) return ''
  if (value === day || !zone) return toYmd(value)
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date(value))
  } catch {
    return toYmd(value)
  }
}

function amountOf(raw: unknown) {
  if (typeof raw !== 'number' && !(typeof raw === 'string' && raw.trim())) return
  const n = Number(raw)
  return Number.isFinite(n) ? n : undefined
}

const paymentTitles = new Map([
  ['deposit', 'Deposit payment'],
  ['progress', 'Progress payment received'],
  ['final', 'Final payment received'],
  ['retainage', 'Retainage received']
])

// No implied work dates, invoice settlements or warranties. These come only
// from the same public document the customer is already reading.
export function projectHistory(payload: PublicDocPayload) {
  const approved = portalStatus(payload) === 'approved'
  if (payload.kind !== 'invoice' && !(payload.kind === 'proposal' && approved)) return null
  const billing = publicInvoiceView(payload)
  if (payload.kind === 'invoice' && billing.rows.length && billing.rows.every(row => !row.contact_id)) return null
  const events: ProjectEvent[] = []
  function add(date: unknown, title: string, amount?: number, detail?: string) {
    const day = calendarDay(date, payload.company?.timezone)
    if (day) events.push({ day, title, amount, detail })
  }
  for (const p of payload.payments || []) {
    const amount = amountOf(p?.amount)
    if (!amount) continue
    add(p.paid_on, amount < 0 ? 'Payment adjustment' : paymentTitles.get(p.kind || '') || 'Payment received', amount)
  }
  for (const inv of billing.rows) {
    const number = inv.sequence_number != null ? ' #' + inv.sequence_number : ''
    add(inv.issued_at, 'Invoice' + number + ' issued', amountOf(inv.amount), inv.title?.trim())
  }
  for (const order of payload.changeOrders || []) {
    if (order?.status !== 'approved') continue
    const number = order.sequence_number != null ? ' #' + order.sequence_number : ''
    add(order.approved_at, 'Change order' + number + ' approved', amountOf(order.amount), order.title?.trim())
  }
  if (approved) add(payload.contact?.approved_at, 'Quote accepted')
  add(payload.contact?.quote_sent_at, 'Quote sent')
  events.sort((a, b) => b.day.localeCompare(a.day))

  const photos = (payload.photos || []).filter((photo): photo is PublicDocPhoto & { url: string } => Boolean(photo?.url?.trim()))
  // Only the quote shows the company's warranty text. Never attach current
  // company defaults to invoices or infer coverage from a completion date.
  const warranty = payload.kind === 'proposal' ? payload.company?.warranty_default?.trim() : null
  if (!events.length && !photos.length && !warranty) return null
  return { events, photos, warranty }
}

// Only compare a uniquely identified pair. Captions and upload order are
// unreliable indicators of whether two photos show the same work.
export function comparisonPair(photos: PublicDocPhoto[]) {
  const tagged = (label: string) => photos.flatMap((photo, index) =>
    photo.section_tag?.trim().toLowerCase() === label ? [index] : [])
  const before = tagged('before')
  const after = tagged('after')
  if (before.length !== 1 || after.length !== 1 || photos[before[0]].url === photos[after[0]].url) return null
  return [before[0], after[0]]
}
