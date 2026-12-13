// src/lib/outbox.ts
//
// Offline write queue, dead-zone insurance for every field write.
//
// The app's writes go straight to Supabase; on a jobsite with no signal
// they failed and the data was simply lost. This module gives the writes
// that go through it one rule instead: A WRITE NEVER FAILS FOR LACK OF
// SIGNAL. It either lands now, or it's queued in IndexedDB (Blobs
// included, so photos survive) and drained automatically when the
// network returns.
//
// Not every save goes through here. Today it is notes (the Notes screen,
// a job's notes, a lead's notes, captures), a job's photos and a job's
// tasks. Everything else still needs a signal, and the words the app
// shows offline (components/fh/syncPillState.ts) say so: when a new kind
// of save starts using the outbox, add it there.
//
// Idempotency: every queued insert carries a client-generated uuid `id`
// and is drained with upsert(onConflict id, ignoreDuplicates), so a
// flush that dies halfway can re-run without double-writing.
//
// Ownership: every entry is tagged with the user who queued it, and a
// flush drains only the signed in user's entries, so work queued under
// one account never replays under another on a shared device. Other
// users' entries stay queued for them.
//
// Entry kinds:
//   insert, table row insert
//   update, table .update(patch).match(match)
//   photo , storage upload (bucket/path/blob) + fh_job_files row
//
// Flush triggers: window 'online', tab becoming visible, and app start
// (wired in AppShell). Successes toast once per drain; rows the server
// rejects for good are reported with an error toast, never as synced.
//
// What a failed replay does with the entry (drainOutcome):
//   no signal, a timeout, 408, 429 or any 5xx: keep it and try again
//     later, waiting longer after each failure (retryDelayMs);
//   401 or an expired token: keep it until the person signs in again;
//   any other answer (a 400 for bad input, a 403 for a record they lost
//     access to, a 413 photo): drop it and say what was not saved.

import { getActiveOrgId, supabase } from './supabase.ts'
import { settleOfflineUndo, toastError, toastSuccess } from './toast.ts'
import { createUuid } from './uuid.ts'
import { queryClient } from './queryClient.ts'

// The generated database types reject dynamic table names; the outbox
// is generic by design, so it talks to PostgREST through an untyped
// handle. Callers pass rows shaped by the same code that does the
// online write, so type safety lives at the call site.
const db = supabase as any

const DB_NAME = 'fh-outbox'
const STORE = 'items'
const MAX_ITEMS = 500

export type OutboxEntry = {
  key: string                // queue key (uuid)
  kind: 'insert' | 'update' | 'photo'
  table?: string
  row?: Record<string, any>
  match?: Record<string, any>
  patch?: Record<string, any>
  bucket?: string
  path?: string
  blob?: Blob
  contentType?: string
  /** Storage acknowledged the photo. Only its database row remains. */
  uploaded?: boolean
  created_at: string
  // Failed replays so far, and the time (epoch ms) before which the next
  // automatic replay waits. Both grow on every retryable failure.
  attempts: number
  retryAfter?: number
  // The signed in user who queued the entry. Missing on entries queued
  // before tagging existed; entryOwner() falls back to the row's user_id.
  userId?: string | null
}

// Optional on every enqueue call. Without it the owner is read from the
// current session, then from the row's user_id.
export type OutboxWriteOptions = {
  userId?: string | null
  /** Keep the insert for later without trying it first: the caller already
   *  tried it and got no answer in time (the crew clock on a weak signal). */
  queueOnly?: boolean
}

// ------------------------------------------------------------ storage

export type OutboxStore = {
  all(): Promise<OutboxEntry[]>
  put(e: OutboxEntry): Promise<void>
  remove(key: string): Promise<void>
  count(): Promise<number>
  clear(): Promise<void>
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'key' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode)
        const req = fn(t.objectStore(STORE))
        // A request can succeed before its transaction aborts (quota,
        // shutdown or another request). Only commit means saved offline.
        t.oncomplete = () => { db.close(); resolve(req.result) }
        t.onabort = () => { db.close(); reject(t.error || new Error('Offline storage transaction aborted')) }
        t.onerror = () => { db.close(); reject(t.error || req.error) }
        req.onerror = () => reject(req.error)
      })
  )
}

