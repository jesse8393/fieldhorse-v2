// timePunches, DB-backed time tracking.
//
// Replaces the localStorage-only model in TimeClockCard. The DB is
// the source of truth (multi-device safe via the unique-index on
// open punches), but we still cache the active punch id in
// localStorage so the running-meter doesn't flicker on a fast
// refresh.
//
// Geolocation is optional and best-effort. We pass undefined coords
// rather than blocking the punch if the browser refuses.

import { supabase } from './supabase.ts'

export type TimePunch = {
  id: string
  user_id: string
  org_id: string | null
  contact_id: string | null
  punch_in_at: string
  punch_out_at: string | null
  punch_in_lat: number | null
  punch_in_lon: number | null
  punch_in_accuracy_m: number | null
  punch_out_lat: number | null
  punch_out_lon: number | null
  punch_out_accuracy_m: number | null
  hourly_rate: number | null
  break_minutes: number
  notes: string | null
  flagged: boolean
  flag_reason: string | null
  approved_at: string | null
  approved_by: string | null
  created_at: string
  updated_at: string
}

const ACTIVE_CACHE_KEY = 'fh:timepunch:activeId'

export function rememberActive(id: string | null) {
  if (typeof window === 'undefined') return
  try {
    if (id) window.localStorage.setItem(ACTIVE_CACHE_KEY, id)
    else    window.localStorage.removeItem(ACTIVE_CACHE_KEY)
  } catch {}
}

/** The running shift this phone last knew of, or null when it knew of none. */
export function rememberedActive(): string | null {
  if (typeof window === 'undefined') return null
  try { return window.localStorage.getItem(ACTIVE_CACHE_KEY) } catch { return null }
}

// The member's hourly rate as last read on this phone, so a clock out kept
// on the phone with no signal still stamps the rate (migration 054's one
// time stamp) instead of leaving the shift to be priced at a later rate.
const RATE_KEY = (userId: string, orgId: string | null | undefined) => `fh:timepunch:rate:${userId}:${orgId || ''}`

export function rememberRate(userId: string, orgId: string | null | undefined, rate: number | null) {
  if (typeof window === 'undefined') return
  try {
    if (rate != null && Number.isFinite(rate) && rate > 0) window.localStorage.setItem(RATE_KEY(userId, orgId), String(rate))
  } catch {}
}

export function rememberedRate(userId: string, orgId: string | null | undefined): number | null {
  if (typeof window === 'undefined') return null
  try {
    const rate = Number(window.localStorage.getItem(RATE_KEY(userId, orgId)))
    return Number.isFinite(rate) && rate > 0 ? rate : null
  } catch { return null }
}

// ── The running shift, for the screens that show it (flows-ops-m6) ──
//
// Every read of the signed in person's active punch, and every clock in
// and out, says here what the running shift now is, so the header can show
// it on every screen without a read of its own after each change.

/** What is known of one person's running shift, and when it was learned. */
export type KnownActivePunch = { punch: TimePunch | null; at: number }

const knownActive = new Map<string, KnownActivePunch>()
const activeListeners = new Set<() => void>()

/** Says what the person's running shift now is: a punch, or none. */
export function publishActivePunch(userId: string, punch: TimePunch | null) {
  knownActive.set(userId, { punch, at: Date.now() })
  activeListeners.forEach((listener) => { try { listener() } catch { /* the listener's own */ } })
}

/** The person's running shift as last learned, or undefined when nothing is known yet. */
export function knownActivePunch(userId: string): KnownActivePunch | undefined {
  return knownActive.get(userId)
}

/** Called after each change to what is known; returns the unsubscribe. */
export function subscribeActivePunch(listener: () => void): () => void {
  activeListeners.add(listener)
  return () => { activeListeners.delete(listener) }
}

/** Best-effort geolocation. Resolves with nulls if the browser
 *  refuses or geolocation isn't available, never rejects. */
async function tryGeolocate(): Promise<{ lat: number | null; lon: number | null; acc: number | null }> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return { lat: null, lon: null, acc: null }
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ lat: null, lon: null, acc: null }), 4000)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(timer)
        resolve({
          lat: pos.coords.latitude ?? null,
          lon: pos.coords.longitude ?? null,
          acc: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
        })
      },
      () => {
        window.clearTimeout(timer)
        resolve({ lat: null, lon: null, acc: null })
      },
      { enableHighAccuracy: false, timeout: 4000, maximumAge: 60_000 },
    )
  })
}

/** How a read answers when it fails. By default a failed read answers as
 *  if there were nothing (null, or an empty list), which is what punchIn
 *  and the older callers expect. throwOnError makes it throw instead, for
 *  a screen that has to tell "could not check" from "nothing there", such
 *  as Crew home (Phase 8 follow up A). */
