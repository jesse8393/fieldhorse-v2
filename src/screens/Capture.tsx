// src/screens/Capture.tsx
//
// Universal Capture, the one gesture that replaces navigating the app
// to do data entry. It is the screen /capture (Phase 9, Task 14, SPEC
// D57): the dock coin, the sidebar's Capture row, Cmd or Ctrl+J and the
// command palette all navigate here; openCapture({ jobId }) in
// lib/captureAttach.ts opens it attached to the job on screen (?job=).
// The contractor says it, types it, or snaps a receipt; Claude routes it
// into the right action (note, task, payment, expense, schedule, lead)
// matched to the right record; the operator confirms each editable card;
// one tap writes it through the same helpers the rest of the app uses.
//
// Trust rules (docs/NORTH_STAR.md): the model proposes and the person
// confirms, so nothing writes before Save. normalizeIntent() checks the
// model's reply against the roster, and an attached job only joins that
// roster and fills job_id when the model left it empty.
//
// Failure philosophy: capture must never lose words. AI down, offer
// "save as note". No signal, queue in the offline outbox and sync as a
// note (on the job the screen was opened on) when the connection returns.
//
// After Save the screen goes back to where it was opened from and
// refreshes what the capture changed (refreshAfterCapture), so a note
// taken on a job page shows on that job's Spine at once.
//
// The roster the model matches against lists jobs, leads and quotes by
// kind. A lead or quote is matched through the contact row it was moved
// from (D56), so what the capture writes lands on a row that exists.
//
// Layout (SPEC.md 9.5, base/capture.jpg): Back and the title Capture in
// the header; a voice panel on the tray (microphone, text, File it, then
// Heard, Filed as chips, the job line with Change, Save and Edit); and the
// "Or start with" rows into flows that already exist. The Lead and Quote
// rows carry the dictated text along as ?text=; the Note and Miles rows
// carry the job Capture was opened on.
//
// Photo opens the camera from the tap (flows-ops-18). A photo belongs to
// a job, so opened on one it files there at once; opened anywhere else
// the picture stays on this screen, filed on the visit under way today
// when there is one (a guess, so it waits for Save), or on the job the
// person picks.

import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type { LucideIcon } from 'lucide-react'
import {
  Camera, Car, ChevronLeft, ChevronRight, Clock, FileText, HandCoins, Keyboard, Mic,
  NotepadText, ReceiptText, Square, Users
} from 'lucide-react'
import Button from '../components/fh/Button.tsx'
import Chip from '../components/fh/Chip.tsx'
import Field, { refuseWrongPhones } from '../components/fh/Field.tsx'
import { isPhoneNumber } from '../lib/utils.ts'
import Icon from '../components/fh/Icon.tsx'
import IconButton from '../components/fh/IconButton.tsx'
import Row from '../components/fh/Row.tsx'
import { formatMoney } from '../components/fh/money.ts'
import { supabase } from '../lib/supabase.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { hapticTap, hapticSuccess, hapticError } from '../lib/haptics.ts'
import { toastSuccess, toastError, toastInfo } from '../lib/toast.ts'
import { ACTIVE_STAGES } from '../lib/stages.ts'
import { useNavAccess } from '../lib/useNavAccess.ts'
import { useSecondTap } from '../lib/secondTap.ts'
import { useEditDraft } from '../lib/useEditDraft.ts'
import DraftRestored from '../components/DraftRestored.tsx'
import {
  routeCapture, normalizeIntent, CAPTURE_KIND_META,
  EXPENSE_CATEGORIES, PAYMENT_KINDS,
  type CaptureIntent, type CaptureStep
} from '../lib/captureIntelligence.ts'
import { seedJob, withAttachedJob } from '../lib/captureAttach.ts'
import { commitCapture, refreshAfterCapture, type CaptureContact } from '../lib/captureActions.ts'
import { pushOutbox } from '../lib/captureOutbox.ts'
import { compressImageToDataUrl, parseExpenseFromImage } from '../lib/docIntelligence.ts'
import { fileJobPhotos } from '../lib/capturePhotos.ts'
import { jobPhotosKey } from './ContactDetail/lib/jobPhotos.ts'
import { canRecognizeSpeech, hasKeyboardDictation, speechErrorFeedback, speechRecognitionCtor } from '../lib/speech.ts'
import { checkpointCapture, paymentAttempt, type CaptureDraft } from '../lib/captureRecovery.ts'
import { offlineReviews, reviewCurrent, REVIEW_EVENT, updateReview, type OfflineReview } from '../lib/captureReviews.ts'
import { useOrgScope } from '../lib/orgScope.ts'
import './capture.css'
import { plainError } from '../lib/serviceErrors.ts'
import { dateAndTime, timeOfDay, todayYmd } from '../lib/dates.ts'

type Phase = 'input' | 'parsing' | 'confirm' | 'saving'
// Where the words came from, for the "Heard" line.
type Source = 'voice' | 'text' | 'receipt'

const ROSTER_COLUMNS = 'id,user_id,name,job_title,stage,amount'
// Jobs in the roster: the work stages, never a lead or quote contact row
// (those come from their own tables below).
const JOB_STAGES = ACTIVE_STAGES.filter((s) => s !== 'lead' && s !== 'quote')

// Where a photo's job came from, for the line that says where it files.
type PhotoJobFrom = 'attached' | 'schedule' | 'chosen'

type LeadRosterRow = { id: string; user_id: string; origin_contact_id: string | null; title: string | null; fh_clients: { name: string | null } | null }
type QuoteRosterRow = LeadRosterRow & { amount: number | null }

/** The lead and quote tables as roster entries, keyed by the contact row they were moved from. */
function rosterFromRecords(rows: LeadRosterRow[] | QuoteRosterRow[], stage: 'lead' | 'quote'): CaptureContact[] {
  return rows.map((r) => ({
    id: r.origin_contact_id || r.id,
    user_id: r.user_id,
    name: r.fh_clients?.name || null,
    job_title: r.title || null,
    stage,
    amount: 'amount' in r ? r.amount ?? null : null
  } as CaptureContact))
}