const idbStore: OutboxStore = {
  all: () => tx<OutboxEntry[]>('readonly', (s) => s.getAll()).then((rows) => rows || []),
  put: (e) => tx('readwrite', (s) => s.put(e)).then(() => undefined),
  remove: (key) => tx('readwrite', (s) => s.delete(key)).then(() => undefined),
  count: () => tx<number>('readonly', (s) => s.count()),
  clear: () => tx('readwrite', (s) => s.clear()).then(() => undefined),
}

let store: OutboxStore = idbStore

/** Test seam: swap IndexedDB for an in memory store; null restores it. */
export function setOutboxStoreForTests(next: OutboxStore | null) {
  cancelRetry()
  store = next ?? idbStore
}

async function allEntries(): Promise<OutboxEntry[]> {
  try {
    const rows = await store.all()
    return rows.slice().sort((a, b) => a.created_at.localeCompare(b.created_at))
  } catch {
    return []
  }
}

// Returns false when the entry could NOT be parked (queue full or IDB
// unavailable) so callers can report failure instead of a false "saved".
async function putEntry(e: OutboxEntry, stillCurrent?: () => boolean): Promise<boolean> {
  try {
    // Count, don't load: getAll() would deserialize every queued photo
    // Blob just to compare a length, a growing stall per offline photo.
    if ((await store.count()) >= MAX_ITEMS || stillCurrent?.() === false) return false
    await store.put(e)
    if (stillCurrent?.() === false) {
      await deleteEntry(e.key)
      return false
    }
    emit()
    return true
  } catch {
    /* IDB unavailable (private mode quota etc.) */
    return false
  }
}

const QUEUE_FULL = new Error("Offline storage is full, so this didn't save. Reconnect to sync your queued work, then try again.")
const NOTHING_UPDATED = { message: 'Nothing was changed. It may have been removed, or your role cannot edit it. Refresh and try again.', code: 'nothing_updated' }

async function deleteEntry(key: string) {
  try {
    await store.remove(key)
  } catch { /* ignore */ }
}

// ------------------------------------------------------- subscriptions

type Listener = (count: number) => void
const listeners = new Set<Listener>()

async function emit() {
  const n = await outboxSize()
  listeners.forEach((l) => { try { l(n) } catch { /* listener errors are theirs */ } })
}

export function subscribeOutbox(l: Listener): () => void {
  listeners.add(l)
  outboxSize().then((n) => { try { l(n) } catch { /* ignore */ } })
  return () => { listeners.delete(l) }
}

export async function outboxSize(): Promise<number> {
  try {
    return await store.count()
  } catch {
    return 0
  }
}

/** Pending edits for a screen's own user. Never expose another account's work. */
export async function pendingWritesFor(table: string, userId: string | undefined): Promise<OutboxEntry[]> {
  if (!userId || (await outboxSize()) === 0) return []
  return (await allEntries()).filter(e => e.table === table && entryOwner(e) === userId)
}

/**
 * Photos taken on one job that are waiting to upload, the screen's own
 * user's only, oldest first. The job's Photos draw them from the phone
 * until they are up (states-r1).
 */
export async function pendingPhotosFor(jobId: string | undefined, userId: string | undefined): Promise<OutboxEntry[]> {
  if (!jobId || !userId || (await outboxSize()) === 0) return []
  return (await allEntries()).filter(e => e.kind === 'photo' && e.row?.job_id === jobId && !!e.blob && entryOwner(e) === userId)
}

// ----------------------------------------------------- offline detect

// Supabase-js surfaces transport failures as "TypeError: Failed to
// fetch" (Chrome), "Load failed" (iOS Safari), "NetworkError…"
// (Firefox). Anything with an HTTP status is a real server answer and
// must NOT be queued, retrying a 400 forever helps nobody.
export function isNetworkError(err: any): boolean {
  if (!err) return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  const msg = String(err.message || err)
  return /failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(msg)
}

function newId(): string {
  return createUuid()
}

