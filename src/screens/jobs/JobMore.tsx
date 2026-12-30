// The job's More screen, /jobs/:id/more (Phase 9, Task 13, D57). It took
// the place of the more sheet on the phone: the less frequent actions as
// rows (edit, the client, a follow up, a visit, a partner, mark lost) with
// Delete job apart at the bottom, which asks with a second tap. A job with
// payments, sent invoices or approved change orders says why it stays
// instead (lib/jobDelete.ts). Each row
// is a route of its own; Back returns to the job.

import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft } from 'lucide-react'
import { Button, IconButton, Row, SkeletonRows } from '../../components/fh'
import RecordGone from '../ContactDetail/RecordGone.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { markLost } from '../../lib/pipeline.ts'
import { followUpMeta } from '../../lib/followUp.ts'
import { newRecordRoute, recordRoute } from '../../lib/records.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { hapticError } from '../../lib/haptics.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { useJobScreen } from './jobScreen.tsx'
import '../new/new.css'
import { plainError } from '../../lib/serviceErrors.ts'
import { canAllocateCrew } from '../../lib/scheduleAllocation.ts'
import { goesWithJob, insteadOfDelete, keepsJob, readJobRecords } from '../../lib/jobDelete.ts'
import { canEditJobMoney, isOwnJob } from '../ContactDetail/lib/jobAccess.ts'
import { cameFromJob, jobStepsBack, requestJobEdit } from '../ContactDetail/lib/jobReturn.ts'

