import { createUuid } from '../../lib/uuid.ts'
// The quote's document, out the door (Phase 9, Task 10): the proposal PDF,
// the email send, the share link and the electronic signature request, for
// an fh_quotes row. Moved here from the job page's Quote tab, which did the
// same for a contact at stage quote. Every path reads the lines fresh by
// quote_id, so a save still landing is in the document.
//
// Nothing here sends on its own: each function runs on a tap, and the
// Netlify functions behind /api/send-quote and /api/docusign-send do the
// sending. Task 11 teaches them to read the quote by quote_id; until then
// the old contact id rides along when the quote has one.

import { readApprovedDocument } from './approvedDocument.ts'
import { proposalIssuedAt } from '../../lib/proposalDate.ts'
import { supabase, authHeaders } from '../../lib/supabase.ts'
import { mintPublicLink } from '../../lib/publicLink.ts'
import { quoteFollowUpDate } from '../../lib/quoteFollowUp.ts'
import { endSendIntent, sendIntent, sendKey } from '../../lib/invoiceSends.ts'
import { loadProjectPhotosForPdf } from '../ContactDetail/sections/DocumentPreviewPane.tsx'
import { quoteAsContact, type QuoteWithClient } from './quoteShape.ts'
import { plainError } from '../../lib/serviceErrors.ts'

// Lazy, pdf.js plus jspdf and autoTable are large. Only loads on a tap.
async function loadPdf(): Promise<any> {
  return import('../../lib/pdf.js')
}

export type Company = {
  name: string
  address: string
  phone: string
  email: string
  website: string
  logo_url: string | null
  brand_accent_hex: string | null
  estimate_template: string
  license_number: string
  insured_text: string
  warranty_default: string
}

/** The company block the proposal prints, from the profile of the quote's company (useDocumentProfile). */
export function companyFromProfile(profile: any): Company {
  return {
    name: profile?.company_name || profile?.full_name || 'My Company',
    address: profile?.company_address || '',
    phone: profile?.company_phone || '',
    // The customer facing company_email over the operator's auth email.
    email: profile?.company_email || profile?.email || '',
    website: profile?.company_website || '',
    logo_url: profile?.logo_url || null,
    brand_accent_hex: profile?.brand_accent_hex || null,
    estimate_template: profile?.estimate_template || 'classic',
    license_number: profile?.license_number || '',
    insured_text: profile?.insured_text || '',
    warranty_default: profile?.warranty_default || ''
  }
}

/** The old fh_contacts id the quote came from, or the job it became, for the server routes that still want one. */
export function legacyContactId(quote: QuoteWithClient): string | null {
  return quote.job_id || quote.origin_contact_id || null
}

export type BuildInput = {
  quote: QuoteWithClient
  company: Company
  userId: string
  /** The address the proposal is going to, found the way Money finds it. */
  recipientEmail: string | null
  insurance?: any
}

export class NoLinesError extends Error {
  constructor() { super('Add at least one line in the total before building the quote.') }
}

