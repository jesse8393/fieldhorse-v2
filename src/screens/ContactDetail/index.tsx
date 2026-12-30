import { Suspense, useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { XCircle, ArrowRight, Camera } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { reopen, reopenQuestion } from '../../lib/pipeline.ts'
import { newRecordRoute, recordRoute } from '../../lib/records.ts'
import { contractTotals, jobInvoicesKey, readJobInvoices } from '../../lib/invoices.ts'
import { invoicedAmount } from '../../lib/moneyView.ts'
import { useDepositButton, useJobDeposit } from '../invoices/jobDeposit.ts'
import { stageColor, margin, isMovedStage } from '../../lib/stages.ts'
import { MovedRecordRedirect } from '../../components/MovedRecordRedirect.tsx'
import { toastSuccess, toastError } from '../../lib/toast.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import RecordLoading from '../../components/RecordLoading.tsx'
import TimeClockCard from '../../components/TimeClockCard.tsx'
import { Eyebrow } from '../../components/v3'
import { useJobData } from './hooks/useJobData.ts'
import { computeJobHealth } from './lib/jobHealth.ts'
import { tabsForStage, resolveTabForStage, canonicalJobTab, stageCta as stageCtaFor } from './lib/stageWorkspace.ts'
import { canEditJobMoney, isOwnJob, pickVisibleTab, tabsForRole } from './lib/jobAccess.ts'
import { FROM_JOB, takeJobEditRequest } from './lib/jobReturn.ts'
import RecordGone from './RecordGone.tsx'
import OverviewTab from './tabs/Overview.tsx'
// Lazy, non-default tabs + sections only render
// when the operator picks them. Saves ~290KB of code from the initial
// ContactDetail route chunk. Overview stays eager because it's the
// default tab (and would otherwise flash a suspense fallback on every
// detail-page open).
// lazyWithRetry: with no signal a missing part says so in its own place
// (PartBoundary around tabPanels) instead of taking the job page down.
const lazy = lazyWithRetry
const DetailsTab = lazy(() => import('./tabs/Details.tsx'))
const FinancialsTab = lazy(() => import('./tabs/Financials.tsx'))
const FilesTab = lazy(() => import('./tabs/Files.tsx'))
const DailyLogsSection = lazy(() => import('./sections/DailyLogs.tsx'))
const SelectionsSection = lazy(() => import('./sections/Selections.tsx'))
const MaterialsSection = lazy(() => import('./sections/Materials.tsx'))
const ChangeOrdersSection = lazy(() => import('./sections/ChangeOrdersSection.tsx'))
const SnowJobDetailBuild = lazy(() => import('../../components/desktop/SnowJobDetailBuild.tsx'))
import { useIsDesktop, useMediaQuery } from '../../lib/useMediaQuery.ts'
import { lazyWithRetry } from '../../lib/lazyWithRetry.ts'
import PartBoundary from '../../components/PartBoundary.tsx'
import { useHideDock } from '../../lib/dockVisibility.ts'
import { openCapture } from '../../lib/captureAttach.ts'
import { jobMoney } from './lib/spine.ts'
import { money } from './lib/format.ts'
import { moneyCents } from '../../lib/format.ts'
import type { MoneyLineItem } from './phone/JobMoneyLine.tsx'
import { assignedCrewIds, railNotes } from './lib/jobDesktop.ts'
import JobVisitSummary from '../../components/fh/JobVisitSummary.tsx'
import JobHeaderPhone, { JobSectionTabs } from './phone/JobHeaderPhone.tsx'
import JobActionCapsule from './phone/JobActionCapsule.tsx'
import { useJobPhotos } from './phone/SpineList.tsx'
import { plainError } from '../../lib/serviceErrors.ts'
import { takeJobPhotos } from '../../lib/jobPhotoKeep.ts'
import { canAllocateCrew } from '../../lib/scheduleAllocation.ts'

// Tab fallback for Suspense, replaces fallback={null}, which made tab
// taps look broken (active state animates, then blank space for the
// 100-500ms the lazy chunk takes to load). Now shows three muted bars
// so the user gets immediate "loading something" feedback the moment
// they tap.
function TabFallback() {
  return (
    <div style={{ padding: '24px 24px 0', display: 'flex', flexDirection: 'column', gap: 12 }} aria-busy="true" aria-label="Loading">
      <span style={{ width: '60%', maxWidth: 240, height: 12, borderRadius: 10, background: 'var(--v3-glass-tint-2)' }} />
      <span style={{ width: '100%', height: 60, borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', opacity: 0.55 }} />
      <span style={{ width: '100%', height: 60, borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', opacity: 0.32 }} />
    </div>
  )
}

// The job carries no Quote tab: a quote is a record of its own (Phase 9, D53).
const TOP_TABS = [
  { id: 'overview', label: 'Activity' },
  { id: 'details', label: 'Milestones' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'inspections', label: 'Inspections' },
  { id: 'selections', label: 'Selections' },
  { id: 'materials', label: 'Materials' },
  { id: 'logs', label: 'Daily logs' },
  { id: 'financials', label: 'Contract balance' },
  { id: 'draws', label: 'Invoices' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'subs', label: 'Subcontractors' },
  { id: 'change_orders', label: 'Change orders' },
  { id: 'insurance', label: 'Insurance' },
  { id: 'files', label: 'Photos' },
  { id: 'documents', label: 'Files' },
  { id: 'messages', label: 'Notes' },
  { id: 'partner', label: 'Partner access' }
]
const VALID_TABS = new Set(TOP_TABS.map((t) => t.id))

type JobActionIntentMeta = {
  eyebrow: string
  title: string
  detail: string
  primaryLabel: string
  tab: 'overview' | 'financials' | 'draws' | 'change_orders'
}

const JOB_ACTION_INTENTS = {
  follow_up: {
    eyebrow: 'Next action',
    title: 'Follow up due',
    detail: 'Confirm scope, timing, and the next step before this deal cools off.',
    primaryLabel: 'Open overview',
    tab: 'overview',
  },
  quote_followup: {
    eyebrow: 'Quote signal',
    title: 'Quote follow up',
    detail: 'This quote has gone quiet after engagement. Review the quote before calling or messaging.',
    primaryLabel: 'Open overview',
    tab: 'overview',
  },
  reschedule: {
    eyebrow: 'Schedule risk',
    title: 'Reschedule this job',
    detail: 'The schedule signal says this job needs a new date. Add the next site visit before it slips further.',
    primaryLabel: 'Schedule visit',
    tab: 'overview',
  },
  send_invoice: {
    eyebrow: 'Billing action',
    title: 'Send invoice',
    detail: 'This job is ready for billing. Start the invoice while the work is still fresh.',
    primaryLabel: 'Invoice this',
    tab: 'financials',
  },
  nudge_invoice: {
    eyebrow: 'Collection risk',
    title: 'Invoice past due',
    detail: 'There is an open invoice past its due date. Review the balance and send the customer a reminder.',
    // A link Today wrote before it opened the reminder itself: the
    // Invoices tab lists the bill, which opens its reminder.
    primaryLabel: 'Open invoices',
    tab: 'draws',
  },
  change_order_followup: {
    eyebrow: 'Scope control',
    title: 'Unsigned change order',
    detail: 'A sent change order is still waiting. Review it and follow up before work moves ahead.',
    primaryLabel: 'Review change orders',
    tab: 'change_orders',
  },
} as const satisfies Record<string, JobActionIntentMeta>

type JobActionIntent = keyof typeof JOB_ACTION_INTENTS

function readJobActionIntent(raw: string | null): JobActionIntent | null {
  if (!raw) return null
  return Object.prototype.hasOwnProperty.call(JOB_ACTION_INTENTS, raw)
    ? (raw as JobActionIntent)
    : null
}

function ActionIntentBanner({
  meta,
  onPrimary,
  onDismiss,
}: {
  meta: JobActionIntentMeta
  onPrimary: () => void
  onDismiss: () => void
}) {
  return (
    <div
      role="region"
      aria-label="Dashboard action cue"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
        marginBottom: 12,
        padding: '12px 12px 12px 12px',
        borderRadius: 10,
        border: '1px solid var(--v3-border-strong)',
        background: 'linear-gradient(180deg, var(--v3-glass-tint), transparent 54%), var(--v3-surface-2)',
        boxShadow: '0 16px 40px rgba(20, 20, 20,0.18)',
      }}
    >
      <div style={{ minWidth: 0, flex: '1 1 260px', display: 'grid', gap: 4 }}>
        <Eyebrow tone="gold">{meta.eyebrow}</Eyebrow>
        <strong style={{ color: 'var(--v3-text)', fontSize: 14, lineHeight: 1.2 }}>{meta.title}</strong>
        <span style={{ color: 'var(--v3-text-muted)', fontSize: 12, lineHeight: 1.45 }}>{meta.detail}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '0 0 auto' }}>
        <button
          type="button"
          onClick={() => { hapticTap(); onPrimary() }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            minHeight: 36,
            padding: '8px 12px',
            borderRadius: 10,
            border: '1px solid rgba(201, 150, 58, 0.42)',
            background: 'rgba(201, 150, 58, 0.13)',
            color: 'var(--v3-primary-text)',
            fontFamily: 'var(--font-body)',
            fontSize: 12,
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          {meta.primaryLabel}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Dismiss action cue"
          onClick={() => { hapticTap(); onDismiss() }}
          style={{
            width: 36,
            height: 36,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 10,
            border: '1px solid var(--v3-border)',
            background: 'var(--v3-surface)',
            color: 'var(--v3-text-muted)',
            cursor: 'pointer',
          }}
        >
          <XCircle size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

/**
 * ContactDetail, v3 parent shell. Composes the data hook + chrome + tab
 * router. Tab content lives in ./tabs/. Section CRUD lives in ./sections/.
 * Every action that used to open a sheet is a screen of its own (Phase 9,
 * Task 13, D57): /jobs/:id/payment, /partner, /complete, /more and
 * /follow-up, /schedule/new?job= and /invoices/new?job=.
 *
 * Tab state is URL-synced (?tab=overview|details|financials|files) so
 * notifications + emails can deep-link into a specific tab.
 */
export default function ContactDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()

  const data = useJobData(id, user?.id)
  const {
    contact, subs, expenses, payments, inspections, notes,
    scheduleItems, scheduleCount, todos, clientSummary,
    insurance, changeOrders, stageTransitions,
    paid, contractTotal, balance, credit, loading, isError, fetchAll, patch
  } = data
  const isDesktop = useIsDesktop()
  const roomForVisit = useMediaQuery('(min-height: 780px) and (min-width: 360px)')
  // Reopen takes a second tap on the same gold button (D57).
  const reopenTap = useSecondTap()

  // Role gates from lib/permissions.ts. Field roles (foreman, crew) reach
  // this screen from /work and /crew, but money stays with owner, admin
  // and manager: contract value, billing, closeout, pipeline moves. The
  // database already hides payments, invoices, change orders and quote
  // items from field roles, so showing those surfaces would only render
  // empty totals and saves that fail. Fail closed while membership
  // resolves (same trade as Work.tsx): the job hydrates from the
  // persisted cache instantly, and defaulting to money visible would
  // flash it to a crew member on every cold open.
  const membership = useMembership()
  const canSeeMoney = !membership.loading && membership.canSeeFinancials
  // A job another company shared: its money shows, and none of it changes.
  const jobOwnership = { contactUserId: contact?.user_id, contactOrgId: contact?.org_id, userId: user?.id, orgId: membership.orgId }
  const ownJob = !membership.loading && !!contact && isOwnJob(jobOwnership)
  const canMoveMoney = ownJob && canEditJobMoney({ ...jobOwnership, canCreateFinancialDocs: membership.canCreateFinancialDocs })
  // Deleting a job is owner only, and only inside the viewer's own org:
  // a partner's role in their own company does not reach a job they were
  // invited to (RLS would refuse the delete anyway).
  const canDeleteJob = !membership.loading && membership.canBillOrDelete
    && (!contact?.org_id || contact.org_id === membership.orgId)
  // A role never sees a control that would bounce it home (nav-copy-8):
  // Message needs the compose screen, the customer link needs the client
  // page, a partner invite needs the roles that manage subs, and a new
  // visit the roles that plan crew, as on the Schedule screen.
  const canMessage = !membership.loading && membership.canViewRoute('/compose')
  const canOpenClient = !membership.loading && membership.canViewRoute('/clients/:id')
  const canInvitePartner = ownJob && membership.canManageSubs
  const canPlanVisits = !membership.loading && canAllocateCrew(membership.role)
  // The job's invoices, for what is left to invoice (OPS-19). Under the
  // job's own key, so whatever refreshes the job (a payment, a draw) reads
  // them again, and read on every open, since a new invoice is made on
  // its own screen. Unknown until they land, which keeps Invoice this.
  const { data: jobInvoices } = useQuery({
    queryKey: jobInvoicesKey(id),
    enabled: !!id && canSeeMoney,
    staleTime: 0,
    queryFn: () => readJobInvoices(id as string)
  })
  // The deposit the approved terms ask for while nothing is invoiced
  // (flows-sales-m3): the gold button then says Invoice the deposit, with
  // the amount under it.
  const deposit = useJobDeposit(contact, Number(contractTotal || 0) || null, jobInvoices ?? null)
  const depositButton = useDepositButton(deposit)
  const routeHome = location.pathname.startsWith('/leads')
    ? '/leads'
    : location.pathname.startsWith('/quotes')
      ? '/quotes'
      : '/jobs'
  const contactStage = String(contact?.stage || '').toLowerCase()
  const detailHome = routeHome !== '/jobs'
    ? routeHome
    : contactStage === 'lead'
      ? '/leads'
      : contactStage === 'quote'
        ? '/quotes'
        : '/jobs'
  const detailBackLabel = detailHome === '/quotes' ? 'Quotes' : detailHome === '/leads' ? 'Leads' : 'Jobs'
  // Back returns to the screen the person came from (Today, Schedule, a
  // customer, Search, the Jobs list with its tab, sort and scroll) through
  // history, so the phone's own Back agrees with it and never lands in the
  // job again. Only a job opened first (a shared link, a notification) goes
  // to its list, in its place. The control says Back unless it goes there.
  const openedFirst = ((window.history.state as { idx?: number } | null)?.idx ?? 0) === 0
  const backLabel = openedFirst ? detailBackLabel : null
  function goBack() {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate(detailHome, { replace: true })
  }

  // The todo "Next action" the old phone header carried lives on the
  // Overview's next action card, which uses the same resolver.
  const jobHealth = useMemo(
    () => computeJobHealth({ contact, payments, scheduleItems, changeOrders }),
    [contact, payments, scheduleItems, changeOrders]
  )

  // Tab state. Local state is the source of truth for the rendered
  // panel; the URL (?tab=) is a synced mirror for deep links and
  // refresh-persistence. Previously the URL was the only source :
  // audit found the Quote tab needed two clicks because the panel
  // waited on the searchParams round-trip. Local-first makes the
  // first click switch immediately; the URL catches up after.
  const tabParam = searchParams.get('tab')
  const stageTabs = tabsForStage(contact?.stage)
  // Field roles lose the money only tabs (Quote, Change orders) and get
  // Financials as an expenses only view.
  const visibleTabs = tabsForRole(TOP_TABS.filter((t) => stageTabs.includes(t.id as any)), canSeeMoney)
    .filter((t) => t.id !== 'partner' || canInvitePartner)
  // Overview is home for every stage, and the param the URL omits.
  const defaultTab = 'overview'
  const urlTab = (tabParam && VALID_TABS.has(canonicalJobTab(tabParam) ?? ''))
    ? resolveTabForStage(contact?.stage, tabParam)
    : defaultTab
  const [localTab, setLocalTab] = useState<string | null>(null)
  // A deep link or stale local choice can name a tab this role or stage
  // does not expose; render Overview then.
  const tab = pickVisibleTab(localTab ?? urlTab, visibleTabs)
  function setTab(next: any) {
    if (next === tab) return
    setLocalTab(next)
    const sp = new URLSearchParams(searchParams)
    if (next === defaultTab) sp.delete('tab')
    else sp.set('tab', next)
    setSearchParams(sp, { replace: true })
  }
  // External URL change (back button, deep link) resets the local
  // override so the URL wins again.
  useEffect(() => { setLocalTab(null) }, [tabParam])

  // The job's screens (D57). Each action is a route; Back returns here.
  const home = recordRoute('job', id || '')
  const openPayment = () => navigate(`${home}/payment`)
  const openInvite = canInvitePartner ? () => navigate(`${home}/partner`) : undefined
  const openComplete = () => navigate(`${home}/complete`)
  const openEvent = canPlanVisits ? () => navigate(`/schedule/new?job=${encodeURIComponent(id || '')}`) : undefined
  // Invoice this: a new invoice with the client and the balance filled (D61).
  const openInvoice = () => navigate(newRecordRoute('invoice', { job: id || '' }))
  // Delete asks with a second tap on the same button (D57).
  const deleteTap = useSecondTap()
  const [deleting, setDeleting] = useState(false)
  // Edit mode is a flag the Overview tab + section editors read. The
  // header's Edit toggles it and jumps to overview if on another tab; the
  // More screen's "Edit job details" arrives with ?edit=1. The flag stays
  // in the address while editing, so a reload comes back to the open form
  // (its edits are kept as a draft, D23).
  const [isEditing, setIsEditingState] = useState(() => searchParams.get('edit') === '1')
  useEffect(() => {
    if (searchParams.get('edit') === '1') setIsEditingState(true)
  }, [searchParams])
  function setIsEditing(next: boolean, from: URLSearchParams = searchParams) {
    setIsEditingState(next)
    const sp = new URLSearchParams(from)
    if (next) sp.set('edit', '1')
    else sp.delete('edit')
    if (sp.toString() !== searchParams.toString()) setSearchParams(sp, { replace: true })
  }
  // Edit job details on the More screen steps back to this job, instead of
  // stacking a second copy of it, and asks for the editor here, on the
  // Overview where it lives (native-feel-11).
  useEffect(() => {
    if (!takeJobEditRequest(id)) return
    setLocalTab('overview')
    const sp = new URLSearchParams(searchParams)
    sp.delete('tab')
    setIsEditing(true, sp)
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Phone (spec 8.1 and 9.4): the page brings its own onyx action
  // capsule, so the dock steps aside while it is mounted. The header's
  // cover and count and the Spine share one photo query, and so does the
  // desktop banner.
  useHideDock(!isDesktop)
  const jobPhotos = useJobPhotos(id)
  const [failedCover, setFailedCover] = useState<string | null>(null)
  const tabsRef = useRef<HTMLDivElement | null>(null)
  // Add task on the overview asks the Tasks section to take focus in its
  // new task field once it opens (a11y-4).
  const [focusTaskComposer, setFocusTaskComposer] = useState(false)
  const taskComposerFocused = useCallback(() => setFocusTaskComposer(false), [])
  // Photos the capsule's camera took, waiting for the Files tab to upload.
  const [pendingPhotos, setPendingPhotos] = useState<File[] | null>(null)
  const requestedIntent = readJobActionIntent(searchParams.get('action'))
  // Dashboard cues are billing or sales work, except a reschedule, which
  // goes to whoever plans visits.
  const actionIntent = requestedIntent && (canMoveMoney || (requestedIntent === 'reschedule' && canPlanVisits))
    ? requestedIntent
    : null
  const actionIntentMeta = actionIntent ? JOB_ACTION_INTENTS[actionIntent] : null

  function clearActionIntent(nextTab?: string) {
    const sp = new URLSearchParams(searchParams)
    if (nextTab) {
      if (nextTab === 'overview') sp.delete('tab')
      else sp.set('tab', nextTab)
    }
    sp.delete('action')
    setSearchParams(sp, { replace: true })
  }

  function handleActionIntentPrimary() {
    if (!actionIntent || !actionIntentMeta) return
    const resolvedTab = pickVisibleTab(resolveTabForStage(contact?.stage, actionIntentMeta.tab), visibleTabs)
    setLocalTab(resolvedTab)
    clearActionIntent(resolvedTab)

    if (actionIntent === 'reschedule') {
      openEvent?.()
      return
    }
    if (actionIntent === 'send_invoice') {
      openInvoice()
    }
  }

  // The desktop banner's Delete: the first tap arms it, the second deletes.
  function requestDelete() {
    if (deleting || !canDeleteJob) return
    deleteTap.tap(() => { void handleDelete() })
  }

  async function handleDelete() {
    if (deleting || !canDeleteJob) return
    setDeleting(true)
    try {
      const deletedName = contact?.name || 'this job'
      // By id only: the owner deletes any job in the org, whoever created
      // it, and RLS scopes the tenant. .select() turns a zero row delete
      // (already gone, or not allowed) into a visible failure instead of
      // a false "Deleted".
      const { data: removed, error } = await supabase
        .from('fh_contacts')
        .delete()
        .eq('id', id as string)
        .select('id')
      if (error) throw error
      if (!removed || removed.length === 0) {
        setDeleting(false)
        toastError("This job wasn't deleted", "It may already be gone, or your account can't delete it.")
        return
      }
      toastSuccess('Deleted', `${deletedName} and cascading rows removed`)
      navigate(detailHome, { replace: true })
    } catch (e: any) {
      console.error('Delete contact failed:', e)
      setDeleting(false)
      toastError("Couldn't delete this job", 'Check your connection and try again.')
    }
  }

  function handleEditClick() {
    // Edit form lives on Overview today; jump there first if on another tab
    // (preserves the audit-batch-X fix that "EDIT does nothing on Files").
    // One address change carries both.
    const sp = new URLSearchParams(searchParams)
    if (tab !== 'overview') {
      setLocalTab('overview')
      sp.delete('tab')
    }
    setIsEditing(!isEditing, sp)
  }

  // Loading: the job's name and Back at once, then its shape; with no
  // signal and nothing saved it says so (components/RecordLoading.tsx).
  if (loading) {
    return (
      <RecordLoading
        noun="job"
        shape="job"
        id={id}
        backLabel={routeHome === '/quotes' ? 'Quotes' : routeHome === '/leads' ? 'Leads' : 'Jobs'}
        onBack={() => navigate(routeHome)}
        onRetry={() => { void fetchAll() }}
      />
    )
  }

  // The migration moved this row into fh_leads or fh_quotes (SPEC D56):
  // an old link lands on the new record. A row that is gone gets the same
  // lookup, in case the marked rows were cleaned up. The not found view
  // below is the fallback when nothing points back at the id.
  const lookForMoved = id && !isError && (!contact || isMovedStage(contact.stage))

  // Not found, or could not load. A failed fetch (offline, 5xx, expired
  // session) is not proof the job is gone, so it gets a retry instead of
  // "not found".
  if (!contact || lookForMoved) {
    // The same plain words as the app's other missing records (nav-copy-m1),
    // with Back and one way to the list the record belongs to.
    const listName = routeHome === '/quotes' ? 'Quotes' : routeHome === '/leads' ? 'Leads' : 'Jobs'
    const recordNoun = routeHome === '/quotes' ? 'quote' : routeHome === '/leads' ? 'lead' : 'job'
    const notFound = (
      <RecordGone
        noun={recordNoun}
        listName={listName}
        listPath={routeHome}
        onBack={goBack}
        failed={!!isError}
        onRetry={() => { void fetchAll() }}
      />
    )
    if (lookForMoved) return <MovedRecordRedirect id={id} fallback={notFound} />
    return notFound
  }

  // Phase 8, desktop dispatch. At >=900px every tab renders through
  // DesktopJobDetail so the back button + eyebrow + tab nav stay visually
  // consistent. Phone (<900px) draws the redesigned top (photo header,
  // onyx band, stage rail, money strip, quick actions), the section tabs
  // with the Spine first (decision D5) and the floating action capsule.
  const useDesktopShell = isDesktop

  // Reopen asks first: the first tap arms the button and says where the
  // job goes (reopenQuestion), the second moves it.
  function onReopen() {
    if (!contact) return
    reopenTap.tap(() => { void reopenNow() })
  }
  async function reopenNow() {
    if (!contact) return
    const res: any = await reopen(contact)
    if (res?.error) {
      toastError("Couldn't reopen", plainError(res.error, 'Try again.'))
      return
    }
    await fetchAll()
  }

  // The one gold action (SPEC D61): Invoice this while money is owed and
  // part of the contract is still to invoice, Mark complete once the
  // balance is collected or everything is invoiced (OPS-19), Reopen on a
  // closed or lost job. Every one is a billing or pipeline move, so field
  // roles get none.
  const unbilled = jobInvoices
    ? contractTotals({ contact, payments, changeOrders, invoices: jobInvoices }).unbilled
    : null
  const cta = canMoveMoney ? stageCtaFor(contact.stage, balance, unbilled) : null
  // Invoice this opens New invoice on the deposit when one is owed first.
  const depositFirst = cta?.action === 'invoice' && depositButton ? depositButton : null
  const stageCta: { label: string; onClick: () => void; hint?: string } | null = cta
    ? {
        label: cta.action === 'reopen' && reopenTap.armed ? 'Tap again to reopen' : depositFirst ? depositFirst.label : cta.label,
        hint: cta.action === 'reopen' && reopenTap.armed ? reopenQuestion(contact).body : depositFirst ? depositFirst.hint : undefined,
        onClick: cta.action === 'invoice' ? openInvoice : cta.action === 'complete' ? openComplete : onReopen
      }
    : null

  // Phone money strip: contract, paid, balance and the margin chip, for
  // money roles only and once there is money on the job. Margin needs a
  // recorded cost; without one there is no chip rather than a false 100%.
  const phoneMoney = canSeeMoney && (Number(contractTotal || 0) > 0 || Number(paid || 0) > 0)
    ? jobMoney({
        contractTotal: Number(contractTotal || 0),
        paid: Number(paid || 0),
        balance: Number(balance || 0),
        marginPct: Number(contact.cost || 0) > 0 && Number(contact.amount || 0) > 0 ? margin(contact, changeOrders) : null
      })
    : null

  // Open a section from the header (the photo count, Photos) or the
  // capsule's camera, then bring the tabs into view under the thumb.
  function openSection(next: string) {
    setTab(next)
    requestAnimationFrame(() => {
      const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      tabsRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
    })
  }

  // The time clock (flows-ops-22): near the top of the job, on the phone
  // under the contact actions and on the desktop under the heading, for
  // anyone who clocks time on a job in progress.
  const clock = contact.stage === 'job' || contact.stage === 'invoice'
    ? <TimeClockCard contact={contact} userId={user?.id} onLogged={fetchAll} />
    : null

  // The money line under the job's title, on the phone and the desktop
  // alike (flows-ops-10): the figures the Contract balance section works
  // from, plus what has been invoiced once the job's invoices are read.
  // Each opens the section that explains it.
  // Sent and paid invoices, as every money screen counts Invoiced (flows-ops-8).
  const invoicedTotal = jobInvoices ? invoicedAmount(jobInvoices) : null
  const moneyLine: MoneyLineItem[] | null = phoneMoney
    ? ([
        { label: 'Contract', value: phoneMoney.contract, tab: 'financials' },
        { label: 'Invoiced', value: invoicedTotal == null ? null : moneyCents(invoicedTotal), tab: 'draws' },
        { label: 'Paid', value: phoneMoney.paid, tab: 'financials' },
        { label: 'Balance', value: phoneMoney.balance, tab: 'financials' }
      ]).map(({ tab: section, ...item }) => ({
        ...item,
        onOpen: visibleTabs.some((t) => t.id === section) ? () => openSection(section) : undefined
      }))
    : null

  // The more button opens the job's More screen, which carries what the
  // old menu did: edit, the client, a follow up, a visit, a partner, delete.
  const isOwnerView = !!user?.id && contact.user_id === user.id

  // Use one actual site photo. If the signed image fails, keep the visit
  // and let its activity entry return to the feed.
  const cover = jobPhotos.cover?.url === failedCover ? null : jobPhotos.cover
  const coverId = cover ? jobPhotos.rows.find(photo => photo.url === cover.url)?.id : undefined
  const visitCard = tab === 'overview' && (
    <div className="fh-work-visit">
      {cover && (
        <button className="fh-work-photo" type="button" onClick={() => openSection('files')} aria-label={`Open photos: ${cover.alt}`}>
          <img src={cover.url} fetchPriority="high" alt={cover.alt} onError={() => setFailedCover(cover.url)} decoding="async" />
          <span><Camera size={16} aria-hidden="true" />{jobPhotos.count} {jobPhotos.count === 1 ? 'photo' : 'photos'}</span>
        </button>
      )}
      <JobVisitSummary visits={scheduleItems} onOpen={() => openSection('schedule')} />
    </div>
  )
  // Keep the clock close when no stop is planned or details are being edited.
  const visitInHeader = !useDesktopShell && roomForVisit && !isEditing && (scheduleItems?.length > 0 || !!cover)

  // Tab router, rendered once and placed in either shell. The desktop
  // and mobile branches used to carry their own copies, and the desktop
  // copy drifted: Overview lost changeOrders (cockpit read "Paid in full"
  // while approved CO money was owed), stageTransitions (activity) and
  // onOpenMarkComplete (a dead Mark complete button), and Quote, Details
  // and Financials lost their insurance and change order data.
  const tabPanels = (
    <PartBoundary resetKey={tab}>
      {tab === 'overview' && (
        <OverviewTab
          contact={contact}
          notes={notes}
          payments={payments}
          scheduleItems={scheduleItems}
          todos={todos}
          changeOrders={changeOrders}
          stageTransitions={stageTransitions}
          paid={paid}
          balance={balance}
          userId={user?.id}
          fetchAll={fetchAll}
          patch={patch}
          isEditing={isEditing}
          canSeeMoney={canSeeMoney}
          canMoveMoney={canMoveMoney}
          ownJob={ownJob}
          onExitEdit={() => setIsEditing(false)}
          onOpenAddEvent={openEvent}
          onOpenLogPayment={openPayment}
          onOpenInvitePartner={openInvite}
          onOpenMarkComplete={openComplete}
          onOpenSendInvoice={openInvoice}
          spineFirst
          inspections={inspections}
          onAddToSpine={() => openCapture({ jobId: contact.id })}
          photos={jobPhotos}
          onOpenPhotos={() => openSection('files')}
          onOpenTasks={() => openSection('tasks')}
          onAddTask={() => { setFocusTaskComposer(true); openSection('tasks') }}
          visitCard={visitInHeader ? null : visitCard}
          coverId={coverId}
        />
      )}
      {['details', 'tasks', 'schedule', 'inspections', 'insurance', 'partner'].includes(tab) && (
        <Suspense fallback={<TabFallback />}>
          <DetailsTab
            section={tab}
            contact={contact}
            inspections={inspections}
            scheduleItems={scheduleItems}
            todos={todos}
            userId={user?.id}
            fetchAll={fetchAll}
            patch={patch}
            onOpenAddEvent={openEvent}
            onOpenInvitePartner={openInvite}
            insurance={insurance}
            canSeeMoney={canSeeMoney}
            focusTaskComposer={focusTaskComposer}
            onTaskComposerFocused={taskComposerFocused}
          />
        </Suspense>
      )}
      {['financials', 'expenses', 'subs', 'draws'].includes(tab) && (
        <Suspense fallback={<TabFallback />}>
          <FinancialsTab
            section={tab}
            contact={contact}
            subs={subs}
            expenses={expenses}
            payments={payments}
            paid={paid}
            balance={balance}
            userId={user?.id}
            fetchAll={fetchAll}
            patch={patch}
            onOpenLogPayment={openPayment}
            insurance={insurance}
            changeOrders={changeOrders}
            canSeeMoney={canSeeMoney}
            ownJob={ownJob}
          />
        </Suspense>
      )}
      {['files', 'documents', 'messages'].includes(tab) && (
        <Suspense fallback={<TabFallback />}>
          <FilesTab
            section={tab}
            contact={contact}
            notes={notes}
            userId={user?.id}
            fetchAll={fetchAll}
            incomingPhotos={pendingPhotos}
            onIncomingPhotosHandled={() => setPendingPhotos(null)}
          />
        </Suspense>
      )}
      {tab === 'logs' && (
        <Suspense fallback={<TabFallback />}>
          <DailyLogsSection jobId={contact?.id} userId={user?.id} />
        </Suspense>
      )}
      {tab === 'selections' && (
        <Suspense fallback={<TabFallback />}>
          <SelectionsSection jobId={contact?.id} userId={user?.id} clientId={contact?.client_id} />
        </Suspense>
      )}
      {tab === 'materials' && (
        <Suspense fallback={<TabFallback />}>
          <MaterialsSection jobId={contact?.id} userId={user?.id} />
        </Suspense>
      )}
      {tab === 'change_orders' && (
        <Suspense fallback={<TabFallback />}>
          <ChangeOrdersSection
            contact={contact}
            userId={user?.id}
            changeOrders={changeOrders}
            onChange={() => fetchAll?.()}
          />
        </Suspense>
      )}
    </PartBoundary>
  )

  return (
    <div className="v3-screen v3-screen--job-detail" style={{ position: 'relative' }}>
      {useDesktopShell ? (
        (() => {
          // Compute truthful rail signals, null when there's no
          // data to honestly answer the signal.
          const today = Date.now()
          const upcoming = (scheduleItems || []).filter((e: any) => {
            const t = new Date(e.start_at || 0).getTime()
            return Number.isFinite(t) && t >= today
          })
          const past = (scheduleItems || []).filter((e: any) => {
            const t = new Date(e.start_at || 0).getTime()
            return Number.isFinite(t) && t < today
          })
          const scheduleStatus: { label: string; tone: 'good' | 'warn' | 'bad' } | null =
            (scheduleItems || []).length === 0
              ? null
              : upcoming.length === 0 && past.length > 0
                ? { label: 'No upcoming visits', tone: 'warn' }
                : { label: `${upcoming.length} upcoming`, tone: 'good' }
          // Reports / billing, render "Not tracked" rather than fake numbers.
          const reportsMissing: number | null = null
          const billingStatus: { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' } | null =
            Number(credit || 0) > 0.5
              ? { label: `${money(credit)} credit due`, tone: 'warn' }
            : (payments || []).length === 0 && Number(contact.amount || 0) === 0
              ? null
              : Number(balance || 0) > 0
                ? { label: 'Outstanding', tone: 'warn' }
                : Number(paid || 0) > 0
                  ? { label: 'Paid', tone: 'good' }
                  : { label: 'Not started', tone: 'neutral' }

          // Change order totals for the rail card. Sum approved
          // separately from pending so the rail can flag in-flight
          // amendments without lumping them into approved revenue.
          // Negative amounts are credits, they net into the totals
          // the same way they do in the existing invoice template
          // (ChangeOrdersBlock + InvoiceBalanceBlock).
          const changeOrderTotals = (() => {
            const list = (changeOrders || []) as any[]
            if (list.length === 0) return null
            let pending = 0
            let approved = 0
            for (const co of list) {
              const amt = Number(co.amount || 0)
              if (co.status === 'approved') approved += amt
              else if (co.status === 'draft' || co.status === 'sent') pending += amt
            }
            return {
              count: list.length,
              pending,
              approved,
              total: pending + approved,
            }
          })()

          // Notes under the stage rail segments and the teammates the job
          // names, for the redesigned desktop page (spec 9.11).
          const deskNow = new Date()
          const deskRailNotes = railNotes({
            contact,
            scheduleItems,
            stageTransitions,
            contractTotal: Number(contractTotal || 0),
            paid: Number(paid || 0),
            balance: Number(balance || 0),
            canSeeMoney,
            now: deskNow
          })
          const deskCrewIds = assignedCrewIds({ scheduleItems, todos, now: deskNow })

          return (
            <Suspense fallback={null}><SnowJobDetailBuild
              // The shell reads Contract straight off contact.amount, so
              // field roles get a copy without it (the metric stays blank).
              contact={canSeeMoney ? contact : { ...contact, amount: null }}
              client={clientSummary}
              tabs={visibleTabs}
              activeTab={tab}
              onTabChange={setTab}
              onBack={goBack}
              backLabel={backLabel}
              onEdit={handleEditClick}
              onDelete={canDeleteJob ? requestDelete : undefined}
              deleteArmed={deleteTap.armed}
              onAddEvent={openEvent}
              primaryAction={stageCta}
              isEditing={isEditing}
              money={phoneMoney}
              railNotes={deskRailNotes}
              crewIds={deskCrewIds}
              onInvitePartner={openInvite}
              onOpenClient={canOpenClient && isOwnerView && contact.client_id ? () => navigate(`/clients/${contact.client_id}`) : undefined}
              scheduleStatus={scheduleStatus}
              reportsMissing={reportsMissing}
              billingStatus={canSeeMoney ? billingStatus : null}
              health={jobHealth}
              changeOrderTotals={canSeeMoney ? changeOrderTotals : null}
              paid={canSeeMoney ? paid : null}
              outstanding={canSeeMoney ? balance : null}
              showMoney={canSeeMoney}
              moneyLine={moneyLine}
              canMessage={canMessage}
              clock={clock}
            >
              {actionIntentMeta && (
                <ActionIntentBanner
                  meta={actionIntentMeta}
                  onPrimary={handleActionIntentPrimary}
                  onDismiss={() => clearActionIntent()}
                />
              )}
              {tabPanels}
            </SnowJobDetailBuild></Suspense>
          )
        })()
      ) : (
      <div className="fhj-page">
        <JobHeaderPhone
          contact={contact}
          photos={jobPhotos}
          money={phoneMoney}
          visitCard={visitInHeader ? visitCard : null}
          moneyLine={moneyLine}
          backLabel={backLabel}
          onBack={goBack}
          onMore={() => navigate(`${home}/more`, { state: FROM_JOB })}
          onOpenPhotos={() => openSection('files')}
          editHref={canMoveMoney ? `${home}?edit=1` : undefined}
          canMessage={canMessage}
          clock={clock}
        />

        {actionIntentMeta && (
          <div style={{ padding: '16px 20px 0' }}>
            <ActionIntentBanner
              meta={actionIntentMeta}
              onPrimary={handleActionIntentPrimary}
              onDismiss={() => clearActionIntent()}
            />
          </div>
        )}

        {/* Sections as text tabs, Overview reads Spine (decision D5) */}
        <JobSectionTabs
          ref={tabsRef}
          tabs={visibleTabs}
          value={tab}
          onChange={setTab}
          idBase="fh-job-tabs"
        />

        <div role="region" aria-label={`${visibleTabs.find(item => item.id === tab)?.label || 'Job section'} workspace`}>
          {tabPanels}
        </div>

        <JobActionCapsule
          action={stageCta}
          // Kept in the outbox when the Photos section is not on the phone (lib/jobPhotoKeep.ts).
          onPhotos={(files) => { void takeJobPhotos(files, { jobId: contact.id, userId: user?.id, section: () => import('./tabs/Files.tsx'), open: (taken) => { setPendingPhotos(taken); openSection('files') } }) }}
          onVoice={() => openCapture({ jobId: contact.id })}
        />
      </div>
      )}
    </div>
  )
}
