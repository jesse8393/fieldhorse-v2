// The crew clock with no signal (states-4).
//
// Clock in and Clock out are kept on the phone when there is no signal,
// with the time they were tapped, and the offline queue (outbox.ts) sends
// them when the signal returns: a clock in as an insert with an id made
// here (replayed as an upsert, so it never lands twice), a clock out as an
// update of that id. The same times went from the phone before, so the
// database trusts nothing new. With signal they go straight out as before.
//
// Undo after a clock out (flows-ops-16) clears the end time again, the
// one change a member may make to their own unapproved shift.
//
// On a weak signal (bars, but nothing getting through) a clock in waits
// for the server at most ONLINE_WAIT_MS, then is kept on the phone. Both
// tries carry the same id made here, so an insert that lands late, or one
// that landed with its answer lost, and the kept copy are one row.

import { isNetworkError, pendingWritesFor, resilientInsert, resilientUpdate, type OutboxEntry } from './outbox.ts'
import { createUuid } from './uuid.ts'
import { publishActivePunch, punchIn, punchOut, rememberActive, type TimePunch } from './timePunches.ts'

const TABLE = 'fh_time_punches'

/** The browser knows there is no signal at all. */
export function noSignal(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/** A punch as the database would hold it, from the columns this phone wrote. */
export function localPunch(row: Record<string, unknown>): TimePunch {
  const at = String(row.punch_in_at ?? new Date().toISOString())
  return {
    org_id: null,
    contact_id: null,
    punch_out_at: null,
    punch_in_lat: null,
    punch_in_lon: null,
    punch_in_accuracy_m: null,
    punch_out_lat: null,
    punch_out_lon: null,
    punch_out_accuracy_m: null,
    hourly_rate: null,
    break_minutes: 0,
    notes: null,
    flagged: false,
    flag_reason: null,
    approved_at: null,
    approved_by: null,
    created_at: at,
    updated_at: at,
    ...row,
  } as TimePunch
}

/** The ids of this person's punches with a write still waiting on the phone. */
export function queuedIds(entries: OutboxEntry[]): Set<string> {
  const ids = new Set<string>()
  for (const e of entries) {
    if (e.table !== TABLE) continue
    const id = e.kind === 'insert' ? e.row?.id : e.match?.id
    if (id) ids.add(String(id))
  }
  return ids
}

/** This person's queued clock writes, oldest first. */
export function queuedPunchWrites(userId: string): Promise<OutboxEntry[]> {
  return pendingWritesFor(TABLE, userId).catch(() => [])
}

/**
 * The running shift once the clock ins and outs still waiting on this
 * phone are counted: they are newer than anything the server could say.
 * `known` is every punch the screen has read, so a queued clock out or
 * Undo can find the shift it changes.
 */
export function withQueuedPunches(active: TimePunch | null, known: TimePunch[], entries: OutboxEntry[]): TimePunch | null {
  let current = active
  const byId = new Map(known.map((p) => [p.id, p]))
  if (active) byId.set(active.id, active)
  for (const e of entries) {
    if (e.table !== TABLE) continue
    if (e.kind === 'insert' && e.row?.id) {
      const punch = localPunch(e.row)
      byId.set(punch.id, punch)
      if (punch.punch_out_at == null) current = punch
      continue
    }
    if (e.kind === 'update' && e.match?.id && e.patch && 'punch_out_at' in e.patch) {
      const id = String(e.match.id)
      const base = byId.get(id)
      if (!base) continue
      const next = { ...base, ...e.patch } as TimePunch
      byId.set(id, next)
      if (next.punch_out_at == null) current = next
      else if (current?.id === id) current = null
    }
  }
  return current
}

export type ClockResult = { punch: TimePunch; queued: boolean }

/** How long Clock in waits for the server before it keeps the clock in on the phone. */
export const ONLINE_WAIT_MS = 1500

/** The ids of this person's clock ins still waiting on the phone. */
export function queuedClockIns(entries: OutboxEntry[]): Set<string> {
  const ids = new Set<string>()
  for (const e of entries) if (e.table === TABLE && e.kind === 'insert' && e.row?.id) ids.add(String(e.row.id))
  return ids
}

/**
 * Clock in, or keep the clock in on the phone when there is no signal.
 * The punch carries the time of the tap either way.
 */
export async function clockIn(opts: { userId: string; contactId?: string | null; orgId?: string | null; at?: Date; waitMs?: number }): Promise<ClockResult> {
  const at = opts.at ?? new Date()
  const row = { id: createUuid(), user_id: opts.userId, contact_id: opts.contactId ?? null, punch_in_at: at.toISOString() }
  if (!noSignal()) {
    const online = punchIn({ userId: opts.userId, contactId: opts.contactId ?? null, at, id: row.id })
    let timer: ReturnType<typeof setTimeout> | undefined
    const answer = await Promise.race([
      online.then((punch) => ({ punch }), (error: unknown) => ({ error })),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), opts.waitMs ?? ONLINE_WAIT_MS) }),
    ])
    clearTimeout(timer)
    if (answer && 'punch' in answer) return { punch: answer.punch, queued: false }
    if (answer && !isNetworkError(answer.error)) throw answer.error
    // No answer in time, or no connection. A late answer changes nothing:
    // the copy kept below is the same row and lands once at most.
    online.catch(() => {})
  }
  const result = await resilientInsert(TABLE, row, { userId: opts.userId, queueOnly: true })
  if (result.error) throw result.error
  rememberActive(result.id)
  const punch = localPunch({ ...row, id: result.id, org_id: opts.orgId ?? null })
  publishActivePunch(opts.userId, punch)
  return { punch, queued: result.queued }
}

