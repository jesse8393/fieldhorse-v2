// The lead screen, /leads/:id (PHASE9_PLAN Task 9, SPEC D53, D55, D57,
// D60). A lead is information from a customer who has no quote yet. The
// screen shows who and where (the client's name, phone, email and address,
// with one row of Call, Text, Email and Directions under them), each
// corrected in place and saved to the client they live on, what they
// need, notes saved in place
// (on blur, after a pause in typing, and when the screen or page goes away)
// with the sync pill, the lead's visit (the next one, or the one under way
// or last done, with Change, and Cancel visit on a second tap while it is
// still ahead), one gold button that follows
// the lead's state (Schedule visit, then Quote this, then Open the
// quote, then Open the job), Mark lost and, for a lead made in error,
// Delete lead, each with a second tap on the same button, and the notes
// left on the contact row the migration moved, under Earlier notes. No
// sheet, no dialog.
//
// The id may be an old fh_contacts id (a link saved before the move) or a
// contact that still lives on fh_contacts. When no fh_leads row has the
// id, the screen renders `fallback`, the old detail screen, which follows
// origin_contact_id to the new lead itself (MovedRecordRedirect).
//
// Parker leads phase 1, Task 9: for a company whose messaging engine is on
// and that has an owner alert phone (agentsOn: Parker, from Task 10),
// owners, admins and managers also get How did the call go? after a booked
// phone call, and Take over (LeadAgents.tsx). Every other company, and
// every other role, sees the screen as before.

import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, ChevronLeft, FileText, HardHat, Mail, MessageSquare, Navigation, Phone, type LucideIcon } from 'lucide-react'
import { Button, Chip, Field, Icon, IconButton, SyncPill } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import RecordLoading from '../../components/RecordLoading.tsx'
import DraftRestored from '../../components/DraftRestored.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { useLead, useInvalidateLeads, leadKey, type LeadRow } from '../../lib/queries.ts'
import { contactChanges, deleteLead, markLeadLost, updateLead, updateLeadClient, type LeadUpdate } from '../../lib/leads.ts'
import { isEmail } from '../../lib/clients.ts'
import { homeDashboardKey } from '../../lib/homeDashboard.ts'
import { JOB_TYPES } from '../../lib/jobTypes.ts'
import { Choices, LEAD_SOURCES } from '../new/CreateShell.tsx'
import DateChips from '../new/DateChips.tsx'
import { FOLLOW_UP_PRESETS } from '../../lib/followUp.ts'
import { jobsByLead, leadName, leadNeed, leadStage, pickLeadVisit, scheduleEstimateRoute, visitDay, visitTime, type LeadVisitWhen, type QuoteLink } from '../../lib/leadsView.ts'
import { newRecordRoute, recordRoute } from '../../lib/records.ts'
import { navigateHrefHere } from '../../lib/todayView.ts'
import { resilientUpdate } from '../../lib/outbox.ts'
import { deleteScheduleEvent, invalidateVisitReads } from '../../lib/scheduleWrite.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { clearDraft, startEdit, writeDraft } from '../../lib/drafts.ts'
import { useEditDraft } from '../../lib/useEditDraft.ts'
import { useInlineEditor } from './useInlineEditor.ts'
import { formatPhone } from '../../lib/utils.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { goBackOr, useGoBack } from '../../lib/useGoBack.ts'
import { sonnerToast, toastInfo } from '../../lib/toast.ts'
import './leads.css'
import { plainError } from '../../lib/serviceErrors.ts'
import { useAgentsOn } from '../../lib/waiting.ts'
import { useOrgScope } from '../../lib/orgScope.ts'
import { canSeeFinancials } from '../../lib/permissions.ts'
import { CallOutcome, TakeOver } from './LeadAgents.tsx'

type Visit = { id: string; title: string | null; start_at: string | null; end_at: string | null }
type Note = { id: string; text: string | null; created_at: string | null; category: string | null }

/** Notes save this long after typing stops, as well as on blur. */
const NOTES_SAVE_MS = 800

