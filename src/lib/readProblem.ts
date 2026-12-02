// How the last failed table read failed, so an error state can say why
// (UI and UX audit, states-16). A screen used to say "Check your
// connection" for every failure, though the server had failed, or the
// sign in had run out. Every table read passes through one function
// (fetchWithActiveOrg in lib/supabase.ts), which reports here: the server
// answered with an error status, or nothing answered at all.
//
// The kind stays for a minute, the time a screen takes to give up and
// show its error state, and a later failure of another kind replaces it.

import type { ErrorKind } from './serviceErrors.ts'

/** How long a failure still explains an error state on screen. */
export const READ_PROBLEM_FRESH_MS = 60_000

let last: { kind: ErrorKind; at: number } | null = null

/** A read was answered: an error status says which kind of failure it was. */
export function noteReadStatus(status: number, now: number = Date.now()) {
  const kind: ErrorKind | null = status >= 500 ? 'server'
    : status === 401 ? 'session'
      : status === 403 ? 'permission'
        : status === 429 ? 'busy'
          : null
  if (kind) last = { kind, at: now }
}

/** A read died with no answer: the signal. */
export function noteReadDied(now: number = Date.now()) {
  last = { kind: 'offline', at: now }
}

/** The kind of the last failed read, while it is fresh. */
export function lastReadProblem(now: number = Date.now()): ErrorKind | null {
  return last && now - last.at < READ_PROBLEM_FRESH_MS ? last.kind : null
}

/** For tests. */
export function forgetReadProblem() {
  last = null
}
