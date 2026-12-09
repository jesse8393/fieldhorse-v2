import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, ShieldCheck, Receipt, RotateCcw, ChevronDown, Camera, ArrowUpRight } from 'lucide-react'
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
  Button
} from '../../../components/v3'
import DraftRestored from '../../../components/DraftRestored.tsx'
import { useEditDraft } from '../../../lib/useEditDraft.ts'
import { computeJobHealth, showsJobHealth } from '../lib/jobHealth.ts'
import ActivityLog from '../sections/ActivityLog.tsx'
import { resolvePrimaryAction, resolveNextAction, type JobNextAction } from '../lib/jobNextAction.ts'
import { Button as FhButton, Field } from '../../../components/fh'
import ClientField, { resolveClientId, type ClientFieldValue, type ClientPick } from '../../../components/ClientField.tsx'
import EditShell from '../../new/EditShell.tsx'
import { Choices, LEAD_SOURCES, moneyInput } from '../../new/CreateShell.tsx'
import { JOB_TYPES } from '../../../lib/jobTypes.ts'
import { isEmail } from '../../../lib/clients.ts'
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
 * shows money in the activity, canMoveMoney adds billing actions, pipeline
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
  onAddTask,
  onOpenSchedule,
  onOpenPhotos,
  photos
}: any) {
  const [actionLoading, setActionLoading] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  // ?clock=1 (the header's On the clock) opens the details the clock sits in.
  const clockAsked = useSearchParams()[0].get('clock') === '1'
  useEffect(() => { if (clockAsked) setMoreOpen(true) }, [clockAsked])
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

  const nextActionUsable = nextAction.kind !== 'idle' || !!onOpenAddEvent

  // The schedule CTA opens the event's day rather than completing it.
  const nextActionCta = nextAction.kind === 'schedule'
    ? 'View on schedule'
    : reopenTap.armed && nextAction.kind === 'stage' && nextAction.pipelineFn === 'reopen'
      ? 'Tap again to reopen'
      : nextAction.ctaLabel

  const isExecutionStage = contact?.stage === 'job' || contact?.stage === 'invoice' || contact?.stage === 'closed'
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

  // Next action, progress and the daily actions.
  const cards = (
    <>
      {/* The job's money is said once, on the money line at the top of the
          job (flows-ops-10). The contract value card that sat here said it
          again in other words. */}

      {/* PRIMARY ROW, NextAction (+ HealthDonut on execution stages).
          A lead/quote has no scheduled work, so "Health 20% · Behind"
          is structurally meaningless before the job is active :
          audit §D3 ("a deal with no scheduled work cannot be behind").
          Health + Progress only render from stage='job' onward. */}
      {/* With nothing next, the card's only button adds a visit, so a role
          that does not plan visits gets no card rather than a dead button
          (nav-copy-8). */}
      {isExecutionStage ? (
        <div className="v3-overview-grid">
          {nextActionUsable && <NextActionCard
            title={nextAction.kind === 'idle' ? null : nextAction.title}
            date={nextAction.date}
            dueIso={nextAction.kind === 'todo' ? nextAction.dueAt : null}
            cta={nextActionCta}
            onComplete={handleNextActionComplete}
            onSchedule={handleNextActionSchedule}
            loading={actionLoading}
          />}
          {showHealth && <HealthDonut value={health.score} label={health.label} />}
        </div>
      ) : nextActionUsable && (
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

      {/* DAILY ACTIONS: money actions first, then the lower frequency
          schedule and partner actions. The time clock sits near the top of
          the job page itself (flows-ops-22), not down here. */}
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
            Collect payment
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
        {/* Each only for a role that may use it (nav-copy-8): the parent
            leaves the handler out otherwise. */}
        {onOpenAddEvent && (
          <Button variant="secondary" leftIcon={Plus} onClick={() => { hapticTap(); onOpenAddEvent() }}>
            Schedule visit
          </Button>
        )}
        {onOpenInvitePartner && (
          <Button variant="secondary" leftIcon={Plus} onClick={() => { hapticTap(); onOpenInvitePartner() }}>
            Invite partner
          </Button>
        )}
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
            <TodosSection jobId={contact.id} userId={userId} compact onOpenTasks={onOpenTasks} onAddTask={onAddTask} onChanged={fetchAll} initialRows={todos} />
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
   EditFieldsCard, Edit job details. New job's form in place (forms-11):
   the same labels, the same fh Field rows and the same 640 px column,
   with Cancel and Save in a band that stays in view (EditShell, forms-5).
   Customer, Title, Address, Job type, Price and Scope as on New job; then
   the Source list, and the job's own Phone, Email and Notes. Save patches
   only what changed, so a field nobody touched is never written.
   ============================================================ */

// The job's columns the form edits. The draft (D23) keeps them by these
// names. Source is referred_by, where a job has always kept where it came
// from (the jobs list reads it there).
const EDITABLE_KEYS = ['name', 'client_id', 'phone', 'email', 'address', 'job_title', 'scope_text', 'job_type', 'amount', 'referred_by', 'notes'] as const
type EditKey = typeof EDITABLE_KEYS[number]
type EditForm = Record<EditKey, string>

/** A list of choices that keeps a saved value the list does not have, so opening the form never drops it. */
function withSaved(options: { value: string; label: string }[], saved: string) {
  return saved && !options.some((o) => o.value === saved) ? [...options, { value: saved, label: saved }] : options
}

function EditFieldsCard({ contact, patch, onExitEdit, userId, canEditAmount = false }: any) {
  // The row's values until the operator changes one; from then on the
  // edits are a draft kept on the device per job (D23), so a tap on
  // another section, a reload or a realtime refetch never wipes them. The
  // parent keys this card by job id.
  const saved = buildForm(contact)
  const draft = useEditDraft<EditForm>(`edit:job-details:${contact?.id}`, saved)
  const form = draft.form
  const { orgId, canViewRoute } = useMembership()
  // Field roles never read the customer book: their Customer is the name
  // the job shows, typed.
  const canLinkClients = canViewRoute('/clients')
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [saveError, setSaveError] = useState('')
  const [errors, setErrors] = useState<{ customer?: string; title?: string; email?: string }>({})
  const recordNoun = contact?.stage === 'lead' ? 'lead'
    : contact?.stage === 'quote' ? 'quote'
    : 'job'
  // The linked customer as saved: the line under Customer names it, and
  // Use customer info fills from it. Read only by a role that may read
  // customers.
  const [linkedClient, setLinkedClient] = useState<ClientPick | null>(null)
  const linked = linkedClient && linkedClient.id === form.client_id ? linkedClient : null

  useEffect(() => {
    if (!canLinkClients || !form.client_id || !userId || linked) return
    let cancelled = false
    ;(async () => {
      try {
        const { data } = await supabase
          .from('fh_clients')
          .select('id, name, company_name, phone, email, address')
          .eq('id', form.client_id)
          .maybeSingle()
        if (!cancelled && data) setLinkedClient(data as ClientPick)
      } catch { /* No line under Customer: the job saves as it is. */ }
    })()
    return () => { cancelled = true }
  }, [form.client_id, userId, canLinkClients]) // eslint-disable-line react-hooks/exhaustive-deps

  function exitEdit() {
    // Cancelled, or saved: the edits are no longer needed.
    draft.done()
    onExitEdit?.()
    requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('main h1')
      if (heading) { heading.tabIndex = -1; heading.focus() }
    })
  }

  function set(key: EditKey, value: string) {
    draft.set(key, value)
  }

  // A customer's phone, email and address fill the job's empty ones, never
  // what is typed there.
  function fillFrom(client: ClientPick, from: Partial<EditForm> = form) {
    const fill: Partial<EditForm> = {}
    for (const key of ['phone', 'email', 'address'] as const) {
      if (!String(from[key] || '').trim() && client[key]) fill[key] = String(client[key])
    }
    return fill
  }
  const toFill = linked ? Object.keys(fillFrom(linked)).length : 0

  const customer: ClientFieldValue = {
    text: form.name,
    picked: form.client_id ? { ...linked, id: form.client_id, name: linked?.name || form.name } : null
  }

  function onCustomer(next: ClientFieldValue) {
    setErrors((e) => ({ ...e, customer: undefined }))
    draft.patch({ name: next.text, client_id: next.picked?.id || '' })
  }

  function onPick(client: ClientPick) {
    setLinkedClient(client)
    draft.patch({ name: client.name, client_id: client.id, ...fillFrom(client) })
  }

  // What this form checks itself; also run when a wrong phone stops the
  // save, so every correction shows at once.
  function check() {
    const next: typeof errors = {}
    if (!form.name.trim()) next.customer = 'Enter a customer.'
    if (!form.job_title.trim()) next.title = 'Enter a title, such as Driveway replacement.'
    if (form.email.trim() && !isEmail(form.email)) next.email = 'Enter an email like name@example.com.'
    setErrors(next)
    return !next.customer && !next.title && !next.email
  }

  /** What differs from the saved job, as the columns take it. */
  function changes(values: EditForm) {
    const diff: Record<string, any> = {}
    for (const key of EDITABLE_KEYS) {
      const now = values[key] ?? ''
      if (key === 'amount') {
        if (!canEditAmount) continue
        const next = now.trim() === '' ? null : Number(now)
        if (next !== (saved.amount === '' ? null : Number(saved.amount))) diff.amount = next
      } else if (key === 'client_id') {
        if (canLinkClients && now !== saved.client_id) diff.client_id = now || null
      } else if (key === 'name' || key === 'email') {
        const next = key === 'email' ? now.trim().toLowerCase() : now.trim()
        if (next !== saved[key].trim()) diff[key] = next || null
      } else if (now !== saved[key]) {
        diff[key] = now.trim() === '' ? null : now
      }
    }
    return diff
  }

  async function save() {
    if (savingRef.current) return
    setSaveError('')
    if (!check()) return
    savingRef.current = true
    setSaving(true)
    try {
      let values = form
      // A customer typed and not picked is checked against the customers by
      // name, and added as one when none matches, as on New job (D59). Not
      // by the job's phone or email: those are usually the old customer's,
      // copied when the job was made, and matching on them saved the old
      // customer over the name typed.
      const customerTyped = canLinkClients && !form.client_id
        && (form.name.trim() !== saved.name.trim() || !!saved.client_id)
      if (customerTyped && userId) {
        const picked = await resolveClientId({ text: form.name, picked: null }, { userId, orgId }, { address: form.address })
        if (picked) {
          values = { ...form, name: picked.name, client_id: picked.id, ...fillFrom(picked) }
          draft.patch({ name: picked.name, client_id: picked.id })
        }
      }
      const diff = changes(values)
      if (Object.keys(diff).length === 0) {
        exitEdit()
        return
      }
      const res = await patch(diff)
      if (res?.error) {
        setSaveError('Changes could not be saved. Your edits remain here.')
        return
      }
      exitEdit()
    } catch (e) {
      setSaveError(plainError(e, 'Changes could not be saved. Your edits remain here.'))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <EditShell
      title={`Edit ${recordNoun} details`}
      saving={saving}
      error={saveError}
      onSave={save}
      onCancel={exitEdit}
      onRefused={check}
      onOpen="focus"
      notice={draft.restored && <DraftRestored onDiscard={draft.discard} />}
    >
      {canLinkClients ? (
        <ClientField userId={userId} value={customer} onChange={onCustomer} onPick={onPick} error={errors.customer} required />
      ) : (
        <Field label="Customer" required autoComplete="off" value={form.name} error={errors.customer}
          onChange={(e) => { setErrors((x) => ({ ...x, customer: undefined })); set('name', e.target.value) }} />
      )}
      {toFill > 0 && linked && (
        <div className="fhedit-fill">
          <FhButton type="button" variant="secondary" size="mini" onClick={() => draft.patch(fillFrom(linked))}>
            Use customer info
          </FhButton>
        </div>
      )}
      <Field label="Title" required placeholder="Driveway replacement" value={form.job_title} error={errors.title}
        onChange={(e) => { setErrors((x) => ({ ...x, title: undefined })); set('job_title', e.target.value) }} />
      <Field label="Address" autoComplete="off" value={form.address} onChange={(e) => set('address', e.target.value)} />
      <Choices label="Job type" options={withSaved(JOB_TYPES, form.job_type)} value={form.job_type} onChange={(v) => set('job_type', v)} />
      {canEditAmount && (
        <Field label="Price" money inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(e) => set('amount', moneyInput(e.target.value))} />
      )}
      <Field label="Scope" multiline placeholder="What the price covers" value={form.scope_text} onChange={(e) => set('scope_text', e.target.value)} />
      <Choices label="Source" options={withSaved(LEAD_SOURCES, form.referred_by)} value={form.referred_by} onChange={(v) => set('referred_by', v)} />
      <Field label="Phone" type="tel" autoComplete="off" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
      <Field label="Email" type="email" autoComplete="off" value={form.email} error={errors.email}
        onChange={(e) => { setErrors((x) => ({ ...x, email: undefined })); set('email', e.target.value) }} />
      <Field label="Notes" multiline value={form.notes} onChange={(e) => set('notes', e.target.value)} />
    </EditShell>
  )
}

function buildForm(contact: any): EditForm {
  const out = {} as EditForm
  for (const key of EDITABLE_KEYS) {
    const v = contact?.[key]
    out[key] = v == null ? '' : String(v)
  }
  return out
}
