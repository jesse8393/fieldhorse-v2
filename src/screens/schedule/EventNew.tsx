// The event screen (PHASE9_PLAN Task 13, SPEC D57, D60): /schedule/new adds
// a visit, /schedule/:eventId/edit changes one. It took the place of the
// Add event sheet. The visit belongs to one record, a job (?job=, writes
// contact_id), a lead (?lead=, writes lead_id) or a quote (?quote=, writes
// quote_id), picked from one list of the three kinds. A lead's estimate
// comes prefilled: the title reads Estimate and the where line carries the
// client's name and address. Saving goes back to where the person came
// from, the Schedule when there is nowhere to go back to.
//
// The edit screen is also where a visit is opened from the Schedule
// (craft-phone-4): it links to the job, lead or quote the visit is for,
// and Delete lives at the bottom of it, confirmed by a second tap.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronRight, Plus } from 'lucide-react'
import { Button, Field, Icon, Row, SkeletonRows } from '../../components/fh'
import CreateShell, { Choices } from '../new/CreateShell.tsx'
import RecordGone from '../ContactDetail/RecordGone.tsx'
import DraftRestored from '../../components/DraftRestored.tsx'
import RecordPicker from '../../components/RecordPicker.tsx'
import CrewAllocation from './CrewAllocation.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { eventAssignees, canAllocateCrew, allocationConflicts, fetchAllocationEvents, allocationWriteError, refusedAsBookedDuringVisit, doubleBookingStillRefused, conflictKey } from '../../lib/scheduleAllocation.ts'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { useOrgScope } from '../../lib/orgScope.ts'
import { dropScheduleEvent, useCompanyJobs, useLeads, useQuotes, type JobRow, type LeadRow, type QuoteRow } from '../../lib/queries.ts'
import { createScheduleEvents, invalidateVisitReads } from '../../lib/scheduleWrite.ts'
import { toastError, toastSuccess, toastUndo } from '../../lib/toast.ts'
import { useArmedId } from '../../lib/secondTap.ts'
import { recordRoute } from '../../lib/records.ts'
import type { Database } from '../../lib/database.types.ts'
import { todayYmd, toYmd, dateAndTime, timeOfDay } from '../../lib/dates.ts'
import { localDateTimeMs, eventDurationMs, scheduleOccurrences } from '../../lib/scheduleDates.ts'
import { isMovedStage } from '../../lib/stages.ts'
import { jobLabel } from '../../lib/scheduleBoard.ts'
import { leadName } from '../../lib/leadsView.ts'
import { ALL_DAY, LENGTHS, allDayLine, endsLine, endsOnAnotherDay, isAllDay, lengthLabel, minutesBetween, newVisitStart, timeAfter, visitLinkOptions } from './eventForm.ts'
import DateChips from '../new/DateChips.tsx'
import { hapticMedium } from '../../lib/haptics.ts'
import { countNoun } from '../../lib/format.ts'
import { useEditDraft } from '../../lib/useEditDraft.ts'
import { leaveScheduleJump } from './scheduleJump.ts'
import { useGoBack } from '../../lib/useGoBack.ts'
import { syncClientContact } from '../../lib/clients.ts'
import './schedule-event.css'
import { plainError } from '../../lib/serviceErrors.ts'

type Kind = 'job' | 'lead' | 'quote'
type Link = { kind: Kind; id: string } | null

type EventDraft = {
  title: string
  titleTyped: boolean
  where: string
  whereTyped: boolean
  date: string
  time: string
  link: Link
  repeat: 'once' | 'series'
  every: string
  occurrences: string
  duration: string
  /** Other was picked: the length is an exact end time, not a chip. */
  lengthOther?: boolean
  assignedIds: string[]
}

// The whole row as the database holds it, so a deleted visit can be put
// back exactly as it was.
type EventRow = Database['public']['Tables']['fh_schedule']['Row']

const REPEAT = [
  { value: 'once', label: 'One time' },
  { value: 'series', label: 'Recurring series' }
]

function linkValue(link: Link): string {
  return link ? `${link.kind}:${link.id}` : ''
}

function parseLink(value: string): Link {
  const i = value.indexOf(':')
  if (i < 1) return null
  const kind = value.slice(0, i)
  if (kind !== 'job' && kind !== 'lead' && kind !== 'quote') return null
  return { kind, id: value.slice(i + 1) }
}

