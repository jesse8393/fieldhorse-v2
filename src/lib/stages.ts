// Fieldhorse pipeline stages + auto-transitions
import { supabase } from './supabase.ts'
import { todayYmd } from './dates.ts'
import { crewLaborForContact } from './labor.ts'
import { moneyExact } from './format.ts'
import { invoicesPaidInFull, knownContractTotal } from './invoiceSettlement.ts'
import { toCents, fromCents, sumCents } from './cents.ts'
import { toastError } from './toast.ts'
import { retryOnce } from './invoices.ts'
import type { Database } from './database.types.ts'

// Only the fields the stage helpers actually read, declared narrowly so
// projected list rows (queries.ts JobRow) are valid inputs; a full
// fh_contacts Row remains assignable.
type Contact = Pick<
  Database['public']['Tables']['fh_contacts']['Row'],
  'id' | 'user_id' | 'stage' | 'name' | 'job_title' | 'address' | 'amount'
>

// Phase 9 (SPEC D55, D56): leads live in fh_leads and quotes in
// fh_quotes. fh_contacts keeps job, closed and lost as the stages a person
// can choose. The legacy values stay in the type so pre-migration rows and
// old stage-transition history still render: 'invoice' is a synonym of
// 'job'; 'lead' and 'quote' can only appear in history. The two moved
// markers name rows the migration copied out; every list query drops them
// and no screen ever labels them.
export type StageId = 'lead' | 'quote' | 'job' | 'invoice' | 'closed' | 'lost'
export type MovedStage = 'moved_lead' | 'moved_quote'

export type Stage = { id: StageId; label: string; color: string; icon: string }

export const HIDDEN_STAGES: readonly MovedStage[] = ['moved_lead', 'moved_quote']

export function isMovedStage(stage: string | null | undefined): stage is MovedStage {
  return (HIDDEN_STAGES as readonly string[]).includes(stage || '')
}

// The PostgREST filter value that drops moved rows from a list read:
// .not('stage', 'in', MOVED_STAGE_FILTER). Single row reads by id do not
// use it; the redirect in App.tsx handles a moved row there.
export const MOVED_STAGE_FILTER = `(${HIDDEN_STAGES.map((s) => `"${s}"`).join(',')})`

export const STAGES: Stage[] = [
  { id: 'job',     label: 'Job',     color: 'var(--stage-job)',     icon: 'job' },
  { id: 'closed',  label: 'Closed',  color: 'var(--stage-closed)',  icon: 'closed' },
  { id: 'lost',    label: 'Lost',    color: 'var(--stage-lost)',    icon: 'lost' }
]

export const STAGE_MAP: Record<string, Stage> = {
  ...Object.fromEntries(STAGES.map((s) => [s.id, s])),
  // Legacy display entries only, never offered as a destination.
  lead:    { id: 'lead',    label: 'Lead',    color: 'var(--stage-lead)',    icon: 'lead' },
  quote:   { id: 'quote',   label: 'Quote',   color: 'var(--stage-quote)',   icon: 'quote' },
  invoice: { id: 'invoice', label: 'Invoice', color: 'var(--stage-invoice)', icon: 'invoice' }
}

// Legacy lead stages, kept so old history and any row the migration has
// not reached still classify. New leads are fh_leads rows.
export const LEAD_STAGES = ['lead', 'quote']
// A Job. 'invoice' included only as the legacy alias of 'job'.
export const JOB_STAGES = ['job', 'invoice']
// Won deals, every job is a won deal in the v2 model.
export const WON_STAGES = ['job', 'invoice', 'closed']
// Everything still in motion on fh_contacts.
export const ACTIVE_STAGES = ['lead', 'quote', 'job', 'invoice']

export function isLeadStage(stage: string | null | undefined) {
  return LEAD_STAGES.includes(stage || '')
}

export function isJobStage(stage: string | null | undefined) {
  return JOB_STAGES.includes(stage || '')
}

export function stageColor(id: string): string {
  return STAGE_MAP[id]?.color || 'var(--steel)'
}

export function stageLabel(id: string): string {
  return STAGE_MAP[id]?.label || id
}

