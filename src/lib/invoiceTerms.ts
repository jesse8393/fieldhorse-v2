// An invoice's payment term (flows-ops-3, after review). A new invoice
// starts On receipt or on the term this phone used last, and its due date
// was stored as a day counted from when the draft was saved. A draft saved
// on Monday and sent on Wednesday then arrived two days overdue: Today
// chased it at once and the customer's email and PDF named a due day that
// had already gone.
//
// A draft now carries a term, the whole days from when it was made to its
// due date, and the term counts from the day it goes out: the send
// function (netlify/functions/send-invoice.js) moves the due date when a
// draft is first sent, and a draft's screen says the term ("Due on
// receipt") instead of a day that may pass before it is sent.

const DAY = 86_400_000

type Dated = { created_at?: string | null; due_at?: string | null }

/**
 * Whole days from when the invoice was made to when it is due: 0 for On
 * receipt, never below 0. Rounded, so a due day picked on the edit screen
 * (local noon) reads as the days a person counted. Null without both dates.
 */
export function termDays(createdAt: string | null | undefined, dueAt: string | null | undefined): number | null {
  const made = Date.parse(createdAt ?? '')
  const due = Date.parse(dueAt ?? '')
  if (!Number.isFinite(made) || !Number.isFinite(due)) return null
  return Math.max(0, Math.round((due - made) / DAY))
}

/**
 * The due date a draft takes when it first goes out: its term, counted
 * from the moment it is sent, so it reads as the send day plus the term in
 * any time zone. Null when the draft has no due date.
 */
export function dueOnSend(invoice: Dated, sentAtIso: string): string | null {
  const days = termDays(invoice.created_at, invoice.due_at)
  const sent = Date.parse(sentAtIso)
  if (days == null || !Number.isFinite(sent)) return null
  return new Date(sent + days * DAY).toISOString()
}

/** How a draft's due date reads before it is sent: "Due on receipt", "Due 14 days after it is sent". */
export function draftDueWords(days: number): string {
  if (days <= 0) return 'Due on receipt'
  return `Due ${days} ${days === 1 ? 'day' : 'days'} after it is sent`
}

/**
 * A draft as it reads once it goes out now, with its due date counted from
 * today, so a PDF built for the send or downloaded to hand over names the
 * day the customer actually has. Anything already out is returned as it is.
 */
export function asIfSentNow<T extends Dated & { status?: string | null }>(invoice: T, now: Date = new Date()): T {
  if (String(invoice.status || '').toLowerCase() !== 'draft') return invoice
  const due = dueOnSend(invoice, now.toISOString())
  return due ? { ...invoice, due_at: due } : invoice
}
