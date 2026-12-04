// Pure state for the SyncPill (spec 7 and 9.13), kept free of imports so
// it can be unit tested without the outboxes or Supabase.
//
//   offline                 Offline, with the queued count when there is one,
//                           and only the promise that is true (see below)
//   online, something left  Syncing (the outboxes drain on reconnect)
//   online, nothing left    Synced, which the pill does not draw
//   a save was refused      Not saved, until a save goes through

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'unsaved'

export type SyncPillInput = {
  /** navigator.onLine, kept current by the online and offline events. */
  online: boolean
  /** Writes waiting in lib/outbox.ts plus captures in lib/captureOutbox.ts. */
  queued: number
  /**
   * The screen's last save was refused rather than queued (a server error,
   * a role, a row that is gone) and has not gone through since. It is in
   * neither count above, so the screen says so itself.
   */
  lastSaveFailed?: boolean
}

export type SyncPillState = {
  status: SyncStatus
  /** Whole, non negative queued count. */
  queued: number
  /** The word on the pill. */
  label: string
  /** The short count beside it, such as "3 queued", or null. */
  detail: string | null
  /** The full sentence a screen reader hears. */
  spoken: string
}

function changes(n: number): string {
  return n === 1 ? '1 change' : `${n} changes`
}

export function syncPillState({ online, queued, lastSaveFailed }: SyncPillInput): SyncPillState {
  const n = Number.isFinite(queued) && queued > 0 ? Math.floor(queued) : 0

  // Said first: with a change that was not saved, the pill must not read
  // Synced beside the message that says so.
  if (lastSaveFailed) {
    return { status: 'unsaved', queued: n, label: 'Not saved', detail: null, spoken: 'The last change was not saved. Try again.' }
  }

  if (!online) {
    return {
      status: 'offline',
      queued: n,
      label: 'Offline',
      detail: n > 0 ? `${n} queued` : null,
      spoken: n > 0
        ? `Offline. ${changes(n)} saved on this phone, they will sync when you are back.`
        // Only what goes through the outboxes is kept: notes (the Notes
        // screen, a job, a lead, a capture), a job's photos and a job's
        // tasks. A payment, a send, a new record or a setting needs a
        // signal, so the sentence does not promise them (states-4).
        : 'Offline. Notes, photos and job tasks you add are saved on this phone. Most other changes need a signal.'
    }
  }

  if (n > 0) {
    return {
      status: 'syncing',
      queued: n,
      label: 'Syncing',
      detail: null,
      spoken: `Syncing ${changes(n)}.`
    }
  }

  // The pill draws nothing in this state (SyncPill.tsx); a screen reader
  // still hears the sentence when the state changes to it.
  return { status: 'synced', queued: 0, label: 'Synced', detail: null, spoken: 'Everything is saved.' }
}
