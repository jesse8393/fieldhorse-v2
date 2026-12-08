// New quote (PHASE9_PLAN Task 8, SPEC D53, D59, D60). A quote needs a
// client and nothing else; the lines come on the quote screen itself. No
// lead field appears here: a quote stands on its own, or points at the
// lead it came from when Quote this opened it (?lead=), in which case the
// client, title and notes are filled and the lead is marked quoted once
// the quote saves.
//
// Quote this does not stop here when the lead already says who the quote
// is for and what it is: there is nothing to confirm, so the draft is made
// and the quote opens on its first line. A lead with nothing written down
// still gets the form, so quotes do not pile up as Untitled quote, and so
// does a lead that cannot be read or a form the person had already started.
//
// The company's default payment terms and expiry (Settings, Documents) are
// copied into the new quote, so they are on it from the first second.
//
// A name that is not a client yet also gets an optional phone and email,
// in that order, as New lead has, so the quote can be texted or emailed
// without a trip to the client page first. A picked client shows neither: theirs are on file.
// Nor does a name while matching customers are listed under it: the next
// tap is most likely one of them, and an address typed for a name that
// turns out to be theirs would replace the one on file.
//
// A picked customer who has been quoted before gets one more row: Start
// from the last quote (flows-sales-14). One tap makes a new draft with
// that quote's lines, scope and terms (what is typed here wins) and opens
// it, so repeat work is not typed again.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { Field, Icon, Row, SkeletonRows, formatMoney } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import ClientField, { fetchClientPick, resolveClientId, restoredClientValue, type ClientFieldValue } from '../../components/ClientField.tsx'
import { isEmail, syncClientContact } from '../../lib/clients.ts'
import CreateShell, { Choices, readDraft, useDraft } from '../new/CreateShell.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { useProfile } from '../../contexts/ProfileContext.tsx'
import { newQuoteDefaults } from '../../lib/quoteDefaults.ts'
import { supabase } from '../../lib/supabase.ts'
import { leadToQuoteDraft, markLeadQuoted, type LeadRow } from '../../lib/leads.ts'
import { createQuote, duplicateQuote, invalidateAfterQuoteWrite, lastQuoteFor } from '../../lib/quotes.ts'
import { useQuotes } from '../../lib/queries.ts'
import { toastSuccess } from '../../lib/toast.ts'
import { shortDate } from '../ContactDetail/lib/quoteStatus.ts'
import { quoteTitle } from './quoteShape.ts'
import { createUuid } from '../../lib/uuid.ts'
import { JOB_TYPES, readLastJobType, writeLastJobType } from '../../lib/jobTypes.ts'
import { hapticMedium } from '../../lib/haptics.ts'
import { plainError } from '../../lib/serviceErrors.ts'
import { recordRoute } from '../../lib/records.ts'
import QuoteHeader from './QuoteHeader.tsx'
import './quotes.css'

type Form = {
  /** The quote's id, minted once per form so a retried save is the same quote. */
  requestId: string
  client: string
  clientId: string
  /** For a name that is not a client yet. */
  email: string
  phone: string
  title: string
  jobType: string
  scope: string
}

const EMPTY: Form = { requestId: '', client: '', clientId: '', email: '', phone: '', title: '', jobType: '', scope: '' }

