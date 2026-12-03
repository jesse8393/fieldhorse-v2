import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { useClientDetail } from '../lib/queries.ts'
import { useOrgScope } from '../lib/orgScope.ts'
import { useDocumentCompanyName } from '../lib/companyBranding.ts'
import { useNow } from '../lib/useNow.ts'
import { useOnline } from '../lib/connection.ts'
import { supabase } from '../lib/supabase.ts'
import { clientBillingBundle, customerBlockers } from '../lib/customerBlockers.ts'
import DataErrorState from './DataErrorState.tsx'

/**
 * The visits on a customer's jobs, read through the job (an inner join on
 * fh_contacts.client_id), so the read needs only the customer and the
 * customer page can start it the moment it opens (states-13). The review
 * keeps each visit to the jobs it is given.
 */
export function customerVisitsQuery(clientId: string | undefined, userId: string | undefined, orgId: string | null | undefined) {
  return {
    queryKey: ['customerBlockers', clientId, userId, orgId] as const,
    enabled: !!clientId && !!userId && orgId !== undefined,
    queryFn: async () => {
      const rows: { id: string; contact_id: string | null; end_at: string | null }[] = []
      for (let offset = 0; ; offset += 500) {
        let q = supabase.from('fh_schedule').select('id, contact_id, end_at, fh_contacts!fh_schedule_contact_id_fkey!inner(client_id)').eq('fh_contacts.client_id', clientId as string)
        q = orgId ? q.eq('org_id', orgId) : q.eq('user_id', userId as string)
        const { data, error } = await q.order('id').range(offset, offset + 499)
        if (error) throw error
        rows.push(...(data ?? []).map(({ id, contact_id, end_at }) => ({ id, contact_id, end_at })))
        if ((data?.length ?? 0) < 500) break
      }
      return rows
    }
  }
}

export default function CustomerBlockers({ clientId, jobs }: { clientId: string; jobs: { id: string; stage?: string | null; job_title?: string | null; name?: string | null }[] }) {
  const { user } = useAuth()
  const { canSeeFinancials } = useMembership()
  const orgId = useOrgScope(user?.id)
  const companyName = useDocumentCompanyName(orgId)
  // The customer screen's own read (same query, so no new request): this
  // customer's invoices and payments, never the whole company's billing.
  const billing = useClientDetail(canSeeFinancials ? clientId : undefined, user?.id)
  const now = useNow()
  const schedule = useQuery(customerVisitsQuery(clientId, user?.id, orgId))
  const loading = schedule.isPending || canSeeFinancials && billing.isPending
  // With no signal the reads wait, paused, until it is back, so the review
  // says that instead of checking for good (states-3).
  const online = useOnline()
  const failed = schedule.isError || canSeeFinancials && billing.isError
  const blockers = customerBlockers({ clientId, jobs, schedules: schedule.data ?? [], billing: canSeeFinancials && billing.data ? clientBillingBundle(clientId, billing.data) : null, now, companyName })
  return <section aria-label="Delivery and billing review" style={{ padding: 16, border: '1px solid var(--v3-border)', borderRadius: 10, background: 'var(--v3-surface)' }}>
    <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>Delivery and billing review</h2>
    {loading ? <p role="status">{online ? 'Checking linked records…' : 'This review fills in when the signal is back.'}</p> : failed ? <DataErrorState title="Review unavailable" message="Could not check every linked schedule and invoice. No clear status inferred." onRetry={() => { void schedule.refetch(); if (canSeeFinancials) void billing.refetch() }} /> : <>
      <p style={{ margin: '0 0 12px', fontSize: 14, color: 'var(--v3-text-secondary)', lineHeight: 1.5 }}>{blockers.length ? `${blockers.length} ${blockers.length === 1 ? 'item needs' : 'items need'} review.` : (canSeeFinancials ? 'No overdue invoices or recent schedule overruns found.' : 'No recent schedule overruns found.')}</p>
      {blockers.length > 0 && <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{blockers.map(b => <li key={b.id} style={{ borderTop: '1px solid var(--v3-border)' }}><Link to={b.to} style={{ display: 'block', padding: 'var(--space-4) 0', minHeight: 44, color: 'var(--v3-text)' }}><strong>{b.label}</strong><span style={{ display: 'block', marginTop: 4, fontSize: 14, lineHeight: 1.5 }}>{b.detail}</span></Link></li>)}</ul>}
      <details style={{ marginTop: 12, fontSize: 14, color: 'var(--v3-text-secondary)' }}>
        <summary style={{ minHeight: 44, padding: '12px 0', cursor: 'pointer' }}>What this review covers</summary>
        <p style={{ margin: '4px 0 0', lineHeight: 1.5 }}>Active jobs with visits ending in the past 14 days{canSeeFinancials ? ', and all issued invoices with unpaid balances past their due day.' : '. Invoice balances are restricted by your role.'} Unreported site issues require separate review. Relationship activity does not measure delivery health.</p>
      </details>
    </>}
  </section>
}