function linkFromRow(row: EventRow): Link {
  if (row.contact_id) return { kind: 'job', id: row.contact_id }
  if (row.lead_id) return { kind: 'lead', id: row.lead_id }
  if (row.quote_id) return { kind: 'quote', id: row.quote_id }
  return null
}

async function fetchEvent(id: string, userId: string, orgId: string | null): Promise<EventRow | null> {
  const query = supabase
    .from('fh_schedule')
    .select('*')
    .eq('id', id)
  const { data, error } = await (orgId ? query.eq('org_id', orgId) : query.eq('user_id', userId)).maybeSingle()
  if (error) throw error
  return (data as EventRow | null) ?? null
}

export default function EventNew() {
  const { eventId } = useParams()
  const { user } = useAuth()
  const orgScope = useOrgScope(user?.id)
  const [eventState, setEventState] = useState<{ status: 'loading' | 'ready' | 'missing' | 'failed'; row: EventRow | null }>(
    () => ({ status: eventId ? 'loading' : 'ready', row: null })
  )
  const [attempt, setAttempt] = useState(0)
  const goBack = useGoBack('/schedule')

  useEffect(() => {
    if (!eventId || !user?.id || orgScope === undefined) return
    let alive = true
    setEventState({ status: 'loading', row: null })
    fetchEvent(eventId, user.id, orgScope)
      .then((row) => { if (alive) setEventState({ status: row ? 'ready' : 'missing', row }) })
      .catch(() => { if (alive) setEventState({ status: 'failed', row: null }) })
    return () => { alive = false }
  }, [eventId, attempt, user?.id, orgScope])

  // A visit that is gone says so in the words every record uses, with Back
  // and one way to the Schedule, and no form under it (nav-copy-m1). A
  // failed read is not proof it is gone, so that offers Try again.
  if (orgScope !== undefined && eventId && (eventState.status === 'missing' || eventState.status === 'failed')) {
    return (
      <RecordGone
        noun="visit"
        listName="Schedule"
        listPath="/schedule"
        onBack={goBack}
        failed={eventState.status === 'failed'}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    )
  }

  // Do not mount a writable form under a temporary personal scope. Its
  // workspace key would change when membership resolves and erase input.
  if (orgScope === undefined || (eventId && eventState.status !== 'ready')) {
    return (
      <CreateShell
        title={eventId ? 'Edit visit' : 'Add visit'}
        saveLabel={eventId ? 'Save changes' : 'Save visit'}
        backTo="/schedule"
        saveDisabled
        onSave={() => {}}
      >
        <SkeletonRows rows={4} label={orgScope === undefined ? 'Loading your workspace' : 'Loading the visit'} />
      </CreateShell>
    )
  }

  return <EventForm key={`${orgScope || 'personal'}:${eventState.row?.id ?? 'new'}`} event={eventState.row} />
}