let lastQueuedAt = 0
function queuedAt(): string {
  lastQueuedAt = Math.max(Date.now(), lastQueuedAt + 1)
  return new Date(lastQueuedAt).toISOString()
}

function withWorkspace(row: Record<string, any>): Record<string, any> {
  const orgId = getActiveOrgId()
  return orgId && row.org_id == null ? { ...row, org_id: orgId } : { ...row }
}

// Keep direct writes and queued replay ordered for one record. A slow
// completion must not land after its Undo or after a newer field edit.
const updateLocks = new Map<string, Promise<void>>()
function writeKey(table: string, match: Record<string, any>): string {
  return JSON.stringify([table, match.id ?? Object.entries(match).sort(([a], [b]) => a.localeCompare(b))])
}

function orderedUpdate<T>(table: string, match: Record<string, any>, run: () => Promise<T>): Promise<T> {
  const key = writeKey(table, match)
  const result = (updateLocks.get(key) ?? Promise.resolve()).then(run)
  const tail = result.then(() => {}, () => {})
  updateLocks.set(key, tail)
  void tail.then(() => { if (updateLocks.get(key) === tail) updateLocks.delete(key) })
  return result
}

// ------------------------------------------------------------ owners

/**
 * Who an entry belongs to: its tag, else the user_id its row or match
 * carries (entries queued before tagging), else null when nothing says.
 */
export function entryOwner(e: Pick<OutboxEntry, 'userId' | 'row' | 'match'>): string | null {
  if (e.userId) return e.userId
  const fromRow = e.row?.user_id ?? e.match?.user_id
  return typeof fromRow === 'string' && fromRow ? fromRow : null
}

/**
 * Does a flush by this user drain the entry? Legacy entries with no
 * owner at all go to whoever is signed in, as they always did.
 */
export function belongsToUser(e: Pick<OutboxEntry, 'userId' | 'row' | 'match'>, userId: string): boolean {
  const owner = entryOwner(e)
  return owner === null || owner === userId
}

// The signed in user's id from the stored session. Bounded: with an
// expired token getSession() attempts a refresh, which can hang on a
// dead connection, and an offline write must never wait on that.
async function sessionUserId(timeoutMs: number): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      supabase.auth.getSession().then(
        ({ data }) => data.session?.user?.id ?? null,
        () => null
      ),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) }),
    ])
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// The row's user_id comes first: every caller stamps it from the signed
// in user, and reading it costs nothing, while offline with an expired
// token each session lookup would stall a queued write for the timeout.
async function ownerForNewEntry(
  explicit: string | null | undefined,
  hint: Pick<OutboxEntry, 'row' | 'match'>
): Promise<string | null> {
  return explicit || entryOwner(hint) || (await sessionUserId(1500))
}

// ------------------------------------------------------------ public

export type WriteResult = { queued: boolean; error: any; id: string }

/**
 * Insert that survives dead zones. Generates the row id client-side so
 * a queued copy and a retried copy are the same row. Returns
 * { queued: true } when the write was parked for later instead.
 */
export async function resilientInsert(
  table: string, row: Record<string, any>, opts: OutboxWriteOptions = {}
): Promise<WriteResult> {
  const id = row.id || newId()
  const withId = { ...withWorkspace(row), id }
  if (!opts.queueOnly && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    const { error } = await db.from(table).insert(withId)
    if (!error) return { queued: false, error: null, id }
    if (!isNetworkError(error)) return { queued: false, error, id }
  }
  const ok = await putEntry({
    key: newId(), kind: 'insert', table, row: withId,
    created_at: queuedAt(), attempts: 0,
    userId: await ownerForNewEntry(opts.userId, { row: withId })
  })
  if (!ok) return { queued: false, error: QUEUE_FULL, id }
  return { queued: true, error: null, id }
}

