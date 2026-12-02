// src/lib/closeout.ts
//
// Closeout actions for the Mark Complete sheet. Reads/writes fh_closeouts
// (migration 028), advances stage to 'closed' when needed, and snapshots
// the job's dollars + photo count at close time so the historical record
// doesn't drift when line items get edited later.
//
// Approval methods come from the migration's CHECK constraint, keep this
// list in sync with the SQL or upserts will reject.
//
// Reads and deletes are scoped by the job only. RLS decides the tenant,
// and job rows carry whichever teammate created them (payments are
// stamped with the job owner's id), so filtering by the caller would
// zero the totals whenever someone other than the creator closes out.

import { supabase } from './supabase.ts'
import { transitionStage } from './stages.ts'
import { toCents, fromCents, sumCents } from './cents.ts'
import { signoffOnRecord } from './closeoutSignoff.ts'
import type { Database } from './database.types.ts'

type Contact = Database['public']['Tables']['fh_contacts']['Row']

type CloseoutPayload = {
  closed_at?: string | null
  warranty_start_date?: string | null
  warranty_months?: number | string | null
  signoff_name?: string | null
  signoff_method?: string | null
  signoff_at?: string | null
  notes?: string | null
}

export const SIGNOFF_METHODS = [
  { id: 'verbal',           label: 'Verbal' },
  { id: 'text',             label: 'Text' },
  { id: 'email',            label: 'Email' },
  { id: 'in_person',        label: 'In person' },
  { id: 'signature_typed',  label: 'Typed signature' }
]

export const WARRANTY_PRESETS = [
  { id: 0,   label: 'No warranty' },
  { id: 6,   label: '6 months' },
  { id: 12,  label: '1 year' },
  { id: 24,  label: '2 years' },
  { id: 60,  label: '5 years' },
  { id: 120, label: '10 years' }
]

// Load any existing closeout for a job. Returns null when none.
export async function loadCloseout({ userId, contactId }: { userId: string | undefined; contactId: string | undefined }) {
  if (!userId || !contactId) return null
  // A failed read throws, so the screen can tell it from a job with no
  // closeout on file.
  const { data, error } = await supabase
    .from('fh_closeouts')
    .select('*')
    .eq('contact_id', contactId)
    .maybeSingle()
  if (error) throw error
  return data || null
}

// Balance the closeout sheet warns about: base amount plus approved
// change orders, minus what has been paid. Matches the final_amount the
// certificate snapshots, so the sheet and the certificate agree.
export function closeoutBalance(amount: number | string | null | undefined, approvedCO: number | string | null | undefined, paid: number | string | null | undefined) {
  // Whole cents, so payments that add up to the contract leave exactly
  // zero and not float dust that reads as a balance.
  return fromCents(Math.max(0, toCents(amount) + toCents(approvedCO) - toCents(paid)))
}

// Snapshot helpers, called by the sheet before save so the modal can
// show the operator what's about to be locked in.
export async function snapshotJobTotals({ userId, contactId }: { userId: string | undefined; contactId: string | undefined }) {
  if (!userId || !contactId) return { paid: 0, photoCount: 0, approvedCO: 0 }
  const [{ data: payments }, { count: photoCount }, { data: cos }] = await Promise.all([
    supabase
      .from('fh_payments')
      .select('amount')
      .eq('contact_id', contactId),
    supabase
      .from('fh_job_files')
      .select('id', { count: 'exact', head: true })
      .eq('job_id', contactId),
    // Approved change orders count toward the final contract, a
    // certificate that says "Paid in full" while CO money is owed is
    // exactly the error the auto-close path already guards against.
    supabase
      .from('fh_change_orders')
      .select('amount, status')
      .eq('contact_id', contactId)
      .eq('status', 'approved')
  ])
  const paid = fromCents(sumCents(payments || [], (p) => p.amount))
  const approvedCO = fromCents(sumCents(cos || [], (c) => c.amount))
  return { paid, photoCount: photoCount || 0, approvedCO }
}

// Persist a closeout. Upserts on (contact_id), so re-completing an
// already-closed job updates the existing record instead of erroring.
// When advanceStage=true and the job isn't already closed, also flips
// stage to 'closed' so the pipeline reflects the closeout.
export async function saveCloseout({ userId, contact, payload, advanceStage = true }: { userId: string | undefined; contact: Contact; payload: CloseoutPayload; advanceStage?: boolean }) {
  if (!userId || !contact?.id) throw new Error('saveCloseout: userId + contact required')

  const totals = await snapshotJobTotals({ userId, contactId: contact.id })

  const row = {
    // The closeout belongs to the job, so it carries the job owner's id
    // like the job's payments do. Re-saving from another teammate's
    // account then updates the same record instead of re-owning it.
    user_id: contact.user_id || userId,
    contact_id: contact.id,
    closed_at: payload.closed_at || new Date().toISOString(),
    warranty_start_date: payload.warranty_start_date || null,
    warranty_months: Number.isFinite(Number(payload.warranty_months)) ? Number(payload.warranty_months) : null,
    signoff_name: payload.signoff_name?.trim() || null,
    signoff_method: SIGNOFF_METHODS.some((m) => m.id === payload.signoff_method)
      ? (payload.signoff_method as string)
      : 'verbal',
    signoff_at: payload.signoff_at || new Date().toISOString(),
    notes: payload.notes?.trim() || null,
    // Contract snapshot INCLUDES approved change orders so the
    // certificate's Final Figures reconcile (contract − paid = balance)
    // instead of printing "Paid in full" while CO money is outstanding.
    final_amount: fromCents(toCents(contact.amount) + toCents(totals.approvedCO)),
    paid_at_close: totals.paid,
    final_photo_count: totals.photoCount
  }

  const { error } = await supabase
    .from('fh_closeouts')
    .upsert(row, { onConflict: 'contact_id' })
  if (error) throw error

  if (advanceStage && contact.stage !== 'closed') {
    const { error: tErr } = await transitionStage(contact, 'closed')
    if (tErr) throw tErr
  }

  // Best-effort activity note, surfaces on the Activity tab without
  // needing a dedicated event composer.
  try {
    // The table's default method with no name means nobody approved on
    // record; any other method was chosen, with or without a name (flows-ops-24).
    const signoff = signoffOnRecord(row)
    const how = signoff.method.replace('_', ' ')
    const signLine = !signoff.method
      ? 'Closed, no customer sign off recorded'
      : `${signoff.name || 'Customer'} signed off (${how})`
    await supabase.from('fh_notes').insert({
      user_id: userId,
      contact_id: contact.id,
      text: row.notes ? `${signLine}\n\n${row.notes}` : signLine,
      category: 'activity'
    })
  } catch {}

  return { ...row, totals }
}

// Delete an existing closeout (and optionally reopen the stage).
export async function clearCloseout({ userId, contact, reopenTo = 'job' }: { userId: string | undefined; contact: Contact; reopenTo?: 'invoice' | 'job' | 'lead' | 'quote' | 'closed' | 'lost' }) {
  if (!userId || !contact?.id) throw new Error('clearCloseout: userId + contact required')
  const { error } = await supabase
    .from('fh_closeouts')
    .delete()
    .eq('contact_id', contact.id)
  if (error) throw error
  if (reopenTo && contact.stage === 'closed') {
    await transitionStage(contact, reopenTo)
  }
}
