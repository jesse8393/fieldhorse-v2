import { moneyExact } from '../../lib/format.ts'
// What the job's action screens share (Phase 9, Task 13, D57): the job
// read through the same hook as the job page, the fallback while it loads
// or when it is gone, and Back that returns to the job when there is no
// history behind the screen.

import type { QueryClient } from '@tanstack/react-query'
import { Navigate, useNavigate } from 'react-router-dom'
import { SkeletonRows } from '../../components/fh'
import CreateShell from '../new/CreateShell.tsx'
import RecordGone from '../ContactDetail/RecordGone.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { isOwnJob } from '../ContactDetail/lib/jobAccess.ts'
import { useJobData } from '../ContactDetail/hooks/useJobData.ts'
import { recordRoute } from '../../lib/records.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { goBackOr } from '../../lib/useGoBack.ts'
import './job-actions.css'

export type JobData = ReturnType<typeof useJobData>

/** The job behind an action screen, and where its Back goes. */
export function useJobScreen(id: string | undefined) {
  const { user } = useAuth()
  const membership = useMembership()
  const data = useJobData(id, user?.id)
  const home = recordRoute('job', id || '')
  const navigate = useNavigate()
  function goBack() {
    hapticTap()
    goBackOr(navigate, home)
  }
  // A job another company shared with this person. Its money, closeout and
  // invites are not theirs, so the screens for those go back to the job.
  const shared = !membership.loading && !!data.contact && !isOwnJob({
    contactUserId: data.contact.user_id, contactOrgId: data.contact.org_id, userId: user?.id, orgId: membership.orgId
  })
  return { user, data, home, goBack, shared }
}

/** Where a partner lands who opens a money, closeout or invite screen of a shared job. */
export function SharedJobRedirect({ home }: { home: string }) {
  return <Navigate to={home} replace />
}

/**
 * The screen while the job loads, or when it is gone or could not be read.
 * Gone, it is the job page's own state (nav-copy-m1): Back, what happened
 * and one way to Jobs, with no form under it. Back goes the way the person
 * came, or else to Jobs, never to the job that is gone; after a failed
 * read, to the job, which may well be there.
 */
export function JobScreenFallback({ title, saveLabel, data, home }: { title: string; saveLabel: string; data: JobData; home: string }) {
  const navigate = useNavigate()
  if (!data.loading && !data.contact) {
    return (
      <RecordGone
        noun="job"
        listName="Jobs"
        listPath="/jobs"
        onBack={() => { hapticTap(); goBackOr(navigate, data.isError ? home : '/jobs') }}
        failed={!!data.isError}
        onRetry={() => { void data.fetchAll() }}
      />
    )
  }
  return (
    <CreateShell title={title} saveLabel={saveLabel} saveDisabled backTo={home} onSave={() => {}}>
      <SkeletonRows rows={4} label="Loading the job" />
    </CreateShell>
  )
}

// Exact to the cent (M-20): a $4,999.50 balance read "$5,000" and a
// $1,234.50 payment "Record $1,235".
export function money(n: unknown) {
  return moneyExact(n as number)
}

/**
 * Everything a payment changes on screen (DATA-07): the job's Money tab
 * bundle and draws, the job header, the invoice lists and Today. Saving a
 * payment used to refresh only the job header, so the Money tab kept the
 * old balance with no payment row until the app refocused.
 */
export function invalidateAfterPayment(queryClient: QueryClient, jobId: string | null | undefined) {
  if (jobId) {
    void queryClient.invalidateQueries({ queryKey: ['invoiceDetail', jobId] })
    // Also the job's invoices (jobInvoicesKey), which sit under its key.
    void queryClient.invalidateQueries({ queryKey: ['jobDetail', jobId] })
  }
  void queryClient.invalidateQueries({ queryKey: ['invoices'] })
  void queryClient.invalidateQueries({ queryKey: ['homeDashboard'] })
}