/** Update that survives dead zones. match → .match(), patch → .update(). */
export async function resilientUpdate(
  table: string, match: Record<string, any>, patch: Record<string, any>, opts: OutboxWriteOptions = {}
): Promise<WriteResult> {
  return orderedUpdate(table, match, async () => {
    const userId = await ownerForNewEntry(opts.userId, { match })
    // Existing offline work must precede a newer online edit. This also
    // covers editing a row whose insert has not reached the server yet.
    const pending = (await outboxSize()) > 0 && (await allEntries()).some(e =>
      e.table === table && (!userId || belongsToUser(e, userId)) &&
      ((e.kind === 'update' && e.match && writeKey(table, e.match) === writeKey(table, match)) ||
        (e.kind === 'insert' && match.id && e.row?.id === match.id))
    )
    if (!pending && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      // select('id') so an update that matched nothing (a row a teammate
      // removed, or one this role cannot change) is reported instead of
      // looking like a success.
      const { data, error } = await db.from(table).update(patch).match(match).select('id')
      if (!error) {
        if (!Array.isArray(data) || data.length === 0) return { queued: false, error: NOTHING_UPDATED, id: String(match.id || '') }
        return { queued: false, error: null, id: String(match.id || '') }
      }
      if (!isNetworkError(error)) return { queued: false, error, id: String(match.id || '') }
    }
    const ok = await putEntry({
      key: newId(), kind: 'update', table, match, patch,
      created_at: queuedAt(), attempts: 0,
      userId
    })
    if (!ok) return { queued: false, error: QUEUE_FULL, id: String(match.id || '') }
    // A reconnect flush may already be in flight. Ask it to make another
    // pass so an Undo appended after its snapshot does not wait for focus.
    if (pending) void flushOutbox()
    return { queued: true, error: null, id: String(match.id || '') }
  })
}

// Compression and uploads can outlive sign out. Keep an old batch from
// repopulating a cleared queue on a shared device.
export function photoSession(): () => boolean {
  const started = generation
  return () => generation === started
}

/**
 * Photo that survives dead zones: storage upload + fh_job_files row as
 * one queue entry. The Blob lives in IndexedDB until it syncs.
 */
export async function queuePhoto(args: {
  bucket: string
  path: string
  blob: Blob
  contentType: string
  row: Record<string, any>
  userId?: string | null
  uploaded?: boolean
}): Promise<boolean> {
  const stillCurrent = photoSession()
  const row = withWorkspace(args.row)
  const userId = await ownerForNewEntry(args.userId, { row })
  const ok = await putEntry({
    // One queue entry per photo. Retrying a lost response must not add
    // another thumbnail, inflate the queue count or change the upload path.
    key: args.row.id ? `photo:${userId}:${args.row.id}` : newId(), kind: 'photo',
    bucket: args.bucket, path: args.path, blob: args.blob,
    contentType: args.contentType, row,
    uploaded: args.uploaded, created_at: queuedAt(), attempts: 0, userId
  }, stillCurrent)
  // A server timeout can happen while the phone still reports online.
  // In that case there may never be an 'online' event to restart the queue.
  if (ok && typeof navigator !== 'undefined' && navigator.onLine !== false && !retryTimer) {
    scheduleRetry(Date.now() + retryDelayMs(1))
  }
  return ok
}

/**
 * Remove every queued entry, whoever queued it. Sign out calls this so
 * the next person on a shared device never inherits queued work. A drain
 * in progress stops at its next entry.
 */
export async function clearOutbox(): Promise<void> {
  generation += 1
  cancelRetry()
  try {
    await store.clear()
  } catch { /* IDB unavailable: nothing was stored */ }
  emit()
}

// ------------------------------------------------------------- flush

// ok: landed. retry: no signal or a server that could not answer now,
// keep it, stop the drain and try again after a wait. signin: the token
// was refused, keep it and stop until the person signs in again.
// dropped: a real server answer (RLS, a CHECK, a malformed row) that
// will never succeed, so it leaves the queue, and is reported rather
// than counted.
export type DrainOutcome = 'ok' | 'retry' | 'signin' | 'dropped'

// Answers a later attempt can succeed past: a timeout, too early, too
// many requests. Every 5xx joins them.
const RETRY_STATUSES = new Set([408, 425, 429])

function httpStatus(error: any, status?: number): number | undefined {
  if (typeof status === 'number') return status
  // storage-js keeps the HTTP status on the error itself.
  if (error && typeof error.status === 'number') return error.status
  return undefined
}

