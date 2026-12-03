// Pipeline transitions with haptic + toast. Wraps the stage helpers from
// stages.ts so ContactDetail fires consistent feedback on every move.

import {
  transitionStage,
  completeJob as baseCompleteJob,
  markLost as baseMarkLost,
  STAGE_MAP,
  WON_STAGES
} from './stages.ts'
import { toast, hapticMedium } from './toast.ts'
import type { Database } from './database.types.ts'
import { supabase } from './supabase.ts'

// The stage helpers only read identity + display fields, never the full
// row, declare exactly that so projected list rows (JobRow) are valid
// inputs. A full fh_contacts Row remains assignable (superset).
type Contact = Pick<
  Database['public']['Tables']['fh_contacts']['Row'],
  'id' | 'user_id' | 'stage' | 'name' | 'job_title' | 'address' | 'amount'
>

function notify(stageId: string, verb = 'Moved to') {
  const s = STAGE_MAP[stageId]
  if (!s) return
  hapticMedium()
  toast(`${verb} ${s.label}`, { accent: stageId })
}

// Phase 9 (D54, D61): startQuote, approveQuote and markWon are gone. A
// quote comes from Quote this on a lead and a job from Make this a job on
// a quote (lib/quotes.ts), each on a tap. A payment's toast, with its
// Undo, is the payment form's (src/screens/invoices/PaymentForm.tsx).

export async function markComplete(contact: Contact) {
  const res = await baseCompleteJob(contact)
  if (!res.error) {
    hapticMedium()
    toast('Marked complete · send the final invoice', { accent: 'gold', heavy: true })
  }
  return res
}

export async function markLost(contact: Contact) {
  const res = await baseMarkLost(contact)
  if (!res.error) notify('lost', 'Marked as')
  return res
}

/**
 * What Reopen asks first (Phase 8, Task 15), the way Mark lost does: one
 * tap on a closed or lost job used to move it straight back. Closed jobs
 * return to Jobs; lost records first need evidence they were jobs. Its body is the hint under
 * the armed Tap again to reopen button (D57).
 */
export function reopenQuestion(_contact: Pick<Contact, 'stage'>) {
  return { title: 'Reopen this job?', body: 'It moves back to Jobs.', confirmLabel: 'Reopen' }
}

export async function reopen(contact: Contact) {
  if (contact.stage !== 'closed' && contact.stage !== 'lost') {
    return { data: null, error: new Error('Only closed or lost jobs can be reopened.') }
  }
  if (contact.stage === 'lost') {
    // Migration 093 moves never-won lost contacts to their lead/quote
    // tables and retains lost jobs. Check the same history before a write:
    // an older unmigrated lead must never become a job merely by reopening.
    const { data: history, error } = await supabase.from('fh_stage_transitions')
      .select('to_stage').eq('contact_id', contact.id).in('to_stage', WON_STAGES).limit(1)
    if (error) return { data: null, error: new Error('Could not verify this job’s history. Try again.') }
    if (!history?.length) return { data: null, error: new Error('This record has no previous job. Review its lead or quote before reopening.') }
  }
  // Leads and quotes have their own tables. Never write a legacy lead
  // stage that would remove this job from the current work inventory.
  const res = await transitionStage(contact, 'job')
  if (!res.error) notify('job', 'Reopened to')
  return res
}