/** The quote's lines, read fresh, in their order. */
async function readQuoteItems(quoteId: string): Promise<any[]> {
  const { data, error } = await supabase
    .from('fh_quote_items')
    .select('*')
    .eq('quote_id', quoteId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return data || []
}

/** Reads the lines (unless given) and builds the proposal PDF. Throws NoLinesError with no base line. */
export async function buildQuotePdf({ quote, company, userId, recipientEmail, insurance = null }: BuildInput, lines?: any[]) {
  const { generateQuote } = await loadPdf()
  const saved = await readApprovedDocument(quote)
  const items: any[] = saved?.items ?? lines ?? await readQuoteItems(quote.id)
  if (items.filter((i) => !i.is_optional && !i.is_excluded).length === 0) throw new NoLinesError()

  // Photos for the cover and the scope sections, from the job the quote came
  // from or became, best effort. A quote with neither has none.
  const photoSource = legacyContactId(quote)
  const photos: any[] = photoSource ? await loadProjectPhotosForPdf(photoSource, userId).catch(() => []) : []

  // A new delivery address can receive an unchanged copy of a prior approval.
  const contact = { ...quoteAsContact(quote, recipientEmail), email: recipientEmail || null, ...saved?.fields }
  const result = await generateQuote({
    company: { ...company, ...saved?.company },
    contact: {
      id: contact.id,
      name: contact.name,
      address: contact.address,
      phone: contact.phone,
      email: contact.email,
      job_title: contact.job_title,
      amount: contact.amount
    },
    items,
    approval: saved?.approval,
    scope: contact.scope_text || '',
    terms: contact.terms_text || '',
    exclusions: contact.exclusions_text || '',
    expiresAt: contact.quote_expires_at || null,
    issuedAt: proposalIssuedAt(quote),
    status: quote.status || 'draft',
    quoteId: quote.id,
    photos,
    insurance,
    changeOrders: []
  } as any)
  if (!result?.doc) throw new Error('PDF generator returned no document')
  return result
}

export async function downloadQuotePdf(result: any) {
  const { downloadPdf } = await loadPdf()
  downloadPdf(result)
}

// Saves the PDF to job-files so the server can pull it by path with the
// service role. A quote that became a job also gets a Files row on that
// job; a quote with no job has nowhere to list the file, so only storage
// keeps it.
async function uploadQuotePdf(quote: QuoteWithClient, userId: string, result: any): Promise<string> {
  const blob = result.doc.output('blob')
  const rowId = createUuid()
  const path = `${userId}/quotes/${quote.id}/${rowId}.pdf`
  const { error: upErr } = await supabase.storage
    .from('job-files')
    .upload(path, blob, { upsert: false, contentType: 'application/pdf' })
  if (upErr) throw new Error(plainError(upErr, 'The quote PDF could not be saved, so nothing was sent. Try again.'))
  if (quote.job_id) {
    const { error: insErr } = await supabase.from('fh_job_files').insert({
      id: rowId,
      user_id: userId,
      job_id: quote.job_id,
      filename: result.filename,
      storage_path: path,
      mime_type: 'application/pdf',
      size_bytes: blob.size || 0,
      kind: 'file'
    })
    if (insErr) console.warn('[quote] fh_job_files row insert failed', insErr)
  }
  return path
}

export type SendOutcome = { kind: 'sent' } | { kind: 'sender_not_configured'; result: any }

/**
 * Builds the PDF, saves it and asks the server to email it. One send id
 * per send, kept for every retry until the email goes out or the quote,
 * its lines or its recipient change: a retry sends the same id and the PDF
 * the first try uploaded, so after an unclear failure the server's
 * provider key is the same and the customer gets one email.
 */
export async function sendQuoteByEmail(input: BuildInput & { preferences: unknown; message?: string }): Promise<SendOutcome> {
  const { quote, userId, recipientEmail } = input
  // The owner's note from the Preview, if any, goes into the email; a new
  // note is a new email, so it is part of what keeps a retry the same send.
  const message = String(input.message ?? '').trim()
  if (!recipientEmail) throw new Error('Add a customer email first so we know where to send.')
  const items = await readQuoteItems(quote.id)
  const key = sendKey.quote(quote.id)
  const intent = sendIntent(key, JSON.stringify([quote.updated_at, quote.scope_text, quote.terms_text, quote.exclusions_text, quote.expires_at, recipientEmail, items, message]))
  let result: any = null
  let file = intent.upload
  if (!file) {
    result = await buildQuotePdf(input, items)
    file = { path: await uploadQuotePdf(quote, userId, result), filename: result.filename }
    intent.upload = file
  }
  const res = await fetch('/api/send-quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({
      quote_id: quote.id,
      contact_id: legacyContactId(quote),
      sender_user_id: userId,
      recipient_email: recipientEmail,
      recipient_name: quote.fh_clients?.name || null,
      storage_path: file.path,
      filename: file.filename,
      send_id: intent.id,
      follow_up_on: quoteFollowUpDate(input.preferences),
      ...(message ? { sender_message: message } : {})
    })
  })
  const body = await res.json().catch(() => ({}))
  if (res.status === 503 && body?.error === 'sender_not_configured') return { kind: 'sender_not_configured', result: result ?? await buildQuotePdf(input, items) }
  if (!res.ok || !body?.ok) throw new Error(plainError({ ...body, status: res.status }, 'The quote was not sent. Try again.'))
  endSendIntent(key, intent)
  return { kind: 'sent' }
}