export default function JobMore() {
  const { id = '' } = useParams()
  const { user, data, home, goBack } = useJobScreen(id)
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  // Opened from the job page, which is then one step back: Edit job details
  // and Set follow up return to that job instead of stacking a second copy
  // of it, so the job's Back still leaves the job in one step (native-feel-11).
  const fromJob = cameFromJob(location.state) && ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0
  const membership = useMembership()
  const deleteTap = useSecondTap()
  const lostTap = useSecondTap()
  // From the confirming tap until the delete answers, Delete job shows it
  // is working and takes no more taps (states-18). The ref is read at once,
  // since a tap can land before the redraw.
  const [removing, setRemoving] = useState(false)
  const removingRef = useRef(false)
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }) }, [data.loading])

  const contact = data.contact
  const stage = String(contact?.stage || '').toLowerCase()
  // Price, billing and invites belong to the job's own company. A partner's
  // role in another company does not reach a job they were invited to.
  const jobOwnership = { contactUserId: contact?.user_id, contactOrgId: contact?.org_id, userId: user?.id, orgId: membership.orgId }
  const ownJob = !membership.loading && !!contact && isOwnJob(jobOwnership)
  const canMoveMoney = ownJob && canEditJobMoney({ ...jobOwnership, canCreateFinancialDocs: membership.canCreateFinancialDocs })
  // Deleting a job is owner only, inside the viewer's own company.
  const canDelete = !!contact && !membership.loading && membership.canBillOrDelete
    && (!contact.org_id || contact.org_id === membership.orgId)
  // Read on every open: a payment may have come in since. When it cannot be
  // read the button stays, and the confirming tap checks again before
  // anything is deleted.
  const { data: records, isPending: checking } = useQuery({
    queryKey: ['jobDetail', id, 'deleteCheck'],
    enabled: canDelete,
    staleTime: 0,
    queryFn: () => readJobRecords(id)
  })
  const kept = records ? keepsJob(records) : ''
  const isOwnerView = !!user?.id && contact?.user_id === user.id
  // Only rows this role may use (nav-copy-8): the client page and a new
  // visit follow the same rules as the screens they open.
  const canOpenClient = !membership.loading && membership.canViewRoute('/clients/:id')
  const canPlanVisits = !membership.loading && canAllocateCrew(membership.role)
  // A contact row still at a sales stage can be marked lost; a won job cannot.
  const canMarkLost = canMoveMoney && (stage === 'lead' || stage === 'quote')
  const followUp = followUpMeta(contact?.follow_up_on ?? null)

  async function remove() {
    if (!contact || !canDelete || removingRef.current) return
    removingRef.current = true
    setRemoving(true)
    const done = () => { removingRef.current = false; setRemoving(false) }
    // Checked again: a payment or invoice may have been added since the page opened.
    try {
      const fresh = await readJobRecords(contact.id)
      queryClient.setQueryData(['jobDetail', id, 'deleteCheck'], fresh)
      const has = keepsJob(fresh)
      if (has) {
        done()
        hapticError()
        toastError(`${title} has ${has}`, `It can't be deleted. ${insteadOfDelete(stage, !!contact.completed_at)}`)
        return
      }
    } catch (e) {
      done()
      toastError("Couldn't delete this job", plainError(e, 'Check your connection and try again.'))
      return
    }
    // By id only: the owner deletes any job in the company and RLS scopes
    // the tenant. The select turns a zero row delete into a visible failure.
    const { data: removed, error } = await supabase.from('fh_contacts').delete().eq('id', contact.id).select('id')
    if (error) { done(); toastError("Couldn't delete this job", plainError(error, 'Check your connection and try again.')); return }
    if (!removed || removed.length === 0) {
      done()
      toastError("This job wasn't deleted", 'It may already be gone, or your account cannot delete it.')
      return
    }
    toastSuccess('Job deleted', 'Its visits, notes and time records stay, with no job.')
    // The lists it was on read again, so the screen Back returns to does not
    // show it from memory.
    void queryClient.invalidateQueries({ queryKey: ['jobs'] })
    void queryClient.invalidateQueries({ queryKey: ['homeDashboard'] })
    // Back past the job that is gone, to where the person opened it, so the
    // phone's own Back never lands on it (states-18). The Jobs list in this
    // screen's place when nothing is behind it.
    const at = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (fromJob && at >= 2) navigate(-2)
    else if (!fromJob && at >= 1) navigate(-1)
    else navigate('/jobs', { replace: true })
  }

  async function lost() {
    if (!contact || !canMarkLost) return
    hapticError()
    const res: any = await markLost(contact)
    if (res?.error) { toastError("Couldn't mark lost", plainError(res.error, 'Try again.')); return }
    await data.fetchAll()
    goBack()
  }

  const title = contact ? (contact.job_title || contact.name || 'This job') : 'This job'

  // A job that is gone says so as the job page does (nav-copy-m1), with a
  // way to the Jobs list; Try again only when the read failed.
  if (!data.loading && !contact) {
    return <RecordGone noun="job" listName="Jobs" listPath="/jobs" onBack={goBack} failed={!!data.isError} onRetry={() => { void data.fetchAll() }} />
  }

  const goes = records ? goesWithJob(records, {
    subs: data.subs.length, expenses: data.expenses.length, inspections: data.inspections.length, tasks: data.todos.length
  }) : ''

  return (
    <div className="fhnew">
      <header className="fhnew-head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
        <h1 className="fhnew-title" ref={titleRef} tabIndex={-1}>{title}</h1>
      </header>
      {data.loading || !contact ? (
        <div className="fhnew-body"><SkeletonRows rows={4} label="Loading the job" /></div>
      ) : (
        <>
          <ul className="fhja-rows" aria-label="More actions">
            {/* Editing a job shows its price, and the partner invite promises job pricing. */}
            {canMoveMoney && (
              <Row
                as="li"
                title="Edit job details"
                to={`${home}?edit=1`}
                onClick={fromJob ? (e) => { e.preventDefault(); requestJobEdit(contact.id); navigate(-1) } : undefined}
              />
            )}
            {stage !== 'lost' && stage !== 'closed' && (
              <Row as="li" title="Set follow up" subline={followUp?.label} to={`${home}/follow-up`} state={fromJob ? jobStepsBack(2) : undefined} />
            )}
            {canOpenClient && isOwnerView && contact.client_id && (
              <Row as="li" title="Open the customer" subline={data.clientSummary?.name || undefined} to={recordRoute('client', contact.client_id)} />
            )}
            {canPlanVisits && <Row as="li" title="Schedule a visit" to={`/schedule/new?job=${encodeURIComponent(contact.id)}`} />}
            {ownJob && membership.canManageSubs && <Row as="li" title="Invite a partner" to={`${home}/partner`} />}
            {canMoveMoney && stage !== 'lost' && stage !== 'closed' && (
              <Row as="li" title="Invoice this" subline="A new invoice with the balance" to={newRecordRoute('invoice', { job: contact.id })} replace />
            )}
          </ul>
          {(canMarkLost || canDelete) && (
            <div className="fhja-danger">
              {canMarkLost && (
                <Button variant="destructive" block onClick={() => lostTap.tap(() => { void lost() })}>
                  {lostTap.armed ? 'Tap again to mark lost' : 'Mark lost'}
                </Button>
              )}
              {canDelete && kept && (
                <p className="fhja-danger__why">
                  This job can&rsquo;t be deleted. It has {kept}. {insteadOfDelete(stage, !!contact.completed_at)}
                </p>
              )}
              {canDelete && !kept && !checking && (
                <>
                  <Button variant="destructive" block loading={removing} onClick={() => { if (!removingRef.current) deleteTap.tap(() => { void remove() }) }}>
                    {removing ? 'Deleting…' : deleteTap.armed ? 'Tap again to delete' : 'Delete job'}
                  </Button>
                  {/* Shown before the first tap, so the warning is read before the decision. */}
                  <p className="fhja-danger__why">
                    {records
                      ? <>{goes ? `Deleting this job also deletes its ${goes}.` : 'This deletes the job.'} Its visits, notes and time records stay, with no job. This cannot be undone.</>
                      : 'Deleting a job also deletes its photos, files, expenses, subs and tasks. This cannot be undone.'}
                  </p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
