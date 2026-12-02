import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { Plus, X as XIcon, ShieldCheck, Receipt, RotateCcw, ChevronDown, Camera, ArrowUpRight } from 'lucide-react'
import { supabase } from '../../../lib/supabase.ts'
import { toYmd } from '../../../lib/dates.ts'
import { markComplete, reopen } from '../../../lib/pipeline.ts'
import { useSecondTap } from '../../../lib/secondTap.ts'
import { toastSuccess, toastError } from '../../../lib/toast.ts'
import { hapticTap, hapticStageChange } from '../../../lib/haptics.ts'
import {
  NextActionCard,
  HealthDonut,
  ProgressMeter,
  Button,
  Eyebrow
} from '../../../components/v3'
import TimeClockCard from '../../../components/TimeClockCard.tsx'
import DraftRestored from '../../../components/DraftRestored.tsx'
import { useEditDraft } from '../../../lib/useEditDraft.ts'
import { computeJobHealth, showsJobHealth } from '../lib/jobHealth.ts'
import ActivityLog from '../sections/ActivityLog.tsx'
import { resolvePrimaryAction, resolveNextAction, type JobNextAction } from '../lib/jobNextAction.ts'
import ClientPicker from '../../../components/ClientPicker.tsx'
import { money } from '../lib/format.ts'
import { countNoun } from '../../../lib/format.ts'
import SpineList from '../phone/SpineList.tsx'
import TodosSection from '../sections/Todos.tsx'
import JobVisitSummary from '../../../components/fh/JobVisitSummary.tsx'
import { useMembership } from '../../../contexts/MembershipContext.tsx'
import { plainError } from '../../../lib/serviceErrors.ts'

/**
 * v3 OVERVIEW tab, the "money screen" of the Job Detail.
 *
 * Layout:
 *   NextActionCard      | HealthDonut         (tablet+: side-by-side)
 *                                              (mobile:    stacked)
 *   ProgressMeter (full width)
 *   Recent Activity feed (notes ∪ payments ∪ scheduleItems)
 *   TimeClockCard (only when stage in {job, invoice}, preserved from legacy)
 *
 * NextActionCard owns the primary action per ruleset ("Max 1 primary action
 * per screen"). Its CTA dispatches by `kind` resolved from jobNextAction.ts:
 *   - milestone → patch contact.milestones[i].done = true
 *   - todo      → fh_job_todos UPDATE done=true
 *   - schedule  → open that day on the Schedule screen (an event has no
 *                 done flag, and it is not the job, so nothing is completed)
 *   - stage     → call pipelineFn from pipeline.ts (markComplete/etc)
 *   - idle      → open the event screen
 *
 * Phone (spineFirst): the Spine comes first, and everything above sits
 * under a "More about this job" disclosure below it. The Spine carries
 * every event the activity feed would, so the feed is not repeated.
 *
 * Money is role gated by the parent: canSeeMoney (owner, admin, manager)
 * shows the contract cockpit, canMoveMoney adds billing actions, pipeline
 * moves and the amount field. Both default to false so a missing prop
 * fails closed. Field roles get the field next action (schedule,
 * milestone, task) and never a stage move.
 */
const IDLE_ACTION: JobNextAction = { kind: 'idle', title: 'No next action.', ctaLabel: '+ Schedule next step' }

