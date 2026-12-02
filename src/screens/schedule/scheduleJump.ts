// A visit saved on another day than the one it was planned on opens that
// day on the Schedule, where the visit is listed, as calendar apps do
// (nav-copy-11). The visit screen leaves the day here as it goes Back to
// the Schedule; the Schedule takes it once as it shows. It lives in this
// tab's session storage for a minute at most, so it never moves a
// Schedule opened later for another reason. Blocked storage only means
// the Schedule stays on the day it was left on.

const KEY = 'fh:schedule:jump'
const FRESH_MS = 60_000
const YMD = /^\d{4}-\d{2}-\d{2}$/

export function leaveScheduleJump(day: string, now: number = Date.now()): void {
  try {
    globalThis.sessionStorage?.setItem(KEY, JSON.stringify({ day, at: now }))
  } catch { /* storage blocked: the Schedule keeps its day */ }
}

/** The day to open, once, or null. */
export function takeScheduleJump(now: number = Date.now()): string | null {
  try {
    const store = globalThis.sessionStorage
    const raw = store?.getItem(KEY)
    if (!raw) return null
    store.removeItem(KEY)
    const { day, at } = JSON.parse(raw) as { day?: unknown; at?: unknown }
    if (typeof day !== 'string' || !YMD.test(day)) return null
    if (typeof at !== 'number' || now < at || now - at > FRESH_MS) return null
    return day
  } catch {
    return null
  }
}
