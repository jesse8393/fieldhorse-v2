// New invoice (PHASE9_PLAN Task 8, SPEC D59, D61, D62). An invoice needs a
// client and an amount. It may bill one of that client's open jobs, picked
// from a short list on the screen (prefilled from ?job=, as Invoice this
// and the job's Invoices tab send it). With no job it bills the client
// directly through fh_invoices.client_id.
//
// For a job, chips under the amount fill what is worth billing
// (invoiceAmounts.ts; flows-ops-14, flows-sales-m3): the deposit the
// payment terms ask for while nothing is invoiced, a tenth, a quarter or
// half of the contract, or the balance not invoiced yet. The screen opens
// on the deposit when one is owed first, else on the balance, and names
// the invoice to match (Deposit, Draw 2, Final balance) until the person
// types a description of their own.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Field, formatMoney } from '../../components/fh'
import ClientField, { fetchClientPick, resolveClientId, type ClientFieldValue, type ClientPick } from '../../components/ClientField.tsx'
import CreateShell, { Choices, moneyInput, useDraft } from '../new/CreateShell.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { createInvoice, invalidateAfterInvoiceCreate } from '../../lib/invoices.ts'
import { createUuid } from '../../lib/uuid.ts'
import { fetchInvoiceReviewContext } from '../../lib/invoiceReviewContext.ts'
import { reviewInvoice } from '../../lib/invoiceReview.js'
import { JOB_STAGES } from '../../lib/stages.ts'
import { recordRoute } from '../../lib/records.ts'
import { hapticMedium } from '../../lib/haptics.ts'
import { plainError } from '../../lib/serviceErrors.ts'
import { shortDate } from './useInvoiceScreen.ts'
import { toCents } from '../../lib/cents.ts'
import { amountChoices, amountText, startingChoice, termsDeposit, type AmountChoice, type TermsDeposit } from './invoiceAmounts.ts'

type Job = { id: string; job_title: string | null; name: string | null; amount: number | null; client_id: string | null; stage: string | null; terms_text: string | null }
const JOB_COLUMNS = 'id, job_title, name, amount, client_id, stage, terms_text'

/** What a job has left to invoice, read fresh, and what its terms ask for first. */
type Billing = {
  jobId: string
  contractTotal: number | null
  uninvoiced: number
  /** Invoices on the job that are not void. */
  invoiceCount: number
  deposit: TermsDeposit | null
  jobTitle: string
}

type Form = {
  /** The invoice's id, minted once per form so a retried save is the same invoice (DATA-12). */
  requestId: string
  client: string
  clientId: string
  jobId: string
  amount: string
  description: string
  due: string
  instructions: string
}

const EMPTY: Form = { requestId: '', client: '', clientId: '', jobId: '', amount: '', description: '', due: '', instructions: '' }

const DUE = [
  { value: '0', label: 'On receipt' },
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '30', label: '30 days' }
]

// A new invoice always has a due date (flows-ops-3): with none, it could
// never turn overdue, so it was never chased. Due starts on the term this
// device used last, else on receipt, and one chip is always chosen.
const DEFAULT_DUE = '0'
const DUE_KEY = 'fh:invoice-due-term'

function rememberedDue(): string {
  try {
    const saved = localStorage.getItem(DUE_KEY)
    return DUE.some((d) => d.value === saved) ? String(saved) : DEFAULT_DUE
  } catch {
    return DEFAULT_DUE
  }
}

function rememberDue(days: string) {
  try { localStorage.setItem(DUE_KEY, days) } catch { /* private mode: the next invoice starts on receipt */ }
}

function dueAt(days: string): string {
  const d = new Date()
  d.setDate(d.getDate() + Number(days))
  return d.toISOString()
}

// What is left to invoice: the contract plus approved change orders, less
// every invoice that is not void (the figure Invoice this hands over, D61).
// The deposit is looked for only while the job has no invoice. Blank terms
// carry the default deposit only on a job a quote became, since only that
// customer was shown it.
async function jobBilling(job: Job): Promise<Billing> {
  const context = await fetchInvoiceReviewContext(job.id)
  const contractTotal = context.contractTotal
  const invoiced = context.invoices.reduce((sum, invoice) => sum + (Number.isFinite(Number(invoice.amount)) ? Math.max(0, Number(invoice.amount)) : 0), 0)
  const uninvoiced = contractTotal == null ? 0 : Math.max(0, Math.round((contractTotal - invoiced) * 100) / 100)
  let deposit: TermsDeposit | null = null
  if (contractTotal != null && context.invoices.length === 0) {
    let fromQuote = false
    if (!String(job.terms_text ?? '').trim()) {
      const { data } = await supabase.from('fh_quotes').select('id').eq('job_id', job.id).limit(1)
      fromQuote = (data?.length ?? 0) > 0
    }
    deposit = termsDeposit({ contractTotal, termsText: job.terms_text, fromQuote })
  }
  return { jobId: job.id, contractTotal, uninvoiced, invoiceCount: context.invoices.length, deposit, jobTitle: job.job_title || '' }
}

