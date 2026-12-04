// src/lib/waiting.ts
//
// "Waits for you" (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md,
// Task 9; spec section 7): every agent draft and escalation that waits on
// the owner, and the two lead buttons, take over and the call outcome.
//
// Reads: fh_agent_runs with status proposed (the worker holds a draft there
// and writes why in error; proposal.refused_booking is a booking it would
// not make, proposal.actions may hold a {type: 'book'} it will make on
// approval), and a lead's booked phone calls in fh_appointments.
// Writes: fh_agent_run_approve (send, with the text as edited),
// fh_agent_run_reject (skip), fh_owner_takeover and fh_call_outcome. The
// last three refuse anyone but an owner, admin or manager with 42501.
//
// The first half is pure and unit tested (src/lib/waiting.test.ts). Every
// write says what went wrong in plain words through WaitingError, so a
// screen never shows a database message, and every write refuses up front
// with no signal: nothing here waits to go out later. Nothing under the
// 'waiting' key is saved to the offline cache (lib/queryPersistence.ts), so
// a draft read back from an old cache is never offered as current.

import { onlineManager, useQuery } from '@tanstack/react-query'
import { supabase } from './supabase.ts'
import { draftChannel, draftText } from './inbox.ts'
import { useOrgScope } from './orgScope.ts'
import { plainError } from './serviceErrors.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import type { Json } from './database.types.ts'

/** The status of an agent run that waits for a person. */
export const WAITING_STATUS = 'proposed'

/** Parker works in Central time; booking times read in it (spec section 9). */
export const COMPANY_ZONE = 'America/Chicago'

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export type WaitingKind = 'draft' | 'escalation'

/** A booking an agent proposed: the booking type and the start it would book. */
export type BookingRef = { bookingTypeKey: string; start: string }

/** A booking the worker refused, with its reason (such as "time not offered"). */
export type RefusedBooking = BookingRef & { reason: string }

export type WaitingItem = {
  runId: string
  clientId: string
  clientName: string
  town: string | null
  agentName: string
  /** A draft has text to send or a booking to make; an escalation needs the owner. */
  kind: WaitingKind
  body: string | null
  /** The agent's note to the owner (proposal.escalate). */
  summary: string | null
  /** Why the worker held it (the run's error), raw. holdReasonLine words it. */
  holdReason: string | null
  refusedBooking: RefusedBooking | null
  createdAt: string
  /** The conversation the run answers, for "See the conversation". */
  conversationId: string | null
  /** The channel and subject the proposal names. */
  channel: string | null
  subject: string | null
  /** What Send books (proposal.actions {type: 'book'}), or null. */
  booking: BookingRef | null
}

/** One fh_agent_runs row as loadWaiting reads it. */
export type WaitingRunRow = {
  id: string
  client_id: string | null
  conversation_id: string | null
  proposal: Json | null
  error: string | null
  created_at: string
  fh_agents: { name: string | null } | null
  fh_clients: { name: string | null; company_name: string | null; address: string | null } | null
}

export const WAITING_SELECT =
  'id, client_id, conversation_id, proposal, error, created_at, fh_agents(name), fh_clients(name, company_name, address)'

type JsonObject = Record<string, Json | undefined>

function asObject(value: Json | null | undefined): JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : null
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

// ---------------------------------------------------------------------------
// The town in an address
// ---------------------------------------------------------------------------

const ZIP = /\b\d{5}(?:-\d{4})?\b/
const STATES = new Set(
  ('alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas '
    + 'kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada ohio oklahoma '
    + 'oregon pennsylvania tennessee tenn texas utah vermont virginia washington wisconsin wyoming').split(' ')
    .concat(['new hampshire', 'new jersey', 'new mexico', 'new york', 'north carolina', 'north dakota', 'rhode island', 'south carolina', 'south dakota', 'west virginia'])
)

function isStateOrZip(part: string): boolean {
  const rest = part.replace(ZIP, '').trim()
  return rest !== part.trim() || /^[A-Za-z]{2}$/.test(rest) || STATES.has(rest.toLowerCase())
}

/**
 * The town in a free text address: "418 Kingwood Dr, Murfreesboro, TN 37130"
 * reads "Murfreesboro". Null when there is none to read (a street alone).
 */
export function townFromAddress(address: string | null | undefined): string | null {
  const parts = String(address ?? '').split(/[\n,]/).map((p) => p.trim()).filter(Boolean)
  if (parts.length > 1 && isStateOrZip(parts[parts.length - 1])) parts.pop()
  const town = parts[parts.length - 1]
  if (!town || /\d/.test(town) || isStateOrZip(town)) return null
  return town
}