// Transitions
export async function transitionStage(contact: Contact, nextStage: StageId) {
  const patch = { stage: nextStage }
  const { data, error } = await supabase
    .from('fh_contacts')
    .update(patch)
    .eq('id', contact.id)
    .eq('user_id', contact.user_id)
    .select()
    .single()
  return { data, error }
}

// Phase 9 (D54, D61): nothing moves a record along on its own. A quote is
// made from a lead with Quote this, and a job from a quote with Make this a
// job (lib/quotes.ts). startQuote, markWon and approveQuote are gone.

// Work wrapped. Stays a 'job' (no more invoice stage), completed_at
// flags "done, awaiting payment" so the money screens can chase the
// balance. Paying off the balance still auto-closes via logPayment.
export async function completeJob(contact: Contact) {
  const { data, error } = await supabase
    .from('fh_contacts')
    .update({ completed_at: new Date().toISOString() })
    .eq('id', contact.id)
    .eq('user_id', contact.user_id)
    .select()
    .single()
  return { data, error }
}

export async function markLost(contact: Contact) {
  return transitionStage(contact, 'lost')
}

type LogPaymentOpts = {
  amount?: number | string | null
  method?: string | null
  kind?: string | null
  reference?: string | null
  paid_on?: string | null
  invoice_id?: string | null
  id?: string | null
}

/** The signed in person's id, or null when it cannot be read. */
async function signedInUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession()
    return data?.session?.user?.id ?? null
  } catch {
    return null
  }
}

