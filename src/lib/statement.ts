import { createUuid } from './uuid.ts'
// src/lib/statement.ts
//
// Client statement, one rollup of what a client owes across ALL of
// their properties/jobs. Built for repeat clients (e.g. a property
// manager with several buildings) who want a single "here's everything
// I owe you" document instead of one invoice per job.
//
// "Owed" = (contract amount + approved change orders) − payments, per
// property, over billing stages job/invoice/closed. This is the SAME
// definition used on the Invoices screen and in rollups.ts (Clients
// list + ClientDetail "outstanding"), so the statement always agrees
// with what the app shows elsewhere (and never comes back empty for a
// contractor who tracks balances by contract/paid rather than discrete
// invoice rows).
//
// gatherStatement is a PURE function over jobs + payments the caller
// already has, no DB round-trip, trivially unit-testable.
//
// Given the client's invoices (audit 2026-11-16, S05, M-13, PT-06), Total
// due is what is owed on ISSUED invoices, by the allocator Money, the
// invoice PDF and the email use (amountsDueByInvoice), invoices billed to
// the client directly included. Contract money nobody has invoiced yet is
// listed apart, as `notInvoiced`, and is not part of Total due: a
// statement asks the customer to pay bills, not the unbilled contract.
// The in app statement, the customer link and the total posted to
// send-statement all read these figures. A caller that has not loaded the
// invoices gets the older contract less paid rollup.

// pdf.js pulls in jspdf (~390KB), load it lazily so importing this
// module (ClientDetail route graph) doesn't ship the PDF engine on the
// critical path. downloadPdf is fetched alongside generateStatement.
const loadPdf = () => import('./pdf.js')

import { amountsDueByInvoice, invoiceDueDate, isOpenInvoice, knownContractTotal, type DueInvoice } from './invoiceSettlement.ts'
import { parseDateOnly } from './dates.ts'
import { invoiceReference } from './invoiceReference.ts'
import { plainError } from './serviceErrors.ts'
import { endSendIntent, sendIntent, sendKey } from './invoiceSends.ts'

export type StatementJob = {
  id: string
  name?: string | null
  job_title?: string | null
  address?: string | null
  amount?: number | string | null
  stage?: string | null
}

export type StatementPayment = {
  contact_id?: string | null
  invoice_id?: string | null
  amount?: number | string | null
}

export type StatementInvoice = DueInvoice & {
  title?: string | null
  client_id?: string | null
  issued_at?: string | null
  /** What it still owes, when the server worked it out with rows the caller does not have (unsent drafts). */
  amount_due?: number | null
}

/** One sent invoice the customer still owes on, as a statement lists it. */
export type StatementInvoiceLine = {
  invoiceId: string
  /** The job it bills, or null for a bill to the client directly. */
  contactId: string | null
  /** The job's title, or the invoice's own title when it bills the client directly. */
  property: string
  title: string
  sequenceNumber: number | null
  clientId: string | null
  issuedAt: string | null
  createdAt: string | null
  dueAt: string | null
  amount: number
  /** What has come off it: its amount less its balance. */
  paid: number
  /** What the customer still owes on it, the same figure Money shows. */
  balance: number
}

export type StatementLine = {
  contactId: string
  property: string
  contract: number
  paid: number
  balance: number
}

export type StatementChangeOrder = {
  contact_id?: string | null
  amount?: number | string | null
  status?: string | null
}

export type StatementData = {
  /** What the customer owes on issued invoices, one line per property (or per invoice billed to the client directly). */
  lines: StatementLine[]
  /** The sum of `lines`, to the cent. */
  totalDue: number
  /** Contract balances not yet invoiced, per property. Not part of totalDue. */
  notInvoiced: StatementLine[]
  notInvoicedTotal: number
  /**
   * Given the invoices: every sent invoice still owed on, oldest due first.
   * Their balances add up to totalDue. Drafts are never here.
   */
  invoices?: StatementInvoiceLine[]
}

/**
 * Whole days a bill is past its due day, in local time; 0 on the due day,
 * before it and with no due date. Money's overdue rule (moneyView.ts
 * classifyInvoice): a bill due today is due, not late.
 */
export function daysPastDue(dueAt: string | null | undefined, now: Date): number {
  const due = parseDateOnly(dueAt ?? null)
  if (!due) return 0
  const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return Math.max(0, Math.round((today - dueDay) / 86_400_000))
}