export default function InvoiceNew() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { orgId } = useMembership()
  const [params] = useSearchParams()
  const clientParam = params.get('client')
  const jobParam = params.get('job')
  const text = params.get('text')
  const queryClient = useQueryClient()
  const [requestId] = useState(createUuid)
  const [startDue] = useState(rememberedDue)
  const { form, set, patch, done } = useDraft<Form>('invoice', { ...EMPTY, requestId, due: startDue }, text ? { description: text } : null)
  // A draft kept from before Due had a default holds none: it starts on one too.
  const due = DUE.some((d) => d.value === form.due) ? form.due : startDue
  const invoiceId = form.requestId || requestId
  const savingRef = useRef(false)
  const [client, setClient] = useState<ClientFieldValue>({ text: form.client, picked: null })
  const [jobs, setJobs] = useState<Job[]>([])
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<{ client?: string; amount?: string; save?: string }>({})
  const [billing, setBilling] = useState<Billing | null>(null)
  // The description this screen filled in last. While the field still
  // holds it (or is empty) a chip may rename the invoice; typed words stay.
  const autoDescription = useRef<string | null>(null)
  const choices = useMemo(
    () => (billing && billing.jobId === form.jobId ? amountChoices(billing) : []),
    [billing, form.jobId]
  )

  function applyPick(c: ClientPick) {
    setClient({ text: c.name, picked: c })
    patch({ client: c.name, clientId: c.id })
  }

  useEffect(() => {
    if (!clientParam || jobParam) return
    let alive = true
    void fetchClientPick(clientParam).then((c) => { if (alive && c) applyPick(c) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientParam])

  // Invoice this on a job: the job, its client, its balance and its title.
  useEffect(() => {
    if (!jobParam) return
    let alive = true
    void (async () => {
      const { data } = await supabase.from('fh_contacts').select(JOB_COLUMNS).eq('id', jobParam).maybeSingle()
      if (!alive || !data) return
      const job = data as Job
      let read: Billing
      try { read = await jobBilling(job) }
      catch { if (alive) setErrors({ save: 'Could not verify existing invoices. Retry before billing this job.' }); return }
      if (!alive) return
      const start = startingChoice(amountChoices(read))
      const description = start?.name || job.job_title || ''
      autoDescription.current = description
      setBilling(read)
      patch({ jobId: job.id, amount: start ? amountText(start.amount) : '', description })
      if (job.client_id) {
        const c = await fetchClientPick(job.client_id)
        if (alive && c) applyPick(c)
      }
    })()
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobParam])

  // The picked client's open jobs, to bill one of them.
  const clientId = client.picked?.id || ''
  useEffect(() => {
    if (!clientId) { setJobs([]); return }
    let alive = true
    void supabase
      .from('fh_contacts')
      .select(JOB_COLUMNS)
      .eq('client_id', clientId)
      .in('stage', JOB_STAGES)
      .order('created_at', { ascending: false })
      .limit(12)
      .then(({ data }) => { if (alive) setJobs((data || []) as Job[]) })
    return () => { alive = false }
  }, [clientId])

  function onClient(next: ClientFieldValue) {
    setClient(next)
    patch({ client: next.text, clientId: next.picked?.id || '', jobId: next.picked?.id === form.clientId ? form.jobId : '' })
  }

  // True while the description is still the one this screen wrote, or empty.
  const descriptionIsOurs = () => form.description.trim() === '' || form.description === autoDescription.current

  async function pickJob(job: Job | null) {
    if (!job) { patch({ jobId: '' }); return }
    let read: Billing
    try { read = await jobBilling(job) }
    catch { setErrors({ save: 'Could not verify existing invoices. Retry before billing this job.' }); return }
    const start = startingChoice(amountChoices(read))
    const rename = descriptionIsOurs()
    const description = rename ? start?.name || job.job_title || '' : form.description
    if (rename) autoDescription.current = description
    setBilling(read)
    patch({ jobId: job.id, amount: start ? amountText(start.amount) : '', description })
  }

  // A draft brought back names its job: read what the job has left, so the
  // chips show, and leave what was typed alone.
  const billedJobId = billing?.jobId
  useEffect(() => {
    if (!form.jobId || billedJobId === form.jobId) return
    const job = jobs.find((j) => j.id === form.jobId)
    if (!job) return
    let alive = true
    void jobBilling(job).then((read) => { if (alive) setBilling(read) }).catch(() => { /* no chips; Save still checks the contract */ })
    return () => { alive = false }
  }, [form.jobId, jobs, billedJobId])

  function pickAmount(choice: AmountChoice) {
    const rename = descriptionIsOurs()
    if (rename) autoDescription.current = choice.name
    patch({ amount: amountText(choice.amount), ...(rename ? { description: choice.name } : {}) })
    setErrors((e) => ({ ...e, amount: undefined }))
  }

  // The chip whose amount is in the field, if any.
  const chosen = choices.find((c) => toCents(c.amount) === toCents(form.amount))?.key ?? ''
  const amountsNote = !billing || billing.contractTotal == null ? '' : [
    choices.some((c) => c.key === 'deposit') && billing.deposit ? `The payment terms ask for a ${formatMoney(billing.deposit.amount)} deposit.` : '',
    billing.invoiceCount === 0
      ? `Nothing on the ${formatMoney(billing.contractTotal)} contract is invoiced yet.`
      : `${formatMoney(billing.uninvoiced)} of the ${formatMoney(billing.contractTotal)} contract is not invoiced yet.`
  ].filter(Boolean).join(' ')

  async function save() {
    if (!user || savingRef.current) return
    const next: typeof errors = {}
    if (!client.text.trim()) next.client = 'Enter a customer.'
    const amount = Number(form.amount)
    if (!form.amount.trim() || !Number.isFinite(amount) || amount <= 0) next.amount = 'Enter an amount, such as 1240.00.'
    if (next.client || next.amount) { setErrors(next); return }
    savingRef.current = true
    setSaving(true)
    setErrors({})
    try {
      const picked = await resolveClientId(client, { userId: user.id, orgId })
      if (!picked) throw new Error('Enter a customer.')
      const context = await fetchInvoiceReviewContext(form.jobId || null, picked.id)
      // Under its own id, so a first try that saved is not counted against this one.
      const dueDate = dueAt(due)
      const review = reviewInvoice({ invoice: { id: invoiceId, contact_id: form.jobId || null, client_id: picked.id, amount, title: form.description, due_at: dueDate, status: 'draft' }, ...context })
      if (review.excess > 0) throw new Error(`Only ${formatMoney(review.available ?? 0)} remains unreserved on this contract. Review existing drafts or approve added scope before billing more.`)
      const { data, error } = await createInvoice({
        id: invoiceId,
        contact: form.jobId ? { id: form.jobId } : null,
        clientId: picked.id,
        userId: user.id,
        title: form.description.trim() || 'Invoice',
        description: form.description,
        amount,
        due_at: dueDate,
        notes: form.instructions
      })
      if (error || !data) throw new Error(error?.message || 'Could not save this invoice.')
      done()
      rememberDue(due)
      invalidateAfterInvoiceCreate(queryClient, { clientId: picked.id, jobId: form.jobId || null })
      hapticMedium()
      navigate(recordRoute('invoice', data.id), { replace: true })
    } catch (e) {
      savingRef.current = false
      setSaving(false)
      setErrors({ save: plainError(e, 'Could not save this invoice. Try again.', { kept: true, lead: true }) })
    }
  }

  return (
    <CreateShell title="New invoice" saveLabel="Save invoice" saving={saving} error={errors.save} onSave={save}>
      <ClientField userId={user?.id} value={client} onChange={onClient} error={errors.client} autoFocus={!clientParam && !jobParam} onPick={applyPick} required />
      {jobs.length > 0 && (
        <fieldset className="fhnew-choices">
          <legend className="fhnew-choices__label">Job</legend>
          <ul className="fhnew-jobs" aria-label="Jobs to bill">
            {jobs.map((j) => {
              const on = j.id === form.jobId
              return (
                <li key={j.id}>
                  <button type="button" className={`fhnew-job${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => void pickJob(on ? null : j)}>
                    <span>{j.job_title || j.name || 'Untitled job'}</span>
                    {j.amount != null && j.amount > 0 && <span className="fhnew-job__money">{formatMoney(j.amount)}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="fhnew-note">{form.jobId ? 'Bills this job. Prefilled amount excludes existing invoices and reserved drafts.' : 'No job picked: bills the customer directly.'}</p>
        </fieldset>
      )}
      <Field label="Amount" money required inputMode="decimal" placeholder="0.00" value={form.amount} error={errors.amount} onChange={(e) => set('amount', moneyInput(e.target.value))} />
      {choices.length > 0 && (
        <>
          <Choices
            label="Quick amounts"
            options={choices.map((c) => ({ value: c.key, label: c.label }))}
            value={chosen}
            onChange={(key) => { const choice = choices.find((c) => c.key === key); if (choice) pickAmount(choice) }}
          />
          <p className="fhnew-note">{amountsNote}</p>
        </>
      )}
      <Field label="Description" helper="Prints on the invoice. Name separate installments clearly, such as Draw 2 or Final balance." value={form.description} onChange={(e) => set('description', e.target.value)} />
      {/* Tapping the chosen term again keeps it: an invoice always has one. */}
      <Choices label="Due" options={DUE} value={due} onChange={(v) => { if (v) set('due', v) }} />
      <p className="fhnew-note">{`Due ${due === '0' ? 'today, ' : ''}${shortDate(dueAt(due), new Date())}.`}</p>
      <Field label="Payment instructions" multiline placeholder="Check, Zelle, or card by link" value={form.instructions} onChange={(e) => set('instructions', e.target.value)} />
    </CreateShell>
  )
}