export async function logPayment(contact: Contact, { id, amount, method, kind, reference, paid_on, invoice_id }: LogPaymentOpts) {
  const normalizedAmount = Number(amount) || 0
  const normalizedKind = ['deposit','progress','final','retainage','other'].includes(kind ?? '') ? (kind as string) : 'other'
  // Client-minted id makes the write idempotent: if the request commits but
  // the response is lost and the operator retaps, the screen passes the SAME
  // id and the upsert updates that row (with any field changed since)
  // instead of double-recording the payment (which would inflate the
  // balance and wrongly auto-close the job). Callers that
  // don't pass an id get a fresh one, safe, just not retry-dedup'd.
  const paymentId = id
    || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : undefined)
  const payload: Record<string, any> = {
    ...(paymentId ? { id: paymentId } : {}),
    user_id: contact.user_id,
    contact_id: contact.id,
    amount: normalizedAmount,
    method: method || 'check',
    // kind tags the payment for the invoice balance breakdown.
    // Whitelist-validated by the migration 022 check constraint;
    // defaults to 'other' so legacy callers stay valid.
    kind: normalizedKind,
    reference: reference || null,
    paid_on: paid_on || todayYmd(),
    // Optional pointer to the fh_invoices row this payment satisfies
    // (migration 047). Contact-level payments pass nothing.
    invoice_id: invoice_id || null
  }
  const { error: insErr } = await supabase
    .from('fh_payments')
    .upsert(payload as any, { onConflict: 'id' })
  if (insErr) return { error: insErr }

  // Tell the job's owner a payment came in, so their bell pings. Not when
  // they recorded it themselves: they already know, and the owner chose on
  // 2026-12-02 that your own payment never rings your own bell (owner call
  // 11, finding flows-ops-25). When the signed in person cannot be read,
  // the owner is told as before. Best-effort; never blocks the main return
  // path.
  try {
    const recorder = await signedInUserId()
    if (recorder !== contact.user_id) {
      // Exact to the cent: a $1,234.50 payment must not read "$1,235".
      const money = moneyExact(normalizedAmount)
      const kindTag = normalizedKind !== 'other' ? ` · ${normalizedKind}` : ''
      const { error: notifErr } = await supabase.from('fh_notifications').insert({
        user_id: contact.user_id,
        kind: 'payment_received',
        title: `Payment received · ${money}`,
        body: `${contact.name || 'Client'}${kindTag}`,
        link: `/jobs/${contact.id}?tab=financials`
      })
      // Best-effort: the payment row above is the source of truth, so a
      // missing bell-badge entry doesn't break anything. But log it
      // instead of swallowing, recurring failures here would signal an
      // RLS regression on fh_notifications that we should investigate.
      if (notifErr) {
        console.error('[fieldhorse] logPayment notification insert failed', notifErr)
      }
    }
  } catch (e) {
    console.error('[fieldhorse] logPayment notification threw', e)
  }

  // Re-read everything the job's money depends on. Every read is scoped
  // to the job (contact_id) and left to RLS for the org: payments,
  // invoices and change orders carry whichever teammate created them, so
  // filtering on the job creator's user_id silently dropped rows (an
  // admin's invoice never settled, an admin's change order was missing
  // from the contract and the job auto-closed early).
  //
  // The true contract is the base amount PLUS approved change orders :
  // matching contractTotals()/statement math. Without the COs, a job with an
  // approved change order auto-closes on the base amount while CO money is
  // still owed, silently dropping it from statements and A/R.
  //
  // Re-read the contract amount rather than trusting the caller's
  // in-memory contact row, a quote edited moments earlier (or on
  // another device) could make a stale cached amount auto-close a job
  // that still owes money, or miss a close that should fire.
  const [paysRes, invsRes, cosRes, freshRes] = await Promise.all([
    supabase
      .from('fh_payments')
      .select('amount, invoice_id')
      .eq('contact_id', contact.id),
    supabase
      .from('fh_invoices')
      .select('id, amount, status, sequence_number')
      .eq('contact_id', contact.id),
    supabase
      .from('fh_change_orders')
      .select('amount, status')
      .eq('contact_id', contact.id)
      .eq('status', 'approved'),
    supabase
      .from('fh_contacts')
      .select('amount, stage')
      .eq('id', contact.id)
      .maybeSingle()
  ])
  const pays = paysRes.data || []
  // Whole cents: three draws of a $1,000.07 contract sum to
  // 1000.0699999999999 as floats and the job never closed.
  const total = fromCents(sumCents(pays, (p) => p.amount))
  const coErr = cosRes.error
  const freshContact = freshRes.data
  const baseAmount = Number((freshContact?.amount ?? contact.amount) || 0)
  const currentStage = freshContact?.stage ?? contact.stage
  // If the CO fetch fails we can't know the true contract, so fail safe:
  // skip the auto-close rather than treat a failed fetch as "no COs" and
  // prematurely close a job that still owes change order money.
  // A job with no price has no known contract either, whatever its change
  // orders: an approved $500 change order must not close a job that has
  // $2,000 of invoices out.
  const contractAmount = coErr
    ? null
    : knownContractTotal({ amount: baseAmount, changeOrders: cosRes.data || [] })

  // Settle the job's invoices from its payments. A payment linked to an
  // invoice pays that one first; a payment logged against the job pays
  // open invoices oldest first, so a fully paid job no longer keeps a
  // 'sent' invoice that nags as past due (and invites a second payment
  // for the same money). An invoice only flips to 'paid' when payments
  // actually COVER it: partial pay is an explicit feature and must leave
  // a residual balance. Best-effort: the payment rows remain the source
  // of truth for money math either way.
  let statusError: unknown = null
  if (paysRes.error || invsRes.error) {
    console.error('[fieldhorse] logPayment invoice settle skipped', paysRes.error || invsRes.error)
    statusError = paysRes.error || invsRes.error
  } else {
    const invs = invsRes.data || []
    const paidIds = invoicesPaidInFull({ invoices: invs, payments: pays, contractTotal: contractAmount })
    if (paidIds.length > 0) {
      // Checked and tried once more (DATA-17): the payment is saved, so a
      // dropped status write would leave a paid bill reading as owed.
      const { error: paidErr } = await retryOnce(() => supabase
        .from('fh_invoices')
        .update({ status: 'paid' })
        .in('id', paidIds)
        .in('status', ['draft', 'sent', 'overdue']))
      if (paidErr) {
        console.error('[fieldhorse] logPayment invoice status update failed', paidErr)
        statusError = paidErr
      }
    }
    // A partial payment against a draft means the bill went out: it reads
    // 'sent' with a residual balance from here on.
    const target = invoice_id ? invs.find((inv) => inv.id === invoice_id) : null
    if (target && target.status === 'draft' && !paidIds.includes(target.id)) {
      const { error: sentErr } = await retryOnce(() => supabase
        .from('fh_invoices')
        .update({ status: 'sent' })
        .eq('id', target.id)
        .eq('status', 'draft'))
      if (sentErr) {
        console.error('[fieldhorse] logPayment invoice status update failed', sentErr)
        statusError = statusError || sentErr
      }
    }
  }

  // Auto-close only when there's a real contract amount that's now fully
  // paid. Guarding on amount > 0 stops a job with no amount yet (e.g. a
  // freshly created quick invoice before line items set the total) from
  // auto-closing on its first payment, `total >= 0` is otherwise always true.
  let closed = false
  if (!coErr) {
    if (contractAmount != null && toCents(contractAmount) > 0 && toCents(total) >= toCents(contractAmount) && currentStage !== 'closed') {
      const { error: closeErr } = await supabase.from('fh_contacts').update({ stage: 'closed' }).eq('id', contact.id).eq('user_id', contact.user_id)
      closed = !closeErr
    }
  } else {
    console.error('[fieldhorse] logPayment approved-CO fetch failed; skipping auto-close', coErr)
  }
  return { total, closed, statusError }
}