const toCents = (n: unknown) => {
  const v = Math.round(Number(n || 0) * 100)
  return Number.isFinite(v) ? v : 0
}

// Stages that can carry a billable balance. Leads/quotes aren't owed
// yet; lost is dead. Matches the Invoices screen's job set.
const BILLING_STAGES = new Set(['job', 'invoice', 'closed'])

/** Sum of APPROVED change orders per contact, the amount that adjusts
 *  a job's true contract up (or down, for credits). */
export function approvedCoByContact(
  changeOrders: StatementChangeOrder[] | null | undefined
): Map<string, number> {
  const m = new Map<string, number>()
  for (const co of changeOrders || []) {
    if (co?.status !== 'approved' || !co.contact_id) continue
    m.set(co.contact_id, (m.get(co.contact_id) || 0) + Number(co.amount || 0))
  }
  return m
}

/**
 * Roll the client's jobs into statement lines, one row per property
 * with a positive balance. Contract = job amount + approved change
 * orders (the same "true contract" the Send-invoice sheet and PDF use),
 * so a signed change order actually raises what's owed here. Pure.
 */
export function gatherStatement(
  jobs: StatementJob[] | null | undefined,
  payments: StatementPayment[] | null | undefined,
  changeOrders: StatementChangeOrder[] | null | undefined = [],
  { invoices }: { invoices?: StatementInvoice[] | null } = {}
): StatementData {
  if (invoices) return gatherFromInvoices(jobs || [], payments || [], changeOrders || [], invoices)
  if (!jobs?.length) return { lines: [], totalDue: 0, notInvoiced: [], notInvoicedTotal: 0 }

  const paidByJob = new Map<string, number>()
  for (const p of payments || []) {
    if (!p.contact_id) continue
    paidByJob.set(p.contact_id, (paidByJob.get(p.contact_id) || 0) + Number(p.amount || 0))
  }
  const coByJob = approvedCoByContact(changeOrders)

  const lines: StatementLine[] = []
  for (const j of jobs) {
    if (j.stage && !BILLING_STAGES.has(j.stage)) continue
    const contract = Number(j.amount || 0) + (coByJob.get(j.id) || 0)
    const paid = paidByJob.get(j.id) || 0
    const balance = contract - paid
    if (balance <= 0.5) continue
    lines.push({
      contactId: j.id,
      property: j.job_title || j.name || j.address || 'Project',
      contract,
      paid,
      balance
    })
  }
  lines.sort((a, b) => b.balance - a.balance)
  const totalDue = lines.reduce((s, l) => s + l.balance, 0)
  return { lines, totalDue, notInvoiced: [], notInvoicedTotal: 0 }
}

