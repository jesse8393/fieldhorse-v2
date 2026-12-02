// Leads (SPEC D53 to D60). A lead is information from a customer who has
// no quote yet. It lives on fh_leads and points at a client; Quote this
// copies it into a quote draft and marks it quoted once the quote saves.

import { supabase } from './supabase.ts'
import type { Database } from './database.types.ts'

export type LeadRow = Database['public']['Tables']['fh_leads']['Row']
export type LeadInsert = Database['public']['Tables']['fh_leads']['Insert']
export type QuoteInsert = Database['public']['Tables']['fh_quotes']['Insert']

export type LeadStatus = 'open' | 'quoted' | 'lost'

const clean = (s: string | null | undefined) => {
  const t = s?.trim()
  return t ? t : null
}

// A save whose answer is lost on a weak signal is retried by the person.
// The screen mints the lead's id once per form, so the retry addresses the
// same row: a duplicate key answer means the first save landed, and that
// row is read back instead of a second lead being made (DATA-12).
export async function createLead(input: {
  id?: string
  userId: string
  orgId: string | null
  clientId: string
  title?: string | null
  notes?: string | null
  source?: string | null
  referredBy?: string | null
  jobType?: string | null
  followUpOn?: string | null
}): Promise<LeadRow> {
  const row: LeadInsert = {
    ...(input.id ? { id: input.id } : {}),
    user_id: input.userId,
    org_id: input.orgId ?? null,
    client_id: input.clientId,
    title: clean(input.title),
    notes: clean(input.notes),
    source: clean(input.source),
    referred_by: clean(input.referredBy),
    job_type: clean(input.jobType),
    follow_up_on: input.followUpOn || null,
    status: 'open',
  }
  const { data, error } = await supabase
    .from('fh_leads')
    .insert(row)
    .select('*')
    .single()
  if (!error && data) return data as LeadRow
  if (error?.code === '23505' && input.id) {
    const existing = await supabase.from('fh_leads').select('*').eq('id', input.id).eq('user_id', input.userId).maybeSingle()
    if (!existing.error && existing.data) return existing.data as LeadRow
  }
  throw new Error('Could not save this lead. Check your connection and try again.')
}

async function setLeadStatus(leadId: string, patch: { status: LeadStatus; quote_id?: string | null }) {
  const { error } = await supabase
    .from('fh_leads')
    .update(patch)
    .eq('id', leadId)
  // The cause as it came, for the screen to word (no signal, our side, a
  // role): never the database's own text.
  if (error) throw error
}

// Called once the quote made from this lead has saved (D60).
export async function markLeadQuoted(leadId: string, quoteId: string): Promise<void> {
  await setLeadStatus(leadId, { status: 'quoted', quote_id: quoteId })
}

export async function markLeadLost(leadId: string): Promise<void> {
  await setLeadStatus(leadId, { status: 'lost' })
}

export type LeadUpdate = Database['public']['Tables']['fh_leads']['Update']

/**
 * Edits a lead in place: what they need, job type, source, the follow up
 * date, or Reopen (status open). Throws when nothing was saved: the cause
 * as it came, for the screen to word in one sentence, or our own sentence
 * when no row changed. It used to throw "Check your connection" for every
 * cause, which the screen then said twice (states-19).
 */
export async function updateLead(leadId: string, patch: LeadUpdate): Promise<void> {
  const { data, error } = await supabase.from('fh_leads').update(patch).eq('id', leadId).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('This lead may have been removed. Refresh and try again.')
}

/**
 * Removes a lead made in error, which is not the same as losing a deal.
 * Any member of the company may (the fh_leads policy from migration 092);
 * the database closes the lead's reminders itself and leaves its client,
 * and any visit or note that named it, in place. Throws what went wrong,
 * for the screen to word, when nothing was removed.
 */
export async function deleteLead(leadId: string): Promise<void> {
  const { data, error } = await supabase.from('fh_leads').delete().eq('id', leadId).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('This lead may already be gone. Refresh and try again.')
}

/** The phone, email and address a lead shows. They live on its client. */
export type LeadContact = { phone: string; email: string; address: string }
export type LeadContactPatch = { phone?: string | null; email?: string | null; address?: string | null }

/**
 * Pure. What Save contact writes: only the fields that differ from the
 * client as saved, trimmed, with an emptied field as null so a wrong
 * number can be cleared as well as corrected.
 */
export function contactChanges(saved: Partial<Record<keyof LeadContact, string | null>> | null | undefined, form: LeadContact): LeadContactPatch {
  const patch: LeadContactPatch = {}
  for (const key of ['phone', 'email', 'address'] as const) {
    const typed = form[key].trim()
    const next = key === 'email' ? typed.toLowerCase() : typed
    if (next !== (saved?.[key] ?? '').trim()) patch[key] = next || null
  }
  return patch
}

/**
 * Corrects the phone, email or address of the client a lead belongs to,
 * from the lead. Throws what went wrong, for the screen to word, when
 * nothing was saved, including when no row changed.
 */
export async function updateLeadClient(clientId: string, patch: LeadContactPatch): Promise<void> {
  const { data, error } = await supabase.from('fh_clients').update(patch).eq('id', clientId).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('This customer may have been removed. Refresh and try again.')
}

// Pure. The quote draft that Quote this opens: same client, title and
// job type, and a pointer back. The lead's notes stay on the lead: they
// are internal ("no more than 5k", gate codes) and the scope prints on
// the customer's proposal (S11).
export function leadToQuoteDraft(lead: LeadRow): Partial<QuoteInsert> {
  return {
    client_id: lead.client_id,
    title: lead.title ?? null,
    job_type: lead.job_type ?? null,
    scope_text: null,
    lead_id: lead.id,
  }
}