export type PunchReadOptions = { throwOnError?: boolean }

/** Fetch the caller's active (un-clocked-out) punch, if any.
 *  Used to restore meter state on page load. */
export async function getActivePunch(userId: string, options: PunchReadOptions = {}): Promise<TimePunch | null> {
  const { data, error } = await supabase
    .from('fh_time_punches')
    .select('*')
    .eq('user_id', userId)
    .is('punch_out_at', null)
    .order('punch_in_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    if (options.throwOnError) throw error
    console.warn('[timePunches] active fetch error', error)
    return null
  }
  // What the server says is what the phone remembers, a shift or none.
  rememberActive(data ? data.id : null)
  publishActivePunch(userId, (data as TimePunch | null) ?? null)
  return (data as TimePunch | null) ?? null
}

/** Per-job active punch lookup, used by TimeClockCard so the meter
 *  only restores when the active punch belongs to the job you're
 *  looking at. Returns null if the active punch is on a different job
 *  (the UI should treat that as "not clocked in here"). */
export async function getActivePunchForContact(
  userId: string,
  contactId: string,
): Promise<TimePunch | null> {
  const { data, error } = await supabase
    .from('fh_time_punches')
    .select('*')
    .eq('user_id', userId)
    .eq('contact_id', contactId)
    .is('punch_out_at', null)
    .order('punch_in_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.warn('[timePunches] active-for-contact fetch error', error)
    return null
  }
  return (data as TimePunch | null) ?? null
}

/** Punch in. Inserts a new row with punch_in_at = now(). org_id is
 *  filled in by the BEFORE INSERT trigger from migration 035.
 *
 *  Open-punch guard: if the caller already has an un-clocked-out punch
 *  on the SAME job (double-tap, second tab, stale UI), return THAT
 *  punch instead of inserting a second one, two open punches later
 *  double-count labor hours in job cost. An open punch on a DIFFERENT
 *  job must NOT be returned (ultrareview x5: doing so mis-attributed
 *  Job A's hours to Job B's cost), fall through to the insert and let
 *  the one-active-per-user unique index reject it, which drives the
 *  callers' existing "Already on the clock" error paths. */
export async function punchIn(opts: {
  userId: string
  contactId?: string | null
  /** When Clock in was tapped. Defaults to now. */
  at?: Date
  /** The id made on the phone, so a copy kept for later is the same row. */
  id?: string
}): Promise<TimePunch> {
  const at = opts.at ?? new Date()
  const existing = await getActivePunch(opts.userId)
  if (existing && (existing.contact_id ?? null) === (opts.contactId ?? null)) {
    return existing
  }
  const { lat, lon, acc } = await tryGeolocate()
  const { data, error } = await supabase
    .from('fh_time_punches')
    .insert({
      ...(opts.id ? { id: opts.id } : {}),
      user_id: opts.userId,
      contact_id: opts.contactId ?? null,
      punch_in_at: at.toISOString(),
      punch_in_lat: lat,
      punch_in_lon: lon,
      punch_in_accuracy_m: acc,
    })
    .select('*')
    .single()
  if (error) throw error
  rememberActive((data as TimePunch).id)
  publishActivePunch(opts.userId, data as TimePunch)
  return data as TimePunch
}

/** What punchOut throws when the shift it was asked to end had already ended. */
export const ALREADY_CLOCKED_OUT = 'This shift was already clocked out.'

/** Punch out the active row. Optional hourly_rate snapshot + notes. Only a
 *  shift still open is ended; one that ended already throws ALREADY_CLOCKED_OUT. */
export async function punchOut(opts: {
  punchId: string
  hourlyRate?: number | null
  notes?: string | null
  breakMinutes?: number | null
  /** When Clock out was tapped. Defaults to now. */
  at?: Date
}): Promise<TimePunch> {
  const at = opts.at ?? new Date()
  const { lat, lon, acc } = await tryGeolocate()
  const patch: {
    punch_out_at: string
    punch_out_lat: number | null
    punch_out_lon: number | null
    punch_out_accuracy_m: number | null
    hourly_rate?: number
    notes?: string
    break_minutes?: number
  } = {
    punch_out_at: at.toISOString(),
    punch_out_lat: lat,
    punch_out_lon: lon,
    punch_out_accuracy_m: acc,
  }
  if (opts.hourlyRate != null) patch.hourly_rate = opts.hourlyRate
  if (opts.notes != null)       patch.notes = opts.notes
  if (opts.breakMinutes != null) patch.break_minutes = opts.breakMinutes
  const { data, error } = await supabase
    .from('fh_time_punches')
    .update(patch)
    .eq('id', opts.punchId)
    // Only a shift still open: a second clock out (from an older screen, or
    // after the shift ended elsewhere) never moves an ended shift's end.
    .is('punch_out_at', null)
    .select('*')
    .maybeSingle()
  if (error) throw error
  rememberActive(null)
  if (!data) throw new Error(ALREADY_CLOCKED_OUT)
  publishActivePunch((data as TimePunch).user_id, null)
  return data as TimePunch
}