/**
 * What to do with an entry after a replay answered `error` with HTTP
 * `status` (PostgREST gives it beside the error, storage-js on it).
 * Status 0 is a request that never got an answer.
 */
export function drainOutcome(error: unknown, status?: number): DrainOutcome {
  if (!error) return 'ok'
  if (isNetworkError(error)) return 'retry'
  const err = error as { message?: unknown; code?: unknown }
  const code = httpStatus(err, status)
  // Storage answers an expired token with a 400 whose message says so.
  if (code === 401 || /\bjwt\b|\bjws\b/i.test(String(err.message ?? ''))) return 'signin'
  if (code === 0 || (code !== undefined && (code >= 500 || RETRY_STATUSES.has(code)))) return 'retry'
  return 'dropped'
}

// Storage can return a string statusCode, or reject outright without an
// HTTP response. An interrupted upload must keep the only copy of the image.
export function photoOutcome(error: unknown, status?: number): DrainOutcome {
  if (!error) return 'ok'
  const err = error as { statusCode?: unknown; name?: string; message?: string }
  const reported = Number(err.statusCode)
  const http = httpStatus(error, status)
  const code = Number.isInteger(reported) && reported >= 400 && reported <= 599 && (http === undefined || http === 400) ? reported : http
  if (code === undefined && (/AbortError|TimeoutError|StorageUnknownError/.test(err.name ?? '') ||
      /timed? ?out|network connection was lost|connection reset|request aborted/i.test(err.message ?? ''))) return 'retry'
  return drainOutcome(error, code)
}

// Exponential wait between automatic replays of one entry: about 5 s
// after the first failure, doubling, capped at five minutes. The random
// spread keeps many phones from retrying a recovering server together.
const RETRY_BASE_MS = 5000
const RETRY_MAX_MS = 5 * 60 * 1000

export function retryDelayMs(attempts: number, random: () => number = Math.random): number {
  const exponent = Math.min(Math.max(attempts, 1) - 1, 16)
  const base = Math.min(RETRY_BASE_MS * 2 ** exponent, RETRY_MAX_MS)
  return Math.round(Math.min(base * (0.8 + 0.4 * random()), RETRY_MAX_MS))
}

let flushing = false
let flushRequested = false
// Bumped by clearOutbox so a drain that is already running stops.
let generation = 0

// One timer for the next automatic replay after a retryable failure.
let retryTimer: ReturnType<typeof setTimeout> | null = null

function cancelRetry() {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
}

function scheduleRetry(at: number) {
  cancelRetry()
  retryTimer = setTimeout(() => { retryTimer = null; void flushOutbox() }, Math.max(0, at - Date.now()))
}

async function drainEntry(e: OutboxEntry): Promise<DrainOutcome> {
  if (e.kind === 'insert' && e.table && e.row) {
    const { error, status } = await db
      .from(e.table)
      .upsert(e.row, { onConflict: 'id', ignoreDuplicates: true })
    return drainOutcome(error, status)
  }
  if (e.kind === 'update' && e.table && e.match && e.patch) {
    const { data, error, status } = await orderedUpdate(e.table, e.match, () =>
      db.from(e.table).update(e.patch).match(e.match).select('id')) as { data: unknown; error: unknown; status?: number }
    if (!error && (!Array.isArray(data) || data.length === 0)) return 'dropped'
    return drainOutcome(error, status)
  }
  if (e.kind === 'photo' && e.bucket && e.path && e.blob && e.row) {
    const started = generation
    try {
      if (!e.uploaded) {
        const { error } = await supabase.storage
          .from(e.bucket)
          .upload(e.path, e.blob, { upsert: true, contentType: e.contentType || 'image/jpeg' })
        if (error) return photoOutcome(error)
        if (started !== generation) return 'signin'
        // A restart during the metadata write should resume there. Keep
        // the blob available as a local preview until both steps finish.
        e.uploaded = true
        await rescheduleEntry(e)
      }
      if (started !== generation) return 'signin'
      const { error, status } = await db
        .from('fh_job_files')
        .upsert(e.row, { onConflict: 'id', ignoreDuplicates: true })
      return photoOutcome(error, status)
    } catch (error) {
      return photoOutcome(error)
    }
  }
  return 'dropped' // unknown/corrupt entry, it can never drain
}