// ---------------------------------------------------------------------------
// A run as a card
// ---------------------------------------------------------------------------

function bookingFrom(value: Json | undefined): BookingRef | null {
  const o = asObject(value)
  const key = asText(o?.booking_type_key)
  const start = asText(o?.start)
  return key && start ? { bookingTypeKey: key, start } : null
}

/** One waiting run as the screen shows it, or null for a run with no client (nothing to act on). */
export function toWaitingItem(row: WaitingRunRow): WaitingItem | null {
  if (!row.client_id) return null
  const proposal = asObject(row.proposal) ?? {}
  const body = draftText(row.proposal ?? undefined) || null
  const actions = Array.isArray(proposal.actions) ? proposal.actions : []
  const book = actions.find((a) => asObject(a)?.type === 'book')
  const booking = bookingFrom(book)
  const refused = bookingFrom(proposal.refused_booking)
  const client = row.fh_clients
  return {
    runId: row.id,
    clientId: row.client_id,
    clientName: asText(client?.name) || asText(client?.company_name) || 'Customer',
    town: townFromAddress(client?.address),
    agentName: asText(row.fh_agents?.name) || 'Agent',
    kind: body || booking ? 'draft' : 'escalation',
    body,
    summary: asText(proposal.escalate) || null,
    holdReason: asText(row.error) || null,
    refusedBooking: refused ? { ...refused, reason: asText(asObject(proposal.refused_booking)?.reason) } : null,
    createdAt: row.created_at,
    conversationId: row.conversation_id ?? null,
    channel: asText(proposal.channel) || null,
    subject: asText(proposal.subject) || null,
    booking
  }
}

function newestFirst(a: WaitingItem, b: WaitingItem): number {
  const ta = Date.parse(a.createdAt)
  const tb = Date.parse(b.createdAt)
  return (Number.isFinite(tb) ? tb : -Infinity) - (Number.isFinite(ta) ? ta : -Infinity) || 0
}

/** Every draft and escalation in the company that waits on the owner, newest first. */
export async function loadWaiting(orgId: string): Promise<WaitingItem[]> {
  const { data, error } = await supabase
    .from('fh_agent_runs')
    .select(WAITING_SELECT)
    .eq('org_id', orgId)
    .eq('status', WAITING_STATUS)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return ((data ?? []) as unknown as WaitingRunRow[])
    .map(toWaitingItem)
    .filter((item): item is WaitingItem => item !== null)
    .sort(newestFirst)
}

// ---------------------------------------------------------------------------
// Why it waits, in plain words
// ---------------------------------------------------------------------------

// The reasons automation-worker writes when it holds a draft (agentRun:
// forcedDraftReason, autoBlock and hold), each as a short line the owner
// reads. "You" is the owner; nothing here is ever sent to a customer.
const HOLD_LINES: Record<string, string> = {
  'time not offered': 'It tried to book a time it never offered.',
  'message confirms a time that was not booked': 'The text promises a time nobody booked.',
  'daily agent text ceiling reached': 'This customer hit the daily limit on agent texts.',
  'daily agent message cap reached': 'This customer hit the daily limit on texts agents start.',
  'draft names the owner': 'The draft uses your name. Customers should never see it.',
  'owner is handling this client': 'You took this customer over.',
  'conversation too long to check': 'The conversation was too long to check for words like lawyer or insurance.',
  'escalation keyword in a client message': 'They mentioned something like a lawyer, insurance or a complaint.',
  'agent requested owner review': 'The agent asked you to look first.',
  'draft mentions a dollar amount': 'The draft mentions a dollar amount.',
  'draft has a dash': 'The draft has a dash the agent could not rewrite.',
  'could not verify owner name': 'Could not check the draft for your name.',
  'could not verify daily agent message cap': "Could not count today's texts to this customer.",
  'could not verify owner handling': 'Could not check whether you took this customer over.'
}

/** automation-worker's reason for a draft that uses the one trade label Parker never uses (no_dashes). */
const TRADE_LABEL_REASON = /^draft says general\s+contractor$/i

const TYPE_LABELS: Record<string, string> = { phone_call: 'Phone call', free_estimate: 'Quote visit' }

