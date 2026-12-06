// The one next step a quote leads with, by status. The quote screen and the
// proposal preview both read it, on a phone and on a desktop, so the gold
// button never says one thing in one place and another elsewhere.
//
//   draft               Send for approval
//   sent or viewed      nothing gold: it is waiting on the customer. Send
//                       again is a quieter button that asks for a second tap,
//                       so one stray tap never emails the customer twice.
//   changed since sent  Send again, one tap: the customer has not been told.
//   changes requested   Send the revision, under what the customer asked
//   approved            Make this a job
//   became a job        Open the job
//   expired             Set a new date. It cannot go out until it has one:
//                       the customer's page would say expired and offer no
//                       way to approve. A change request past its date too:
//                       the revision waits for the new date.
//   lost or rejected    nothing goes out until the quote is reopened
//
// Pure: no reads, no clock of its own. Every sentence avoids dashes.

import { shortDate } from '../ContactDetail/lib/quoteStatus.ts'

export type QuoteStepAction = 'send' | 'make_job' | 'open_job' | 'set_date'

export type QuoteStepButton = {
  action: QuoteStepAction
  label: string
  /** When set, the button runs on a second tap and reads this meanwhile. */
  confirm?: string
}

export type QuoteStepState = 'draft' | 'sent' | 'changed' | 'changes_requested' | 'approved' | 'job' | 'expired' | 'closed'

export type QuoteNextStep = {
  state: QuoteStepState
  /** The one gold button, or null while the quote waits on the customer. */
  primary: QuoteStepButton | null
  /** A quieter action under it. */
  quiet: QuoteStepButton | null
  /** May the quote go out at all: by email, by text or by link. */
  canGoOut: boolean
}

export type QuoteStepInput = {
  /** fh_quotes.status as stored. */
  status: string | null | undefined
  /** The expiry date has passed on a quote still open to a yes (isQuoteExpired). */
  expired: boolean
  jobId: string | null | undefined
  sentAt: string | null | undefined
  /** See changedSinceSent. */
  changedSinceSent: boolean
}

const SEND_FIRST: QuoteStepButton = { action: 'send', label: 'Send for approval' }
const SEND_AGAIN: QuoteStepButton = { action: 'send', label: 'Send again' }
const SEND_AGAIN_QUIET: QuoteStepButton = { ...SEND_AGAIN, confirm: 'Tap again to send it again' }

export function quoteNextStep(input: QuoteStepInput): QuoteNextStep {
  const status = String(input.status || 'draft').toLowerCase()
  const out = status === 'sent' || status === 'viewed'
  const closed = status === 'lost' || status === 'rejected'
  const wentOut = out || status === 'approved' || status === 'changes_requested' || Boolean(input.sentAt)

  if (input.jobId) {
    return {
      state: 'job',
      primary: { action: 'open_job', label: 'Open the job' },
      quiet: closed ? null : wentOut ? SEND_AGAIN_QUIET : SEND_FIRST,
      canGoOut: !closed
    }
  }
  if (closed) return { state: 'closed', primary: SEND_FIRST, quiet: null, canGoOut: false }
  if (status === 'approved') {
    return { state: 'approved', primary: { action: 'make_job', label: 'Make this a job' }, quiet: SEND_AGAIN_QUIET, canGoOut: true }
  }
  if (input.expired) {
    return { state: 'expired', primary: { action: 'set_date', label: 'Set a new date' }, quiet: null, canGoOut: false }
  }
  if (status === 'changes_requested') {
    return { state: 'changes_requested', primary: { action: 'send', label: 'Send the revision' }, quiet: null, canGoOut: true }
  }
  if (out) {
    return input.changedSinceSent
      ? { state: 'changed', primary: SEND_AGAIN, quiet: null, canGoOut: true }
      : { state: 'sent', primary: null, quiet: SEND_AGAIN_QUIET, canGoOut: true }
  }
  return { state: 'draft', primary: SEND_FIRST, quiet: null, canGoOut: true }
}

/**
 * True when the quote's date has passed while it is still open to a yes:
 * a draft, a sent or viewed quote, or a change request. The customer's page
 * then says expired and cannot be approved. A decided quote never expires.
 * The chip leaves a change request reading Changes requested, so this reads
 * the date itself rather than the chip.
 */
export function isQuoteExpired(quote: { status?: string | null; expires_at?: string | null }, now: number): boolean {
  const status = String(quote.status || 'draft').toLowerCase()
  if (status === 'approved' || status === 'lost' || status === 'rejected') return false
  const ms = stamp(quote.expires_at)
  return ms > 0 && ms < now
}

/* ---- Changed since it was sent ---- */

// sent_at is written by the sender's clock (the send function's, or the
// phone's for Mark as sent); the edit times are the database's. A line's
// time only moves when a person changes that line, so a small allowance
// covers the clocks. The quote's own updated_at also moves with the send
// itself, which lands a little after the time it records, so it gets a
// wider one: a change to the terms inside that half minute is not flagged.
const LINE_SLACK_MS = 2_000
const QUOTE_SLACK_MS = 30_000

function stamp(value: unknown): number {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(ms) ? ms : 0
}

type Stamped = { created_at?: string | null; updated_at?: string | null }