function gatherFromInvoices(
  jobs: StatementJob[],
  payments: StatementPayment[],
  changeOrders: StatementChangeOrder[],
  invoices: StatementInvoice[]
): StatementData {
  const billing = jobs.filter((j) => !j.stage || BILLING_STAGES.has(j.stage))
  const jobIds = new Set(billing.map((j) => j.id))
  // A job's own invoices, and the ones billed to the client directly.
  const own = invoices.filter((inv) => (inv.contact_id ? jobIds.has(inv.contact_id) : true))
  const coByJob = new Map<string, StatementChangeOrder[]>()
  for (const co of changeOrders) {
    if (!co?.contact_id) continue
    const list = coByJob.get(co.contact_id)
    if (list) list.push(co)
    else coByJob.set(co.contact_id, [co])
  }
  const contractOf = (j: StatementJob) => knownContractTotal({ amount: j.amount, changeOrders: coByJob.get(j.id) ?? [] })
  const byId = new Map(billing.map((j) => [j.id, j]))
  const open = own.filter((inv) => isOpenInvoice(inv))
  const due = open.length > 0 && open.every((inv) => typeof inv.amount_due === 'number' && Number.isFinite(inv.amount_due))
    ? new Map(open.map((inv) => [inv.id, inv.amount_due as number]))
    : amountsDueByInvoice({
        invoices: own,
        payments: payments as any,
        contractFor: (id) => { const j = byId.get(id); return j ? contractOf(j) : null }
      })

  const paidByJob = new Map<string, number>()
  const paidByInvoice = new Map<string, number>()
  for (const p of payments) {
    if (p.contact_id) paidByJob.set(p.contact_id, (paidByJob.get(p.contact_id) || 0) + toCents(p.amount))
    else if (p.invoice_id) paidByInvoice.set(p.invoice_id, (paidByInvoice.get(p.invoice_id) || 0) + toCents(p.amount))
  }

  const lines: StatementLine[] = []
  const notInvoiced: StatementLine[] = []
  for (const j of billing) {
    const contract = toCents(contractOf(j) ?? 0)
    const paid = paidByJob.get(j.id) || 0
    const owed = own
      .filter((inv) => inv.contact_id === j.id && isOpenInvoice(inv))
      .reduce((s, inv) => s + toCents(due.get(inv.id)), 0)
    const property = j.job_title || j.name || j.address || 'Project'
    if (owed > 0) lines.push({ contactId: j.id, property, contract: contract / 100, paid: paid / 100, balance: owed / 100 })
    const unbilled = contract - paid - owed
    if (unbilled > 0) notInvoiced.push({ contactId: j.id, property, contract: contract / 100, paid: paid / 100, balance: unbilled / 100 })
  }
  for (const inv of own) {
    if (inv.contact_id || !isOpenInvoice(inv)) continue
    const owed = toCents(due.get(inv.id))
    if (owed <= 0) continue
    lines.push({
      contactId: inv.id,
      property: String(inv.title || '').trim() || `Invoice #${inv.sequence_number ?? ''}`.trim(),
      contract: toCents(inv.amount) / 100,
      paid: (paidByInvoice.get(inv.id) || 0) / 100,
      balance: owed / 100
    })
  }
  lines.sort((a, b) => b.balance - a.balance)
  notInvoiced.sort((a, b) => b.balance - a.balance)

  // One line per sent invoice still owed on, the same figures the property
  // lines add up: they total Total due to the cent.
  const invoiceLines: StatementInvoiceLine[] = []
  for (const inv of open) {
    const owed = toCents(due.get(inv.id))
    if (owed <= 0) continue
    const j = inv.contact_id ? byId.get(inv.contact_id) : undefined
    const title = String(inv.title || '').trim() || `Invoice #${inv.sequence_number ?? ''}`.trim()
    const amount = toCents(inv.amount)
    invoiceLines.push({
      invoiceId: inv.id,
      contactId: inv.contact_id ?? null,
      property: j ? (j.job_title || j.name || j.address || 'Project') : title,
      title,
      sequenceNumber: inv.sequence_number ?? null,
      clientId: inv.client_id ?? null,
      issuedAt: inv.issued_at ?? null,
      createdAt: inv.created_at ?? null,
      // A sent invoice with no due date is due the day it went out
      // (flows-ops-3), so it reads late here as on Money and Today.
      dueAt: invoiceDueDate(inv),
      amount: amount / 100,
      paid: Math.max(0, amount - owed) / 100,
      balance: owed / 100
    })
  }
  const dueKey = (l: StatementInvoiceLine) => parseDateOnly(l.dueAt)?.getTime() ?? Number.POSITIVE_INFINITY
  invoiceLines.sort((a, b) => dueKey(a) - dueKey(b) || (a.sequenceNumber ?? 0) - (b.sequenceNumber ?? 0))

  const sum = (list: StatementLine[]) => list.reduce((s, l) => s + toCents(l.balance), 0) / 100
  return { lines, totalDue: sum(lines), notInvoiced, notInvoicedTotal: sum(notInvoiced), invoices: invoiceLines }
}

/**
 * The invoices and payments a statement needs, for the in app screen: every
 * invoice on the client's jobs and every invoice billed to the client
 * directly, void ones included, and the payments on those jobs and invoices with the invoice
 * each one paid. Row level security keeps it to the signed in company.
 */