/** "Phone call", "Estimate visit", or the key in words. */
export function bookingTypeLabel(key: string | null | undefined): string {
  const k = String(key ?? '').trim()
  if (TYPE_LABELS[k]) return TYPE_LABELS[k]
  const words = k.replace(/[_\s]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : 'Booking'
}

function withArticle(label: string): string {
  const lower = label.toLowerCase()
  return `${/^[aeiou]/.test(lower) ? 'an' : 'a'} ${lower}`
}

/**
 * A database message from fh_agent_run_approve in plain words, or '' when
 * it is not one this screen knows. A raw message is never shown.
 */
function plainDetail(detail: string): string {
  const d = detail.trim()
  if (/slot no longer available/i.test(d)) return 'That time is no longer open.'
  if (/customer context is not available/i.test(d)) return 'This customer is no longer on file in this company.'
  const upcoming = /already has an upcoming (\w+) booked for (.+?)\.?$/i.exec(d)
  if (upcoming) return `They already have ${withArticle(bookingTypeLabel(upcoming[1]))} booked for ${upcoming[2].replace(/\b(AM|PM)\b/, (s) => s.toLowerCase())}.`
  if (/owner is handling this client/i.test(d)) return 'You took this customer over.'
  if (/no phone number/i.test(d)) return 'This customer has no phone number.'
  if (/visit is booked only after a call/i.test(d)) return 'A visit can be booked only after you mark the call Book a visit.'
  if (/can book only/i.test(d)) return 'Agents can book only a phone call or a quote visit.'
  if (/no time zone offset|not a time/i.test(d)) return 'The booking time in it was not valid.'
  if (/matched another client/i.test(d)) return 'The booking matched another customer with this phone number.'
  if (/agent run (is \w+|not found)/i.test(d)) return 'It was already handled.'
  return ''
}

/** Why a draft or escalation waits, in one short line. Never shows the raw reason. */
export function holdReasonLine(reason: string | null | undefined, kind: WaitingKind): string {
  const r = String(reason ?? '').trim()
  if (!r) return kind === 'draft' ? 'This agent waits for your OK before it sends.' : 'The agent handed this one to you.'
  const known = HOLD_LINES[r.toLowerCase()]
  if (known) return known
  // The worker's reason names the trade label the company never uses; the line never repeats it.
  if (TRADE_LABEL_REASON.test(r)) return 'The draft calls your company something other than a construction company.'
  const failed = /^booking failed:\s*(.*)$/is.exec(r)
  if (failed) return ['The booking did not go through.', plainDetail(failed[1])].filter(Boolean).join(' ')
  const unsent = /^not sent:\s*(.*)$/is.exec(r)
  if (unsent) return ['It could not send.', plainDetail(unsent[1])].filter(Boolean).join(' ')
  return 'Held for a check before sending.'
}

// ---------------------------------------------------------------------------
// Booking times
// ---------------------------------------------------------------------------

// As automation-worker reads a start: only with a zone (Z or an offset).
const START_WITH_OFFSET = /(Z|[+-]\d\d:?\d\d)$/

const TIME_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: COMPANY_ZONE, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
})

/** "Wed, Dec 2 at 10:00 am" in Central time, or null when the start is not a time with a zone. */
export function companyTimeLabel(start: string | null | undefined): string | null {
  const s = String(start ?? '').trim()
  if (!START_WITH_OFFSET.test(s)) return null
  const ms = Date.parse(s)
  if (!Number.isFinite(ms)) return null
  const part = (type: string) => TIME_FORMAT.formatToParts(new Date(ms)).find((p) => p.type === type)?.value ?? ''
  return `${part('weekday')}, ${part('month')} ${part('day')} at ${part('hour')}:${part('minute')} ${part('dayPeriod').toLowerCase()}`
}

/** What Send books: "Phone call", "Thu, Dec 3 at 2:30 pm". */
export function bookingView(booking: BookingRef): { what: string; when: string } {
  return { what: bookingTypeLabel(booking.bookingTypeKey), when: companyTimeLabel(booking.start) ?? `"${booking.start}"` }
}

/** A refused booking: the type, the time the agent tried (in Central time, or as written), and why. */
export function refusedBookingView(refused: RefusedBooking): { what: string; when: string; why: string } {
  return {
    ...bookingView(refused),
    why: refused.reason.trim().toLowerCase() === 'time not offered'
      ? 'That time was never offered, so nothing was booked.'
      : 'It was not booked.'
  }
}

// ---------------------------------------------------------------------------
// Failures in plain words
// ---------------------------------------------------------------------------