export type DrainResult = {
  synced: OutboxEntry[]
  dropped: OutboxEntry[]
  /** When the entry the drain stopped at may be replayed again, if it waits. */
  retryAt: number | null
}

/**
 * Drain entries oldest first for one user. The effects are injected so
 * the bookkeeping can be tested without IndexedDB or a network:
 *   ok      → removed, counted as synced
 *   dropped → removed (it can never land), reported, not counted
 *   retry   → kept with one more attempt and a later retryAfter (saved
 *             through `reschedule`); stop here, the rest waits behind it
 *   signin  → kept as it is; stop here until the person signs in again
 * An entry still inside its wait stops the drain too, unless
 * ignoreBackoff (the connection just came back). Entries that belong to
 * another user are skipped and left in place.
 */
export async function drainQueue(
  entries: OutboxEntry[],
  userId: string,
  deps: {
    drain: (e: OutboxEntry) => Promise<DrainOutcome>
    remove: (key: string) => Promise<void>
    reschedule?: (e: OutboxEntry) => Promise<void>
    cancelled?: () => boolean
    ignoreBackoff?: boolean
    now?: () => number
  }
): Promise<DrainResult> {
  const now = deps.now ?? Date.now
  const synced: OutboxEntry[] = []
  const dropped: OutboxEntry[] = []
  let retryAt: number | null = null
  for (const e of entries) {
    if (deps.cancelled?.()) break
    if (!belongsToUser(e, userId)) continue
    if (!deps.ignoreBackoff && typeof e.retryAfter === 'number' && e.retryAfter > now()) {
      retryAt = e.retryAfter
      break
    }
    let outcome: DrainOutcome
    try {
      outcome = await deps.drain(e)
    } catch (err) {
      outcome = drainOutcome(err)
    }
    if (outcome === 'signin') break
    if (outcome === 'retry') {
      const attempts = (e.attempts || 0) + 1
      const next = { ...e, attempts, retryAfter: now() + retryDelayMs(attempts) }
      if (!deps.cancelled?.()) await deps.reschedule?.(next)
      retryAt = next.retryAfter
      break
    }
    await deps.remove(e.key)
    if (outcome === 'ok') synced.push(e)
    else dropped.push(e)
  }
  return { synced, dropped, retryAt }
}

const ITEM_LABELS: Record<string, [string, string]> = {
  fh_notes: ['note', 'notes'],
  fh_contacts: ['job', 'jobs'],
  fh_leads: ['lead', 'leads'],
  fh_job_todos: ['task', 'tasks'],
  fh_expenses: ['expense', 'expenses'],
  fh_schedule: ['visit', 'visits'],
  fh_subs: ['sub entry', 'sub entries'],
  fh_job_files: ['photo', 'photos'],
}

function itemLabel(e: OutboxEntry): [string, string] {
  if (e.kind === 'photo') return ['photo', 'photos']
  if (e.kind === 'update') return ['edit', 'edits']
  return (e.table && ITEM_LABELS[e.table]) || ['item', 'items']
}

/** Error toast copy for entries the server rejected for good. */
export function describeDropped(dropped: OutboxEntry[]): { title: string; description: string } {
  // A clock in or out the server would not take, most often because a
  // shift was already running: retyping it would not help, and the crew
  // home reads the clock again and says what the server has.
  if (dropped.length > 0 && dropped.every((e) => e.table === 'fh_time_punches')) {
    return {
      title: dropped.length === 1 ? "A clock in or out didn't sync" : `${dropped.length} clock ins or outs didn't sync`,
      description: 'Your clock shows the shift the server has. Open Crew to check it.',
    }
  }
  const counts = new Map<string, { n: number; many: string }>()
  for (const e of dropped) {
    const [one, many] = itemLabel(e)
    const c = counts.get(one) || { n: 0, many }
    c.n += 1
    counts.set(one, c)
  }
  const parts = Array.from(counts.entries()).map(([one, c]) => (c.n === 1 ? `1 ${one}` : `${c.n} ${c.many}`))
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  const n = dropped.length
  // One rejected note or task: quote its start so it can be retyped.
  const text = n === 1 && typeof dropped[0].row?.text === 'string' ? dropped[0].row.text.trim() : ''
  const quote = text ? ` ("${text.length > 40 ? `${text.slice(0, 40).trimEnd()}…` : text}")` : ''
  return {
    title: n === 1 ? "1 offline item didn't sync" : `${n} offline items didn't sync`,
    description: `The server rejected ${list}${quote}. Please enter ${n === 1 ? 'it' : 'them'} again.`,
  }
}

