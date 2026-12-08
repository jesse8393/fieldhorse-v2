// One table from a record's status to the tone its chip wears (the one
// look kit, craft-phone-r1). Jobs, Quotes, Money, the invoice, Search and
// Inbox all read it, so a status looks the same on every list:
//
//   success  done, paid or agreed: Approved, Paid, Done, On site, Quoted
//   info     out with the customer, booked or under way: Sent, Viewed,
//            Changes requested, Scheduled, Visit booked, Open
//   danger   late or lapsed: Overdue (and "6 days overdue"), Expired
//   neutral  not started, ended or set aside: Draft, Closed, Lost,
//            Rejected, Void
//
// A record's kind (Lead, Quote, Job, Invoice, Customer) names what it is,
// not how it stands, so it is always neutral. A word the table does not
// know is neutral too. A label with more words ("Sent yesterday", "Paid
// Sep 30") takes the tone of the status it starts with.

import type { ChipTone } from '../components/fh/Chip.tsx'

/** What a record is. Its chip is always neutral. */
export const RECORD_KINDS = ['lead', 'quote', 'job', 'invoice', 'customer', 'client', 'task', 'visit', 'note', 'file', 'teammate', 'event'] as const

const KINDS = new Set<string>(RECORD_KINDS)

export const STATUS_TONES: Readonly<Record<string, ChipTone>> = {
  approved: 'success',
  accepted: 'success',
  paid: 'success',
  done: 'success',
  completed: 'success',
  'on site': 'success',
  passed: 'success',
  won: 'success',
  quoted: 'success',
  'became a job': 'success',

  sent: 'info',
  viewed: 'info',
  opened: 'info',
  'changes requested': 'info',
  scheduled: 'info',
  booked: 'info',
  'visit booked': 'info',
  new: 'info',
  open: 'info',
  'in progress': 'info',
  active: 'info',
  partial: 'info',
  'partially paid': 'info',
  'draft ready': 'info',

  overdue: 'danger',
  expired: 'danger',
  failed: 'danger',
  'inspection failed': 'danger',

  draft: 'neutral',
  closed: 'neutral',
  lost: 'neutral',
  rejected: 'neutral',
  declined: 'neutral',
  void: 'neutral',
  held: 'neutral',
  cancelled: 'neutral',
  canceled: 'neutral',
  archived: 'neutral'
}

/** 'Changes_requested ' as 'changes requested'. */
function wordsOf(status: string | null | undefined): string {
  return String(status ?? '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** The tone a record's kind wears: always neutral. */
export function kindTone(): ChipTone {
  return 'neutral'
}

/** The tone a status, or a label that starts with one, wears. */
export function statusTone(status: string | null | undefined): ChipTone {
  const words = wordsOf(status)
  if (!words) return 'neutral'
  if (KINDS.has(words)) return kindTone()
  const exact = STATUS_TONES[words]
  if (exact) return exact
  if (/\boverdue\b/.test(words)) return 'danger'
  // The longest status the label starts with: "visit booked Thu" before "visit".
  const lead = Object.keys(STATUS_TONES)
    .filter((key) => words.startsWith(`${key} `))
    .sort((a, b) => b.length - a.length)[0]
  return lead ? STATUS_TONES[lead] : 'neutral'
}