/** The caller's own default hourly rate (org_members self-read row).
 *  Used to snapshot the rate onto a punch at clock out so historical
 *  shifts keep pricing at the rate that was in effect when they were
 *  worked, without a snapshot, a later raise silently repriced every
 *  past (even approved) shift on every job. Best-effort: returns null
 *  when no membership/rate exists. When the caller belongs to several
 *  orgs, prefers the membership matching orgId. */
export async function fetchMyDefaultRate(userId: string, orgId?: string | null): Promise<number | null> {
  // database.types.ts predates migration 057's default_hourly_rate
  // column, same `as any` cast lib/labor.ts uses for this table.
  const { data, error } = await (supabase.from('org_members') as any)
    .select('org_id, default_hourly_rate')
    .eq('user_id', userId)
    .is('revoked_at', null)
  if (error || !data?.length) return null
  const rows = data as { org_id: string | null; default_hourly_rate: number | null }[]
  const match = (orgId && rows.find((r) => r.org_id === orgId)) || rows[0]
  const rate = Number(match?.default_hourly_rate)
  return Number.isFinite(rate) && rate > 0 ? rate : null
}

/** List the caller's recent punches (newest first). */
export async function listMyRecentPunches(
  userId: string,
  limit = 14,
  options: PunchReadOptions = {},
): Promise<TimePunch[]> {
  const { data, error } = await supabase
    .from('fh_time_punches')
    .select('*')
    .eq('user_id', userId)
    .order('punch_in_at', { ascending: false })
    .limit(limit)
  if (error) {
    if (options.throwOnError) throw error
    console.warn('[timePunches] list error', error)
    return []
  }
  return (data || []) as TimePunch[]
}

/** Compute total worked minutes (clamped to non-negative, excluding
 *  break_minutes). For a still-active punch, treats now() as the
 *  punch-out time. */
export function workedMinutes(p: TimePunch, nowMs = Date.now()): number {
  if (!p.punch_in_at) return 0
  const inMs  = new Date(p.punch_in_at).getTime()
  const outMs = p.punch_out_at ? new Date(p.punch_out_at).getTime() : nowMs
  const raw   = Math.max(0, Math.round((outMs - inMs) / 60_000))
  return Math.max(0, raw - (p.break_minutes || 0))
}

// ────────────────────────────────────────────────────────────
// Correcting a shift (Edit times, /timesheets/:id/edit)
// ────────────────────────────────────────────────────────────

/** An instant as the value of an <input type="datetime-local">, in local time. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
}

/** The instant a datetime-local value names in local time, or null when it is empty or broken. */
export function fromLocalInput(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Worked minutes between two instants, less the break, never below zero. */
export function workedSpan(inAt: Date, outAt: Date, breakMinutes: number): number {
  return Math.max(0, Math.round((outAt.getTime() - inAt.getTime()) / 60_000) - (breakMinutes || 0))
}

/** `text` is our own sentence for the person, never a caught error's words. */
export type ShiftProblem = { field: 'in' | 'out' | 'break'; text: string }

/**
 * What is wrong with a corrected shift, on the field to fix, or null when
 * it can be saved. The same rules org-punch-edit applies on the server.
 */
export function shiftProblem(inAt: Date | null, outAt: Date | null, breakMinutes: number, now: Date = new Date()): ShiftProblem | null {
  if (!inAt) return { field: 'in', text: 'Enter the clock in date and time.' }
  if (!outAt) return { field: 'out', text: 'Enter the clock out date and time.' }
  const span = outAt.getTime() - inAt.getTime()
  if (span <= 0) return { field: 'out', text: 'Clock out has to be after clock in.' }
  if (span > 24 * 3600_000) return { field: 'out', text: 'A shift can be at most 24 hours. Check the dates.' }
  if (outAt.getTime() > now.getTime() + 5 * 60_000) return { field: 'out', text: 'Clock out cannot be in the future.' }
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0) return { field: 'break', text: 'Enter the break in whole minutes, or leave it at 0.' }
  if (breakMinutes >= Math.round(span / 60_000)) return { field: 'break', text: 'The break has to be shorter than the shift.' }
  return null
}