async function rescheduleEntry(e: OutboxEntry) {
  try {
    await store.put(e)
  } catch { /* IDB unavailable: the entry keeps its old wait */ }
}

/**
 * Drain the signed in user's queue oldest-first. Stops at the first
 * failure a retry may fix, and schedules that retry. Pass ignoreBackoff
 * when the connection has just come back, to replay without waiting.
 * Returns how many entries actually landed.
 */
export async function flushOutbox(opts: { ignoreBackoff?: boolean } = {}): Promise<number> {
  if (flushing) { flushRequested = true; return 0 }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0
  flushing = true
  const startGeneration = generation
  let result: DrainResult = { synced: [], dropped: [], retryAt: null }
  try {
    // Every tab focus lands here; an empty queue needs no session read
    // and no getAll() of queued blobs.
    if ((await outboxSize()) === 0) return 0
    // No session, no drain: every entry waits for its owner.
    const userId = await sessionUserId(5000)
    if (!userId) return 0
    result = await drainQueue(await allEntries(), userId, {
      drain: drainEntry,
      remove: deleteEntry,
      reschedule: rescheduleEntry,
      cancelled: () => generation !== startGeneration,
      ignoreBackoff: opts.ignoreBackoff,
    })
    if (result.retryAt !== null && generation === startGeneration) scheduleRetry(result.retryAt)
  } finally {
    flushing = false
    emit()
    if (flushRequested) {
      flushRequested = false
      queueMicrotask(() => { void flushOutbox() })
    }
  }
  const { synced, dropped } = result
  if (synced.length || dropped.length) void queryClient.invalidateQueries()

  // Contacts whose cost rollup must be recomputed after draining :
  // an expense/sub that synced from the outbox otherwise leaves
  // fh_contacts.cost (and margin) stale until an unrelated recalc.
  const recalcContacts = new Map<string, string>() // contactId → userId
  for (const e of synced) {
    if (e.kind === 'insert' && (e.table === 'fh_expenses' || e.table === 'fh_subs') && e.row?.contact_id && e.row?.user_id) {
      recalcContacts.set(e.row.contact_id, e.row.user_id)
    }
  }
  if (recalcContacts.size > 0) {
    try {
      const { recalcCost } = await import('./stages.ts')
      for (const [contactId, uid] of recalcContacts) {
        await recalcCost(contactId, uid).catch(() => {})
      }
    } catch { /* non-fatal */ }
  }
  if (synced.length > 0) {
    const n = synced.length
    // An Undo still saying "waiting to sync" is no longer true.
    settleOfflineUndo()
    toastSuccess('Back online', `${n} offline ${n === 1 ? 'item' : 'items'} synced`)
  }
  if (dropped.length > 0) {
    console.warn('[fieldhorse] outbox entries rejected by the server, dropped', dropped)
    const { title, description } = describeDropped(dropped)
    toastError(title, description)
  }
  return synced.length
}

/** Wire global flush triggers. Call once at app start. Returns cleanup. */
export function startOutboxSync(): () => void {
  // Back online: replay now, whatever wait a failure in the dead zone set.
  const onOnline = () => { void flushOutbox({ ignoreBackoff: true }) }
  const onVisible = () => {
    if (document.visibilityState === 'visible') void flushOutbox()
  }
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisible)
  void flushOutbox()
  return () => {
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisible)
  }
}