/** Builds the PDF, saves it and asks DocuSign for a signature. */
export async function sendQuoteForSignature(input: BuildInput): Promise<'sent' | 'esign_not_configured'> {
  const { quote, userId, recipientEmail } = input
  if (!recipientEmail) throw new Error('Add a customer email first. DocuSign sends the signing request to the customer email.')
  const result = await buildQuotePdf(input)
  const path = await uploadQuotePdf(quote, userId, result)
  const res = await fetch('/api/docusign-send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({
      quote_id: quote.id,
      contact_id: legacyContactId(quote),
      sender_user_id: userId,
      recipient_email: recipientEmail,
      recipient_name: quote.fh_clients?.name || null,
      storage_path: path
    })
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 503 && data?.error === 'esign_not_configured') return 'esign_not_configured'
  if (!res.ok || !data?.ok) throw new Error(plainError({ ...data, status: res.status }, 'The signing request was not sent. Try again.'))
  return 'sent'
}

/**
 * Mints the customer link for the quote and returns its URL. Text the link
 * passes the token its sms: link already carries, so the link the customer
 * is texted is the one saved here.
 */
/** The query that says whether a customer link to the quote still opens (Change customer reads it). */
export const quoteLinksKey = (quoteId: string) => ['quoteLinks', quoteId] as const

export async function mintQuoteLink(quote: QuoteWithClient, userId: string, token?: string): Promise<string> {
  const link = await mintPublicLink({ quoteId: quote.id, contactId: legacyContactId(quote), userId, kind: 'proposal', token })
  return link.url
}

/** Only a draft or requested revision needs a manual delivery acknowledgement. */
export function canMarkSent(status: string | null | undefined): boolean {
  return ['draft', 'changes_requested'].includes(String(status || '').toLowerCase())
}

/** Confirm delivery only while the stored quote is still the version of its
 * lifecycle the operator saw. A concurrent approval, request or conversion
 * must win over this acknowledgement. */
export async function markQuoteSent(quoteId: string, expectedStatus: string | null | undefined) {
  const status = String(expectedStatus || '').toLowerCase()
  if (!quoteId || !canMarkSent(status)) throw new Error('This quote cannot be marked as sent.')
  const sentAt = new Date().toISOString()
  const { data, error } = await supabase
    .from('fh_quotes')
    .update({ status: 'sent', sent_at: sentAt })
    .eq('id', quoteId)
    .eq('status', status)
    .is('job_id', null)
    .select('id,status,sent_at')
    .maybeSingle()
  if (error) throw new Error(error.message || 'The quote could not be updated.')
  if (!data || data.id !== quoteId || data.status !== 'sent' || !data.sent_at || Date.parse(data.sent_at) !== Date.parse(sentAt)) {
    throw new Error('This quote has changed. Review its current status before marking it as sent.')
  }
  return data
}

/** What a Mark as sent changed, so it can be taken back: the status and send date before it, and the send date it wrote. */
export type SentMark = { status: string; sentAtBefore: string | null; sentAt: string }

/**
 * Takes back a Mark as sent: the quote goes back to the status and send
 * date it had. Text the link marks a quote sent as Messages opens, and the
 * person may close Messages without sending (flows-sales-x1). It applies
 * only while the quote is still the sent quote that mark made, so a view,
 * an approval or a later send by the customer or another device wins.
 */
export async function unmarkQuoteSent(quoteId: string, mark: SentMark) {
  const status = String(mark.status || '').toLowerCase()
  if (!quoteId || !canMarkSent(status)) throw new Error('This quote cannot be marked as not sent.')
  const { data, error } = await supabase
    .from('fh_quotes')
    .update({ status, sent_at: mark.sentAtBefore })
    .eq('id', quoteId)
    .eq('status', 'sent')
    .eq('sent_at', mark.sentAt)
    .is('job_id', null)
    .select('id,status')
    .maybeSingle()
  if (error) throw new Error(error.message || 'The quote could not be updated.')
  if (!data || data.id !== quoteId || data.status !== status) {
    throw new Error('This quote has changed. Review its current status before marking it as not sent.')
  }
  return data
}

/** An iPhone running the app from the home screen, where the share sheet hands a link on. */
export function isIosStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const standalone = (window.navigator as any).standalone === true
    || window.matchMedia?.('(display-mode: standalone)').matches
  return standalone && /iphone|ipad|ipod/i.test(window.navigator.userAgent)
}