/** A write that failed, with the line to show. `gone` means someone already handled the run. */
export class WaitingError extends Error {
  readonly code: string | null
  readonly gone: boolean
  /** The booking's time is no longer open: the screen offers the text alone, or Skip. */
  readonly slotGone: boolean
  constructor(message: string, options: { code?: string | null; gone?: boolean; slotGone?: boolean } = {}) {
    super(message)
    this.name = 'WaitingError'
    this.code = options.code ?? null
    this.gone = options.gone ?? false
    this.slotGone = options.slotGone ?? false
  }
}

const NETWORK = /failed to fetch|networkerror|network ?error|load failed|network request failed|fetch failed|internet connection|network connection was lost/i

function fieldsOf(error: unknown): { code: string; message: string } {
  if (error && typeof error === 'object') {
    const e = error as { code?: unknown; message?: unknown }
    return { code: typeof e.code === 'string' ? e.code : '', message: typeof e.message === 'string' ? e.message : '' }
  }
  return { code: '', message: typeof error === 'string' ? error : '' }
}

const OUTCOME_LABELS: Record<CallOutcome, string> = {
  book_visit: 'Book a visit',
  quote_no_visit: 'Quote, no visit',
  not_fit: 'Not a fit'
}

/**
 * A failed send in words. An error the database answered with a code
 * rolled back, so nothing was sent; only an error with no code (the request
 * never answered) leaves it unknown.
 */
function sendError(error: unknown): WaitingError {
  const { code, message } = fieldsOf(error)
  if (/agent run (is \w+|not found)/i.test(message)) return new WaitingError('This one was already handled.', { code, gone: true })
  if (message.trim() === 'not allowed') return new WaitingError('Only an owner, admin or manager can send this.', { code })
  if (/owner is handling this client/i.test(message)) return new WaitingError('You took this customer over, so nothing was sent.', { code })
  if (code) {
    const detail = plainDetail(message)
    return new WaitingError(detail ? `Nothing was sent. ${detail}` : 'Nothing was sent. Try again, or skip it.', {
      code, slotGone: /slot no longer available/i.test(message)
    })
  }
  return new WaitingError("We couldn't confirm this went out. Check the conversation before sending again.")
}

function skipError(error: unknown): WaitingError {
  const { code, message } = fieldsOf(error)
  if (NETWORK.test(message)) return new WaitingError('No signal. Nothing changed.', { code })
  return new WaitingError('Could not skip this. Try again.', { code })
}

function takeOverError(error: unknown): WaitingError {
  const { code, message } = fieldsOf(error)
  if (NETWORK.test(message)) return new WaitingError('No signal. Nothing changed.', { code })
  if (code === '42501') return new WaitingError('Only an owner, admin or manager can take over a customer.', { code })
  return new WaitingError('Could not take this customer over. Try again.', { code })
}

function outcomeError(error: unknown): WaitingError {
  const { code, message } = fieldsOf(error)
  if (NETWORK.test(message)) return new WaitingError('No signal. Nothing was saved.', { code })
  if (code === '42501') return new WaitingError('Only an owner, admin or manager can record how a call went.', { code })
  const earlier = /already has an outcome:\s*(\w+)/i.exec(message)
  if (earlier) {
    const label = OUTCOME_LABELS[earlier[1] as CallOutcome]
    return new WaitingError(label ? `This call is already marked ${label}.` : 'This call already has an outcome.', { code })
  }
  if (/cancelled/i.test(message)) return new WaitingError('This call was cancelled.', { code })
  if (/only a booked phone call/i.test(message)) return new WaitingError('Only a booked phone call has an outcome.', { code })
  return new WaitingError('Could not save how the call went. Try again.', { code })
}

/**
 * The line a screen shows for a failed write: a WaitingError's own sentence
 * (written here, never a database's), or plainError's for anything else.
 */
export function failureLine(error: unknown, fallback: string): string {
  return error instanceof WaitingError ? error.message : plainError(error, fallback)
}