/**
 * Deletes one payment on a job and undoes what it settled (M-08, DATA-03).
 *
 * The row is deleted by its id on this job, not by the signed in user: a
 * payment carries the job creator's id, so a teammate's delete matched
 * nothing and still reported success. The delete asks for the id back and
 * an empty answer is an error.
 *
 * Then, from the payments that remain: an invoice those payments no longer
 * cover goes back to sent, but only one the job's payments covered before
 * the delete (an invoice someone marked paid by hand stays paid). A job
 * the payments had closed goes back to job when they no longer cover its
 * contract; a job closed out on the Complete job screen stays closed.
 */
export async function deletePayment(contact: Contact, paymentId: string) {
  const [paysRes, invsRes, cosRes, freshRes] = await Promise.all([
    supabase.from('fh_payments').select('id, amount, invoice_id').eq('contact_id', contact.id),
    supabase.from('fh_invoices').select('id, amount, status, sequence_number').eq('contact_id', contact.id),
    supabase.from('fh_change_orders').select('amount, status').eq('contact_id', contact.id).eq('status', 'approved'),
    supabase.from('fh_contacts').select('amount, stage').eq('id', contact.id).maybeSingle()
  ])

  const { data: deleted, error: delErr } = await supabase
    .from('fh_payments')
    .delete()
    .eq('id', paymentId)
    .eq('contact_id', contact.id)
    .select('id')
  if (delErr) return { error: delErr, reopenedInvoices: [] as string[], reopenedJob: false }
  if (!deleted?.length) {
    return { error: new Error('This payment was not deleted. It may have been removed already, or you may not have access to it.'), reopenedInvoices: [] as string[], reopenedJob: false }
  }

  // Without a full picture of the job's money, leave every status alone:
  // the payment is gone either way, and a guess could reopen a paid bill.
  if (paysRes.error || invsRes.error || cosRes.error || freshRes.error) {
    console.error('[fieldhorse] deletePayment status check skipped', paysRes.error || invsRes.error || cosRes.error || freshRes.error)
    return { error: null, reopenedInvoices: [] as string[], reopenedJob: false, statusUnchecked: true }
  }

  const before = paysRes.data || []
  const after = before.filter((p) => p.id !== paymentId)
  const invs = invsRes.data || []
  const contractAmount = knownContractTotal({ amount: freshRes.data?.amount ?? contact.amount, changeOrders: cosRes.data || [] })

  // Ask which bills each set of payments covers, reading a paid bill as
  // open so it can be counted either way.
  const asOpen = invs.map((inv) => (inv.status === 'paid' ? { ...inv, status: 'sent' } : inv))
  const coveredBefore = new Set(invoicesPaidInFull({ invoices: asOpen, payments: before, contractTotal: contractAmount }))
  const coveredAfter = new Set(invoicesPaidInFull({ invoices: asOpen, payments: after, contractTotal: contractAmount }))
  const reopen = invs
    .filter((inv) => inv.status === 'paid' && coveredBefore.has(inv.id) && !coveredAfter.has(inv.id))
    .map((inv) => inv.id)

  let statusError: unknown = null
  const reopenedInvoices: string[] = []
  if (reopen.length > 0) {
    const { data: reopened, error } = await supabase
      .from('fh_invoices')
      .update({ status: 'sent' })
      .in('id', reopen)
      .eq('status', 'paid')
      .select('id')
    if (error) statusError = error
    else reopenedInvoices.push(...(reopened || []).map((r: { id: string }) => r.id))
  }

  let reopenedJob = false
  const stage = freshRes.data?.stage ?? contact.stage
  const contractCents = toCents(contractAmount)
  if (stage === 'closed' && contractAmount != null && contractCents > 0
    && sumCents(before, (p) => p.amount) >= contractCents
    && sumCents(after, (p) => p.amount) < contractCents) {
    const { data: closeout, error: closeoutErr } = await supabase
      .from('fh_closeouts').select('id').eq('contact_id', contact.id).maybeSingle()
    if (closeoutErr) statusError = statusError || closeoutErr
    else if (!closeout) {
      const { data: moved, error } = await supabase
        .from('fh_contacts').update({ stage: 'job' }).eq('id', contact.id).eq('stage', 'closed').select('id')
      if (error) statusError = statusError || error
      else reopenedJob = !!moved?.length
    }
  }
  if (statusError) console.error('[fieldhorse] deletePayment status update failed', statusError)
  return { error: null, reopenedInvoices, reopenedJob, statusError }
}

