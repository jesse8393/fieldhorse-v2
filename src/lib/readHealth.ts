// How the app's reads are doing right now, for the line under the header.
//
// The browser's own "online" says little on a job site: with one bar, or
// behind a gate's wifi, it reports a connection while nothing is answered.
// A screen then shimmered for 15 seconds before saying anything (UI and UX
// audit, states-7). Every table read already passes through one function
// (fetchWithActiveOrg in lib/supabase.ts), so it reports here when a read
// starts, is answered or dies, and that is enough to tell three states:
//
//   ok        nothing to say
//   slow      a read has had no answer for a few seconds
//   failing   reads are dying and none has been answered since
//
// A single dropped request is not "failing": the client library asks
// again a second later, and only when that is not answered either does the
// state change. It ends the moment any read is answered, and it lapses by
// itself when the app has stopped trying, so the line never claims "still
// trying" over a screen that has given up and shows its own error.
//
// No imports, so it can be unit tested with a fake clock.

export type ReadHealth = 'ok' | 'slow' | 'failing'

/** A read with no answer for this long is slow. */
export const SLOW_AFTER_MS = 4000
/** Reads must have been dying for this long, with no answer, before it is said. */
export const FAILING_AFTER_MS = 1500
/** With no new failure for this long the app is no longer trying. */
export const FAILING_LAPSE_MS = 12_000

const TICK_MS = 250

type Clock = {
  now: () => number
  setInterval: (run: () => void, ms: number) => unknown
  clearInterval: (id: unknown) => void
}

const realClock: Clock = {
  now: () => Date.now(),
  setInterval: (run, ms) => setInterval(run, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>)
}

export function createReadHealth(clock: Clock = realClock) {
  const inFlight = new Map<number, number>()
  const listeners = new Set<() => void>()
  let nextId = 1
  let failingSince: number | null = null
  let lastFailureAt = 0
  let current: ReadHealth = 'ok'
  let ticker: unknown = null

  function compute(): ReadHealth {
    const now = clock.now()
    if (failingSince !== null && now - failingSince >= FAILING_AFTER_MS && now - lastFailureAt < FAILING_LAPSE_MS) return 'failing'
    for (const startedAt of inFlight.values()) {
      if (now - startedAt >= SLOW_AFTER_MS) return 'slow'
    }
    return 'ok'
  }

  // Time alone changes the answer (a read becomes slow, a failure lapses),
  // so a ticker runs while there is anything to watch, and only then.
  function watching(): boolean {
    return inFlight.size > 0 || (failingSince !== null && clock.now() - lastFailureAt < FAILING_LAPSE_MS)
  }

  function update() {
    const next = compute()
    if (watching()) {
      if (ticker === null) ticker = clock.setInterval(update, TICK_MS)
    } else if (ticker !== null) {
      clock.clearInterval(ticker)
      ticker = null
    }
    if (next === current) return
    const previous = current
    current = next
    for (const listener of listeners) listener()
    if (previous === 'failing' && next === 'ok' && failingSince === null) {
      for (const listener of recovered) listener()
    }
  }

  const recovered = new Set<() => void>()

  return {
    /** A read was sent. Returns its handle for answered() or failed(). */
    started(): number {
      const id = nextId++
      inFlight.set(id, clock.now())
      update()
      return id
    },
    /** The server answered, whatever it said: the connection works. */
    answered(id: number) {
      inFlight.delete(id)
      failingSince = null
      update()
    },
    /** The read died with no answer. `cancelled` is the app's own cancel, which says nothing about the signal. */
    failed(id: number, cancelled = false) {
      inFlight.delete(id)
      if (!cancelled) {
        const now = clock.now()
        if (failingSince === null) failingSince = now
        lastFailureAt = now
      }
      update()
    },
    get(): ReadHealth {
      return current
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** Called once each time reads are answered again after failing. */
    onRecovered(listener: () => void): () => void {
      recovered.add(listener)
      return () => { recovered.delete(listener) }
    }
  }
}

/** The app's one tracker. */
export const readHealth = createReadHealth()