/**
 * True when a quote that is out with the customer was changed after its
 * last send: a line added or edited (the line's own time), or the terms,
 * the title, the expiry date or a deleted line (each moves the quote's
 * updated_at; the database keeps the quote's amount in step with its
 * lines). The customer's link already shows the change, but nobody has
 * told them, so the quote says so and Send again leads.
 */
export function changedSinceSent(
  quote: { status?: string | null; sent_at?: string | null; updated_at?: string | null },
  lines: Stamped[]
): boolean {
  const status = String(quote.status || '').toLowerCase()
  if (status !== 'sent' && status !== 'viewed') return false
  const sent = stamp(quote.sent_at)
  if (!sent) return false
  for (const line of lines) {
    if (Math.max(stamp(line?.updated_at), stamp(line?.created_at)) > sent + LINE_SLACK_MS) return true
  }
  return stamp(quote.updated_at) > sent + QUOTE_SLACK_MS
}

/* ---- The sentences beside the button ---- */

const DAY_MS = 24 * 60 * 60 * 1000

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** "Sent today", "Sent yesterday", "Sent 3d ago" or "Sent Nov 2"; "Sent" when the time is unknown. */
function sentWhen(sentAt: string | null | undefined, now: number): string {
  const ms = stamp(sentAt)
  if (!ms) return 'Sent'
  const then = new Date(ms)
  if (sameDay(then, new Date(now))) return 'Sent today'
  if (sameDay(then, new Date(now - DAY_MS))) return 'Sent yesterday'
  const days = Math.floor((now - ms) / DAY_MS)
  return days >= 1 && days < 30 ? `Sent ${days}d ago` : `Sent ${shortDate(sentAt)}`
}

const whoWaits = (who: string) => (who === 'customer' ? 'the customer' : who)

/**
 * A sent quote's line: when it went, where to when this visit sent it, and
 * who it waits on. "Sent today to dana@example.com. Waiting on Dana."
 */
export function waitingLine({ sentAt, who, sentTo, now = Date.now() }: { sentAt: string | null | undefined; who: string; sentTo?: string | null; now?: number }): string {
  return `${sentWhen(sentAt, now)}${sentTo ? ` to ${sentTo}` : ''}. Waiting on ${whoWaits(who)}.`
}

/** "Changed since it was sent Dec 1. Dana has not been told." */
export function changedLine({ sentAt, who }: { sentAt: string | null | undefined; who: string }): string {
  const date = shortDate(sentAt)
  const told = who === 'customer' ? 'The customer has' : `${who} has`
  return `Changed since it was sent${date ? ` ${date}` : ''}. ${told} not been told.`
}

/**
 * A change request leads with what the customer asked, in their words:
 * "Dana asked for changes: Please separate the cabinet allowance." When no
 * words came with it, the line says what to do next.
 */
export function requestLine({ who, note }: { who: string; note: string | null | undefined }): string {
  const asked = `${who === 'customer' ? 'The customer' : who} asked for changes`
  const words = String(note ?? '').trim()
  return words ? `${asked}: ${words}` : `${asked}. Update the quote, then send the revision.`
}

/**
 * "Expired Nov 29. Set a new date before it goes out again.", without the
 * again for a quote that never went out. After a change request, which
 * the line above it quotes: "The date passed Nov 29. Set a new date, then
 * send the revision."
 */
export function expiredLine({ expiresAt, sentAt, revision = false }: { expiresAt: string | null | undefined; sentAt: string | null | undefined; revision?: boolean }): string {
  const date = shortDate(expiresAt)
  if (revision) return `The date passed${date ? ` ${date}` : ''}. Set a new date, then send the revision.`
  return `Expired${date ? ` ${date}` : ''}. Set a new date before it goes out${sentAt ? ' again' : ''}.`
}

/* ---- Text the link, and calling the customer back ---- */

/**
 * The number as a tel: or sms: address wants it: the digits, with a
 * leading plus when one was written. Empty when there is no number.
 */
export function dialable(phone: string | null | undefined): string {
  const raw = String(phone ?? '').trim()
  const number = (raw.startsWith('+') ? '+' : '') + raw.replace(/\D/g, '')
  return number.replace('+', '') === '' ? '' : number
}

/**
 * The sms: link that opens the phone's Messages app to the customer with
 * the quote link written out, the same hand off Compose uses. Nothing is
 * sent by Fieldhorse: the person presses send in Messages. Empty when
 * there is no number to text.
 */
export function textLinkHref({ phone, url, who, company, title }: { phone: string | null | undefined; url: string; who: string; company?: string | null; title?: string | null }): string {
  const number = dialable(phone)
  if (!number) return ''
  const hello = who && who !== 'customer' ? `Hi ${who}, ` : 'Hi, '
  const what = title?.trim() ? `your quote for ${title.trim()}` : 'your quote'
  const from = company?.trim() ? ` from ${company.trim()}` : ''
  const body = `${hello}here is ${what}${from}. You can look it over and approve it here: ${url}`
  // A slash and a colon may stand as they are in this part of an address,
  // so the link in it stays readable.
  return `sms:${number}?body=${encodeURIComponent(body).replace(/%2F/g, '/').replace(/%3A/g, ':')}`
}