export async function recalcCost(contactId: string | undefined, userId: string | undefined) {
  if (!contactId || !userId) return 0
  try {
    // The job OWNER anchors the labor split (lib/labor.ts skips the
    // owner's punches, their job-screen clock already books through
    // fh_expenses). Resolve it from the contact rather than assuming the
    // caller is the owner: when an admin/manager triggered a recalc, the
    // old code computed a garbage number from the caller's perspective
    // and then no-op'd the write behind a user_id filter.
    const { data: contactRow, error: contactError } = await supabase
      .from('fh_contacts')
      .select('id, user_id, org_id')
      .eq('id', contactId)
      .maybeSingle()
    if (contactError || !contactRow) throw contactError || new Error('Could not read this job')
    const ownerId = contactRow?.user_id || userId
    // Crew and foreman can read only their own time punches, so a recalc
    // they trigger (clocking out, logging an expense) would write a cost
    // missing everyone else's labor. Leave the cached cost alone for them;
    // the next recalc by an owner, admin or manager (timesheet approval,
    // expense or sub edits) brings it up to date.
    if (contactRow?.org_id) {
      const { data: moneyVisible, error: visErr } = await supabase.rpc('fh_money_visible', { p_org_id: contactRow.org_id })
      if (visErr || moneyVisible == null) throw visErr || new Error('Could not verify cost access')
      if (moneyVisible !== true) return null
      // The financial policy also admits accepted outside partners.
      // Their time reads can be partial, so only this job's financial
      // team may replace the shared rollup from browser reads.
      const { data: member, error: memberError } = await supabase.from('org_members')
        .select('role').eq('org_id', contactRow.org_id).eq('user_id', userId).is('revoked_at', null).maybeSingle()
      if (memberError) throw memberError
      if (!member || !['owner', 'admin', 'manager'].includes(member.role)) return null
    }
    // No user_id filter on the sums: the job screen shows ALL fh_subs /
    // fh_expenses rows on the contact (org RLS), so the cached cost must
    // count them all too, filtering to the caller's own rows dropped
    // every sub/expense a different org member logged.
    const [subsResult, expensesResult, crewLabor] = await Promise.all([
      supabase
        .from('fh_subs')
        .select('rate')
        .eq('contact_id', contactId),
      supabase
        .from('fh_expenses')
        .select('amount')
        .eq('contact_id', contactId),
      // Crew clock ins (other org members' completed punches × their
      // hourly rate). The owner's own job-screen clock already lands in
      // fh_expenses as category='Labor', see lib/labor.ts for the split.
      crewLaborForContact(contactId, ownerId, { requireCompleteRead: true })
    ])
    if (subsResult.error || !subsResult.data) throw subsResult.error || new Error('Could not read subcontractor costs')
    if (expensesResult.error || !expensesResult.data) throw expensesResult.error || new Error('Could not read expenses')
    const subs = subsResult.data
    const exps = expensesResult.data
    const subsTotal = (subs || []).reduce((s, r) => s + Number(r.rate || 0), 0)
    const expsTotal = (exps || []).reduce((s, r) => s + Number(r.amount || 0), 0)
    const cost = subsTotal + expsTotal + crewLabor.cost
    if (!Number.isFinite(cost)) throw new Error('Invalid cost total')
    const { data: updated, error: updateError } = await supabase.from('fh_contacts').update({ cost }).eq('id', contactId).select('id')
    if (updateError || !updated?.length) throw updateError || new Error('Cost update was not confirmed')
    return cost
  } catch {
    // A failed source read is not zero cost. Keep the previous total,
    // and don't turn a saved expense into a misleading save failure.
    toastError('Cost total not refreshed', 'Could not confirm all costs. Check this job before relying on its margin.')
    return null
  }
}