// The lead's visits, latest first: past ones too, so a visit that has
// started or is over stays on the lead (pickLeadVisit chooses which shows).
async function fetchLeadVisits(leadId: string): Promise<Visit[]> {
  const { data, error } = await supabase
    .from('fh_schedule')
    .select('id, title, start_at, end_at')
    .eq('lead_id', leadId)
    .order('start_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return (data ?? []) as Visit[]
}

/** The visit block's title, by where the visit is in time. */
// The title a lead's visit starts with says nothing the heading does not:
// Quote visit now, Estimate on visits booked before the rename.
const DEFAULT_VISIT_TITLES = new Set(['Quote visit', 'Estimate'])

const VISIT_HEADING: Record<LeadVisitWhen, string> = {
  ahead: 'Next visit',
  now: 'Visit under way',
  past: 'Last visit'
}

// The quotes made from this lead: the ones that name it and the one it
// names. One with a job means the lead became that job.
async function fetchLeadQuotes(leadId: string, quoteId: string | null): Promise<QuoteLink[]> {
  const quotes = supabase.from('fh_quotes').select('id, lead_id, job_id')
  const { data, error } = await (quoteId ? quotes.or(`lead_id.eq.${leadId},id.eq.${quoteId}`) : quotes.eq('lead_id', leadId))
  if (error) throw error
  return (data ?? []) as QuoteLink[]
}

// Notes on the lead itself and notes left on the contact row it came
// from, newest first. Two reads rather than one or() so each stays a
// plain index lookup.
async function fetchEarlierNotes(leadId: string, originContactId: string | null): Promise<Note[]> {
  const own = supabase.from('fh_notes').select('id, text, created_at, category').eq('lead_id', leadId)
  const origin = originContactId
    ? supabase.from('fh_notes').select('id, text, created_at, category').eq('contact_id', originContactId)
    : null
  const [a, b] = await Promise.all([own, origin])
  if (a.error) throw a.error
  if (b?.error) throw b.error
  const seen = new Set<string>()
  const out: Note[] = []
  for (const n of [...((a.data ?? []) as Note[]), ...((b?.data ?? []) as Note[])]) {
    if (!n.text?.trim() || seen.has(n.id)) continue
    seen.add(n.id)
    out.push(n)
  }
  return out.sort((x, y) => (y.created_at ?? '').localeCompare(x.created_at ?? ''))
}

/**
 * A button label that holds the room of its armed form from the start, so
 * the first tap changes the words but not the button's size or place, and
 * the second tap lands on it (flows-sales-17). The words shown are the
 * button's name; the copy that keeps the room is hidden from everyone.
 */
function SteadyLabel({ armed, rest, armedLabel }: { armed: boolean; rest: string; armedLabel: string }) {
  return (
    <span className="fhl-steady">
      <span>{armed ? armedLabel : rest}</span>
      <span className="fhl-steady__room" aria-hidden="true">{armedLabel}</span>
    </span>
  )
}

/**
 * One of the lead's contact actions under its name: an icon over its word
 * (craft-phone-r3). A link while there is a number, an email or an address
 * on file. With nothing on file, a button that opens the contact editor at
 * that field (`add`), or, when the lead has no customer to save it to, a
 * tile that cannot be pressed and says why.
 */
function ContactTile({ icon, label, href, external, missing, add }: {
  icon: LucideIcon
  label: string
  href?: string
  external?: boolean
  missing: string
  add?: { label: string; ref: Ref<HTMLButtonElement>; onClick: () => void }
}) {
  const body = (words: string) => (
    <>
      <Icon icon={icon} size={22} />
      <span className="fhl-quick__label">{words}</span>
    </>
  )
  if (href) {
    return (
      <a className="fhl-quick__action" href={href} onClick={() => hapticTap()} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
        {body(label)}
      </a>
    )
  }
  if (add) return <button ref={add.ref} type="button" className="fhl-quick__action" onClick={add.onClick}>{body(add.label)}</button>
  return <button type="button" className="fhl-quick__action" disabled aria-label={missing}>{body(label)}</button>
}

function noteDay(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

// A save on the lead that did not go through is said once (states-19): the
// title names what was not saved and the line under it gives the one cause
// (no signal, our side, a role), never a second guess after it. Each kind
// of save keeps one message, so trying again replaces it instead of
// stacking a copy, and it goes away when that save works. Like every error
// it stays until closed (lib/toast.ts).
const SAVE_FAILED = {
  lead: 'Could not save the lead',
  notes: 'Could not save the notes',
  contact: 'Could not save the contact',
  lost: 'Could not mark the lead lost',
  delete: 'Could not delete the lead',
  visit: 'Could not cancel the visit'
} as const
type SaveKind = keyof typeof SAVE_FAILED

// The same record feeds the sync pill (states-m6): while any save on the
// lead has failed and not gone through since, the pill reads Not saved, so
// the screen never says saved and not saved at once.
function useSaveReport() {
  const [failed, setFailed] = useState<ReadonlySet<SaveKind>>(new Set())
  const mark = useCallback((kind: SaveKind, isFailed: boolean) => {
    setFailed((prev) => {
      if (prev.has(kind) === isFailed) return prev
      const next = new Set(prev)
      if (isFailed) next.add(kind)
      else next.delete(kind)
      return next
    })
  }, [])
  const saySaveFailed = useCallback((kind: SaveKind, cause: string) => {
    mark(kind, true)
    sonnerToast.error(SAVE_FAILED[kind], { id: `lead-${kind}-failed`, description: cause, duration: Infinity })
  }, [mark])
  /** The save went through, or what it would have saved was given up. */
  const saySaveWorked = useCallback((kind: SaveKind) => {
    mark(kind, false)
    sonnerToast.dismiss(`lead-${kind}-failed`)
  }, [mark])
  /** Another lead is on the screen: nothing of it has failed. */
  const forget = useCallback(() => setFailed((prev) => (prev.size ? new Set() : prev)), [])
  return { anyFailed: failed.size > 0, saySaveFailed, saySaveWorked, forget }
}

export type LeadDetailProps = {
  id: string
  /** What shows when no fh_leads row has this id: the old detail screen. */
  fallback: ReactNode
}

function notesDraftKind(leadId: string) {
  return `edit:lead-notes:${leadId}`
}

export default function LeadDetail({ id, fallback }: LeadDetailProps) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const invalidateLeads = useInvalidateLeads()
  const { anyFailed, saySaveFailed, saySaveWorked, forget: forgetFailedSaves } = useSaveReport()
  const leadQuery = useLead(id, user?.id)
  const lead = leadQuery.data ?? null
  const { role } = useMembership()
  const agentsOn = useAgentsOn()
  const orgScope = useOrgScope(user?.id)

  const leadId = lead?.id
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (leadId) titleRef.current?.focus({ preventScroll: true }) }, [leadId])

  const visitQuery = useQuery({
    // Under 'leadNextVisit', which a schedule write refreshes; 'all' because
    // it holds every visit of the lead now, not just the next one.
    queryKey: ['leadNextVisit', id, 'all'],
    queryFn: () => fetchLeadVisits(id),
    enabled: !!lead,
    // Schedule visit books the visit on another screen; coming back here
    // reads it again so the next visit shows at once (DATA-13).
    refetchOnMount: 'always'
  })
  const quotesQuery = useQuery({
    queryKey: ['leadQuotes', id, lead?.quote_id ?? null],
    queryFn: () => fetchLeadQuotes(id, lead?.quote_id ?? null),
    enabled: !!lead,
    // A quote is approved and made a job on other screens; coming back
    // here reads it again, so the lead says what it became at once.
    refetchOnMount: 'always'
  })
  // Both are read again each time the lead opens, because they change on
  // other screens. `stageRead` names the lead whose reads are back: until
  // then what was kept from the last visit may be out of date, and the
  // screen must not offer Schedule visit over a visit just booked, or
  // Mark lost on a lead that has since become a job. With no signal the
  // reads wait, and the screen goes on what it has.
  const [stageRead, setStageRead] = useState<string | null>(null)
  const stageReading = visitQuery.isFetching || quotesQuery.isFetching
  useEffect(() => { if (leadId && !stageReading) setStageRead(leadId) }, [leadId, stageReading])
  const notesQuery = useQuery({
    queryKey: ['leadEarlierNotes', id, lead?.origin_contact_id ?? null],
    queryFn: () => fetchEarlierNotes(id, lead?.origin_contact_id ?? null),
    enabled: !!lead
  })

  // Notes: the field owns its text while the person types; the row's
  // value seeds it once per lead and after each save. Notes not saved yet
  // are kept on the device until the server has them (D23), so a save the
  // server refused is not lost: they come back here and are tried again.
  const [notes, setNotes] = useState('')
  const [notesSeeded, setNotesSeeded] = useState<string | null>(null)
  const [notesRestored, setNotesRestored] = useState(false)
  const savedNotes = useRef<string | null>(null)
  if (lead && notesSeeded !== lead.id) {
    const kept = startEdit(notesDraftKind(lead.id), { notes: lead.notes ?? '' })
    setNotesSeeded(lead.id)
    setNotes(kept ? kept.form.notes : lead.notes ?? '')
    setNotesRestored(!!kept)
    savedNotes.current = lead.notes ?? ''
    forgetFailedSaves()
  }

  // Saves the text that is in the field now. Called on blur, after a
  // pause in typing, when the page is hidden or closed, and when the screen
  // goes away (the phone's Back never blurs the field), so typed notes are
  // never left behind. resilientUpdate queues the write when offline.
  const latest = useRef({ notes, leadId: lead?.id ?? null })
  latest.current = { notes, leadId: lead?.id ?? null }
  const notesTimer = useRef<number | undefined>(undefined)
  async function saveNotes() {
    // One edit, one save: this one covers what the pause in typing would
    // have sent, so a save the server refuses is not sent a second time.
    window.clearTimeout(notesTimer.current)
    const { notes: text, leadId: target } = latest.current
    if (!target) return
    const next = text.trim()
    const before = (savedNotes.current ?? '').trim()
    if (next === before) return
    writeDraft(notesDraftKind(target), { notes: text }, { notes: savedNotes.current ?? '' })
    savedNotes.current = next
    const res = await resilientUpdate('fh_leads', { id: target }, { notes: next || null }, { userId: user?.id })
    if (res.error) {
      savedNotes.current = before
      saySaveFailed('notes', plainError(res.error, 'Try again.'))
      return
    }
    saySaveWorked('notes')
    if (latest.current.notes.trim() === next) clearDraft(notesDraftKind(target))
    if (latest.current.leadId === target) setNotesRestored(false)
    queryClient.setQueryData<LeadRow | null>(leadKey(target), (prev) => (prev ? { ...prev, notes: next || null } : prev))
    invalidateLeads()
  }
  const saveNotesRef = useRef(saveNotes)
  saveNotesRef.current = saveNotes
  function discardNotes() {
    if (lead) clearDraft(notesDraftKind(lead.id))
    setNotes(savedNotes.current ?? '')
    setNotesRestored(false)
    saySaveWorked('notes')
  }

  // After a pause in typing.
  useEffect(() => {
    if (notesSeeded === null) return
    const t = window.setTimeout(() => { void saveNotesRef.current() }, NOTES_SAVE_MS)
    notesTimer.current = t
    return () => window.clearTimeout(t)
  }, [notes, notesSeeded])

  // When the page is hidden or closed, and when the screen goes away.
  useEffect(() => {
    const flush = () => { void saveNotesRef.current() }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      flush()
    }
  }, [])

  // Mark lost: the first tap arms the button, the second writes (D57). No
  // dialog. The shared second tap waits while focus stays on it and says
  // when it arms and goes back (lib/secondTap.ts, a11y-1).
  const lostTap = useSecondTap()
  const armed = lostTap.armed
  const [losing, setLosing] = useState(false)

  async function handleMarkLost() {
    hapticTap()
    if (!lead || losing) return
    if (!lostTap.tap(() => {})) return
    setLosing(true)
    try {
      await markLeadLost(lead.id)
      saySaveWorked('lost')
      queryClient.setQueryData<LeadRow | null>(leadKey(lead.id), (prev) => (prev ? { ...prev, status: 'lost' } : prev))
      invalidateLeads()
    } catch (e) {
      saySaveFailed('lost', plainError(e, 'Try again.'))
    } finally {
      setLosing(false)
    }
  }

  // Delete lead: for a lead made in error, which Mark lost would count as
  // a lost deal (flows-sales-17). A second tap on the same button, then the
  // lead is removed and the Leads list opens in its place.
  const deleteTap = useSecondTap()
  const [deleting, setDeleting] = useState(false)
  async function removeLead() {
    if (!lead || deleting) return
    setDeleting(true)
    // A visit still ahead or under way stays booked; say so.
    const booked = pickLeadVisit(visitQuery.data, new Date())
    const hadVisit = !!booked && booked.when !== 'past'
    try {
      await deleteLead(lead.id)
    } catch (e) {
      setDeleting(false)
      saySaveFailed('delete', plainError(e, 'Try again.'))
      return
    }
    for (const kind of [notesDraftKind(lead.id), `edit:lead-details:${lead.id}`, `edit:lead-contact:${lead.id}`]) clearDraft(kind)
    toastInfo('Lead deleted', hadVisit ? 'Its visit is still on the schedule.' : undefined)
    // Out of the list at once. Back to the screen the lead was opened from,
    // so no entry for the gone lead is left behind and no second Leads is
    // stacked on the first; opened first, the Leads list takes its place.
    queryClient.setQueriesData<LeadRow[]>({ queryKey: ['leads'] }, (rows) => rows?.filter((row) => row.id !== lead.id))
    goBackOr(navigate, '/leads')
    invalidateLeads()
    invalidateVisitReads(queryClient)
    void queryClient.invalidateQueries({ queryKey: ['clientDetail', lead.client_id] })
  }

  // Cancel visit: a second tap on the same button, then the visit is
  // removed from the schedule and the lead offers Schedule visit again.
  const cancelVisitTap = useSecondTap()
  const [cancelling, setCancelling] = useState(false)
  async function cancelVisit(visitId: string) {
    if (cancelling) return
    setCancelling(true)
    const res = await deleteScheduleEvent(visitId)
    setCancelling(false)
    if ('error' in res) { saySaveFailed('visit', res.error); return }
    saySaveWorked('visit')
    queryClient.setQueryData<Visit[]>(['leadNextVisit', id, 'all'], (prev) => (Array.isArray(prev) ? prev.filter((v) => v.id !== visitId) : prev))
    invalidateVisitReads(queryClient)
  }

  // Back goes to the screen the person came from. When the lead is the
  // first screen opened (a notification, a shared link) there is none, so
  // it goes to the Leads list in this screen's place: pushed instead, the
  // list's own Back would return here and the two would loop (nav-copy-10).
  const goBack = useGoBack('/leads')

  // Keeping the lead up to date (S13): Reopen a lost lead, mark the follow
  // up done or move it, and edit what they need, the job type and the
  // source in place. Each write updates this screen, the Leads list and
  // Today, whose follow up reminders read these fields.
  const [busy, setBusy] = useState(false)
  async function patchLead(patch: LeadUpdate) {
    if (!lead || busy) return false
    setBusy(true)
    try {
      await updateLead(lead.id, patch)
      saySaveWorked('lead')
      queryClient.setQueryData<LeadRow | null>(leadKey(lead.id), (prev) => (prev ? { ...prev, ...patch } as LeadRow : prev))
      invalidateLeads(lead.id)
      void queryClient.invalidateQueries({ queryKey: homeDashboardKey(user?.id).slice(0, 2) })
      return true
    } catch (e) {
      saySaveFailed('lead', plainError(e, 'Try again.'))
      return false
    } finally {
      setBusy(false)
    }
  }

  // Follow up done is kept on the phone with no signal, as the notes are
  // (states-4): resilientUpdate queues it and sends it when the signal is
  // back, and the screen says so at once.
  async function followUpDone() {
    if (!lead || busy) return
    const patch = { follow_up_on: null, last_contact: new Date().toISOString() }
    setBusy(true)
    const res = await resilientUpdate('fh_leads', { id: lead.id }, patch, { userId: user?.id })
    setBusy(false)
    if (res.error) {
      saySaveFailed('lead', plainError(res.error, 'Try again.'))
      return
    }
    saySaveWorked('lead')
    queryClient.setQueryData<LeadRow | null>(leadKey(lead.id), (prev) => (prev ? { ...prev, ...patch } as LeadRow : prev))
    if (res.queued) {
      toastInfo('Follow up done', 'Saved on this phone. It will send when the signal is back.')
      return
    }
    invalidateLeads(lead.id)
    void queryClient.invalidateQueries({ queryKey: homeDashboardKey(user?.id).slice(0, 2) })
  }

  // What they need, the job type and the source being edited stay on the
  // device until saved or cancelled, so a reload opens the edit again (D23).
  const detailsDraft = useEditDraft(lead ? `edit:lead-details:${lead.id}` : null, { title: lead?.title ?? '', job_type: lead?.job_type ?? '', source: lead?.source ?? '' })
  const details = detailsDraft.form
  const setDetails = detailsDraft.update
  // Opening the editor puts focus in its first field, and Save or Cancel
  // hand it back to Edit details, so a keyboard or a screen reader is never
  // left on nothing (a11y-4).
  const detailsEditor = useInlineEditor()
  const editing = detailsEditor.open || detailsDraft.dirty
  const needField = useRef<HTMLInputElement>(null)
  const editDetailsButton = useRef<HTMLButtonElement>(null)
  function startEditing() {
    if (!lead) return
    hapticTap()
    detailsEditor.openAt(() => needField.current, () => editDetailsButton.current)
  }
  function closeDetails(settle: () => void) {
    detailsEditor.close({ settle, fallback: () => editDetailsButton.current })
  }
  function cancelEditing() {
    closeDetails(detailsDraft.discard)
  }
  async function saveDetails() {
    const ok = await patchLead({
      title: details.title.trim() || null,
      job_type: details.job_type || null,
      source: details.source || null
    })
    if (ok) closeDetails(detailsDraft.done)
  }

  // The phone, email and address live on the lead's client. They are
  // corrected here, in the page, and saved to that client, so fixing a
  // mistyped number never means leaving to find the client (forms-10), and
  // Add address opens on the address field itself (flows-sales-7). What is
  // typed stays on the device until it is saved or cancelled (D23).
  const client = lead?.fh_clients ?? null
  const phone = client?.phone?.trim() || ''
  const email = client?.email?.trim() || ''
  const address = client?.address?.trim() || ''
  const contactEditor = useInlineEditor()
  const contactDraft = useEditDraft(lead ? `edit:lead-contact:${lead.id}` : null, { phone: client?.phone ?? '', email: client?.email ?? '', address: client?.address ?? '' })
  const contact = contactDraft.form
  const setContact = contactDraft.update
  const editingContact = contactEditor.open || contactDraft.dirty
  const [savingContact, setSavingContact] = useState(false)
  const [emailError, setEmailError] = useState('')
  const phoneField = useRef<HTMLInputElement>(null)
  const emailField = useRef<HTMLInputElement>(null)
  const addressField = useRef<HTMLInputElement>(null)
  const addPhoneButton = useRef<HTMLButtonElement>(null)
  const addEmailButton = useRef<HTMLButtonElement>(null)
  const addAddressButton = useRef<HTMLButtonElement>(null)
  const contactFields = { phone: phoneField, email: emailField, address: addressField }
  function editContact(field: keyof typeof contactFields, from: () => HTMLElement | null) {
    hapticTap()
    contactEditor.openAt(() => contactFields[field].current, from)
  }
  // Closed, focus goes back to the Add tile that opened the editor. When
  // that tile is gone (a number was added, so it is Call now) or the
  // editor came from Edit contact further down, it goes to the lead's
  // name, just above what was saved, rather than scrolling away from it.
  function closeContact(settle: () => void) {
    setEmailError('')
    // Saved, or cancelled: either way nothing of it is left unsaved.
    saySaveWorked('contact')
    contactEditor.close({ settle, fallback: () => titleRef.current })
  }
  async function saveContact() {
    if (!lead?.client_id || savingContact) return
    if (contact.email.trim() && !isEmail(contact.email)) {
      setEmailError('Enter an email like name@example.com.')
      emailField.current?.focus()
      return
    }
    const patch = contactChanges(client, contact)
    if (Object.keys(patch).length === 0) { closeContact(contactDraft.discard); return }
    setSavingContact(true)
    try {
      await updateLeadClient(lead.client_id, patch)
    } catch (e) {
      // The editor stays open with what was typed.
      saySaveFailed('contact', plainError(e, 'Try again.'))
      return
    } finally {
      setSavingContact(false)
    }
    queryClient.setQueryData<LeadRow | null>(leadKey(lead.id), (prev) => (prev?.fh_clients ? { ...prev, fh_clients: { ...prev.fh_clients, ...patch } } : prev))
    // Everywhere else this client shows: the Leads list, the client's own
    // page and list, the quotes that carry the client, and Today.
    invalidateLeads(lead.id)
    for (const key of [['clientDetail', lead.client_id], ['clients'], ['quotes'], ['quote']]) void queryClient.invalidateQueries({ queryKey: key })
    void queryClient.invalidateQueries({ queryKey: homeDashboardKey(user?.id).slice(0, 2) })
    closeContact(contactDraft.done)
  }

  if (leadQuery.isPending) {
    return (
      <div className="fhl">
        <header className="fhl-head">
          <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
          <span className="fhl-head__kind">Lead</span>
        </header>
        <div className="fhl-body"><RecordLoading noun="lead" id={id} onRetry={() => { void leadQuery.refetch() }} /></div>
      </div>
    )
  }

  if (leadQuery.isError) {
    return (
      <div className="fhl">
        <header className="fhl-head">
          <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
          <span className="fhl-head__kind">Lead</span>
        </header>
        <div className="fhl-body">
          <DataErrorState
            title="Couldn't load this lead"
            message="Check your connection and try again."
            actionLabel="Try again"
            onRetry={() => { void leadQuery.refetch() }}
          />
        </div>
      </div>
    )
  }

  // Not a lead row: an old contact id, or a live job. The old screen
  // knows what to do with both.
  if (!lead) return <>{fallback}</>

  // Where the lead stands decides its chip and its one gold button
  // (flows-sales-12). A lead whose quote has a job became that job
  // (flows-sales-8): it says so, opens the job, and no longer offers
  // Schedule visit, a follow up or Mark lost.
  const lost = lead.status === 'lost'
  const quoted = lead.status === 'quoted'
  const jobId = jobsByLead([lead], quotesQuery.data).get(lead.id) ?? null
  const jobQuoteId = jobId ? quotesQuery.data?.find((q) => q.job_id === jobId && (q.lead_id === lead.id || q.id === lead.quote_id))?.id ?? lead.quote_id : null
  // Any visit counts, ahead, under way or done: after a visit the next
  // step is the quote, and a second visit is never one tap away.
  const picked = pickLeadVisit(visitQuery.data, new Date())
  const stage = leadStage(lead, { jobId, hasVisit: !!picked })
  // The stage rests on two reads that land after the lead: its quotes and
  // its next visit. Until both are back, the gold button holds its place
  // with no label to press, so a tap never books a second visit or lands
  // on an action the lead has moved past.
  const settling = stageRead !== lead.id
  // A lead with a quote is part of a deal's record and is kept. Deleting
  // would quietly drop a quote's link to it, so the lead must be known to
  // have none: while its quotes cannot be read, Delete lead waits.
  const canDelete = !settling && stage !== 'job' && !lead.quote_id && quotesQuery.isSuccess && !quotesQuery.data.some((q) => q.lead_id === lead.id)
  const deleteButton = canDelete && (
    <Button
      variant={deleteTap.armed ? 'destructive' : 'quiet'}
      size="md"
      disabled={deleting}
      aria-live="polite"
      onClick={() => { hapticTap(); deleteTap.tap(() => { void removeLead() }) }}
    >
      {deleteTap.armed ? 'Tap again to delete' : 'Delete lead'}
    </Button>
  )
  // A lead that became a job or was lost shows only a visit still ahead,
  // which may want cancelling; one under way or done is history there.
  const visit = picked && (picked.when === 'ahead' || (stage !== 'job' && stage !== 'lost')) ? picked : null
  // The agent buttons: agents on for the company, a role that may act, a company and a client to act on.
  const agentOrg = lead.org_id ?? (typeof orgScope === 'string' ? orgScope : null)
  const agents = agentsOn === true && canSeeFinancials(role) && agentOrg && lead.client_id
    ? { orgId: agentOrg, clientId: lead.client_id, name: client?.name?.trim() || leadName(lead) }
    : null
  const statusChip = stage === 'job'
    ? <Chip label="Became a job" tone="success" />
    : lost
      ? <Chip label="Lost" tone="neutral" />
      : quoted && !quotesQuery.isLoading
        ? <Chip label="Quoted" tone="success" />
        : null
  const notesList = notesQuery.data ?? []

  return (
    <div className="fhl">
      <header className="fhl-head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
        <span className="fhl-head__kind">Lead</span>
        <SyncPill className="fhl-head__sync" failed={anyFailed} />
      </header>

      <div className="fhl-body">
        <section className="fhl-who" aria-label="Who">
          <div className="fhl-who__top">
            <h1 className="fhl-title" ref={titleRef} tabIndex={-1}>{leadName(lead)}</h1>
            {statusChip}
          </div>
          {editingContact ? (
            <div className="fhl-edit">
              {contactDraft.restored && <DraftRestored onDiscard={() => closeContact(contactDraft.discard)} />}
              <Field ref={phoneField} label="Phone" type="tel" inputMode="tel" autoComplete="off" value={contact.phone} onChange={(e) => setContact((c) => ({ ...c, phone: e.target.value }))} />
              <Field ref={emailField} label="Email" type="email" inputMode="email" autoComplete="off" value={contact.email} error={emailError} onChange={(e) => { setEmailError(''); setContact((c) => ({ ...c, email: e.target.value })) }} />
              <Field ref={addressField} label="Address" autoComplete="off" value={contact.address} helper="Saved to the customer, so quotes and jobs see it too." onChange={(e) => setContact((c) => ({ ...c, address: e.target.value }))} />
              <div className="fhl-line__actions">
                <Button variant="primary" size="md" loading={savingContact} onClick={() => { void saveContact() }}>Save contact</Button>
                <Button variant="quiet" size="md" onClick={() => closeContact(contactDraft.discard)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <>
              {/* What is on file, one fact a line. The email never breaks
                  inside a word: too long for the phone, it ends in an
                  ellipsis (craft-phone-r3). */}
              <div className="fhl-facts">
                {phone
                  ? <p className="fhl-fact">{formatPhone(phone)}</p>
                  : <p className="fhl-muted">No phone number yet.</p>}
                {email && <p className="fhl-fact fhl-fact--one" title={email}>{email}</p>}
                {address
                  ? <p className="fhl-fact">{address}</p>
                  : <p className="fhl-muted">No address yet.</p>}
              </div>
              {/* Call, Text, Email and Directions: one row of icons with
                  their words, as on the job, so the next step stays on the
                  first screen. With nothing on file a tile adds it here. */}
              <ul className="fhl-quick" aria-label="Contact">
                <li>
                  <ContactTile
                    icon={Phone} label="Call" href={phone ? `tel:${phone}` : undefined} missing="Call, no phone on file"
                    add={lead.client_id ? { label: 'Add phone', ref: addPhoneButton, onClick: () => editContact('phone', () => addPhoneButton.current) } : undefined}
                  />
                </li>
                <li>
                  <ContactTile icon={MessageSquare} label="Text" href={phone ? `sms:${phone}` : undefined} missing="Text, no phone on file" />
                </li>
                <li>
                  <ContactTile
                    icon={Mail} label="Email" href={email ? `mailto:${email}` : undefined} missing="Email, no email on file"
                    add={lead.client_id ? { label: 'Add email', ref: addEmailButton, onClick: () => editContact('email', () => addEmailButton.current) } : undefined}
                  />
                </li>
                <li>
                  <ContactTile
                    icon={Navigation} label="Directions" href={address ? navigateHrefHere(address) : undefined} external missing="Directions, no address on file"
                    add={lead.client_id ? { label: 'Add address', ref: addAddressButton, onClick: () => editContact('address', () => addAddressButton.current) } : undefined}
                  />
                </li>
              </ul>
            </>
          )}
        </section>

        {agents && <CallOutcome {...agents} onLeadChanged={() => invalidateLeads(lead.id)} />}

        <section className="fhl-section" aria-labelledby="fhl-need-title">
          <div className="fhl-section__head">
            <h2 className="fhl-section__title" id="fhl-need-title">What they need</h2>
            {/* On the heading's line, as a quiet word, so it adds no row of
                its own between the contact and the next step. */}
            {!editing && <Button ref={editDetailsButton} variant="quiet" size="mini" className="fhl-section__edit" onClick={startEditing}>Edit details</Button>}
          </div>
          {editing ? (
            <div className="fhl-edit">
              {detailsDraft.restored && <DraftRestored onDiscard={cancelEditing} />}
              <Field ref={needField} label="What they need" value={details.title} onChange={(e) => setDetails((d) => ({ ...d, title: e.target.value }))} />
              <Choices label="Job type" options={JOB_TYPES} value={details.job_type} onChange={(v) => setDetails((d) => ({ ...d, job_type: v }))} />
              <Choices label="Source" options={LEAD_SOURCES} value={details.source} onChange={(v) => setDetails((d) => ({ ...d, source: v }))} />
              <div className="fhl-line__actions">
                <Button variant="primary" size="md" loading={busy} onClick={() => { void saveDetails() }}>Save details</Button>
                <Button variant="quiet" size="md" onClick={cancelEditing}>Cancel</Button>
              </div>
            </div>
          ) : (
            <>
              <p className="fhl-need">{leadNeed(lead)}</p>
              {(lead.job_type || lead.source || lead.referred_by) && (
                <p className="fhl-muted">
                  {[lead.job_type, lead.source && `From ${lead.source}`, lead.referred_by && lead.referred_by !== lead.source && `Referred by ${lead.referred_by}`]
                    .filter(Boolean)
                    .join('. ')}
                </p>
              )}
            </>
          )}
        </section>

        {visit && (
          <section className="fhl-section fhl-visit" aria-label={VISIT_HEADING[visit.when]}>
            <h2 className="fhl-section__title">{VISIT_HEADING[visit.when]}</h2>
            <p className="fhl-visit__when">
              <span className="fhl-visit__day">{visitDay(visit.at)}</span>
              <span className="fhl-visit__time">{visitTime(visit.at)}</span>
            </p>
            {visit.visit.title && !DEFAULT_VISIT_TITLES.has(visit.visit.title) && (
              <p className="fhl-muted">{visit.visit.title}</p>
            )}
            <span className="fhl-line__actions">
              <Button variant="secondary" size="mini" to={`/schedule/${encodeURIComponent(visit.visit.id)}/edit`}>Change</Button>
              {visit.when === 'ahead' && (
                <Button
                  variant={cancelVisitTap.armed ? 'destructive' : 'quiet'}
                  size="mini"
                  disabled={cancelling}
                  aria-live="polite"
                  onClick={() => { hapticTap(); cancelVisitTap.tap(() => { void cancelVisit(visit.visit.id) }) }}
                >
                  <SteadyLabel armed={cancelVisitTap.armed} rest="Cancel visit" armedLabel="Tap again to cancel" />
                </Button>
              )}
            </span>
          </section>
        )}

        {stage !== 'lost' && (
          <div className="fhl-actions">
            {settling ? (
              <Button variant="primary" size="lg" block loading>Next step</Button>
            ) : stage === 'job' && jobId ? (
              <>
                <Button variant="primary" size="lg" block icon={HardHat} to={recordRoute('job', jobId)}>
                  Open the job
                </Button>
                {jobQuoteId && (
                  <Button variant="secondary" size="lg" block icon={FileText} to={recordRoute('quote', jobQuoteId)}>
                    Open the quote
                  </Button>
                )}
              </>
            ) : stage === 'quoted' && lead.quote_id ? (
              <>
                <Button variant="primary" size="lg" block icon={FileText} to={recordRoute('quote', lead.quote_id)}>
                  Open the quote
                </Button>
                {!picked && (
                  <Button variant="secondary" size="lg" block icon={CalendarPlus} to={scheduleEstimateRoute(lead.id)}>
                    Schedule visit
                  </Button>
                )}
              </>
            ) : stage === 'visit' ? (
              <Button variant="primary" size="lg" block icon={FileText} to={newRecordRoute('quote', { lead: lead.id })}>
                Quote this
              </Button>
            ) : (
              <>
                <Button variant="primary" size="lg" block icon={CalendarPlus} to={scheduleEstimateRoute(lead.id)}>
                  Schedule visit
                </Button>
                <Button variant="secondary" size="lg" block icon={FileText} to={newRecordRoute('quote', { lead: lead.id })}>
                  Quote this
                </Button>
              </>
            )}
          </div>
        )}

        {agents && <TakeOver {...agents} />}

        {stage !== 'lost' && stage !== 'job' && !(settling && quoted) && (
          <section className="fhl-section" aria-labelledby="fhl-follow-title">
            <h2 className="fhl-section__title" id="fhl-follow-title">Follow up</h2>
            {!lead.follow_up_on && <p className="fhl-muted">No follow up set.</p>}
            <Field
              type="date"
              label="Follow up on"
              value={lead.follow_up_on ?? ''}
              onChange={(e) => { void patchLead({ follow_up_on: e.target.value || null }) }}
            />
            <DateChips label="Quick dates" picks={FOLLOW_UP_PRESETS} value={lead.follow_up_on ?? ''} disabled={busy} onPick={(day) => { hapticTap(); void patchLead({ follow_up_on: day }) }} />
            {lead.follow_up_on && (
              <span className="fhl-line__actions">
                <Button
                  variant="secondary"
                  size="md"
                  disabled={busy}
                  onClick={() => { hapticTap(); void followUpDone() }}
                >
                  Follow up done
                </Button>
              </span>
            )}
          </section>
        )}

        {/* Correcting the contact and the rest of the customer (its name,
            other work, what it owes) sit here, under the next step, not
            above it (craft-phone-r3). The heading names it; the section
            takes no label of its own, so nothing on the lead is labelled
            Customer as the create screens' customer field is. */}
        {lead.client_id && (
          <section className="fhl-section">
            <h2 className="fhl-section__title">Customer</h2>
            <span className="fhl-line__actions">
              {!editingContact && <Button variant="secondary" size="md" onClick={() => editContact('phone', () => titleRef.current)}>Edit contact</Button>}
              <Button variant="secondary" size="md" to={recordRoute('client', lead.client_id)}>Open the customer</Button>
            </span>
          </section>
        )}

        <section className="fhl-section">
          {notesRestored && <DraftRestored onDiscard={discardNotes} />}
          <Field
            multiline
            label="Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => { void saveNotes() }}
            placeholder="What they said, what to bring, what to check"
            helper="Saves as you type."
            rows={4}
          />
        </section>

        {notesList.length > 0 && (
          <section className="fhl-section" aria-label="Earlier notes">
            <h2 className="fhl-section__title">Earlier notes</h2>
            <ul className="fhl-notes">
              {notesList.map((n) => (
                <li key={n.id} className="fhl-note">
                  <p className="fhl-note__text">{n.text}</p>
                  <p className="fhl-note__when">{noteDay(n.created_at)}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {stage === 'lost' && (
          <div className="fhl-lost">
            <Button variant="secondary" size="md" disabled={busy} onClick={() => { hapticTap(); void patchLead({ status: 'open' }) }}>
              Reopen
            </Button>
            {deleteButton}
          </div>
        )}

        {stage !== 'lost' && stage !== 'job' && !settling && (
          <div className="fhl-lost">
            <Button
              variant={armed ? 'destructive' : 'quiet'}
              size="md"
              onClick={() => { void handleMarkLost() }}
              disabled={losing}
            >
              {armed ? 'Tap again to mark lost' : 'Mark lost'}
            </Button>
            {deleteButton}
          </div>
        )}
      </div>
    </div>
  )
}