/** The same words, whatever the case and the spaces around them. */
function sameWords(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function newId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  // Older browsers: a version 4 shaped id from Math.random.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

function EventForm({ event }: { event: EventRow | null }) {
  const editing = !!event
  const navigate = useNavigate()
  const { user } = useAuth()
  const [params] = useSearchParams()
  // Opened from the Schedule, which Back and Save return to.
  const fromSchedule = !!(useLocation().state as { fromSchedule?: boolean } | null)?.fromSchedule
  const orgScope = useOrgScope(user?.id)
  const membership = useMembership()
  const mayAllocate = canAllocateCrew(membership.role)
  const queryClient = useQueryClient()
  const invalidateSchedule = () => invalidateVisitReads(queryClient)

  // The three kinds of record a visit can belong to (D53).
  const jobsQuery = useCompanyJobs()
  const leadsQuery = useLeads(membership.canSeeFinancials ? user?.id : undefined)
  const quotesQuery = useQuotes(membership.canSeeFinancials ? user?.id : undefined)
  const jobs = useMemo<JobRow[]>(
    () => ((jobsQuery.data ?? []) as JobRow[]).filter((j) => !isMovedStage(j.stage) && j.stage !== 'lost'),
    [jobsQuery.data]
  )
  const leads = useMemo<LeadRow[]>(() => membership.canSeeFinancials ? (leadsQuery.data ?? []).filter((l) => l.status !== 'lost') : [], [leadsQuery.data, membership.canSeeFinancials])
  const quotes = useMemo<QuoteRow[]>(() => membership.canSeeFinancials ? (quotesQuery.data ?? []).filter((q) => q.status !== 'lost') : [], [quotesQuery.data, membership.canSeeFinancials])

  const presetLink: Link = useMemo(() => {
    if (event) return linkFromRow(event)
    const job = params.get('job')
    const lead = params.get('lead')
    const quote = params.get('quote')
    if (job) return { kind: 'job', id: job }
    if (lead) return { kind: 'lead', id: lead }
    if (quote) return { kind: 'quote', id: quote }
    return null
  }, [event, params])

  const start = event?.start_at ? new Date(event.start_at) : null
  // Schedule visit on a lead opens filled in (D60), under that name.
  const estimate = !event && presetLink?.kind === 'lead'
  // A visit for a lead or a quote is a sales call: crew and repeat stay
  // folded away until asked for, so what, when and who fit the first
  // screen (flows-sales-11).
  const salesVisit = !event && (presetLink?.kind === 'lead' || presetLink?.kind === 'quote')
  // A new visit starts on the day picked on the Schedule (?date=), at the
  // hour clicked on the desktop board (&time=), or at the next whole hour
  // rather than a time already gone (OPS-10); a sales call after noon,
  // with no day picked, tomorrow morning (flows-sales-11).
  const [initialWhen] = useState(() => start ? { date: toYmd(start), time: start.toTimeString().slice(0, 5) } : newVisitStart(params.get('date'), params.get('time'), new Date(), { salesCall: salesVisit }))
  // The form is kept on the device until it is saved (D23), like every
  // other create screen: a new visit per record it was opened for, an edit
  // per event, dropped when the event was saved differently since. An hour
  // clicked on the desktop board is a visit of its own, so a visit left
  // unsaved at another hour never brings its time to this one, and comes
  // back when its own hour is clicked again (craft-wide-11).
  const slot = !event && params.get('time') ? `@${initialWhen.date}T${initialWhen.time}` : ''
  const form = useEditDraft<EventDraft>(event ? `edit:event:${event.id}` : `event:${linkValue(presetLink) || 'new'}${slot}`, {
    title: event?.title || params.get('title') || (presetLink?.kind === 'lead' ? 'Quote visit' : ''),
    // A title the person typed, or one that came with the event or the
    // link, is never replaced by the linked job's name.
    titleTyped: !!(event?.title || params.get('title')),
    where: event?.description || '',
    // The where line follows the linked record until the person types one.
    whereTyped: !!event?.description,
    date: initialWhen.date,
    time: initialWhen.time,
    link: presetLink,
    repeat: 'once',
    every: '7',
    occurrences: '5',
    duration: String(eventDurationMs(event) / 60_000),
    lengthOther: false,
    assignedIds: eventAssignees(event)
  }, event ? {} : { from: 'new' })
  const { title, titleTyped, where, whereTyped, date, time, link, repeat, every, occurrences, duration, lengthOther, assignedIds } = form.form
  // A length is picked from chips (forms-12); one that is no chip's length
  // shows its exact end time under Other.
  const minutes = Number(duration)
  const allDay = !lengthOther && isAllDay(time, minutes)
  const otherLength = !!lengthOther || (!allDay && !lengthLabel(minutes))
  const pastDate = !!date && date < todayYmd()
  const { set, follow } = form
  const [saving, setSaving] = useState(false)
  // Open when a kept draft already has crew or a series in it.
  const [extrasOpen, setExtrasOpen] = useState(() => !salesVisit || assignedIds.length > 0 || repeat === 'series')
  const crewRef = useRef<HTMLDivElement>(null)
  // The visits in the way the crew list has shown. Someone booked on one of
  // them is booked on both when Save is tapped (flows-ops-19); one the list
  // has not shown, booked since it was read, is named before anything saves.
  const seenClashes = useRef(new Set<string>())
  // Who is ticked while on another visit at this time, as the crew list
  // names them, for a database that still refuses it.
  const doubleBooked = useRef<string[]>([])
  const [crewRefresh, setCrewRefresh] = useState(0)
  const [errors, setErrors] = useState<{ title?: string; when?: string; duration?: string; recurrence?: string; save?: string }>({})

  // The record the saved visit is for, one tap away (OPS-17). It follows
  // the visit as saved, not a link picked on this screen and not saved yet.
  const savedLink = event ? linkFromRow(event) : null
  const savedRecord = (() => {
    if (!savedLink) return null
    if (savedLink.kind !== 'job' && !membership.canSeeFinancials) return null
    const job = savedLink.kind === 'job' ? jobs.find((j) => j.id === savedLink.id) : null
    const lead = savedLink.kind === 'lead' ? leads.find((l) => l.id === savedLink.id) : null
    const quote = savedLink.kind === 'quote' ? quotes.find((q) => q.id === savedLink.id) : null
    const name = job ? jobLabel(job) : lead ? leadName(lead) : quote ? (quote.fh_clients?.name?.trim() || quote.title || '') : ''
    const address = job ? job.address : lead ? lead.fh_clients?.address : quote ? quote.fh_clients?.address : null
    return { kind: savedLink.kind, to: recordRoute(savedLink.kind, encodeURIComponent(savedLink.id)), name, address: address?.trim() || '' }
  })()

  // Deleting asks with a second tap on the same button (D57). One visit of
  // a recurring series is removed alone; the whole series has its own
  // button, which says how many visits it removes (OPS-03).
  const deleteTap = useArmedId()
  const seriesId = event?.recurring || null
  const seriesCountQuery = useQuery({
    queryKey: ['schedule', 'seriesCount', seriesId],
    enabled: !!seriesId && mayAllocate,
    queryFn: async () => {
      const { data, error } = await supabase.from('fh_schedule').select('id').eq('recurring', seriesId as string)
      if (error) throw error
      return (data ?? []).length
    }
  })
  const seriesWhat = seriesCountQuery.data && seriesCountQuery.data > 1 ? `all ${seriesCountQuery.data} visits` : 'every visit in this series'

  // Which delete is on its way. From the confirming tap until the answer
  // the button shows it is working and takes no more taps, and nothing
  // else on the screen can be saved or deleted (states-18).
  const [deleting, setDeleting] = useState<'event' | 'series' | null>(null)

  // Removes this visit, or every visit of its series, and offers Undo.
  // The rows the database hands back are what Undo puts back, ids and all.
  async function remove(what: 'event' | 'series') {
    if (!event || deleting || saving) return
    setDeleting(what)
    try {
      const request = supabase.from('fh_schedule').delete()
      // Matched by id or series only: RLS scopes the company, and asking
      // for the rows back turns a delete of nothing into a visible failure.
      const { data: removed, error } = await (what === 'series' && seriesId ? request.eq('recurring', seriesId) : request.eq('id', event.id)).select('*')
      if (error) throw error
      if (!removed?.length) throw new Error(what === 'series' ? 'This series was not removed. Refresh and try again.' : 'This visit was not removed. Refresh and try again.')
      form.done()
      for (const row of removed) dropScheduleEvent(queryClient, row.id)
      hapticMedium()
      const n = removed.length
      toastUndo(what === 'series' ? `Series deleted, ${n} ${countNoun(n, 'visit')}` : 'Visit deleted', {
        description: event.title || 'Tap Undo to restore',
        // It goes back to the list next, and the Undo goes with it.
        forNextScreen: true,
        onUndo: async () => {
          const { error: undoError } = await supabase.from('fh_schedule').insert(removed)
          if (undoError) { toastError("Couldn't undo", plainError(undoError, 'Try again.')); return }
          invalidateSchedule()
          toastSuccess('Restored', event.title || '')
        }
      })
      goBack()
    } catch (e) {
      // The button comes back, with the reason.
      setDeleting(null)
      toastError("Couldn't delete", plainError(e, 'Try again.'))
    }
  }

  // A visit linked to a job is named after the job until a title is typed.
  useEffect(() => {
    if (titleTyped || link?.kind !== 'job') return
    const job = jobs.find((j) => j.id === link.id)
    if (job) follow({ title: jobLabel(job) })
  }, [link, jobs, titleTyped, follow])

  // The customer a lead or a quote is for. With no address on file, the
  // place typed on this screen is their address, and it is saved to them
  // as well, so the lead, the quote and the job made later all show it
  // (flows-sales-10).
  const linkedCustomer = useMemo(() => {
    const row = link?.kind === 'lead' ? leads.find((l) => l.id === link.id) : link?.kind === 'quote' ? quotes.find((q) => q.id === link.id) : null
    if (!row?.client_id) return null
    return { id: row.client_id, name: row.fh_clients?.name?.trim() || '', address: row.fh_clients?.address?.trim() || '' }
  }, [link, leads, quotes])
  const addressForCustomer = !!linkedCustomer && !linkedCustomer.address

  // An older visit's where line can hold the customer's name, typed on the
  // old screen. A name is no place: the field opens with the customer's
  // address instead, or empty, and Save never keeps the name as the place
  // (flows-sales-10). Once, and only while the field still holds it.
  const nameCleared = useRef(false)
  useEffect(() => {
    const saved = event?.description || ''
    if (nameCleared.current || !linkedCustomer?.name || !sameWords(saved, linkedCustomer.name)) return
    nameCleared.current = true
    if (sameWords(where, saved)) follow({ where: linkedCustomer.address })
  }, [event, linkedCustomer, where, follow])

  // The where line follows the linked record's address until something is
  // typed (D60): the customer's for a lead or a quote, the site's for a
  // job. A place, never a person's name (flows-sales-10).
  useEffect(() => {
    if (whereTyped || !link) return
    if (link.kind === 'job') {
      const job = jobs.find((j) => j.id === link.id)
      if (job) follow({ where: job.address?.trim() || '' })
      return
    }
    const row = link.kind === 'lead' ? leads.find((l) => l.id === link.id) : quotes.find((q) => q.id === link.id)
    if (row) follow({ where: row.fh_clients?.address?.trim() || '' })
  }, [link, leads, quotes, jobs, whereTyped, follow])

  // Saves the typed place to a customer who had no address. The visit is
  // already saved by then, so a failure here says only what did not save.
  async function saveAddressToCustomer() {
    const address = where.trim()
    if (!addressForCustomer || !linkedCustomer || !address) return
    // Never a person's name as their address. A place an older visit
    // carries is saved like one typed now: the field says it saves.
    if (sameWords(address, linkedCustomer.name)) return
    try {
      await syncClientContact(linkedCustomer.id, { address })
      void queryClient.invalidateQueries({ queryKey: ['leads'] })
      void queryClient.invalidateQueries({ queryKey: ['lead'] })
      void queryClient.invalidateQueries({ queryKey: ['quotes'] })
      void queryClient.invalidateQueries({ queryKey: ['quote'] })
      void queryClient.invalidateQueries({ queryKey: ['clientDetail', linkedCustomer.id] })
    } catch (e) {
      toastError(`Couldn't save the address to ${linkedCustomer.name || 'the customer'}`, plainError(e, 'The visit is saved. Check your connection and add the address to the customer.'))
    }
  }

  const listsLoading = jobsQuery.isPending || (membership.canSeeFinancials && (leadsQuery.isPending || quotesQuery.isPending))
  const linkOptions = useMemo(() => visitLinkOptions({ jobs, leads, quotes }), [jobs, leads, quotes])

  // One id per visit for the life of the form, so a retry after a save
  // whose answer was lost writes the same rows instead of new ones.
  const visitIds = useRef<string[]>([])
  const idFor = (index: number) => (visitIds.current[index] ||= newId())

  const visitPreview = useMemo(() => scheduleOccurrences(date, time, Number(duration), repeat === 'series' ? Number(every) : 7, repeat === 'series' ? Number(occurrences) : 1), [date, time, duration, repeat, every, occurrences])

  async function save() {
    if (saving || deleting) return
    const next: typeof errors = {}
    if (!title.trim()) next.title = 'Give the visit a title.'
    const startMs = localDateTimeMs(date, time)
    if (startMs == null) next.when = 'Pick a date and a time.'
    if (!Number.isFinite(Number(duration)) || Number(duration) <= 0) next.duration = 'Pick an end time after the start.'
    else if (Number(duration) > 1440) next.duration = `A visit can be up to one full day.${editing ? '' : ' For more days, use Repeat.'}`
    if (!next.when && !next.duration && visitPreview.length === 0) {
      const validCount = Number.isInteger(Number(occurrences)) && Number(occurrences) >= 2 && Number(occurrences) <= 52
      next.recurrence = validCount && Number.isInteger(Number(every)) && Number(every) > 0
        ? 'One visit falls outside a valid local time. Choose another time or repeat interval.'
        : 'Use whole days and 2 to 52 visits.'
    }
    if (repeat === 'series' && Number(occurrences) < 2) next.recurrence = 'Choose at least two visits.'
    setErrors(next)
    if (Object.keys(next).length || startMs == null) return
    setSaving(true)
    try {
      if (orgScope === undefined || membership.loading) throw new Error('Your workspace is still loading. Try again shortly.')
      if (assignedIds.length) {
        if (!mayAllocate) throw new Error('Only an owner, admin or manager can change an assigned visit.')
        if (!orgScope) throw new Error('Choose a company before assigning crew.')
        const latest = await fetchAllocationEvents(orgScope, visitPreview)
        // A warning, never a refusal: the crew list names each visit in the
        // way, and Save books the person on both (flows-ops-19). A visit in
        // the way that the list has not shown yet is named first, and the
        // list is read again to show it; the next Save goes through.
        const unseen = allocationConflicts(visitPreview, assignedIds, latest, event?.id)
          .filter((conflict) => conflict.eventId && !seenClashes.current.has(conflictKey(conflict, visitPreview)))
        if (unseen.length) {
          for (const conflict of unseen) seenClashes.current.add(conflictKey(conflict, visitPreview))
          setCrewRefresh((n) => n + 1)
          setErrors({ save: `Someone on this visit was just booked on ${unseen[0].title} at this time. Save again to book them on both.` })
          return
        }
      }
      if (event) {
        // Update one row with the selected duration. Matched
        // by id only: RLS scopes the company, and .select('id') turns a zero
        // row update into a visible failure.
        const { data: updated, error } = await supabase.from('fh_schedule').update({
          title: title.trim(),
          description: where.trim() || null,
          contact_id: link?.kind === 'job' ? link.id : null,
          lead_id: link?.kind === 'lead' ? link.id : null,
          quote_id: link?.kind === 'quote' ? link.id : null,
          start_at: new Date(startMs).toISOString(),
          end_at: visitPreview[0].end_at,
          ...(mayAllocate && (assignedIds.length > 0 || eventAssignees(event).length > 0) ? { assigned_user_ids: assignedIds, assigned_to: assignedIds[0] || null } : {})
        }).eq('id', event.id).select('id')
        if (error) throw new Error(allocationWriteError(error))
        if (!updated?.length) throw new Error('The visit was not changed. Refresh and try again.')
        form.done()
        await saveAddressToCustomer()
        invalidateSchedule()
        hapticMedium()
        toastSuccess('Visit saved', title.trim())
        goBack(date)
        return
      }
      // One hour long by default, so the Live and Done filters have a window.
      // A series shares one id in the recurring column, so the Schedule can
      // remove the whole run at once.
      const seriesId = repeat === 'series' ? (crypto.randomUUID?.() || `series-${startMs}`) : null
      const row = (visit: { start_at: string; end_at: string }, index: number) => ({
        id: idFor(index),
        userId: user?.id as string,
        orgId: orgScope ?? null,
        contactId: link?.kind === 'job' ? link.id : null,
        leadId: link?.kind === 'lead' ? link.id : null,
        quoteId: link?.kind === 'quote' ? link.id : null,
        title,
        description: where,
        ...visit,
        recurring: seriesId,
        ...(assignedIds.length ? { assignedUserIds: assignedIds } : {})
      })
      const rows = visitPreview.map(row)
      const result = await createScheduleEvents(rows)
      if ('error' in result) throw new Error(result.error)
      form.done()
      await saveAddressToCustomer()
      invalidateSchedule()
      hapticMedium()
      toastSuccess('Visit scheduled', 'Added to schedule')
      goBack(date)
    } catch (e) {
      const stillRefused = doubleBooked.current.length > 0 && refusedAsBookedDuringVisit(e)
      const message = stillRefused
        ? doubleBookingStillRefused(doubleBooked.current)
        : plainError(e, 'The visit was not saved. Try again.', { kept: true })
      setErrors({ save: message })
      toastError(event ? "Couldn't update the visit" : "Couldn't save the visit", message)
    } finally {
      setSaving(false)
    }
  }

  // Back to where the visit was opened from. A visit saved on another day
  // than it was planned on opens that day on the Schedule, where it is
  // listed (nav-copy-11); otherwise the Schedule keeps the day it was on.
  function goBack(savedDay?: string) {
    const moved = savedDay && savedDay !== initialWhen.date ? savedDay : null
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) {
      if (moved && fromSchedule) leaveScheduleJump(moved)
      navigate(-1)
    } else navigate(moved ? `/schedule?d=${moved}` : '/schedule', { replace: true })
  }

  // A preset record that is not in the lists yet (still loading, or lost)
  // keeps its own option so the picker never shows None for it.
  const presetMissing = link && !(
    (link.kind === 'job' && jobs.some((j) => j.id === link.id))
    || (link.kind === 'lead' && leads.some((l) => l.id === link.id))
    || (link.kind === 'quote' && quotes.some((q) => q.id === link.id))
  )

  return (
    <>
    <CreateShell
      title={editing ? 'Edit visit' : estimate ? 'Schedule visit' : 'Add visit'}
      saveLabel={editing ? 'Save changes' : 'Save visit'}
      saving={saving}
      saveDisabled={!!deleting}
      error={errors.save}
      backTo="/schedule"
      onSave={save}
    >
      {savedRecord && (
        <Row
          className="fhev-record"
          title={savedRecord.name || `Linked ${savedRecord.kind}`}
          subline={savedRecord.address || undefined}
          next={<span className="fhev-record__open">Open {savedRecord.kind}<Icon icon={ChevronRight} size={18} /></span>}
          to={savedRecord.to}
          aria-label={`Open ${savedRecord.kind}${savedRecord.name ? `, ${savedRecord.name}` : ''}`}
        />
      )}
      {form.restored && <DraftRestored onDiscard={form.discard} />}
      <Field
        label="Title"
        required
        value={title}
        placeholder="Pour foundation, inspection, quote visit"
        autoComplete="off"
        error={errors.title}
        onChange={(e) => { form.patch({ title: e.target.value, titleTyped: true }); if (errors.title) setErrors({ ...errors, title: undefined }) }}
      />
      <div className="fhev-when">
        <Field label="Date" type="date" value={date} error={errors.when ? ' ' : undefined} helper={pastDate ? 'This date is in the past.' : undefined} onChange={(e) => set('date', e.target.value)} />
        <Field label="Time" type="time" value={time} error={errors.when} onChange={(e) => set('time', e.target.value)} />
      </div>
      {/* One tap dates, to book or to move a visit (forms-12, flows-ops-20). */}
      <DateChips className="fhev-quick" label="Quick dates" value={date} onPick={(day) => set('date', day)} />
      <fieldset className="fhnew-choices fhev-length">
        <legend className="fhnew-choices__label">Length</legend>
        <div className="fhnew-choices__row">
          {LENGTHS.map((length) => {
            const on = !otherLength && !allDay && minutes === length.minutes
            return (
              <button key={length.minutes} type="button" className={`fhnew-choice${on ? ' is-on' : ''}`} aria-pressed={on}
                onClick={() => form.patch({ duration: String(length.minutes), lengthOther: false })}>
                {length.label}
              </button>
            )
          })}
          {/* The working day, from its start (forms-x1). */}
          <button type="button" className={`fhnew-choice${allDay ? ' is-on' : ''}`} aria-pressed={allDay}
            onClick={() => form.patch({ time: ALL_DAY.start, duration: String(ALL_DAY.minutes), lengthOther: false })}>
            {ALL_DAY.label}
          </button>
          <button type="button" className={`fhnew-choice${otherLength ? ' is-on' : ''}`} aria-pressed={otherLength} onClick={() => form.patch({ lengthOther: true })}>
            Other
          </button>
        </div>
        {otherLength && (
          <Field label="Ends" type="time" className="fhev-length__end" value={timeAfter(time, minutes)} error={errors.duration}
            onChange={(e) => {
              const next = minutesBetween(time, e.target.value)
              if (next) form.patch({ duration: String(next), lengthOther: true })
            }} />
        )}
        {/* When the visit ends. Under Other the Ends field says it, and the
            line only adds the day when that is another one (flows-ops-20). */}
        {visitPreview[0] && (!otherLength || endsOnAnotherDay(visitPreview[0].start_at, visitPreview[0].end_at)) && (
          <p className="fhev-pick__helper fhev-length__ends">{allDay ? allDayLine() : endsLine(visitPreview[0].start_at, visitPreview[0].end_at)}</p>
        )}
      </fieldset>
      <RecordPicker id="fhev-link" label="Link to" value={linkValue(link)} onChange={(value) => set('link', parseLink(value))}
        disabled={saving} loading={listsLoading} clearLabel="None" placeholder="Search customer, project or address"
        error={jobsQuery.isError || (membership.canSeeFinancials && (leadsQuery.isError || quotesQuery.isError)) ? 'Some records could not load. Existing links remain selected.' : undefined}
        options={[
          ...(presetMissing && link ? [{ value: linkValue(link), label: `Linked ${link.kind}`, description: 'Unavailable in this list' }] : []),
          // Who, what and where; never a piece of the record's id (nav-copy-23).
          ...linkOptions
        ]} />
      <Field
        label={addressForCustomer ? 'Address' : 'Where'}
        value={where}
        placeholder={addressForCustomer ? 'Street and town' : 'Address or place'}
        helper={addressForCustomer ? `Saves to ${linkedCustomer?.name || 'this customer'}` : undefined}
        autoComplete="off"
        onChange={(e) => form.patch({ where: e.target.value, whereTyped: true })}
      />
      {!extrasOpen && (
        <div className="fhev-more">
          <Button variant="secondary" size="md" block icon={Plus} onClick={() => {
            setExtrasOpen(true)
            requestAnimationFrame(() => crewRef.current?.focus({ preventScroll: false }))
          }}>
            Add crew or repeat
          </Button>
        </div>
      )}
      {extrasOpen && <div ref={crewRef} tabIndex={-1} className="fhev-extras">
      {orgScope && <CrewAllocation orgId={orgScope} visits={visitPreview} assignedIds={assignedIds} onChange={(ids) => set('assignedIds', ids)} editingId={event?.id} disabled={saving} readOnly={!mayAllocate}
        onStartAt={(next) => set('time', next)} refresh={crewRefresh}
        onConflicts={(shown) => { for (const conflict of shown) seenClashes.current.add(conflictKey(conflict, visitPreview)) }}
        onDoubleBooked={(names) => { doubleBooked.current = names }} />}
      {!editing && (
        <>
          <Choices label="Repeat" options={REPEAT} value={repeat} onChange={(v) => set('repeat', v === 'series' ? 'series' : 'once')} />
          {repeat === 'series' && (
            <>
              <div className="fhev-when">
                <Field label="Repeat every days" type="number" inputMode="numeric" min={1} step={1} value={every} onChange={(e) => set('every', e.target.value)} />
                <Field label="Total visits" type="number" inputMode="numeric" min={2} max={52} step={1} value={occurrences} error={errors.recurrence} onChange={(e) => set('occurrences', e.target.value)} />
              </div>
              <section className="fhev-preview" aria-label="Recurring visit preview">
                <p>{visitPreview.length} {countNoun(visitPreview.length, 'visit')} in all, including this date. Every {every || '?'} days.</p>
                <ol>{visitPreview.map((visit) => <li key={visit.start_at}>{dateAndTime(visit.start_at, { weekday: true })} until {timeOfDay(visit.end_at)}</li>)}</ol>
              </section>
            </>
          )}
        </>
      )}
      </div>}
    </CreateShell>
    {event && mayAllocate && (
      <section className="fhev-danger" aria-label="Delete this visit">
        <Button variant="destructive" block loading={deleting === 'event'} disabled={deleting === 'series' || saving}
          onClick={() => deleteTap.tap('event', () => { void remove('event') })}>
          {deleteTap.armedId === 'event' ? 'Tap again to delete' : 'Delete visit'}
        </Button>
        {seriesId && (
          <Button variant="destructive" block loading={deleting === 'series'} disabled={deleting === 'event' || saving}
            onClick={() => deleteTap.tap('series', () => { void remove('series') })}>
            {deleteTap.armedId === 'series' ? `Tap again to delete ${seriesWhat}` : `Delete ${seriesWhat}`}
          </Button>
        )}
      </section>
    )}
    </>
  )
}