/**
 * Margin as a percentage of the contract. Pass the job's change orders:
 * the contract is the job amount plus the approved ones (M-15), so a
 * $10,000 job with a $5,000 approved change order and $12,000 of cost is a
 * 20% margin, not a 20% loss. A job with no amount has no margin.
 */
export function margin(
  contact: { amount?: number | null; cost?: number | null } | null | undefined,
  changeOrders: readonly { amount?: number | string | null; status?: string | null }[] = []
) {
  const contract = knownContractTotal({ amount: contact?.amount, changeOrders })
  if (contract == null || toCents(contract) === 0) return 0
  const cost = toCents(contact?.cost)
  return ((toCents(contract) - cost) / toCents(contract)) * 100
}

export function marginTier(pct: number) {
  if (pct >= 30) return 'good'
  if (pct >= 15) return 'warn'
  return 'thin'
}

// ─── detail routing ─────────────────────────────────────────────
// THE contact → detail-URL mapping. Work, the desktop rail, Home's
// pipeline, and universal search all consume this one function.
//   opts.financials: land on the money tab (opt-in, Home's pipeline
//   uses it for invoice-age rows; list surfaces open the overview).
export function detailRoute(
  c: { id: string; stage?: string | null },
  opts?: { financials?: boolean }
) {
  // Every fh_contacts row a person can make is a job now (SPEC D55), and a
  // lost row is a lost job: the migration moved lost leads and quotes out.
  // A row still in a legacy lead or quote stage keeps its old path; those
  // routes open the old detail screen for a row that was never moved.
  const stage = String(c?.stage || '').toLowerCase()
  if (stage === 'lead') return `/leads/${c.id}`
  if (stage === 'quote') return `/quotes/${c.id}?tab=quote`
  return opts?.financials ? `/jobs/${c.id}?tab=financials` : `/jobs/${c.id}`
}

// ─── list-card display vocabulary ───────────────────────────────
// Friendlier than the formal pipeline labels (job→Active, closed→Done)
//, used by every unified deal card (Work list, desktop rail). One map,
// or the rail and the card drift ("Complete" vs "Done", audit finding).
export const LIST_STAGE_META: Record<string, { label: string; color: string }> = {
  lead:    { label: 'Lead',   color: 'var(--v3-stage-lead)' },
  quote:   { label: 'Quote',  color: 'var(--v3-stage-quote)' },
  job:     { label: 'Active', color: 'var(--v3-stage-active)' },
  invoice: { label: 'Active', color: 'var(--v3-stage-active)' },
  // Done uses the stage-closed steel, NOT a second green, Active and
  // Done rendered as two near-identical greens, making in-progress vs
  // finished indistinguishable at a glance (UI audit #33). Green is
  // reserved for the in-progress money stage.
  closed:  { label: 'Done',   color: 'var(--v3-stage-closed)' },
  lost:    { label: 'Lost',   color: 'var(--v3-text-muted)' }
}