function requireSignal(message: string) {
  if (!onlineManager.isOnline()) throw new WaitingError(message)
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Send: approve the run with the text as edited (fh_agent_run_approve,
 * p_body). Pass null to approve a run that only books a time; any text
 * passed must have words, because an empty p_body would send the agent's
 * original words instead. Resolves the message id, or null when no text
 * went out.
 */
export async function send(runId: string, body: string | null): Promise<string | null> {
  const text = body === null ? null : body.trim()
  if (text === '') throw new WaitingError('Write the text before sending.')
  requireSignal('No signal. Nothing was sent.')
  const { data, error } = await supabase.rpc('fh_agent_run_approve', text === null
    ? { p_agent_run_id: runId }
    : { p_agent_run_id: runId, p_body: text })
  if (error) throw sendError(error)
  return (data as string | null) ?? null
}

/**
 * Skip: turn the run down (fh_agent_run_reject). Nothing is sent. For an
 * escalation, pass `resume`: the client's needs_owner tag comes off
 * (fh_tag_remove), so the agents carry on with them. A tag that could not
 * come off still counts as skipped; `resumed` says which.
 */
export async function skip(runId: string, options: { resume?: { orgId: string; clientId: string } } = {}): Promise<{ resumed: boolean }> {
  requireSignal('No signal. Nothing changed.')
  const { error } = await supabase.rpc('fh_agent_run_reject', { p_agent_run_id: runId, p_reason: 'skipped' })
  if (error) throw skipError(error)
  if (!options.resume) return { resumed: false }
  const { error: tagError } = await supabase.rpc('fh_tag_remove', {
    p_org_id: options.resume.orgId, p_client_id: options.resume.clientId, p_tag: 'needs_owner'
  })
  return { resumed: !tagError }
}

/**
 * The text alone, when the booking in a draft can no longer be made: the
 * owner sends the words as his own (fh_send_message), and the run is
 * turned down, so nothing is booked. Like any text the owner sends a lead,
 * it stops the agents on that lead.
 */
export async function sendTextOnly(item: Pick<WaitingItem, 'runId' | 'clientId' | 'channel' | 'subject'>, body: string): Promise<string | null> {
  const text = body.trim()
  if (!text) throw new WaitingError('Write the text before sending.')
  requireSignal('No signal. Nothing was sent.')
  const channel = draftChannel(item.channel) ?? 'sms'
  const { data, error } = await supabase.rpc('fh_send_message', {
    p_body: text, p_channel: channel, p_client_id: item.clientId,
    ...(channel === 'email' && item.subject ? { p_subject: item.subject } : {})
  })
  if (error) throw sendError(error)
  // The text went. A run the takeover already turned down answers quietly.
  await supabase.rpc('fh_agent_run_reject', { p_agent_run_id: item.runId, p_reason: 'sent_without_booking' })
  return (data as string | null) ?? null
}

/**
 * Take over: the owner handles this client from now on. Agents and
 * workflows stop on them for good (fh_owner_takeover, source app_button).
 * Pass the company when it is known; otherwise the client's is read first.
 */
export async function takeOver(clientId: string, orgId?: string | null): Promise<void> {
  requireSignal('No signal. Nothing changed.')
  let org = orgId ?? null
  if (!org) {
    const { data, error } = await supabase.from('fh_clients').select('org_id').eq('id', clientId).maybeSingle()
    if (error) throw takeOverError(error)
    org = (data as { org_id: string | null } | null)?.org_id ?? null
    if (!org) throw new WaitingError('Could not take this customer over. Try again.')
  }
  const { error } = await supabase.rpc('fh_owner_takeover', { p_org_id: org, p_client_id: clientId, p_source: 'app_button' })
  if (error) throw takeOverError(error)
}

export type CallOutcome = 'book_visit' | 'quote_no_visit' | 'not_fit'

export type CallOutcomeResult = { quotePath?: string; needsOwner: boolean; already: boolean }

/** The three outcome buttons, in order, with what each starts. */
export const CALL_OUTCOMES: Array<{ key: CallOutcome; label: string; hint: string }> = [
  { key: 'book_visit', label: OUTCOME_LABELS.book_visit, hint: 'The agent texts visit times and books one.' },
  { key: 'quote_no_visit', label: OUTCOME_LABELS.quote_no_visit, hint: 'Opens a new quote. Agents stop on this lead.' },
  { key: 'not_fit', label: OUTCOME_LABELS.not_fit, hint: 'The agent writes a polite note for your OK.' }
]

export function outcomeLabel(outcome: CallOutcome): string {
  return OUTCOME_LABELS[outcome]
}

/**
 * What an outcome button starts. For a client the owner took over
 * (owner_handling), fh_call_outcome runs Book a visit as a draft, so the
 * agent drafts the visit times for his OK instead of texting them.
 */
export function outcomeHint(outcome: CallOutcome, handling: boolean): string {
  if (outcome === 'book_visit' && handling) return 'The agent drafts visit times for your OK.'
  return CALL_OUTCOMES.find((o) => o.key === outcome)?.hint ?? ''
}

/**
 * Records how a booked phone call went (fh_call_outcome). quote_no_visit
 * comes back with the new quote's path; needsOwner means no agent will
 * follow up; already means the same outcome was recorded before.
 */
export async function setCallOutcome(appointmentId: string, outcome: CallOutcome): Promise<CallOutcomeResult> {
  requireSignal('No signal. Nothing was saved.')
  const { data, error } = await supabase.rpc('fh_call_outcome', { p_appointment_id: appointmentId, p_outcome: outcome })
  if (error) throw outcomeError(error)
  const result = asObject(data as Json) ?? {}
  const quotePath = asText(result.quote_path)
  return {
    ...(quotePath.startsWith('/') ? { quotePath } : {}),
    needsOwner: result.needs_owner === true,
    already: result.already === true
  }
}

/** What the lead screen says after an outcome is recorded. */
export function callOutcomeNote(
  outcome: CallOutcome,
  result: Pick<CallOutcomeResult, 'needsOwner' | 'already'>,
  options: { handling?: boolean } = {}
): { title: string; body: string } {
  const label = OUTCOME_LABELS[outcome]
  if (result.already) return { title: `Already marked: ${label}`, body: 'Nothing new was started.' }
  if (result.needsOwner) return { title: `Marked: ${label}`, body: 'No agent will follow up on this one. Text them yourself.' }
  switch (outcome) {
    case 'book_visit': return { title: `Marked: ${label}`, body: options.handling ? 'The agent will draft visit times for your OK.' : 'The agent will text them visit times.' }
    case 'not_fit': return { title: `Marked: ${label}`, body: 'The agent is writing a short, polite note. It waits for your OK.' }
    default: return { title: `Marked: ${label}`, body: 'Agents stopped on this lead. Quote it when you are ready.' }
  }
}

// ---------------------------------------------------------------------------
// A lead's booked calls
// ---------------------------------------------------------------------------

export type CallAppointment = {
  id: string
  start_at: string
  status: string
  call_outcome: string | null
  /** Why the booked call was never dialed (no owner phone, quiet hours, too late and so on), or null. */
  bridge_skipped?: string | null
  /**
   * Whether the bridge call connected: true when the owner pressed 1 and the
   * customer picked up, false when it ended any other way, null when there is
   * no bridge call to read or it has not ended.
   */
  bridge_connected?: boolean | null
  fh_booking_types: { location_mode: string | null } | null
}

/** The statuses of a phone call that took place (or should have): not cancelled, rescheduled or a no show. */
const HELD_CALL = new Set(['booked', 'confirmed', 'completed'])

/**
 * The phone call that waits for an outcome: the latest booked, confirmed or
 * completed phone call whose start time has passed, and only while it has
 * no outcome. An older call left unmarked never comes back once a newer one
 * is marked. Null when there is none, so the panel shows only after a call.
 */
export function callNeedingOutcome<T extends CallAppointment>(appointments: T[], now: number): T | null {
  let latest: T | null = null
  let latestAt = -Infinity
  for (const a of appointments) {
    if (a.fh_booking_types?.location_mode !== 'phone' || !HELD_CALL.has(String(a.status).toLowerCase())) continue
    // A call that never connected is not asked about.
    if (a.bridge_skipped || a.bridge_connected === false) continue
    const at = Date.parse(a.start_at)
    if (!Number.isFinite(at) || at > now || at <= latestAt) continue
    latest = a
    latestAt = at
  }
  return latest && !latest.call_outcome ? latest : null
}

/** Bridge call states that end with the owner and the customer talking (the owner pressed 1; customer_no_answer replaces it). */
const BRIDGE_CONNECTED = new Set(['connecting'])
/** Message statuses of a bridge call that ended, or never rang. */
const BRIDGE_ENDED = new Set(['delivered', 'undelivered', 'failed', 'canceled'])

/**
 * Whether each phone call's bridge connected, from the call message the
 * booked call dispatch made for it (fh_outbox call row, payload.appointment_id).
 * Null for a call with no such message or one still ringing; all null when it
 * cannot be read, so the panel still asks.
 */
async function bridgeStates(orgId: string, ids: string[]): Promise<Map<string, boolean | null>> {
  const states = new Map<string, boolean | null>()
  if (!ids.length) return states
  const { data: boxes, error } = await supabase
    .from('fh_outbox')
    .select('message_id, payload')
    .eq('org_id', orgId)
    .eq('kind', 'call')
    .in('payload->>appointment_id', ids)
  if (error || !Array.isArray(boxes)) return states
  const byMessage = new Map<string, string>()
  for (const b of boxes as Array<{ message_id: string | null; payload: { appointment_id?: string } | null }>) {
    if (b.message_id && b.payload?.appointment_id) byMessage.set(b.message_id, b.payload.appointment_id)
  }
  if (!byMessage.size) return states
  const { data: messages, error: messageError } = await supabase
    .from('fh_messages')
    .select('id, status, call_status')
    .in('id', [...byMessage.keys()])
  if (messageError || !Array.isArray(messages)) return states
  for (const m of messages as Array<{ id: string; status: string | null; call_status: string | null }>) {
    const appointmentId = byMessage.get(m.id)
    if (!appointmentId) continue
    const connected = BRIDGE_CONNECTED.has(String(m.call_status))
    const ended = connected || (m.call_status !== null && m.call_status !== undefined) || BRIDGE_ENDED.has(String(m.status))
    // A connected bridge wins over any other call for the same appointment.
    if (connected) states.set(appointmentId, true)
    else if (ended && states.get(appointmentId) !== true) states.set(appointmentId, false)
  }
  return states
}

/** A client's phone calls and visits, newest first, for the call outcome panel, each phone call with whether its bridge connected. */
export async function loadClientCalls(orgId: string, clientId: string): Promise<CallAppointment[]> {
  const { data, error } = await supabase
    .from('fh_appointments')
    .select('id, start_at, status, call_outcome, bridge_skipped, fh_booking_types(location_mode)')
    .eq('org_id', orgId)
    .eq('client_id', clientId)
    .order('start_at', { ascending: false })
    .limit(20)
  if (error) throw error
  const list = (data ?? []) as unknown as CallAppointment[]
  const phoneCalls = list.filter((a) => a.fh_booking_types?.location_mode === 'phone' && !a.bridge_skipped).map((a) => a.id)
  const states = await bridgeStates(orgId, phoneCalls)
  return list.map((a) => ({ ...a, bridge_connected: states.get(a.id) ?? null }))
}

/** True when the owner already took this client over (tag owner_handling). */
export async function loadOwnerHandling(orgId: string, clientId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('fh_client_tags')
    .select('tag')
    .eq('org_id', orgId)
    .eq('client_id', clientId)
    .eq('tag', 'owner_handling')
    .limit(1)
  if (error) throw error
  return (data ?? []).length > 0
}

// ---------------------------------------------------------------------------
// Who sees the agent screens, and what blocks Send
// ---------------------------------------------------------------------------

/**
 * The agent screens show for a company whose engine is on and that has an
 * owner alert phone (fh_org_settings.owner_alert_phone, set for Parker in
 * Task 10). Every other company sees the app exactly as before.
 */
export function agentsOn(settings: { engine_enabled?: boolean | null; owner_alert_phone?: string | null } | null | undefined): boolean {
  return settings?.engine_enabled === true && String(settings.owner_alert_phone ?? '').trim() !== ''
}

// As automation-worker reads text: NFKC, and no format characters (a zero
// width space cannot hide a name).
const plainText = (text: string) => text.normalize('NFKC').replace(/\p{Cf}/gu, '')
const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv'])
const nameWords = (s: unknown): string[] =>
  (plainText(String(s ?? '')).match(/[\p{L}']+/gu) ?? []).map((w) => w.replace(/^'+|'+$/g, '')).filter(Boolean)

/**
 * The owner's first and last name, which customers never see, as the
 * worker's owner name guard reads them: two letters or more, and not a word
 * of the company name (Parker Construction texts say "Parker" all day).
 */
export function ownerNameWords(fullName: string | null | undefined, companyName: string | null | undefined): string[] {
  const company = new Set(nameWords(companyName).map((w) => w.toLowerCase()))
  const parts = nameWords(fullName).filter((w) => !NAME_SUFFIXES.has(w.toLowerCase()))
  const out: string[] = []
  for (const word of [parts[0], parts.length > 1 ? parts[parts.length - 1] : undefined]) {
    if (word && word.length >= 2 && !company.has(word.toLowerCase()) && !out.includes(word)) out.push(word)
  }
  return out
}

const regexLiteral = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function namesIn(text: string, names: string[]): boolean {
  const plain = plainText(text)
  return names.some((name) => new RegExp(`(?<![\\p{L}\\p{N}])${regexLiteral(name)}(?![\\p{L}\\p{N}])`, 'iu').test(plain))
}

export type SendBlock = 'empty' | 'name' | 'price' | 'time'

/**
 * Why Send stays off for the text as it stands, or null when it may go:
 * no words, the owner's name, a dollar amount, or a time the worker said
 * nobody booked (until the text is changed).
 */
export function sendBlock(input: {
  text: string
  original: string | null
  holdReason: string | null
  ownerNames: string[]
  needsTimeEdit: boolean
}): SendBlock | null {
  const text = input.text.trim()
  if (!text) return 'empty'
  if (namesIn(text, input.ownerNames)) return 'name'
  if (/\$\s?\d/.test(plainText(text))) return 'price'
  const timeHeld = input.needsTimeEdit || input.holdReason === 'message confirms a time that was not booked'
  if (timeHeld && text === (input.original ?? '').trim()) return 'time'
  return null
}

export function sendBlockLine(block: SendBlock, { viewerIsOwner }: { viewerIsOwner: boolean }): string {
  switch (block) {
    case 'empty': return 'Write the text before sending.'
    case 'name': return viewerIsOwner ? 'Take your name out to send. Customers only hear "our team."' : "Take the owner's name out to send."
    case 'price': return 'Take the price out to send.'
    case 'time': return 'Change the time in the text to send it.'
  }
}

const BUSINESS_WORDS = new Set([
  'llc', 'inc', 'co', 'company', 'properties', 'property', 'construction', 'group', 'management', 'apartments',
  'homes', 'realty', 'church', 'corp', 'ltd', 'hoa', 'association', 'services', 'partners', 'holdings', 'investments'
])

/**
 * The name a line calls a client by: a person's first name, a company's
 * whole name ("Oak Hollow Properties", never "Oak").
 */
export function callName(name: string): string {
  const full = name.trim()
  const words = full.split(/\s+/).filter(Boolean)
  const business = words.some((w) => BUSINESS_WORDS.has(w.toLowerCase().replace(/[^a-z]/g, '')))
  if (!words.length || business || !/^[\p{L}']+$/u.test(words[0])) return full
  return words[0]
}

/** True once a booking's start is behind us. A start that is not a time never counts as passed. */
export function bookingPassed(booking: BookingRef, now: number): boolean {
  if (!START_WITH_OFFSET.test(booking.start.trim())) return false
  const at = Date.parse(booking.start)
  return Number.isFinite(at) && at < now
}

// ---------------------------------------------------------------------------
// Reads as queries
// ---------------------------------------------------------------------------

export const waitingKeys = {
  all: ['waiting'] as const,
  /** Not under 'waiting', so it is kept offline like the engine switch: the nav does not jump on a cold open. */
  agentsOn: (orgId: string | null | undefined) => ['agentsOn', orgId ?? null] as const,
  list: (orgId: string | null | undefined) => ['waiting', 'list', orgId ?? null] as const,
  calls: (orgId: string | null | undefined, clientId: string | null | undefined) => ['waiting', 'calls', orgId ?? null, clientId ?? null] as const,
  handling: (orgId: string | null | undefined, clientId: string | null | undefined) => ['waiting', 'handling', orgId ?? null, clientId ?? null] as const
}

/**
 * The waiting list for the active company. The header badge and the screen
 * share it. Read again every time the screen opens, so a draft sent or
 * skipped on another device is never offered here.
 */
export function useWaiting({ enabled = true }: { enabled?: boolean } = {}) {
  const { user } = useAuth()
  const orgId = useOrgScope(user?.id)
  const query = useQuery({
    queryKey: waitingKeys.list(orgId),
    queryFn: () => loadWaiting(orgId as string),
    enabled: enabled && typeof orgId === 'string',
    staleTime: 15_000,
    refetchOnMount: 'always'
  })
  return { ...query, orgId }
}

/**
 * Whether the agent screens show for the active company (agentsOn):
 * undefined while loading. A failed read, or no company, means no, so the
 * app stays as it was.
 */
export function useAgentsOn(): boolean | undefined {
  const { user } = useAuth()
  const orgId = useOrgScope(user?.id)
  const query = useQuery({
    queryKey: waitingKeys.agentsOn(orgId),
    // Only the answer is kept: the phone number itself never goes in the cache.
    queryFn: async (): Promise<boolean> => {
      const { data, error } = await supabase
        .from('fh_org_settings')
        .select('engine_enabled, owner_alert_phone')
        .eq('org_id', orgId as string)
        .maybeSingle()
      if (error) throw error
      return agentsOn(data as { engine_enabled?: boolean | null; owner_alert_phone?: string | null } | null)
    },
    enabled: typeof orgId === 'string',
    staleTime: 5 * 60_000
  })
  if (orgId === undefined) return undefined
  if (orgId === null) return false
  if (query.data !== undefined) return query.data
  return query.isError ? false : undefined
}