export async function fetchStatementMoney(clientId: string): Promise<{ invoices: StatementInvoice[]; payments: StatementPayment[] }> {
  const [{ supabase }, { MOVED_STAGE_FILTER }] = await Promise.all([import('./supabase.ts'), import('./stages.ts')])
  const invoiceColumns = 'id, contact_id, client_id, title, amount, status, due_at, sequence_number, issued_at, created_at'
  const paymentColumns = 'id, contact_id, invoice_id, amount'
  // Void invoices too: money paid on a bill that was voided goes to the
  // job's other bills, as Money's allocator reads it, so this statement and
  // Who owes you agree to the cent (flows-ops-2). gatherStatement never
  // lists a void invoice.
  // Every read needs only the customer, so they all start together and a
  // slow signal costs one wait, however the customer page was opened
  // (states-13). Invoices and payments on the customer's jobs are found
  // through the job, and payments on bills straight to the customer through
  // the bill (inner joins), then kept to the jobs and bills read here.
  const onCustomersJobs = <T extends { not: (column: string, operator: string, value: string) => T; eq: (column: string, value: string) => T }>(query: T) =>
    query.eq('fh_contacts.client_id', clientId).not('fh_contacts.stage', 'in', MOVED_STAGE_FILTER)
  const [jobsRes, byClient, byJob, onJobs, onBills] = await Promise.all([
    supabase.from('fh_contacts').select('id').eq('client_id', clientId).not('stage', 'in', MOVED_STAGE_FILTER),
    supabase.from('fh_invoices').select(invoiceColumns).eq('client_id', clientId),
    onCustomersJobs(supabase.from('fh_invoices').select(`${invoiceColumns}, fh_contacts!fh_invoices_contact_id_fkey!inner(client_id, stage)`)),
    onCustomersJobs(supabase.from('fh_payments').select(`${paymentColumns}, fh_contacts!fh_payments_contact_id_fkey!inner(client_id, stage)`)),
    supabase.from('fh_payments').select(`${paymentColumns}, fh_invoices!fh_payments_invoice_id_fkey!inner(client_id, contact_id)`)
      .eq('fh_invoices.client_id', clientId)
      .is('fh_invoices.contact_id', null)
  ])
  if (jobsRes.error) throw jobsRes.error
  if (byClient.error) throw byClient.error
  if (byJob.error) throw byJob.error
  if (onJobs.error) throw onJobs.error
  if (onBills.error) throw onBills.error
  const jobIds = new Set(((jobsRes.data ?? []) as { id: string }[]).map((j) => j.id))
  // The joins are how the rows were found, not part of what they hold.
  const invoiceRow = ({ id, contact_id, client_id, title, amount, status, due_at, sequence_number, issued_at, created_at }: StatementInvoice & Record<string, unknown>) =>
    ({ id, contact_id, client_id, title, amount, status, due_at, sequence_number, issued_at, created_at }) as StatementInvoice
  const paymentRow = ({ id, contact_id, invoice_id, amount }: StatementPayment & { id: string }) => ({ id, contact_id, invoice_id, amount })
  const invoices = uniqueById([...(byClient.data ?? []), ...(byJob.data ?? [])].map((row) => invoiceRow(row as StatementInvoice & Record<string, unknown>)))
    .filter((inv) => !inv.contact_id || jobIds.has(inv.contact_id))
  const directIds = new Set(invoices.filter((inv) => !inv.contact_id).map((inv) => inv.id))
  const jobPayments = ((onJobs.data ?? []) as Array<StatementPayment & { id: string }>)
    .filter((p) => !!p.contact_id && jobIds.has(p.contact_id))
    .map(paymentRow)
  // A payment on a voided bill is read too; the allocator decides where it
  // goes, as it does for Money.
  const billPayments = ((onBills.data ?? []) as Array<StatementPayment & { id: string }>)
    .filter((p) => !!p.invoice_id && directIds.has(p.invoice_id))
    .map(paymentRow)
  const payments = uniqueById([...jobPayments, ...billPayments])
  return { invoices, payments }
}

/**
 * The one read of a customer's statement money, shared by the customer
 * page's Statement button and the statement screen, so both total the same
 * invoices and payments through gatherStatement (formats-5). It needs only
 * the customer: the read finds their jobs itself, so the page can start it
 * the moment it opens (states-13). A list of job ids from an older caller is
 * not needed and does not change the read.
 */
export function statementMoneyQuery(clientId: string | undefined, _jobIds?: readonly string[]) {
  return {
    queryKey: ['clientStatementMoney', clientId] as const,
    queryFn: () => fetchStatementMoney(clientId as string)
  }
}

function uniqueById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Map<string, T>()
  for (const r of rows) if (r?.id && !seen.has(r.id)) seen.set(r.id, r)
  return [...seen.values()]
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** One open invoice as the statement PDF prints it. */
export type StatementPdfInvoice = { number: string; title: string; due: string; amount: number; paid: number; balance: number }

/**
 * The statement's open invoices as the PDF table rows, the same rows the
 * statement screen lists: the number the customer reads on the invoice,
 * what it is for, when it is due and how late it is, its amount, what was
 * paid and its balance (flows-ops-23).
 */