export default function Capture() {
  const { user } = useAuth()
  const { canCreateFinancialDocs, loading: membershipLoading } = useMembership()
  const orgId = useOrgScope(user?.id) ?? null
  const [review, setReview] = useState<OfflineReview | null>(null)
  const [reviews, setReviews] = useState<OfflineReview[]>([])
  useEffect(() => {
    const refresh = () => setReviews(user ? offlineReviews(user.id, orgId) : [])
    refresh()
    window.addEventListener(REVIEW_EVENT, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(REVIEW_EVENT, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [user, orgId])
  const { canSee } = useNavAccess()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [phase, setPhase] = useState<Phase>('input')
  const [intent, setIntent] = useState<CaptureIntent | null>(null)
  const [batch, setBatch] = useState<{ steps: CaptureStep[]; index: number; saved: number } | null>(null)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const savingRef = useRef(false)
  const [advancing, setAdvancing] = useState(false)
  useEffect(() => {
    if (!batch) return
    reviewHeading.current?.focus({ preventScroll: true })
    reviewHeading.current?.scrollIntoView({ block: 'nearest' })
    if (!batch.index) return
    // Keep a second tap on the previous button from filing the next item.
    const timer = window.setTimeout(() => setAdvancing(false), 450)
    return () => window.clearTimeout(timer)
  }, [batch])
  const [accessNotice, setAccessNotice] = useState('')
  const [contacts, setContacts] = useState<CaptureContact[]>([])
  // The job the screen was opened on (?job=, from openCapture({ jobId })),
  // and its row once loaded. Work past the roster's 100 most recent rows,
  // and closed or lost work, is not in `contacts`, so the row is fetched by
  // id.
  const attachedJobId = params.get('job') || null
  // The words are kept on the device until they are filed or discarded, so
  // a reload or the phone's Back, which skips the second tap below, never
  // loses them (D23).
  const draftKey = `capture:${attachedJobId || 'any'}`
  const words = useEditDraft<CaptureDraft>(draftKey, { text: '' }, { from: 'capture' })
  const pending = review ? review.attempt : words.form.attempt
  const text = words.form.text
  const setText = (value: string) => words.set('text', value)
  const lookupJobId = review ? review.job_id : attachedJobId
  const [loadedJob, setAttachedJob] = useState<CaptureContact | null>(null)
  const attachedJob = loadedJob?.id === lookupJobId ? loadedJob : null
  const [listening, setListening] = useState(false)
  const [source, setSource] = useState<Source>('text')
  const [elapsedMs, setElapsedMs] = useState(0)
  const [heardMs, setHeardMs] = useState<number | null>(null)
  const [editing, setEditing] = useState(false)
  const [choosingJob, setChoosingJob] = useState(false)
  // The amount as typed, so "25." keeps its point while editing.
  const [amountDraft, setAmountDraft] = useState<string | null>(null)
  const recRef = useRef<any>(null)
  const voiceStartRef = useRef(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const photoRef = useRef<HTMLInputElement>(null)
  // Photos taken here that are not filed yet, and the job they file on.
  const [photos, setPhotos] = useState<File[]>([])
  const [photoJob, setPhotoJob] = useState<{ id: string; from: PhotoJobFrom } | null>(null)
  // The job of the visit under way or next today, from the schedule.
  const [visitJobId, setVisitJobId] = useState<string | null>(null)
  // Bumped on every reset, so a parse that returns after the screen was
  // left or started over does not bring its card back.
  const runRef = useRef(0)
  const ids = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  // Back with words not saved yet asks with a second tap (D57).
  const leaveTap = useSecondTap()
  // Decided when the screen draws, not at the tap (native-feel-m3): with
  // no speech recognition (Android's WebView) Capture leads with typing,
  // the text box takes focus so the keyboard and its own microphone come
  // up, and no microphone is offered that cannot work.
  const [canTalk] = useState(canRecognizeSpeech)
  const [dictation] = useState(hasKeyboardDictation)

  useEffect(() => {
    if (canTalk) titleRef.current?.focus({ preventScroll: true })
    else fieldRef.current?.focus({ preventScroll: true })
  }, [canTalk])

  /* ── roster: jobs, leads and quotes for matching, plus the attached record ── */
  useEffect(() => {
    if (!user || membershipLoading) return
    let alive = true
    const contactRows = () => canCreateFinancialDocs
      ? supabase.from('fh_contacts').select(ROSTER_COLUMNS)
      : supabase.from('fh_contacts').select('id,user_id,name,job_title,stage')
    ;(async () => {
      const [jobsRes, leadsRes, quotesRes, visitJobIds] = await Promise.all([
        contactRows()
          .in('stage', JOB_STAGES)
          .order('updated_at', { ascending: false })
          .limit(100),
        canCreateFinancialDocs ? supabase
          .from('fh_leads')
          .select('id,user_id,origin_contact_id,title,fh_clients!fh_leads_client_id_fkey(name)')
          .neq('status', 'lost')
          .order('updated_at', { ascending: false })
          .limit(100) : Promise.resolve({ data: [] }),
        canCreateFinancialDocs ? supabase
          .from('fh_quotes')
          .select('id,user_id,origin_contact_id,title,amount,fh_clients!fh_quotes_client_id_fkey(name)')
          .not('status', 'in', '("approved","rejected","expired","lost")')
          .order('updated_at', { ascending: false })
          .limit(100) : Promise.resolve({ data: [] }),
        lookupJobId ? Promise.resolve([] as string[]) : todayVisitJobIds()
      ])
      const jobs: CaptureContact[] = (jobsRes.data ?? []).map((row) => ({ ...row, amount: 'amount' in row && typeof row.amount === 'number' ? row.amount : null }))
      // A photo taken with no job files on today's visit that is under
      // way or next, when that visit is on a job in the roster.
      const visitJob = visitJobIds.find((id) => jobs.some((j) => j.id === id)) ?? null
      const leads = rosterFromRecords((leadsRes.data ?? []) as unknown as LeadRosterRow[], 'lead')
      const quotes = rosterFromRecords((quotesRes.data ?? []) as unknown as QuoteRosterRow[], 'quote')
      const list = [...jobs, ...leads, ...quotes]
      let job: CaptureContact | null = null
      if (lookupJobId) {
        job = list.find((c) => c.id === lookupJobId) ?? null
        if (!job) {
          const res = await contactRows()
            .eq('id', lookupJobId)
            .maybeSingle()
          job = res.data ? { ...res.data, amount: 'amount' in res.data && typeof res.data.amount === 'number' ? res.data.amount : null } : null
        }
      }
      if (!alive) return
      setContacts(list)
      setAttachedJob(job)
      setVisitJobId(visitJob)
    })()
    return () => { alive = false }
  }, [user, orgId, lookupJobId, canCreateFinancialDocs, membershipLoading])

  // Elapsed time while the microphone is open.
  useEffect(() => {
    if (!listening) return
    const timer = window.setInterval(() => setElapsedMs(Date.now() - voiceStartRef.current), 500)
    return () => window.clearInterval(timer)
  }, [listening])

  // Everything the model sees and normalizeIntent checks against, with
  // the attached job first.
  const roster = withAttachedJob(contacts, attachedJob)
  const attachedId = review ? review.job_id : attachedJob?.id ?? null
  const meta = intent ? CAPTURE_KIND_META[intent.kind] : null
  const busy = phase === 'parsing' || phase === 'saving'
  const saving = phase === 'saving'
  // Photos waiting to be filed take the panel's place.
  const inPhoto = photos.length > 0
  // The confirm card stays mounted while the save is in flight.
  const inConfirm = !inPhoto && (phase === 'confirm' || phase === 'saving')
  // The jobs a photo can file on: work rows, never a lead or a quote.
  const photoJobs = withAttachedJob(contacts.filter((c) => isJobStage(c.stage)), attachedJob)
  const photoJobRow = photoJob ? photoJobs.find((c) => c.id === photoJob.id) ?? null : null
  const previews = usePreviews(photos)

  function reset() {
    runRef.current += 1
    stopVoice()
    setPhase('input')
    if (!review) words.discard()
    setReview(null)
    setIntent(null)
    setBatch(null)
    setAdvancing(false)
    setAccessNotice('')
    setSource('text')
    setHeardMs(null)
    setEditing(false)
    setChoosingJob(false)
    setAmountDraft(null)
    setPhotos([])
    setPhotoJob(null)
  }

  // Back to the screen this was opened from (the job page, Today), or
  // Today when the screen was the first thing opened.
  function leave() {
    hapticTap()
    runRef.current += 1
    stopVoice()
    // Filed, queued, or discarded with the second tap: nothing to keep.
    words.done()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/', { replace: true })
  }

  function finish() {
    leave()
  }

  // Back while there are words that are not saved yet asks with a
  // second tap; otherwise it just goes.
  function onBack() {
    if (phase === 'saving') return
    if (review) { reset(); return }
    if (!dirty) { leave(); return }
    leaveTap.tap(leave)
  }

  // The card opens on what still needs the person: a missing amount opens
  // the fields, a payment with no job opens the job select.
  function enterConfirm(next: CaptureIntent, originalText = text) {
    if (!canCreateFinancialDocs && (next.kind === 'payment' || next.kind === 'lead')) {
      setAccessNotice(`A manager can ${next.kind === 'payment' ? 'record this payment' : 'create this lead'}. You can save your words as a note.`)
      next = { kind: 'note', summary: 'Save a note', job_id: next.job_id || attachedId, confidence: 1, text: originalText }
    } else {
      setAccessNotice('')
    }
    setIntent(next)
    setAmountDraft(null)
    setEditing((next.kind === 'payment' || next.kind === 'expense') && !next.amount)
    setChoosingJob(next.kind === 'payment' && !next.job_id)
    setPhase('confirm')
  }

  /* ── voice ─────────────────────────────────────────────────── */
  function startVoice() {
    const SR = speechRecognitionCtor<any>()
    if (!SR) {
      toastInfo('Voice not supported here', 'Type it instead, same magic.')
      return
    }
    hapticTap()
    const rec = new SR()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'
    let final = ''
    rec.onresult = (e: any) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript
        if (e.results[i].isFinal) final = [final.trim(), t.trim()].filter(Boolean).join(' ')
        else interim += t
      }
      setText((final + interim).trim())
    }
    rec.onend = () => {
      setListening(false)
      recRef.current = null
      // Voice flows straight into the parse, say it, see the card.
      const spoken = (final || '').trim()
      if (spoken) {
        setHeardMs(Date.now() - voiceStartRef.current)
        submitRef.current(spoken, 'voice')
      }
    }
    rec.onerror = (e: any) => {
      setListening(false)
      recRef.current = null
      // Say why the mic stopped (blocked, no speech, no mic, offline)
      // instead of silently snapping back to "Tap to talk".
      const fb = speechErrorFeedback(e?.error)
      if (fb) (fb.tone === 'info' ? toastInfo : toastError)(fb.title, fb.description)
    }
    recRef.current = rec
    voiceStartRef.current = Date.now()
    setElapsedMs(0)
    setText('')
    setListening(true)
    rec.start()
  }

  function stopVoice() {
    try { recRef.current?.stop() } catch {}
    recRef.current = null
    setListening(false)
  }

  /* ── receipt snap → expense intent ─────────────────────────── */
  async function onReceiptPicked(file: File | null) {
    if (!file || !user) return
    hapticTap()
    setSource('receipt')
    setHeardMs(null)
    setPhase('parsing')
    const run = runRef.current
    try {
      const dataUrl = await compressImageToDataUrl(file)
      const parsed = await parseExpenseFromImage(dataUrl)
      if (run !== runRef.current) return
      const next = normalizeIntent({ kind: 'expense', confidence: 0.8, ...parsed }, roster)
      if (!next) throw new Error('Could not read that receipt')
      enterConfirm(seedJob(next, attachedId))
    } catch (e: any) {
      if (run !== runRef.current) return
      hapticError()
      toastError("Couldn't read the receipt", plainError(e, 'Add it by voice or text instead.'))
      setSource('text')
      setPhase('input')
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  /* ── photo: the camera first, then the job ──────────────────── */
  function onPhotosPicked(files: File[]) {
    if (files.length === 0 || !user) return
    hapticTap()
    stopVoice()
    setPhotos(files)
    if (attachedId) {
      // Opened on a job: it files there at once, as the job's camera does.
      setPhotoJob({ id: attachedId, from: 'attached' })
      void savePhotos(files, attachedId)
      return
    }
    const guess = visitJobId && photoJobs.some((j) => j.id === visitJobId) ? visitJobId : null
    setPhotoJob(guess ? { id: guess, from: 'schedule' } : null)
    setChoosingJob(!guess)
  }

  async function savePhotos(files = photos, jobId = photoJob?.id ?? null) {
    if (!user || !jobId || files.length === 0 || phase === 'saving') return
    setPhase('saving')
    const run = runRef.current
    const job = roster.find((c) => c.id === jobId) ?? (attachedJob?.id === jobId ? attachedJob : null)
    const where = job ? `On ${jobLabel(job)}` : undefined
    const result = await fileJobPhotos(files, { jobId, userId: user.id })
    if (run !== runRef.current) return
    if (result.saved > 0 || result.queued > 0) {
      void queryClient.invalidateQueries({ queryKey: jobPhotosKey(jobId) })
      void refreshAfterCapture(queryClient, user.id, jobId)
    }
    if (result.saved > 0) {
      hapticSuccess()
      toastSuccess(result.saved === 1 ? 'Photo saved' : `${result.saved} photos saved`, where)
    }
    if (result.queued > 0) {
      toastSuccess('Saved offline', `${result.queued === 1 ? 'The photo uploads' : `${result.queued} photos upload`} when signal returns.`)
    }
    if (result.failed.length > 0) {
      // The ones that did not file stay here, so the person can try again.
      hapticError()
      toastError(result.failed.length === 1 ? "Couldn't save the photo" : `Couldn't save ${result.failed.length} photos`, 'Check the signal and tap Save to try again.')
      setPhotos(result.failed)
      setPhase('input')
      return
    }
    // Words typed before the photo are still waiting to be filed: stay.
    if (text.trim()) {
      setPhotos([])
      setPhotoJob(null)
      setChoosingJob(false)
      setPhase('input')
      return
    }
    finish()
  }

  /* ── parse ─────────────────────────────────────────────────── */
  function keepNote(item: OfflineReview) {
    try {
      updateReview(item, null)
      toastSuccess('Kept in Notes')
    } catch (error) {
      toastError('Could not finish review', plainError(error, 'Reopen Capture to check it.'))
    }
  }

  async function submit(raw?: string, from: Source = 'text', item?: OfflineReview) {
    const input = (item?.text ?? raw ?? text).trim()
    const attempt = item ? item.attempt : words.form.attempt
    if (!input || phase === 'parsing' || phase === 'saving' || !user || membershipLoading) return
    stopVoice()

    if (item && (item.user_id !== user.id || item.org_id !== orgId || !reviewCurrent(item))) {
      toastInfo('Capture changed', 'Reopen Capture to check it.')
      return
    }
    if (attempt && attempt.orgId !== orgId) {
      toastInfo('Switch workspaces to retry this payment')
      return
    }
    if (!navigator.onLine) {
      if (item || attempt) {
        toastInfo('Reconnect to review', 'Your work is still here.')
        return
      }
      // The queue refuses new captures when full; keep the words in the
      // sheet rather than claiming they were saved. The job comes from
      // the open event: with no signal its row never loads.
      if (!pushOutbox(input, user.id, attachedJobId, orgId)) {
        setText(input)
        hapticError()
        toastError("Couldn't save offline", 'Offline storage is full. Reconnect to sync, then try again.')
        return
      }
      hapticSuccess()
      toastSuccess('Captured offline', "It'll sync as a note when you're back in signal.")
      finish()
      return
    }

    if (item) setReview(item)
    else if (!attempt) setText(input)
    setSource(from)
    if (from !== 'voice') setHeardMs(null)
    setPhase('parsing')
    const run = runRef.current
    try {
      // Interpret "tomorrow" from the original capture. The raw note has
      // already landed, so only additional actions need confirmation.
      const jobId = item ? item.job_id : attachedId
      const matching = item ? withAttachedJob(contacts, roster.find(c => c.id === jobId) ?? null) : roster
      const parsed = attempt?.steps ?? await routeCapture({ text: input, roster: matching, now: item ? new Date(item.captured_at) : undefined })
      if (run !== runRef.current) return
      const steps = item ? parsed.filter(step => step.intent.kind !== 'note') : parsed
      if (!steps.length && item) {
        keepNote(item)
        setReview(null)
        setPhase('input')
        return
      }
      if (item || steps.length > 1) setBatch({ steps, index: 0, saved: 0 })
      enterConfirm(seedJob(steps[0].intent, jobId), steps[0].words)
      hapticTap()
    } catch {
      if (run !== runRef.current) return
      if (item || attempt) {
        setReview(null)
        setPhase('input')
        toastError('Could not open review', 'Your work is still here. Try again.')
        return
      }
      // AI unavailable, words still must not be lost.
      enterConfirm(seedJob({ kind: 'note', summary: 'Save a note', job_id: null, confidence: 0, text: input }, attachedId))
    }
  }
  // The recognizer's end handler outlives the render that started it;
  // it calls the latest submit so it sees the loaded roster.
  const submitRef = useRef(submit)
  submitRef.current = submit
  // A lead's phone holding words is refused at its field (forms-15). The
  // fields open first when they are closed, and the field says why.
  const leadPhoneRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const [phoneRefused, setPhoneRefused] = useState(0)
  useEffect(() => { if (phoneRefused) refuseWrongPhones(leadPhoneRef.current?.form) }, [phoneRefused])

  /* ── commit ────────────────────────────────────────────────── */
  const currentWords = batch?.steps[batch.index].words ?? text
  function advance(saved: boolean, activeReview = review) {
    const remaining = batch?.steps.slice(batch.index + 1).map(step => step.words).join('\n')
    if (activeReview) {
      try {
        setReview(updateReview(activeReview, remaining ? { text: remaining } : null))
      } catch (error) {
        toastError('Check saved actions before retrying', plainError(error, 'Reopen Capture.'))
        reset()
        return
      }
    }
    if (!batch || !remaining) {
      if (activeReview) reset()
      else finish()
      return
    }
    const index = batch.index + 1
    const next = batch.steps[index]
    setAdvancing(true)
    setBatch({ ...batch, index, saved: batch.saved + Number(saved) })
    // After a partial save, reopening the draft must not reparse a
    // payment already recorded in this session.
    if (!activeReview) {
      if (!checkpointCapture(draftKey, { text: remaining })) toastError('Keep Capture open', 'Remaining actions could not be saved on this device.')
      words.update(() => ({ text: remaining }))
    }
    enterConfirm(seedJob(next.intent, attachedId), next.words)
  }

  async function save(forced?: CaptureIntent) {
    const it = forced ?? intent
    if (!it || !user || phase === 'saving' || savingRef.current || membershipLoading || advancing) return
    if (!forced && it.kind === 'lead' && it.phone && !isPhoneNumber(it.phone)) {
      setEditing(true)
      setPhoneRefused((n) => n + 1)
      return
    }
    // Membership can change while the confirmation is open. The database
    // remains authoritative; avoid offering a write this role cannot make.
    if (!canCreateFinancialDocs && (it.kind === 'payment' || it.kind === 'lead')) {
      enterConfirm(it, currentWords)
      return
    }
    if (review && (review.user_id !== user.id || review.org_id !== orgId || !reviewCurrent(review))) {
      toastInfo('Review changed', 'Check saved actions before retrying.')
      reset()
      return
    }
    if (review && it.kind === 'note') { advance(false); return }
    // A normal unassigned task becomes a note. This one already has a note.
    if (review && it.kind === 'todo' && !roster.some(c => c.id === it.job_id)) {
      setChoosingJob(true)
      toastInfo('Choose a job for this task', 'Your original note is already saved.')
      return
    }
    savingRef.current = true
    setPhase('saving')
    try {
      let activeReview = review
      let attempt
      if (it.kind === 'payment') {
        if (!roster.some(c => c.id === it.job_id)) throw new Error('Choose a job to record this payment.')
        const steps = [{ intent: it, words: currentWords }, ...(batch?.steps.slice(batch.index + 1) ?? [])]
        attempt = paymentAttempt(pending, orgId, steps, todayYmd(review ? new Date(review.captured_at) : new Date()))
        setEditing(false)
        setChoosingJob(false)
        if (review) {
          activeReview = updateReview(review, { text: review.text, attempt })
          setReview(activeReview)
        } else {
          const draft = { text, attempt }
          if (!checkpointCapture(draftKey, draft)) throw new Error('Check the saved draft and device storage before recording this payment.')
          words.update(() => draft)
        }
      }
      const result = await commitCapture({ intent: it, userId: user.id, contacts: roster, paymentId: attempt?.id, paidOn: attempt?.paidOn })
      void refreshAfterCapture(queryClient, user.id, it.job_id ?? null, it.kind === 'payment')
      hapticSuccess()
      // Where it went, never the model's instruction ("Save a note").
      toastSuccess(result.toast, savedWhere(it, roster.find((c) => c.id === it.job_id) ?? null))
      advance(true, activeReview)
    } catch (e: any) {
      hapticError()
      toastError("Couldn't save that", plainError(e, 'Try again.'))
      setPhase('confirm')
    } finally {
      savingRef.current = false
    }
  }

  function saveAsNote() {
    const body = intent?.text || intent?.description || currentWords
    if (!body) return
    save({ kind: 'note', summary: 'Save a note', job_id: intent?.job_id ?? null, confidence: 1, text: body })
  }

  function patch(p: Partial<CaptureIntent>) {
    setIntent((cur) => (cur ? { ...cur, ...p } : cur))
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (inPhoto) void savePhotos()
    else if (inConfirm) save()
    else submit()
  }

  // Words or photos that are not saved yet: Back asks first.
  const dirty = !saving && (inConfirm || inPhoto || text.trim() !== '')

  const intentJob = intent?.job_id ? roster.find((c) => c.id === intent.job_id) ?? null : null
  const chips = intent ? filedAs(intent, intentJob) : []
  const detail = intent ? detailLine(intent, currentWords) : null

  const starts = startRows({
    job: attachedJob,
    jobId: attachedJobId,
    canSee,
    text: text.trim(),
    onPhoto: () => photoRef.current?.click(),
    onExpense: () => fileRef.current?.click()
  })

  const voiceStatus = phase === 'parsing'
    ? (source === 'receipt' ? 'Reading the receipt' : 'Filing it')
    : listening ? 'Listening' : 'Tap to talk'
  const kinds = canCreateFinancialDocs ? 'a payment, task, lead or note' : 'a task, expense, visit or note'
  const voiceHint = listening ? 'Tap the square to finish.' : `${kinds[0].toUpperCase()}${kinds.slice(1)}.`

  // File it is waiting for words: say so under it (craft-phone-19).
  const waiting = phase === 'input' && !listening && !text.trim()

  const heardLabel = review ? 'Captured offline' : source === 'voice' ? 'Heard' : source === 'receipt' ? 'Read from the receipt' : 'You typed'
  const heardIcon: LucideIcon = source === 'voice' ? Mic : source === 'receipt' ? ReceiptText : Keyboard
  const heardText = source === 'receipt' ? null : currentWords.trim()

  return (
    <div className="fh-capture">
      <header className="fh-capture__head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={onBack} />
        <h1 className="fh-capture__title" ref={titleRef} tabIndex={-1}>Capture</h1>
        <Button variant="quiet" className="fh-capture__done" onClick={onBack} disabled={saving}>
          {leaveTap.armed ? 'Tap again to discard' : 'Done'}
        </Button>
      </header>
      {leaveTap.armed && (
        <p className="fh-capture__leave" role="status">
          {inPhoto ? `${photos.length === 1 ? 'The photo is' : 'The photos are'} not saved yet.` : 'What you said or typed is not saved yet.'}
        </p>
      )}
      <form className="fh-capture__form" onSubmit={onSubmit}>
        {inPhoto && (
          <div className="fh-capture__panel">
            <div className="fh-capture__heard">
              <div className="fh-capture__heard-head">
                <Icon icon={Camera} size={22} />
                <span className="fh-capture__heard-label">{photos.length === 1 ? 'Photo taken' : `${photos.length} photos taken`}</span>
              </div>
              <ul className="fh-capture__thumbs" aria-label="Photos to file">
                {previews.map((url, i) => (
                  <li key={url}><img src={url} alt={`Photo ${i + 1}`} /></li>
                ))}
              </ul>
            </div>

            <hr className="fh-capture__rule" />

            <div className="fh-capture__attach">
              <span>{photoAttachLine(photoJob, photoJobRow, photos.length)}</span>
              {photoJob && photoJob.from !== 'attached' && (
                <button
                  type="button"
                  className="fh-capture__change"
                  aria-label="Change job"
                  aria-expanded={choosingJob}
                  aria-controls={choosingJob ? `${ids}-photo-job` : undefined}
                  onClick={() => setChoosingJob((v) => !v)}
                  disabled={saving}
                >
                  Change
                </button>
              )}
            </div>

            {choosingJob && photoJob?.from !== 'attached' && (
              <SelectField
                id={`${ids}-photo-job`}
                label="Job"
                value={photoJob?.id || ''}
                onChange={(v) => setPhotoJob(v ? { id: v, from: 'chosen' } : null)}
                options={[
                  { value: '', label: 'Choose a job' },
                  ...photoJobs.map((c) => ({
                    value: c.id,
                    label: `${c.name || 'Unnamed'}${c.job_title ? `, ${c.job_title}` : ''}`
                  }))
                ]}
              />
            )}

            <div className="fh-capture__actions">
              <Button type="submit" variant="primary" size="md" block loading={saving} disabled={!photoJob}>
                Save
              </Button>
              <Button variant="secondary" size="md" block onClick={() => photoRef.current?.click()} disabled={saving}>
                Retake
              </Button>
            </div>

            <div className="fh-capture__quiet">
              <Button variant="quiet" onClick={reset} disabled={saving}>
                Start over
              </Button>
            </div>
          </div>
        )}

        {!inConfirm && !inPhoto && (
          <div className="fh-capture__panel">
            {canTalk && <div className="fh-capture__voice">
              <button
                type="button"
                className={`fh-capture__mic${listening ? ' is-listening' : ''}`}
                onClick={() => (listening ? stopVoice() : startVoice())}
                disabled={phase === 'parsing' || !!words.form.attempt}
                aria-label={listening ? 'Stop listening' : 'Start talking'}
              >
                <Icon icon={listening ? Square : Mic} size={24} />
              </button>
              <div className="fh-capture__voice-text" aria-live="polite">
                <span className="fh-capture__voice-label">{voiceStatus}</span>
                <span className="fh-capture__voice-hint">{voiceHint}</span>
              </div>
              {listening && <span className="fh-capture__time">{clock(elapsedMs)}</span>}
            </div>}

            {words.restored && <DraftRestored onDiscard={words.discard} />}
            <Field
              ref={fieldRef}
              multiline
              label={canTalk ? 'Or type it' : `Type ${kinds}`}
              helper={!canTalk && dictation ? 'To talk, tap the microphone on your keyboard.' : undefined}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={canCreateFinancialDocs ? 'Got a $2,500.00 deposit check from Henderson.' : 'The delivery arrived and the north gate is locked.'}
              rows={3}
              disabled={busy || listening || !!words.form.attempt}
            />

            {attachedJob && (
              <p className="fh-capture__attach">Attached to {jobLabel(attachedJob)}.</p>
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              block
              loading={phase === 'parsing'}
              disabled={listening || !text.trim() || membershipLoading}
              aria-describedby={waiting ? `${ids}-wait` : undefined}
            >
              {words.form.attempt ? 'Review payment' : 'File it'}
            </Button>
            {!waiting && <p className="fh-capture__wait">{words.form.attempt ? 'Payment unconfirmed. Retry this payment or check your records before discarding.' : 'Review before saving.'}</p>}
            {waiting && <p className="fh-capture__wait" id={`${ids}-wait`}>{canTalk ? 'Say or type something to file it.' : 'Type something to file it.'}</p>}
          </div>
        )}

        {inConfirm && intent && meta && (
          <div className="fh-capture__panel">
            {batch && (
              <div className="fh-capture__review">
                <h2 tabIndex={-1} ref={reviewHeading}>Review {batch.index + 1} of {batch.steps.length}</h2>
                <span>{batch.saved} saved{batch.index > batch.saved && ' · ' + (batch.index - batch.saved) + ' skipped'}</span>
                <ol aria-label="Actions to review">
                  {batch.steps.map((step, i) => (
                    <li key={i} aria-current={i === batch.index ? 'step' : undefined}>
                      {i === batch.index ? meta.label : CAPTURE_KIND_META[step.intent.kind].label}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <div className="fh-capture__heard">
              <div className="fh-capture__heard-head">
                <Icon icon={heardIcon} size={22} />
                <span className="fh-capture__heard-label">{heardLabel}</span>
                {source === 'voice' && heardMs != null && (
                  <span className="fh-capture__time">{clock(heardMs)}</span>
                )}
              </div>
              {review && <p className="fh-capture__detail">Saved in Notes · {dateAndTime(review.captured_at)}</p>}
              {pending && !saving && <p className="fh-capture__detail" role="status">Payment unconfirmed. Retry with the same details.</p>}
              {heardText && <p className="fh-capture__quote">“{heardText}”</p>}
            </div>

            <hr className="fh-capture__rule" />

            <div className="fh-capture__filed">
              <p className="fh-capture__caption" id={`${ids}-filed`}>Filed as</p>
              <ul className="fh-capture__chips" aria-labelledby={`${ids}-filed`}>
                {chips.map((label, i) => (
                  <li key={`${i}-${label}`}><Chip label={label} /></li>
                ))}
              </ul>
              {detail && <p className="fh-capture__detail">{detail}</p>}
              {accessNotice && <p className="fh-capture__detail" role="status">{accessNotice}</p>}
            </div>

            {intent.kind !== 'lead' && (
              <div className="fh-capture__attach">
                <span>{attachLine(intent, intentJob, attachedId)}</span>
                <button
                  type="button"
                  className="fh-capture__change"
                  aria-label="Change job"
                  aria-expanded={choosingJob}
                  aria-controls={choosingJob ? `${ids}-job` : undefined}
                  onClick={() => setChoosingJob((v) => !v)}
                  disabled={saving || !!pending}
                >
                  Change
                </button>
              </div>
            )}

            {choosingJob && intent.kind !== 'lead' && (
              <SelectField
                id={`${ids}-job`}
                label="Job"
                value={intent.job_id || ''}
                onChange={(v) => patch({ job_id: v || null })}
                options={[
                  { value: '', label: 'No job' },
                  ...roster.map((c) => ({
                    value: c.id,
                    label: `${c.name || 'Unnamed'}${c.job_title ? `, ${c.job_title}` : ''}`
                  }))
                ]}
              />
            )}

            {editing && (
              <div className="fh-capture__fields" id={`${ids}-fields`}>
                {(intent.kind === 'note' || intent.kind === 'todo') && (
                  <Field
                    multiline
                    label={intent.kind === 'todo' ? 'Task' : 'Note'}
                    value={intent.text || ''}
                    onChange={(e) => patch({ text: e.target.value })}
                    rows={3}
                  />
                )}

                {intent.kind === 'todo' && (
                  <Field
                    type="date"
                    label="Due"
                    value={intent.due_at || ''}
                    onChange={(e) => patch({ due_at: e.target.value || null })}
                  />
                )}

                {(intent.kind === 'payment' || intent.kind === 'expense') && (
                  <div className="fh-capture__pair">
                    <Field
                      label="Amount"
                      money
                      inputMode="decimal"
                      placeholder="0.00"
                      value={amountDraft ?? (intent.amount != null ? String(intent.amount) : '')}
                      onChange={(e) => {
                        const typed = e.target.value.replace(/[^0-9.]/g, '')
                        setAmountDraft(typed)
                        const n = Number(typed)
                        patch({ amount: Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null })
                      }}
                    />
                    {intent.kind === 'payment' ? (
                      <SelectField
                        id={`${ids}-paykind`}
                        label="For"
                        value={intent.payment_kind || 'other'}
                        onChange={(v) => patch({ payment_kind: v })}
                        options={PAYMENT_KINDS.map((k) => ({ value: k, label: capitalize(k) }))}
                      />
                    ) : (
                      <SelectField
                        id={`${ids}-category`}
                        label="Category"
                        value={intent.category || 'Other'}
                        onChange={(v) => patch({ category: v })}
                        options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }))}
                      />
                    )}
                  </div>
                )}

                {intent.kind === 'expense' && (
                  <Field
                    label="What for"
                    value={intent.description || ''}
                    onChange={(e) => patch({ description: e.target.value })}
                  />
                )}

                {intent.kind === 'schedule' && (
                  <>
                    <Field
                      label="Title"
                      value={intent.title || ''}
                      onChange={(e) => patch({ title: e.target.value })}
                    />
                    <Field
                      type="datetime-local"
                      label="When"
                      value={isoToLocalInput(intent.start_at)}
                      onChange={(e) => {
                        const start = e.target.value ? new Date(e.target.value).toISOString() : null
                        patch({
                          start_at: start,
                          end_at: start ? new Date(Date.parse(start) + 60 * 60 * 1000).toISOString() : null
                        })
                      }}
                    />
                  </>
                )}

                {intent.kind === 'lead' && (
                  <>
                    <div className="fh-capture__pair">
                      <Field
                        label="Name"
                        value={intent.name || ''}
                        onChange={(e) => patch({ name: e.target.value })}
                      />
                      <Field
                        ref={leadPhoneRef}
                        type="tel"
                        label="Phone"
                        value={intent.phone || ''}
                        onChange={(e) => patch({ phone: e.target.value })}
                      />
                    </div>
                    <Field
                      label="Job"
                      value={intent.title || ''}
                      onChange={(e) => patch({ title: e.target.value })}
                      placeholder="Deck rebuild"
                    />
                  </>
                )}
              </div>
            )}

            <div className="fh-capture__actions">
              <Button type="submit" variant="primary" size="md" block loading={saving} disabled={membershipLoading || advancing}>
                {review && intent.kind === 'note' ? 'Keep note' : batch ? meta.verb : 'Save'}
              </Button>
              <Button
                variant="secondary"
                size="md"
                block
                aria-expanded={editing}
                aria-controls={editing ? `${ids}-fields` : undefined}
                onClick={() => setEditing((v) => !v)}
                disabled={saving || !!pending || (!!review && intent.kind === 'note')}
              >
                Edit
              </Button>
            </div>

            <div className="fh-capture__quiet">
              {!review && !pending && intent.kind !== 'note' && (
                <Button variant="quiet" onClick={saveAsNote} disabled={saving || advancing}>
                  Just save it as a note
                </Button>
              )}
              {batch ? (
                <Button variant="quiet" onClick={() => advance(false)} disabled={saving || advancing}>
                  Skip this action
                </Button>
              ) : (
                <Button variant="quiet" onClick={reset} disabled={saving}>
                  Start over
                </Button>
              )}
            </div>
          </div>
        )}
      </form>

      {phase === 'input' && !inPhoto && !listening && reviews.length > 0 && (
        <section className="fh-capture__start" aria-labelledby={`${ids}-reviews`}>
          <h2 className="fh-capture__start-title" id={`${ids}-reviews`}>Offline captures to review ({reviews.length})</h2>
          <ul className="fh-capture__starts">
            {reviews.map(item => (
              <li key={item.id} className="fh-capture__offline">
                <span>{item.attempt ? 'Payment unconfirmed' : 'Saved in Notes'} · {dateAndTime(new Date(item.captured_at))}</span>
                <p>{item.text}</p>
                <div className="fh-capture__actions">
                  <Button variant="secondary" disabled={membershipLoading} onClick={() => submit(undefined, 'text', item)}>Review</Button>
                  <Button variant="quiet" onClick={() => keepNote(item)}>Keep note</Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* A waiting photo is the one thing on screen: a row would leave and
          drop it, or open the receipt camera, whose card the photo hides. */}
      {starts.length > 0 && !inPhoto && !batch && !review && !words.form.attempt && (
        <section className="fh-capture__start" aria-labelledby={`${ids}-start`}>
          <h3 className="fh-capture__start-title" id={`${ids}-start`}>Or start with</h3>
          <ul className="fh-capture__starts" aria-labelledby={`${ids}-start`}>
            {starts.map((s) => {
              const title = (
                <span className="fh-capture__start-label">
                  <span className="fh-capture__tile"><Icon icon={s.icon} size={22} /></span>
                  <span>{s.title}</span>
                </span>
              )
              const next = (
                <span className="fh-capture__hint">
                  <span>{s.hint}</span>
                  <Icon icon={ChevronRight} size={18} className="fh-capture__chev" />
                </span>
              )
              return s.to
                ? <Row key={s.key} as="li" to={s.to} onClick={stopVoice} title={title} next={next} />
                : <Row key={s.key} as="li" onClick={() => s.onClick?.()} disabled={busy} title={title} next={next} />
            })}
          </ul>
        </section>
      )}

      <input
        ref={photoRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        onChange={(e) => {
          const picked = Array.from(e.target.files || [])
          e.target.value = ''
          onPhotosPicked(picked)
        }}
        hidden
        tabIndex={-1}
        aria-hidden="true"
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => onReceiptPicked(e.target.files?.[0] || null)}
        hidden
        tabIndex={-1}
        aria-hidden="true"
      />
    </div>
  )
}

function SelectField({ id, label, value, onChange, options }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}) {
  return (
    <div className="fhc-field">
      <label className="fhc-field__label" htmlFor={id}>{label}</label>
      <select
        id={id}
        className="fhc-field__control fh-capture__select"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}

/* ── "Or start with": only flows that already exist ─────────── */

type StartRow = {
  key: string
  icon: LucideIcon
  title: string
  hint: string
  to?: string
  onClick?: () => void
}

function startRows({ job, jobId, canSee, text, onPhoto, onExpense }: {
  job: CaptureContact | null
  /** The job Capture was opened on (?job=), known before its row loads. */
  jobId: string | null
  canSee: (to: string) => boolean
  /** What was dictated or typed so far, carried into the create screens. */
  text: string
  onPhoto: () => void
  onExpense: () => void
}): StartRow[] {
  const carried = text ? `?text=${encodeURIComponent(text)}` : ''
  const onJob = jobId ? `?${new URLSearchParams({ job: jobId })}` : ''
  const rows: (StartRow | false)[] = [
    // The camera opens from the tap; the photo files on the job Capture
    // was opened on, or waits here for one.
    { key: 'photo', icon: Camera, title: 'Photo', hint: job ? 'Files on this job.' : 'Take it, then pick the job.', onClick: onPhoto },
    { key: 'note', icon: NotepadText, title: 'Note', hint: 'Type or talk.', to: jobId ? `/notes?${new URLSearchParams({ link: jobId })}` : '/notes' },
    canSee('/leads') && { key: 'lead', icon: Users, title: 'Lead', hint: 'New customer or request.', to: `/leads/new${carried}` },
    canSee('/quotes') && { key: 'quote', icon: FileText, title: 'Quote', hint: 'From your rate card.', to: `/quotes/new${carried}` },
    // Invoices are sent from a job in progress.
    job && isWorkStage(job.stage) && canSee('/invoices')
      ? { key: 'invoice', icon: HandCoins, title: 'Invoice', hint: 'Bill this job.', to: `/jobs/${job.id}?action=send_invoice` }
      : false,
    // The receipt snap lands on this card as an expense to confirm.
    { key: 'expense', icon: ReceiptText, title: 'Expense', hint: 'Snap the receipt.', onClick: onExpense },
    // Mileage sits beside expenses; opened on a job, the drive files there.
    canSee('/miles/new') && { key: 'miles', icon: Car, title: 'Miles', hint: 'Log a drive.', to: `/miles/new${onJob}` },
    canSee('/crew') && { key: 'time', icon: Clock, title: 'Time', hint: 'Clock in to a job.', to: '/crew' }
  ]
  return rows.filter((r): r is StartRow => !!r)
}

function isJobStage(stage: string | null | undefined) {
  return (JOB_STAGES as readonly string[]).includes(stage ?? '')
}

function isWorkStage(stage: string | null | undefined) {
  return stage === 'job' || stage === 'invoice'
}

/* ── the confirm card's words ──────────────────────────────── */

function jobLabel(job: Pick<CaptureContact, 'name' | 'job_title'>) {
  return job.job_title?.trim() || job.name?.trim() || 'Unnamed job'
}

// Kind, the action's facts, its time, and the job.
function filedAs(intent: CaptureIntent, job: CaptureContact | null): string[] {
  const out: string[] = [CAPTURE_KIND_META[intent.kind].label]
  const now = new Date()
  switch (intent.kind) {
    case 'todo':
      if (intent.due_at) out.push(`Due ${dayLabel(ymdToDate(intent.due_at), now).toLowerCase()}`)
      break
    case 'payment': {
      out.push(intent.amount ? formatMoney(intent.amount) : 'No amount yet')
      const kind = intent.payment_kind && intent.payment_kind !== 'other' ? capitalize(intent.payment_kind) : 'Paid'
      const method = intent.method && intent.method !== 'other' ? intent.method : null
      out.push(method ? `${kind} by ${method}` : kind)
      break
    }
    case 'expense':
      out.push(intent.amount ? formatMoney(intent.amount) : 'No amount yet')
      if (intent.category) out.push(intent.category)
      if (intent.expense_date) {
        const d = ymdToDate(intent.expense_date)
        if (!sameDay(d, now)) out.push(dayLabel(d, now))
      }
      break
    case 'schedule':
      if (intent.start_at) {
        const d = new Date(intent.start_at)
        out.push(`${dayLabel(d, now)} ${timeLabel(d)}`)
      }
      break
    case 'lead':
      if (intent.name) out.push(intent.name)
      if (intent.phone) out.push(intent.phone)
      if (intent.follow_up_on) out.push(`Follow up ${dayLabel(ymdToDate(intent.follow_up_on), now).toLowerCase()}`)
      break
  }
  if (job && intent.kind !== 'lead') out.push(jobLabel(job))
  return out
}

// The words that get saved, when the chips do not already carry them.
function detailLine(intent: CaptureIntent, heard: string): string | null {
  switch (intent.kind) {
    case 'note':
    case 'todo': {
      const body = intent.text?.trim()
      if (!body || simplify(body) === simplify(heard)) return null
      return body
    }
    case 'expense':
      return intent.description && intent.description !== 'Expense' ? intent.description : null
    case 'schedule':
    case 'lead':
      return intent.title?.trim() || null
    default:
      return null
  }
}

function attachLine(intent: CaptureIntent, job: CaptureContact | null, attachedId: string | null) {
  if (job) {
    return job.id === attachedId
      ? `Opened from ${jobLabel(job)}, so it files there.`
      : `Files on ${jobLabel(job)}.`
  }
  if (intent.kind === 'payment') return 'Choose the job this payment is for.'
  if (intent.kind === 'todo') return 'Not on a job, so it saves as a note.'
  return 'Not on a job.'
}

// The saved toast's second line: where it went.
function savedWhere(intent: CaptureIntent, job: CaptureContact | null): string | undefined {
  if (intent.kind === 'lead') return intent.name?.trim() || undefined
  return job ? `On ${jobLabel(job)}` : undefined
}

function photoAttachLine(photoJob: { id: string; from: PhotoJobFrom } | null, job: CaptureContact | null, count: number) {
  if (!photoJob) return count === 1 ? 'Choose the job this photo is for.' : 'Choose the job these photos are for.'
  const label = job ? jobLabel(job) : 'the job you chose'
  if (photoJob.from === 'attached') return `Opened from ${label}, so it files there.`
  if (photoJob.from === 'schedule') return `Files on ${label}, from today’s schedule.`
  return `Files on ${label}.`
}

// The jobs of today's visits that are under way or still to come (not
// ended yet, starting before midnight), soonest first. A visit with no end
// time counts when it starts today; one left open since an earlier day
// does not.
async function todayVisitJobIds(): Promise<string[]> {
  const now = new Date()
  const startOfDay = new Date(now)
  startOfDay.setHours(0, 0, 0, 0)
  const midnight = new Date(now)
  midnight.setHours(23, 59, 59, 999)
  const nowIso = now.toISOString()
  const startIso = startOfDay.toISOString()
  const { data, error } = await supabase
    .from('fh_schedule')
    .select('contact_id, start_at, end_at')
    .not('contact_id', 'is', null)
    .or(`end_at.gte."${nowIso}",and(end_at.is.null,start_at.gte."${startIso}")`)
    .lte('start_at', midnight.toISOString())
    .order('start_at', { ascending: true })
    .limit(10)
  if (error || !data) return []
  return data
    .filter((v) => (v.end_at ? Date.parse(v.end_at) >= now.getTime() : !!v.start_at && Date.parse(v.start_at) >= startOfDay.getTime()))
    .map((v) => v.contact_id)
    .filter((id): id is string => !!id)
}

// Object URLs for the photos on screen, let go when they change.
function usePreviews(files: File[]): string[] {
  const [urls, setUrls] = useState<string[]>([])
  useEffect(() => {
    const next = files.map((f) => URL.createObjectURL(f))
    setUrls(next)
    return () => { for (const u of next) URL.revokeObjectURL(u) }
  }, [files])
  return urls
}

function simplify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function capitalize(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s
}

// 0:06
function clock(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function ymdToDate(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

// Today, Tomorrow, Yesterday, a weekday inside the coming week, else "Oct 16".
function dayLabel(d: Date, now: Date) {
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((start(d) - start(now)) / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days === -1) return 'Yesterday'
  if (days > 1 && days < 7) return d.toLocaleDateString('en-US', { weekday: 'short' })
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// 8:00 am
function timeLabel(d: Date) {
  return timeOfDay(d)
}

// ISO (UTC) → value for <input type="datetime-local"> in local time.
function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