export default function OverviewTab({
  contact,
  notes = [],
  payments = [],
  scheduleItems = [],
  todos = [],
  changeOrders = [],
  stageTransitions = [],
  paid,
  balance,
  userId,
  fetchAll,
  patch,
  isEditing,
  onExitEdit,
  onOpenAddEvent,
  onOpenLogPayment,
  onOpenInvitePartner,
  onOpenApproveQuote,
  onOpenMarkComplete,
  onOpenSendInvoice,
  onOpenQuote,
  canSeeMoney = false,
  canMoveMoney = false,
  spineFirst = false,
  inspections = [],
  onAddToSpine,
  onOpenTasks,
  onOpenSchedule,
  onOpenPhotos,
  photos
}: any) {
  const [actionLoading, setActionLoading] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [failedCover, setFailedCover] = useState<string | null>(null)
  const cover = photos?.cover
  const showCover = !!cover?.url && cover.url !== failedCover
  const coverId = showCover ? photos?.rows.find((photo: { url: string | null }) => photo.url === cover.url)?.id : undefined
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  // Reopen takes a second tap on the same button (D57).
  const reopenTap = useSecondTap()

  const health = useMemo(
    () => computeJobHealth({ contact, payments, scheduleItems, changeOrders }),
    [contact, payments, scheduleItems, changeOrders]
  )
  // No score until the job has milestones (owner call 10).
  const showHealth = showsJobHealth(health)

  const nextAction = useMemo(() => {
    if (canMoveMoney) return resolvePrimaryAction({ contact, scheduleItems, todos })
    const fieldAction = resolveNextAction({ contact, scheduleItems, todos })
    return fieldAction.kind === 'stage' ? IDLE_ACTION : fieldAction
  }, [canMoveMoney, contact, scheduleItems, todos])

  const milestones = useMemo(
    () => Array.isArray(contact?.milestones) ? contact.milestones : [],
    [contact?.milestones]
  )
  const milestonePct = milestones.length
    ? Math.round((milestones.filter((m: any) => m.done).length / milestones.length) * 100)
    : 0

  // Reopen asks first, as everywhere else: the first tap arms the button,
  // the second moves the stage.
  function handleNextActionComplete() {
    if (actionLoading) return
    if (nextAction.kind === 'stage' && nextAction.pipelineFn === 'reopen') {
      reopenTap.tap(() => { void runNextAction() })
      return
    }
    void runNextAction()
  }

  async function runNextAction() {
    if (actionLoading) return
    setActionLoading(true)
    try {
      switch (nextAction.kind) {
        case 'milestone': {
          const next = milestones.map((m: any, i: any) =>
            i === nextAction.sourceId ? { ...m, done: true } : m
          )
          await patch({ milestones: next })
          break
        }
        case 'todo': {
          // Speed pass: flip the todo in the detail cache immediately so
          // the NextActionCard advances the instant the thumb lifts; the
          // fetchAll/rollback below reconciles with server truth.
          const todoId = String(nextAction.sourceId || '')
          queryClient.setQueryData(['jobDetail', contact?.id], (prev: any) =>
            prev
              ? { ...prev, todos: (prev.todos || []).map((t: any) => t.id === todoId ? { ...t, done: true } : t) }
              : prev
          )
          // By id only: teammates complete each other's tasks, RLS scopes
          // the org. .select() so a zero row update is not a "complete".
          const { data: updated, error } = await supabase
            .from('fh_job_todos')
            .update({ done: true, completed_at: new Date().toISOString() })
            .eq('id', todoId)
            .select('id')
          if (error || !updated || updated.length === 0) {
            toastError("Couldn't mark task done", plainError(error, 'This task may have been removed. Refresh and try again.'))
            await fetchAll() // roll the optimistic flip back
          } else {
            toastSuccess('Task complete')
            await fetchAll()
          }
          break
        }
        case 'schedule': {
          // An upcoming event is not the job. This CTA used to call
          // markComplete, so tapping a kickoff set the whole job's
          // completed_at (billing, analytics) before work started. Open
          // the event's day on the schedule instead; job completion stays
          // with the explicit Mark complete flows.
          const day = toYmd(nextAction.date)
          navigate(day ? `/schedule?d=${day}` : '/schedule')
          break
        }
        case 'stage': {
          if (nextAction.pipelineFn === 'reviewQuoteChanges') {
            hapticStageChange()
            onOpenQuote?.()
            break
          }
          // Approval intercept (Phase 4C-2): the bare approveQuote()
          // pipeline call would advance stage + add a kickoff schedule
          // but write NO immutable snapshot, leaving no record of what
          // was approved. Route through the ApproveQuoteSheet instead
          // so every approval lands as an fh_quote_versions row via
          // fn_approve_quote_version. The sheet itself calls
          // approveQuote() afterward when the operator leaves the
          // "Move to Job" checkbox checked.
          if (nextAction.pipelineFn === 'approveQuote' && onOpenApproveQuote) {
            hapticStageChange()
            onOpenApproveQuote()
            break
          }
          // Billing intercept (pipeline v2): "Send invoice" opens the
          // the invoice screen from the parent rather than mutating stage :
          // invoicing isn't a stage anymore.
          if (nextAction.pipelineFn === 'sendInvoice') {
            hapticStageChange()
            onOpenSendInvoice?.()
            break
          }
          const fn = STAGE_FN_MAP[nextAction.pipelineFn || ""]
          if (fn) {
            // Heavier haptic on stage boundary, matches haptics.ts convention
            // that lead→quote→job transitions get hapticStageChange.
            // pipeline.ts fires its own commit haptic; this one announces the
            // boundary BEFORE the network call.
            hapticStageChange()
            const res: any = await fn(contact)
            if (res?.error) throw res.error
            await fetchAll()
          } else if (nextAction.pipelineFn === 'logPayment') {
            // Log payment opens the modal in the parent, stays in flight as
            // the operator inputs amount/date/method.
            onOpenLogPayment?.()
          }
          break
        }
        case 'idle':
        default:
          onOpenAddEvent?.()
      }
    } catch (e: any) {
      toastError("Couldn't complete action", plainError(e, 'Try again.'))
    } finally {
      setActionLoading(false)
    }
  }

  function handleNextActionSchedule() {
    onOpenAddEvent?.()
  }

  // Undo for "work complete": clears completed_at so the job reads as
  // in progress again (the Mark complete next action set it in one tap,
  // with no way back in the UI).
  async function handleReopenWork() {
    if (actionLoading) return
    setActionLoading(true)
    try {
      await patch({ completed_at: null })
    } finally {
      setActionLoading(false)
    }
  }

  // The schedule CTA opens the event's day rather than completing it.
  const nextActionCta = nextAction.kind === 'schedule'
    ? 'View on schedule'
    : reopenTap.armed && nextAction.kind === 'stage' && nextAction.pipelineFn === 'reopen'
      ? 'Tap again to reopen'
      : nextAction.ctaLabel

  // True contract = base amount + approved change orders, the same
  // number the header balance, Financials tab, and customer PDF use.
  // Without the CO term this cockpit read "Paid in full / $0 remaining"
  // on a job whose approved CO was still owed.
  const approvedCo = (changeOrders || []).reduce(
    (s: number, co: any) => s + (co?.status === 'approved' ? Number(co.amount || 0) : 0),
    0
  )
  const contractValue = Number(contact?.amount || 0) + approvedCo
  const paidNum = Number(paid || 0)
  const remaining = Math.max(0, contractValue - paidNum)
  const credit = Math.max(0, paidNum - contractValue)
  const billedPct = contractValue > 0 ? Math.min(1, paidNum / contractValue) : 0
  const isExecutionStage = contact?.stage === 'job' || contact?.stage === 'invoice' || contact?.stage === 'closed'
  const showCockpit = canSeeMoney && contractValue > 0 && isExecutionStage
  const isJobStage = contact?.stage === 'job' || contact?.stage === 'invoice'

  // The edit form, keyed by job so another job always starts from its
  // own values. Shown above everything while the header's Edit is on.
  const editCard = isEditing ? (
    <EditFieldsCard
      key={contact?.id}
      contact={contact}
      patch={patch}
      onExitEdit={onExitEdit}
      userId={userId}
      canEditAmount={canMoveMoney}
    />
  ) : null

  // Cockpit, next action, progress, time clock and the daily actions.
  const cards = (
    <>
      {/* COCKPIT HEADLINE, contract-value hero. Ported from the v3 design
          handoff (.cockpit-headline). Only renders once the job has a real
          contract value AND has moved past quote, before that, the
          NextActionCard is still the right primary focus. */}
      {showCockpit && (
        <div className="cockpit-headline">
          <div className="cockpit-headline__top">
            <div>
              <div className="cockpit-headline__lbl">Contract value</div>
              <div className="cockpit-headline__amt">{money(contractValue)}</div>
              <div className="cockpit-headline__sub">
                {contact?.invoice_no ? `Invoice #${contact.invoice_no} · ` : ''}
                {credit > 0.5
                  ? `${money(credit)} credit due`
                  : billedPct >= 1
                    ? 'Paid in full'
                    : `${Math.round(billedPct * 100)}% collected`}
              </div>
            </div>
            {showHealth && (
              <div className="cockpit-headline__r">
                <div className="cockpit-headline__lbl">Health</div>
                <div className="cockpit-headline__margin" style={{
                  color: health.score >= 75 ? 'var(--v3-success-text)'
                    : health.score >= 50 ? 'var(--v3-primary-text)'
                    : 'var(--v3-danger-text)'
                }}>{health.score}%</div>
                <div className="cockpit-headline__sub">{health.label}</div>
              </div>
            )}
          </div>
          <div className="cockpit-headline__bar">
            <div className="cockpit-headline__bar-fill" style={{ width: `${billedPct * 100}%` }} />
          </div>
          <div className="cockpit-headline__bar-meta">
            <span><b>{money(paidNum)}</b> collected</span>
            <span>{credit > 0.5 ? `${money(credit)} credit due` : `${money(remaining)} remaining`}</span>
          </div>
        </div>
      )}

      {/* PRIMARY ROW, NextAction (+ HealthDonut on execution stages).
          A lead/quote has no scheduled work, so "Health 20% · Behind"
          is structurally meaningless before the job is active :
          audit §D3 ("a deal with no scheduled work cannot be behind").
          Health + Progress only render from stage='job' onward. */}
      {isExecutionStage ? (
        <div className="v3-overview-grid">
          <NextActionCard
            title={nextAction.kind === 'idle' ? null : nextAction.title}
            date={nextAction.date}
            dueIso={nextAction.kind === 'todo' ? nextAction.dueAt : null}
            cta={nextActionCta}
            onComplete={handleNextActionComplete}
            onSchedule={handleNextActionSchedule}
            loading={actionLoading}
          />
          {showHealth && <HealthDonut value={health.score} label={health.label} />}
        </div>
      ) : (
        <NextActionCard
          title={nextAction.kind === 'idle' ? null : nextAction.title}
          date={nextAction.date}
          dueIso={nextAction.kind === 'todo' ? nextAction.dueAt : null}
          cta={nextActionCta}
          onComplete={handleNextActionComplete}
          onSchedule={handleNextActionSchedule}
          loading={actionLoading}
        />
      )}

      {/* PROGRESS, milestone completion (execution stages only) */}
      {isExecutionStage && (
        <ProgressMeter
          label="Job progress"
          value={milestonePct}
          caption={milestones.length
            ? `${milestones.filter((m: any) => m.done).length} of ${milestones.length} ${countNoun(milestones.length, 'milestone')} complete`
            : 'No milestones added yet'
          }
        />
      )}

      {/* DAILY ACTIONS, the highest-frequency job actions live here, directly
          under the status/next-action so they're reachable without scrolling
          past the activity feed. Money actions come first, then time clock,
          then the lower-frequency schedule/partner actions. */}
      {(contact?.stage === 'job' || contact?.stage === 'invoice') && (
        <TimeClockCard
          contact={contact}
          userId={userId}
          onLogged={fetchAll}
        />
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {/* Billing and closeout belong to the money roles; field roles
            cannot read or write invoices, payments or closeouts. */}
        {canMoveMoney && isJobStage && (
          <Button variant="secondary" leftIcon={Receipt} onClick={() => { hapticTap(); onOpenSendInvoice?.() }}>
            Invoice this
          </Button>
        )}
        {canMoveMoney && isExecutionStage && (
          <Button variant="secondary" leftIcon={Plus} onClick={() => { hapticTap(); onOpenLogPayment?.() }}>
            Log payment
          </Button>
        )}
        {canMoveMoney && isExecutionStage && (
          <Button variant="secondary" leftIcon={ShieldCheck} onClick={() => { hapticTap(); onOpenMarkComplete?.() }}>
            {contact?.stage === 'closed' ? 'Closeout record' : 'Mark complete'}
          </Button>
        )}
        {canMoveMoney && isJobStage && !!contact?.completed_at && (
          <Button variant="secondary" leftIcon={RotateCcw} onClick={() => { hapticTap(); handleReopenWork() }} disabled={actionLoading}>
            Reopen work
          </Button>
        )}
        <Button variant="secondary" leftIcon={Plus} onClick={() => { hapticTap(); onOpenAddEvent?.() }}>
          Schedule event
        </Button>
        <Button variant="secondary" leftIcon={Plus} onClick={() => { hapticTap(); onOpenInvitePartner?.() }}>
          Invite partner
        </Button>
      </div>
    </>
  )

  // Inline grid CSS, mobile first stack, 1.5fr and 1fr at 768 px and up.
  const gridCss = (
    <style>{`
      .v3-overview-grid {
        display: grid;
        grid-template-columns: 1fr;
        gap: 12px;
      }
      @media (min-width: 768px) {
        .v3-overview-grid {
          grid-template-columns: 1.5fr 1fr;
          align-items: start;
        }
        /* A card alone (no score until a job has milestones, owner call
           10) takes the whole row instead of sitting beside a hole. */
        .v3-overview-grid > :only-child {
          grid-column: 1 / -1;
        }
      }
    `}</style>
  )

  if (spineFirst) {
    return (
      <div className="fhj-overview">
        {editCard && <div className="fhj-edit">{editCard}</div>}
        <div className="fh-work-overview">
          <div className="fh-work-execution">
            <TodosSection jobId={contact.id} userId={userId} compact onOpenTasks={onOpenTasks} onChanged={fetchAll} initialRows={todos} />
            <JobVisitSummary visits={scheduleItems} onOpen={onOpenSchedule || onOpenAddEvent} />
          </div>
          <section className="fh-work-evidence" aria-label="Latest from site">
            {(showCover || photos?.count > 0) && <div className="fh-work-section-head"><h2>Latest from site</h2><button className="fh-work-link" type="button" onClick={onOpenPhotos}>Photos<ArrowUpRight size={16} aria-hidden="true" /></button></div>}
            {showCover && <>
              <button className="fh-work-photo" type="button" onClick={onOpenPhotos} aria-label={`Open photos: ${cover.alt}`}>
                <img src={cover.url} alt={cover.alt} onError={() => setFailedCover(cover.url)} decoding="async" />
                <span><Camera size={16} aria-hidden="true" />Site photograph<ArrowUpRight size={16} aria-hidden="true" /></span>
              </button>
            </>}
            <SpineList
              photos={photos}
              initialCount={3}
              excludePhotoId={coverId}
              contact={contact}
              notes={notes}
              payments={payments}
              scheduleItems={scheduleItems}
              changeOrders={changeOrders}
              stageTransitions={stageTransitions}
              inspections={inspections}
              canSeeMoney={canSeeMoney}
              onAdd={() => onAddToSpine?.()}
            />
          </section>
        </div>
        <div className="fhj-more">
          <button
            type="button"
            className="fhj-more__toggle"
            aria-expanded={moreOpen}
            aria-controls="fhj-more-body"
            onClick={() => { hapticTap(); setMoreOpen((v) => !v) }}
          >
            More about this job
            <ChevronDown size={22} strokeWidth={1.75} aria-hidden="true" />
          </button>
          {moreOpen && (
            <div id="fhj-more-body" className="fhj-more__body">
              {cards}
            </div>
          )}
        </div>
        {gridCss}
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 24px 32px' }}>

      {/* EDIT FIELDS, only shown when header EDIT toggle is on. Renders ABOVE
          the dashboard so the operator's eye lands on the form. Cancel/Save
          collapses back to the read-only Overview. */}
      {editCard}

      {cards}

      {/* ACTIVITY, single chronological timeline synthesized from existing
          arrays (notes, payments, schedule, change orders, stage history,
          contact metadata). This is the one activity feed on the Overview;
          the old compact "Recent Activity" list above it duplicated these
          same events. Payment deletion moved to the Financials → Invoice
          payment-history list, its natural home. Auto-hides on a brand-new
          job with no events. */}
      <ActivityLog
        contact={contact}
        notes={notes}
        payments={canSeeMoney ? payments : []}
        scheduleItems={scheduleItems}
        changeOrders={canSeeMoney ? changeOrders : []}
        stageTransitions={stageTransitions}
      />

      {gridCss}
    </div>
  )
}

/* ----------- helpers ----------- */

// Phase 9 (D54): startQuote and approveQuote are gone. A lead's quote is
// made with Quote this and a quote's approval is its own screen, so the
// stage card only completes or reopens a job here.
const STAGE_FN_MAP: Record<string, any> = {
  markComplete,
  reopen
}

/* ============================================================
   EditFieldsCard, controlled form for the editable fh_contacts
   fields. Save patches only the diff (matches legacy commit() behavior
   so we don't write fields the user didn't touch). Cancel exits edit
   mode without saving.

   Rebuilt v3 from the legacy OverviewEditForm at lines 776-888 of the
   pre-Drop-3 ContactDetail.jsx (since deleted in Drop 3.3).
   ============================================================ */

const EDITABLE_FIELDS = [
  { key: 'name',        label: 'Name',        kind: 'text',     placeholder: 'Client or job name', col: 1 },
  { key: 'phone',       label: 'Phone',       kind: 'tel',      placeholder: '(555) 555-5555',    col: 2 },
  { key: 'email',       label: 'Email',       kind: 'email',    placeholder: 'name@example.com',  col: 1 },
  { key: 'address',     label: 'Address',     kind: 'text',     placeholder: 'Job site address',  col: 1 },
  { key: 'job_title',   label: 'Job title',   kind: 'text',     placeholder: 'e.g. Bath remodel', col: 1 },
  { key: 'scope_text',  label: 'Scope notes', kind: 'textarea', placeholder: 'Scope, timing, constraints, requirements...', col: 1 },
  { key: 'job_type',    label: 'Job type',    kind: 'text',     placeholder: 'e.g. Concrete',     col: 2 },
  { key: 'amount',      label: 'Amount',      kind: 'number',   placeholder: '0',                 col: 1 },
  { key: 'referred_by', label: 'Referred by', kind: 'text',     placeholder: 'Source',            col: 2 },
  { key: 'notes',       label: 'Notes',       kind: 'textarea', placeholder: 'Anything else…',    col: 1 }
]

function EditFieldsCard({ contact, patch, onExitEdit, userId, canEditAmount = false }: any) {
  // The row's values until the operator changes one; from then on the
  // edits are a draft kept on the device per job (D23), so a tap on
  // another section, a reload or a realtime refetch never wipes them. The
  // parent keys this card by job id.
  const draft = useEditDraft<Record<string, any>>(`edit:job-details:${contact?.id}`, buildForm(contact))
  const form = draft.form
  const setForm = draft.update
  const [saving, setSaving] = useState(false)
  const [clientCreating, setClientCreating] = useState(false)
  const clientCreatingRef = useRef(false)
  const [saveError, setSaveError] = useState('')
  const [saveAttempt, setSaveAttempt] = useState(0)
  const savingRef = useRef(false)
  const errorRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const { canViewRoute } = useMembership()
  const canLinkClients = canViewRoute('/clients')
  // The contract amount is money: field roles edit everything else.
  const fields = canEditAmount ? EDITABLE_FIELDS : EDITABLE_FIELDS.filter((f) => f.key !== 'amount')
  const recordNoun = contact?.stage === 'lead' ? 'lead'
    : contact?.stage === 'quote' ? 'quote'
    : 'job'
  // Linked fh_clients row used for the "Pull from client" button. Loaded
  // only when contact has a client_id + caller is the owner (RLS on
  // fh_clients denies partner reads, owner-only by design).
  const [linkedClient, setLinkedClient] = useState<any>(null)
  const [hydrating, setHydrating] = useState(false)
  // Pending client_id change tracked separately so the diff at commit()
  // time can include it without polluting the EDITABLE_FIELDS form
  // shape. null = no change, '' = explicit unlink, uuid = new link.
  const [pendingClientId, setPendingClientId] = useState<any>(null)

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true })
      headingRef.current?.scrollIntoView({ block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => { if (saveError) errorRef.current?.focus() }, [saveError, saveAttempt])

  function exitEdit() {
    // Cancelled, or saved: the edits are no longer needed.
    draft.done()
    onExitEdit?.()
    requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('main h1')
      if (heading) { heading.tabIndex = -1; heading.focus() }
    })
  }

  // Lazy-load the linked client when present. Skips silently when the
  // contact has no client link or RLS denies (partner viewer).
  useEffect(() => {
    let cancelled = false
    // A late read of the original customer must never replace a manual
    // unlink or a newly selected customer while this form remains open.
    if (!canLinkClients) { setLinkedClient(null); return }
    if (pendingClientId !== null) return
    if (!contact?.client_id || !userId) { setLinkedClient(null); return }
    ;(async () => {
      try {
        const { data } = await supabase
          .from('fh_clients')
          .select('id, name, company_name, phone, email, address')
          .eq('id', contact.client_id)
          .maybeSingle()
        if (!cancelled) setLinkedClient(data || null)
      } catch {
        if (!cancelled) setLinkedClient(null)
      }
    })()
    return () => { cancelled = true }
  }, [contact?.client_id, userId, pendingClientId, canLinkClients])

  function set(key: any, value: any) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  // Pull from the linked client, fills empty form fields with the
  // client's values. Never clobbers anything the user has typed on
  // the form. Surfaces only when there's at least one field to fill.
  function hydrateFromClient() {
    if (!canLinkClients || !linkedClient) return
    setHydrating(true)
    setForm((prev) => {
      const next = { ...prev }
      const mapping = {
        name:    linkedClient.name,
        phone:   linkedClient.phone,
        email:   linkedClient.email,
        address: linkedClient.address
      }
      for (const [k, v] of Object.entries(mapping)) {
        const cur = (prev[k] || '').toString().trim()
        if (!cur && v) next[k] = v
      }
      return next
    })
    setTimeout(() => setHydrating(false), 250)
  }

  // Which fields would actually change if the user tapped "Pull from
  // client"? Drives whether the button surfaces at all.
  const fieldsToFill = (() => {
    if (!canLinkClients || !linkedClient) return []
    const fields = []
    const checks = [
      ['name',    linkedClient.name],
      ['phone',   linkedClient.phone],
      ['email',   linkedClient.email],
      ['address', linkedClient.address]
    ]
    for (const [k, v] of checks) {
      const cur = (form[k] || '').toString().trim()
      if (!cur && v) fields.push(k)
    }
    return fields
  })()

  async function commit() {
    if (savingRef.current || clientCreatingRef.current) return
    setSaveError('')
    // Diff: only patch keys whose value differs from the contact row.
    const diff: Record<string, any> = {}
    for (const f of fields) {
      const next = f.kind === 'number' ? (form[f.key] === '' ? null : Number(form[f.key])) : form[f.key]
      const cur = contact[f.key]
      const normalizedCur = cur ?? (f.kind === 'number' ? null : '')
      const normalizedNext = next ?? (f.kind === 'number' ? null : '')
      if (normalizedNext !== normalizedCur) diff[f.key] = next
    }
    // Client link change rides the same diff. Sentinel "" → null (unlink).
    if (canLinkClients && pendingClientId !== null) {
      const cleaned = pendingClientId || null
      if (cleaned !== (contact.client_id || null)) diff.client_id = cleaned
    }
    if (Object.keys(diff).length === 0) {
      exitEdit()
      return
    }
    savingRef.current = true
    setSaving(true)
    try {
      const res = await patch(diff)
      if (res?.error) {
        setSaveError('Changes could not be saved. Your edits remain here.')
        return
      }
      exitEdit()
    } catch {
      setSaveError('Changes could not be saved. Your edits remain here.')
    } finally {
      savingRef.current = false
      setSaving(false)
      setSaveAttempt(attempt => attempt + 1)
    }
  }

  // Called when the operator picks (or clears) a client via the
  // ClientPicker below. Auto-hydrates empty form fields with the
  // picked client's values, same merge policy as the lead screen's
  // handleClientChange. User-typed values are never clobbered.
  function handleClientLink(picked: any) {
    if (!picked) {
      setPendingClientId('') // sentinel for explicit unlink
      setLinkedClient(null)
      return
    }
    setPendingClientId(picked.id)
    setLinkedClient(picked)
    setForm((prev) => ({
      ...prev,
      name:    prev.name?.trim()    ? prev.name    : picked.name    || '',
      phone:   prev.phone?.trim()   ? prev.phone   : picked.phone   || '',
      email:   prev.email?.trim()   ? prev.email   : picked.email   || '',
      address: prev.address?.trim() ? prev.address : picked.address || ''
    }))
  }

  return (
    <form aria-label={`Edit ${recordNoun} details`} onSubmit={event => { event.preventDefault(); void commit() }} style={{
      padding: '16px 16px 16px',
      borderRadius: 10,
      background: 'var(--v3-surface)',
      border: '1px solid color-mix(in srgb, var(--v3-primary) 35%, transparent)',
      display: 'flex', flexDirection: 'column', gap: 12
    }}>
      <fieldset disabled={saving} style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, padding: 0, margin: 0, border: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <h2 ref={headingRef} tabIndex={-1} style={{ margin: 0, fontSize: 20, lineHeight: 1.4, scrollMarginTop: 96 }}>Edit {recordNoun} details</h2>
        <div style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {fieldsToFill.length > 0 && (
            <button
              type="button"
              onClick={hydrateFromClient}
              disabled={hydrating}
              title={`Fill ${fieldsToFill.length} empty field${fieldsToFill.length === 1 ? '' : 's'} from the linked client (${linkedClient?.name || 'client'})`}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 4,
                minHeight: 44, padding: '8px 12px', borderRadius: 10,
                background: 'color-mix(in srgb, var(--v3-primary) 14%, transparent)',
                border: '1px solid color-mix(in srgb, var(--v3-primary) 55%, transparent)',
                color: 'var(--v3-primary-text)',
                fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
                letterSpacing: 0, cursor: 'pointer'
              }}
            >
              {hydrating ? 'Filling…' : `Use client info · ${fieldsToFill.length}`}
            </button>
          )}
          <button
            type="button"
            onClick={exitEdit}
            aria-label="Cancel edit"
            style={{
              width: 44, height: 44, borderRadius: 10,
              background: 'transparent', border: '1px solid var(--v3-border)',
              color: 'var(--v3-text-muted)', cursor: 'pointer',
              display: 'grid', placeItems: 'center'
            }}
          >
            <XIcon size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* LINKED CLIENT, controlled ClientPicker. Picks auto-hydrate
          empty fields on the form (same merge policy as the lead screen)
          and commit the new client_id alongside the regular field
          diff. Clearing the picker queues an unlink. */}
      {canLinkClients && <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <ClientPicker
          userId={userId}
          value={pendingClientId === null ? linkedClient || (contact?.client_id ? { id: contact.client_id, name: '' } : null) : linkedClient}
          onChange={handleClientLink}
          onCreatingChange={creating => {
            clientCreatingRef.current = creating
            setClientCreating(creating)
          }}
        />
        <span style={{
          fontFamily: 'var(--font-body)', fontSize: 12,
          color: 'var(--v3-text-muted)', lineHeight: 1.4
        }}>
          Picking a client fills any empty fields below. Your typed values are preserved.
        </span>
      </div>}

      {draft.restored && <DraftRestored onDiscard={draft.discard} />}
      {saveError && <div ref={errorRef} tabIndex={-1} role="alert" style={{ borderLeft: '3px solid var(--v3-danger)', padding: '8px 12px', scrollMarginTop: 96 }}>{saveError}</div>}
      {clientCreating && <p role="status" style={{ margin: 0 }}>Adding client. Save changes will be available when this finishes.</p>}

      <div className="v3-edit-grid">
        {fields.map((f) => (
          <EditField
            key={f.key}
            label={f.key === 'job_title' && recordNoun !== 'job' ? 'Project / scope' : f.label}
            value={form[f.key]}
            onChange={(v: any) => set(f.key, v)}
            kind={f.kind}
            placeholder={f.placeholder}
            spanFull={f.kind === 'textarea' || f.key === 'address'}
          />
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: 8, marginTop: 4 }}>
        <button
          type="button"
          onClick={exitEdit}
          style={{
            padding: '12px', borderRadius: 10,
            background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border)',
            color: 'var(--v3-text)', cursor: 'pointer',
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600
          }}
        >
          Cancel
        </button>
        <motion.button
          type="submit"
          whileTap={{ scale: 0.98 }}
          disabled={saving || clientCreating}
          style={{
            padding: '12px', borderRadius: 10, border: 'none',
            background: 'var(--v3-primary)',
            color: 'var(--v3-on-primary)',
            cursor: saving ? 'wait' : 'pointer', opacity: saving ? 0.7 : 1,
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
            letterSpacing: 0,
            boxShadow: 'var(--v3-gold-glow)',
            WebkitTapHighlightColor: 'transparent'
          }}
        >
          {saving ? 'Saving…' : 'Save changes'}
        </motion.button>
      </div>
      </fieldset>

      <style>{`
        .v3-edit-grid {
          display: grid;
          grid-template-columns: 1fr;
          gap: 12px;
        }
        @media (min-width: 540px) {
          .v3-edit-grid {
            grid-template-columns: 1fr 1fr;
          }
          .v3-edit-grid > .v3-edit-field--full {
            grid-column: 1 / -1;
          }
        }
      `}</style>
    </form>
  )
}

function buildForm(contact: any) {
  const out: Record<string, any> = {}
  for (const f of EDITABLE_FIELDS) {
    const v = contact?.[f.key]
    out[f.key] = v == null ? '' : String(v)
  }
  return out
}

function EditField({ label, value, onChange, kind, placeholder, spanFull }: any) {
  const className = spanFull ? 'v3-edit-field--full' : ''
  const sharedInputStyle: React.CSSProperties = {
    width: '100%', boxSizing: 'border-box',
    padding: '12px 12px', borderRadius: 10,
    background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border)',
    color: 'var(--v3-text)',
    fontFamily: 'var(--font-body)', fontSize: 16,
    outline: 'none'
  }
  return (
    <label className={className} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Eyebrow>{label}</Eyebrow>
      {kind === 'textarea' ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={3}
          style={{ ...sharedInputStyle, resize: 'vertical', minHeight: 64 }}
        />
      ) : (
        <input
          type={kind === 'number' ? 'number' : kind === 'tel' ? 'tel' : kind === 'email' ? 'email' : 'text'}
          step={kind === 'number' ? 'any' : undefined}
          inputMode={kind === 'number' ? 'decimal' : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          style={sharedInputStyle}
        />
      )}
    </label>
  )
}