/**
 * Clock out, or keep the clock out on the phone when there is no signal or
 * when the shift's own clock in is still waiting to be sent.
 */
export async function clockOut(opts: { punch: TimePunch; hourlyRate?: number | null; at?: Date }): Promise<ClockResult> {
  const { punch } = opts
  const at = opts.at ?? new Date()
  // The rate is stamped once; a shift reopened with Undo keeps the one it has.
  const rate = punch.hourly_rate == null ? opts.hourlyRate ?? null : null
  const waiting = queuedIds(await queuedPunchWrites(punch.user_id)).has(punch.id)
  if (!noSignal() && !waiting) {
    try {
      return { punch: await punchOut({ punchId: punch.id, hourlyRate: rate, at }), queued: false }
    } catch (error) {
      if (!isNetworkError(error)) throw error
    }
  }
  const patch: Record<string, unknown> = {
    punch_out_at: at.toISOString(),
    punch_out_lat: null,
    punch_out_lon: null,
    punch_out_accuracy_m: null,
  }
  if (rate != null) patch.hourly_rate = rate
  const result = await resilientUpdate(TABLE, { id: punch.id }, patch, { userId: punch.user_id })
  if (result.error) throw result.error
  rememberActive(null)
  publishActivePunch(punch.user_id, null)
  return { punch: { ...punch, ...patch } as TimePunch, queued: result.queued }
}

/**
 * Undo a clock out (flows-ops-16): the same shift runs on from its clock
 * in. Row level security lets a member change their own shift until it is
 * approved, and the one open shift per person rule still holds. With no
 * signal it waits in the queue behind the clock out it undoes.
 */
export async function reopenPunch(punch: TimePunch): Promise<ClockResult> {
  const patch = { punch_out_at: null, punch_out_lat: null, punch_out_lon: null, punch_out_accuracy_m: null }
  const result = await resilientUpdate(TABLE, { id: punch.id }, patch, { userId: punch.user_id })
  if (result.error) throw result.error
  rememberActive(punch.id)
  const back = { ...punch, ...patch }
  publishActivePunch(punch.user_id, back)
  return { punch: back, queued: result.queued }
}