export default function QuoteNew() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { orgId, loading: membershipLoading } = useMembership()
  const { profile, loading: profileLoading } = useProfile()
  const [params] = useSearchParams()
  const clientParam = params.get('client')
  const leadParam = params.get('lead')
  const text = params.get('text')
  const queryClient = useQueryClient()
  const [requestId] = useState(createUuid)
  // A visit that starts from a lead or a client keeps its draft apart, so
  // backing out of Quote this never leaves that lead in the next plain New
  // quote (S21).
  const draftKind = leadParam ? `quote-lead-${leadParam}` : clientParam ? `quote-client-${clientParam}` : 'quote'
  const [lastJobType] = useState(readLastJobType)
  // Quote this goes straight to the quote unless the person had already
  // started this form for the lead (a draft is kept) or more needs asking.
  const [straightThrough, setStraightThrough] = useState(() => Boolean(leadParam) && !text && !readDraft(draftKind))
  const [fromLead, setFromLead] = useState<{ clientId: string; title: string; jobType: string | null } | null>(null)
  const { form, set, patch, done } = useDraft<Form>(draftKind, { ...EMPTY, requestId, jobType: lastJobType }, text ? { scope: text } : null)
  const quoteId = form.requestId || requestId
  const savingRef = useRef(false)
  const [client, setClient] = useState<ClientFieldValue>(() => restoredClientValue(form.client, form.clientId))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // A missing client is the client field's error, so the field says it (A11Y-08).
  const [clientError, setClientError] = useState('')
  const [emailError, setEmailError] = useState('')
  // A typed name that no client was picked for and none is listed under:
  // it becomes a new client on save.
  const [listed, setListed] = useState(false)
  const newName = !client.picked && client.text.trim().length > 1 && !listed
  // Quote this could not read the lead or its client: say so, with Retry,
  // instead of opening a blank quote as if there were nothing to fill (S23).
  const [prefillFailed, setPrefillFailed] = useState(false)
  const [prefillAttempt, setPrefillAttempt] = useState(0)

  function pickClient(id: string) {
    return fetchClientPick(id).then((c) => {
      if (!c) return false
      setClient({ text: c.name, picked: c })
      patch({ client: c.name, clientId: c.id })
      return true
    })
  }

  useEffect(() => {
    if (!clientParam) return
    void pickClient(clientParam)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientParam])

  // Quote this on a lead: its client, title and notes start the quote.
  useEffect(() => {
    if (!leadParam) return
    let alive = true
    setPrefillFailed(false)
    void supabase.from('fh_leads').select('*').eq('id', leadParam).maybeSingle().then(async ({ data, error }) => {
      if (!alive) return
      if (error || !data) { setPrefillFailed(true); setStraightThrough(false); return }
      const draft = leadToQuoteDraft(data as LeadRow)
      // The lead's notes are the office's own (a budget, a gate code), never
      // the scope of work the customer reads, so they stay on the lead (S11).
      // A lead with no job type of its own keeps the remembered one.
      patch({ title: draft.title || '', ...(draft.job_type ? { jobType: draft.job_type } : {}) })
      const picked = draft.client_id ? await pickClient(draft.client_id) : false
      if (!alive) return
      if (draft.client_id && !picked) setPrefillFailed(true)
      // Who it is for and what it is are both known: nothing left to ask.
      const title = draft.title?.trim()
      if (picked && draft.client_id && title) setFromLead({ clientId: draft.client_id, title, jobType: draft.job_type ?? null })
      else setStraightThrough(false)
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadParam, prefillAttempt])

  // The quote is saved: the lead points at it, the lists read again and the
  // quote screen opens, with its line editor ready for the first line when
  // it has none.
  async function openQuote(id: string, clientId: string, firstLine = true) {
    if (leadParam) {
      try { await markLeadQuoted(leadParam, id) } catch { /* the quote is saved; the lead keeps its status */ }
    }
    done()
    invalidateAfterQuoteWrite(queryClient, { quoteId: id, leadId: leadParam, clientId })
    hapticMedium()
    navigate(`${recordRoute('quote', id)}${firstLine ? '?lines=new' : ''}`, { replace: true })
  }

  // The picked customer's last quote, from the list already read for the
  // Quotes screen (flows-sales-14).
  const quotes = useQuotes(user?.id)
  const pickedId = client.picked?.id ?? ''
  const last = useMemo(() => lastQuoteFor(quotes.data ?? [], pickedId), [quotes.data, pickedId])

  // A new draft from it, in one tap: its lines, scope and terms, with the
  // title and scope typed here taking their place. The copy takes the
  // form's own id, so a tap tried again is the same quote.
  async function startFromLast() {
    if (!user || !last || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      const copy = await duplicateQuote({
        id: quoteId,
        source: {
          ...last,
          title: form.title.trim() || last.title,
          scope_text: form.scope.trim() || last.scope_text,
          job_type: last.job_type || form.jobType || null
        },
        userId: user.id,
        orgId,
        leadId: leadParam,
        defaults: newQuoteDefaults(profile?.preferences)
      })
      toastSuccess('Started from the last quote', 'Same lines and terms. Change what is new, then send it.')
      await openQuote(copy.id, copy.client_id, false)
    } catch (e) {
      savingRef.current = false
      setSaving(false)
      setError(plainError(e, 'Could not start from the last quote. Try again.', { kept: true, lead: true }))
    }
  }

  // Quote this, with nothing missing: make the draft and go. It waits for
  // the company and the profile, which carry the org and the quote defaults.
  useEffect(() => {
    if (!straightThrough || !fromLead || !user || membershipLoading || profileLoading || savingRef.current) return
    savingRef.current = true
    void (async () => {
      try {
        const quote = await createQuote({
          id: quoteId,
          userId: user.id,
          orgId,
          clientId: fromLead.clientId,
          leadId: leadParam,
          title: fromLead.title,
          jobType: fromLead.jobType,
          ...newQuoteDefaults(profile?.preferences)
        })
        await openQuote(quote.id, fromLead.clientId)
      } catch (e) {
        // The form takes over, filled in, with what went wrong.
        savingRef.current = false
        setStraightThrough(false)
        setError(plainError(e, 'Could not save this quote. Try again.', { kept: true, lead: true }))
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [straightThrough, fromLead, user, membershipLoading, profileLoading])

  function onClient(next: ClientFieldValue) {
    setClient(next)
    setClientError('')
    patch({ client: next.text, clientId: next.picked?.id || '' })
  }

  async function save() {
    if (!user || savingRef.current) return
    if (!client.text.trim()) { setClientError('Enter a customer.'); return }
    const contact = newName ? { email: form.email.trim(), phone: form.phone.trim() } : { email: '', phone: '' }
    if (contact.email && !isEmail(contact.email)) { setEmailError('Enter an email like name@example.com.'); return }
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      const picked = await resolveClientId(client, { userId: user.id, orgId }, contact)
      if (!picked) throw new Error('Enter a customer.')
      // The typed name may be a client already: what was typed still reaches
      // them, and what they had is kept in their notes.
      if (contact.email || contact.phone) await syncClientContact(picked.id, contact)
      const quote = await createQuote({
        id: quoteId,
        userId: user.id,
        orgId,
        clientId: picked.id,
        leadId: leadParam,
        title: form.title,
        scopeText: form.scope,
        jobType: form.jobType,
        ...newQuoteDefaults(profile?.preferences)
      })
      writeLastJobType(form.jobType)
      await openQuote(quote.id, picked.id)
    } catch (e) {
      savingRef.current = false
      setSaving(false)
      setError(plainError(e, 'Could not save this quote. Try again.', { kept: true, lead: true }))
    }
  }

  if (straightThrough && leadParam) {
    return (
      <div className="fhqt-page">
        <QuoteHeader kicker="Quote" home={recordRoute('lead', leadParam)} />
        <div className="fhqt-loading"><SkeletonRows rows={5} label="Starting the quote" /></div>
      </div>
    )
  }

  return (
    <CreateShell title="New quote" saveLabel="Save quote" saving={saving} error={error} onSave={save}>
      {prefillFailed && (
        <DataErrorState
          compact
          title="Couldn't fill this quote from the lead"
          message="Check your connection and tap Retry, or fill it in yourself."
          onRetry={() => setPrefillAttempt((n) => n + 1)}
        />
      )}
      <ClientField userId={user?.id} value={client} onChange={onClient} onListed={setListed} error={clientError} autoFocus={!clientParam && !leadParam} required />
      {last && (
        <ul className="fhqt-rows fhqt-from-last" aria-label="Start from">
          <Row
            as="li"
            title="Start from the last quote"
            subline={`${quoteTitle(last)}, ${formatMoney(Number(last.amount) || 0)}, ${shortDate(last.created_at)}. Its lines and terms, as a new draft.`}
            next={<Icon icon={ChevronRight} size={18} className="fhqt-chevron" />}
            disabled={saving}
            onClick={() => { void startFromLast() }}
          />
        </ul>
      )}
      {newName && (
        <>
          {/* Phone, then Email, as New lead and New customer ask (forms-x2). */}
          <Field label="Phone" type="tel" inputMode="tel" autoComplete="off" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          <Field label="Email" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={form.email} error={emailError} onChange={(e) => { setEmailError(''); set('email', e.target.value) }} />
        </>
      )}
      <Field label="Title" placeholder="Driveway replacement" value={form.title} onChange={(e) => set('title', e.target.value)} />
      <Choices label="Job type" options={JOB_TYPES} value={form.jobType} onChange={(v) => set('jobType', v)} />
      <Field label="Scope" multiline placeholder="What the price covers" value={form.scope} onChange={(e) => set('scope', e.target.value)} />
    </CreateShell>
  )
}