export function statementPdfInvoices(data: StatementData, companyName: string | null | undefined, now: Date): StatementPdfInvoice[] {
  return (data.invoices ?? []).map((l) => {
    const due = parseDateOnly(l.dueAt)
    const late = daysPastDue(l.dueAt, now)
    const day = due ? `${SHORT_MONTHS[due.getMonth()]} ${due.getDate()}, ${due.getFullYear()}` : ''
    return {
      number: invoiceReference({ id: l.invoiceId, sequence_number: l.sequenceNumber, contact_id: l.contactId, client_id: l.clientId, issued_at: l.issuedAt, created_at: l.createdAt }, companyName),
      title: l.title,
      due: late > 0 ? `${day}\n${late} ${late === 1 ? 'day' : 'days'} overdue` : day,
      amount: l.amount,
      paid: l.paid,
      balance: l.balance
    }
  })
}

/** Build the statement PDF result (doc + filename + totalDue). */
export async function buildStatementPdf({ company, client, data }: {
  company: any
  client: any
  data: StatementData
}) {
  // generateStatement lives in the untyped pdf.js, its array params
  // infer as never[], so the typed payload goes through `as any`.
  const { generateStatement } = await loadPdf()
  return generateStatement({
    company,
    client,
    lines: data.lines,
    invoices: statementPdfInvoices(data, company?.name, new Date()),
    statementId: client?.id
  } as any)
}

/** Build + trigger a local download. */
export async function downloadStatement(args: { company: any; client: any; data: StatementData }) {
  const result = await buildStatementPdf(args)
  const { downloadPdf } = await loadPdf()
  downloadPdf(result)
  return result
}

export type SendStatementResult =
  | { ok: true; recipient: string }
  | { ok: false; reason: 'no_email' | 'sender_not_configured' | 'error'; message?: string }

/**
 * Email the statement: render → upload to storage → POST send-statement.
 * Falls back to a local download when the email sender isn't configured.
 * One send id per send, kept with the PDF the first try uploaded for every
 * retry until the email goes out or the statement or its recipient change,
 * so after an unclear failure the server's provider key is the same and the
 * customer gets one email (lib/invoiceSends).
 */
export async function sendStatementEmail({ company, client, data, userId, recipientEmail }: {
  company: any
  client: any
  data: StatementData
  userId: string
  recipientEmail?: string | null
}): Promise<SendStatementResult> {
  const recipient = (recipientEmail || client?.email || '').trim()
  if (!recipient) return { ok: false, reason: 'no_email' }

  const { supabase, authHeaders } = await import('./supabase.ts')
  const key = sendKey.statement(client.id)
  const intent = sendIntent(key, JSON.stringify([recipient, data.totalDue, data.lines]))
  let result: any = null
  let file = intent.upload
  if (!file) {
    result = await buildStatementPdf({ company, client, data })
    if (!result?.doc) return { ok: false, reason: 'error', message: 'The statement PDF could not be made. Try again.' }

    const blob = result.doc.output('blob')
    const rowId = createUuid()
    const path = `${userId}/statements/${rowId}.pdf`
    const { error: upErr } = await supabase.storage
      .from('job-files')
      .upload(path, blob, { upsert: false, contentType: 'application/pdf' })
    if (upErr) return { ok: false, reason: 'error', message: plainError(upErr, 'The statement PDF could not be saved, so nothing was sent. Try again.') }
    file = { path, filename: result.filename as string }
    intent.upload = file
  }

  const sendRes = await fetch('/api/send-statement', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({
      client_id: client.id,
      sender_user_id: userId,
      recipient_email: recipient,
      recipient_name: client.company_name || client.name || null,
      storage_path: file.path,
      filename: file.filename,
      send_id: intent.id,
      // The statement's own figure, to the cent, the one the screen shows.
      total_due: data.totalDue
    })
  })
  const body = await sendRes.json().catch(() => ({}))

  if (sendRes.status === 503 && body?.error === 'sender_not_configured') {
    const { downloadPdf } = await loadPdf()
    downloadPdf(result ?? await buildStatementPdf({ company, client, data }))
    return { ok: false, reason: 'sender_not_configured' }
  }
  if (!sendRes.ok || !body?.ok) {
    return { ok: false, reason: 'error', message: plainError({ ...body, status: sendRes.status }, 'The statement was not sent. Try again.') }
  }
  endSendIntent(key, intent)
  return { ok: true, recipient }
}
