// Netlify Function — GET /api/public-link?token=XYZ
//
// Public, unauthenticated endpoint. Resolves a fh_public_links token
// to the underlying contact + all the data the public ProposalTemplate
// / InvoiceTemplate need to render. Uses the Supabase service-role
// key so the table itself stays opaque to direct PostgREST (the only
// policy on fh_public_links is owner-only).
//
// Behavior:
//   - token not found / revoked / expired → 404 with a friendly body
//   - on success: returns { kind, contact, company, payments, items,
//                            changeOrders, insurance, paymentSchedule,
//                            stage }
//   - side effect: bumps view_count + last_viewed_at on the token row
//     (best-effort; the response goes out either way)
//
// The contractor's `company` block is built from their profile so the
// rendered doc carries their branding (logo, accent color, license,
// insured text, warranty default).
//
// Customer sees no FieldHorse branding — matches the white-label
// policy enforced across send-quote / send-invoice / send-message.

import { createClient } from '@supabase/supabase-js'
import { supabaseServiceConfig } from './lib/serviceConfig.js'
import { createHash } from 'node:crypto'
import { alertLinkRecipients } from './lib/linkAlerts.js'
import { clientIp, hashIdentifier, checkRateLimit } from './lib/rateLimit.js'
import { linkScope } from './lib/linkScope.js'
import { brandingUserIdFor } from './lib/orgAccess.js'
import { loadQuoteForLink } from './lib/quoteApproval.js'
// The one allocator Money, the invoice PDF and the invoice email read, so
// the customer link asks for the same amount to the cent.
import { allocateInvoiceDue, amountsDueByInvoice, isOpenInvoice, knownContractTotal } from '../../src/lib/invoiceSettlement.ts'

function trimHeader(value, max = 500) {
  const text = String(value || '').trim()
  return text ? text.slice(0, max) : null
}

export function getPublicLinkClientIp(req) {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return (
    req.headers.get('x-nf-client-connection-ip') ||
    forwarded ||
    req.headers.get('client-ip') ||
    req.headers.get('x-real-ip') ||
    ''
  ).trim()
}

export function hashPublicLinkIp(ip, salt = process.env.PUBLIC_LINK_AUDIT_SALT || supabaseServiceConfig().secretKey || 'fieldhorse-public-link') {
  const clean = String(ip || '').trim()
  if (!clean) return null
  return createHash('sha256').update(`${salt}:${clean}`).digest('hex')
}

export function buildPublicLinkViewEvent(req, link, contact, salt) {
  return {
    p_public_link_id: link.id,
    p_org_id: link.org_id || contact?.org_id || null,
    p_user_id: link.user_id,
    p_contact_id: link.contact_id,
    p_kind: link.kind,
    p_user_agent: trimHeader(req.headers.get('user-agent')),
    p_referer: trimHeader(req.headers.get('referer')),
    p_ip_hash: hashPublicLinkIp(getPublicLinkClientIp(req), salt),
    p_metadata: {
      change_order_id: link.change_order_id || null,
      quote_id: link.quote_id || null,
      request_id: trimHeader(req.headers.get('x-nf-request-id'), 120)
    }
  }
}

// Columns a customer may see. Internal fields (user_id, org_id, created_by,
// internal notes on change orders) stay server side.
const PUBLIC_PAYMENT_COLUMNS = 'id, contact_id, invoice_id, amount, paid_on, created_at, method, reference, kind'
const PUBLIC_CHANGE_ORDER_COLUMNS = 'id, contact_id, sequence_number, title, description, amount, status, approved_at, approved_by_name, created_at, updated_at'
// What the customer sees of an invoice: its number, what it is for, the
// note on it and its dates. Only issued ones (CUSTOMER_INVOICE_STATUSES)
// leave the server.
const PUBLIC_INVOICE_COLUMNS = 'id, contact_id, client_id, sequence_number, title, amount, status, issued_at, due_at, description, notes, created_at'
const CUSTOMER_INVOICE_STATUSES = new Set(['sent', 'viewed', 'paid', 'overdue'])

/**
 * The invoices the customer may see, each issued open one carrying
 * `amount_due`: what it still owes by allocateInvoiceDue, worked out from
 * every live invoice on the job (unsent drafts included, so money logged
 * against the job pays them in the same order Money does), every payment
 * on the job and the job's contract. Drafts and void rows never leave the
 * server. `contractTotal` null means the job has no recorded price.
 */
export function customerInvoices({ invoices, payments, contractTotal }) {
  const all = Array.isArray(invoices) ? invoices : []
  const due = allocateInvoiceDue({ invoices: all, payments: payments || [], contractTotal })
  return customerRows(all, due)
}

function customerRows(all, due) {
  return all
    .filter((inv) => CUSTOMER_INVOICE_STATUSES.has(String(inv?.status || '').toLowerCase()))
    .map((inv) => {
      if (!isOpenInvoice(inv)) return inv
      return { ...inv, amount_due: Math.round((due.get(inv.id) ?? 0) * 100) / 100 }
    })
}

// Human label + in-app deep link for a "customer viewed" notification.
export function viewedLabelFor(link) {
  if (link.kind === 'invoice') {
    // A job's invoices live on its money tab; a client's (no job, D62) on
    // the client.
    const detailLink = link.contact_id ? `/jobs/${link.contact_id}?tab=financials` : `/clients/${link.client_id}`
    return { kindLabel: 'invoice', detailLink }
  }
  if (link.kind === 'change_order') {
    return { kindLabel: 'change order', detailLink: `/jobs/${link.contact_id}?tab=change_orders` }
  }
  if (link.quote_id) {
    return { kindLabel: 'proposal', detailLink: `/quotes/${link.quote_id}` }
  }
  return { kindLabel: 'proposal', detailLink: `/quotes/${link.contact_id}?tab=quote` }
}

// The stage the portal reads (portalView.ts CLOSED_STAGES and jobFinished)
// for a link that points at a quote record: a lost or rejected quote is
// closed to approval; an approved quote whose job exists reads the job's
// stage so a closed out job promises nothing more; anything else is an
// open quote.
export function quoteStage(quote, job) {
  const status = String(quote?.status || '').toLowerCase()
  if (status === 'lost' || status === 'rejected') return 'lost'
  if (status === 'approved' && quote?.job_id && job?.stage) return String(job.stage)
  return 'quote'
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  })
}

export default async function handler(req) {
  if (req.method !== 'GET') {
    return json({ error: 'method_not_allowed' }, 405)
  }

  const url = new URL(req.url)
  const token = url.searchParams.get('token')?.trim()
  if (!token) {
    return json({ error: 'missing_token', message: 'Token is required.' }, 400)
  }

  const { url: SUPABASE_URL, secretKey: SERVICE_KEY } = supabaseServiceConfig()
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return json({ error: 'server_misconfigured' }, 500)
  }
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })

  // Per-IP rate limit before any service-role work — an unauthenticated
  // link view triggers several queries + signed-URL generation, so this
  // caps the amplification of a refresh flood / token spray.
  const allowed = await checkRateLimit(supabase, {
    scope: 'public-link', identifier: hashIdentifier(clientIp(req)), limit: 90,
  })
  if (!allowed) {
    return json({ error: 'rate_limited', message: 'Too many requests. Please try again in a minute.' }, 429)
  }

  // 1. Resolve token
  const { data: link, error: linkErr } = await supabase
    .from('fh_public_links')
    .select('*')
    .eq('token', token)
    .maybeSingle()
  if (linkErr) {
    // A failed read is not a gone link: the page offers Try again.
    console.error('[public-link] link lookup failed', linkErr)
    return json({ error: 'read_failed', message: 'We could not load this document just now. Please try again.' }, 503)
  }
  if (!link) {
    return json({ error: 'not_found', message: 'This link is no longer available.' }, 404)
  }
  if (link.revoked_at) {
    return json({ error: 'revoked', message: 'This link has been revoked by the sender.', company: await refusedLinkCompany(supabase, link) }, 404)
  }
  if (link.expires_at && new Date(link.expires_at) < new Date()) {
    return json({ error: 'expired', message: 'This link has expired.', company: await refusedLinkCompany(supabase, link) }, 404)
  }

  // Statement links are client-scoped (every open job for one client)
  // rather than job-scoped, so they take a wholly separate load path.
  if (link.kind === 'statement') {
    return handleStatement(supabase, req, link)
  }
  // A proposal link minted for a quote record (fh_quotes) resolves the
  // quote first; contact_id links keep the job path below.
  if (link.quote_id) {
    return handleQuote(supabase, req, link)
  }
  // An invoice that bills a client with no job (D62) is client-scoped too:
  // the client stands in for the job, and its invoices are the ones with
  // no contact_id.
  if (link.kind === 'invoice' && !link.contact_id && link.client_id) {
    return handleClientInvoice(supabase, req, link)
  }

  // 2. Load the contact + related data in parallel. Branding comes from the
  // company owner's profile so every teammate's links look the same.
  const brandUserId = await brandingUserIdFor(supabase, link)
  const [
    { data: contact },
    { data: profile },
    { data: items },
    { data: payments },
    { data: changeOrders },
    { data: insurance },
    { data: invoices },
    { data: photoRows }
  ] = await Promise.all([
    supabase.from('fh_contacts').select('*').eq('id', link.contact_id).match(linkScope(link)).maybeSingle(),
    supabase.from('profiles').select('*').eq('user_id', brandUserId).maybeSingle(),
    supabase.from('fh_quote_items').select('*').eq('contact_id', link.contact_id).order('sort_order', { ascending: true }),
    // Projected to what the customer documents render (PaymentHistoryBlock).
    supabase
      .from('fh_payments')
      .select(PUBLIC_PAYMENT_COLUMNS)
      .eq('contact_id', link.contact_id)
      .order('paid_on', { ascending: false }),
    // Customer-visible change orders only: sent and approved ones, plus the
    // one a change order link points at. `*` used to ship drafts, rejected
    // and voided change orders with their amounts to anyone with the link.
    link.change_order_id
      ? supabase
          .from('fh_change_orders')
          .select(PUBLIC_CHANGE_ORDER_COLUMNS)
          .eq('contact_id', link.contact_id)
          .or(`status.in.(sent,approved),id.eq.${link.change_order_id}`)
          .order('sequence_number', { ascending: true })
      : supabase
          .from('fh_change_orders')
          .select(PUBLIC_CHANGE_ORDER_COLUMNS)
          .eq('contact_id', link.contact_id)
          .in('status', ['sent', 'approved'])
          .order('sequence_number', { ascending: true }),
    supabase.from('fh_insurance_claims').select('*').eq('contact_id', link.contact_id).maybeSingle(),
    // Customer-visible draws only, projected columns only. `*` shipped
    // draft/void rows (amounts for bills that were never issued) and
    // internal notes to anyone with the link — the UI filtered them,
    // but the JSON payload is one View-Source away.
    // Every invoice on the job, drafts and void ones included, so what each
    // issued one still owes is worked out as Money does: money paid on a
    // voided bill pays the job's other bills (flows-ops-2).
    // customerInvoices() keeps only the issued ones for the payload.
    supabase
      .from('fh_invoices')
      .select(PUBLIC_INVOICE_COLUMNS)
      .eq('contact_id', link.contact_id)
      .order('sequence_number', { ascending: true }),
    supabase
      .from('fh_job_files')
      .select('id, storage_path, caption, section_tag, uploaded_at')
      .eq('job_id', link.contact_id)
      .eq('kind', 'photo')
      .order('uploaded_at', { ascending: true })
      .limit(12)
  ])

  // Signed on the server so the public viewer renders them directly.
  const photos = await signPhotos(supabase, photoRows, link.contact_id)

  if (!contact) {
    // Either the contact was deleted, or the link's contact_id doesn't
    // belong to the link's owner (scoped by user_id above) — never leak
    // another tenant's job across a mis-minted token.
    return json({ error: 'gone', message: 'This document is no longer available.' }, 404)
  }

  // 3. Build the company branding payload (matches what the in-app
  //    surfaces pass to ProposalTemplate / InvoiceTemplate).
  const company = { ...buildCompany(profile), timezone: await companyTimeZone(supabase, link.org_id || contact.org_id) }
  // Who approved an approved proposal, and when, as the quote path sends.
  const approved = link.kind === 'proposal' ? await approvedJobProposal(supabase, contact) : null

  // 4. Bump view counter + maybe write a contractor notification —
  //    both best-effort, neither blocks the response.
  //
  //    Notification debounce: only insert a fresh "viewed" row when
  //    the link hasn't been viewed in the last hour. Otherwise a
  //    customer refreshing the page would spam the contractor's
  //    inbox. Read-only refreshes still bump view_count + last_viewed_at.
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000)
  const shouldNotify = !link.last_viewed_at || new Date(link.last_viewed_at) < oneHourAgo

  const sideEffects = [
    recordPublicLinkView(supabase, req, link, contact)
  ]

  if (shouldNotify) {
    const { kindLabel, detailLink } = viewedLabelFor(link)
    // Bell and lock screen: "they're looking at it right now" is the best
    // possible moment to call. Same debounce for both.
    sideEffects.push(
      alertLinkRecipients(supabase, {
        orgId: link.org_id || contact.org_id || null,
        creatorId: link.user_id,
        notification: {
          kind: 'public_link_viewed',
          title: `Customer viewed your ${kindLabel}`,
          body: contact.name ? `${contact.name}${contact.job_title ? ` · ${contact.job_title}` : ''}` : null,
          link: detailLink
        },
        push: {
          title: `Customer is viewing your ${kindLabel}`,
          body: contact.name ? `${contact.name}${contact.job_title ? ` · ${contact.job_title}` : ''}` : `Tap to open the ${kindLabel}`,
          link: detailLink,
          tag: `link-viewed-${link.id}`
        }
      })
    )
  }

  const settled = await Promise.allSettled(sideEffects)
  for (const result of settled) {
    if (result.status === 'rejected') {
      console.warn('[public-link] side effect failed', result.reason)
    }
  }

  return json({
    ok: true,
    kind: link.kind,
    // change_order links point at one specific CO; the client picks it
    // out of the changeOrders array below.
    change_order_id: link.change_order_id || null,
    contact: {
      id: contact.id,
      name: contact.name,
      address: contact.address,
      phone: contact.phone,
      email: contact.email,
      job_title: contact.job_title,
      job_type: contact.job_type,
      stage: contact.stage,
      proposal_status: contact.proposal_status,
      quote_change_request_note: contact.quote_change_request_note,
      quote_change_requested_at: contact.quote_change_requested_at,
      quote_sent_at: contact.quote_sent_at,
      quote_expires_at: contact.quote_expires_at,
      created_at: contact.created_at,
      terms_text: contact.terms_text,
      scope_text: contact.scope_text,
      exclusions_text: contact.exclusions_text,
      amount: contact.amount,
      approved_by_name: approved?.approved_by_name || null,
      approved_at: approved?.approved_at || approved?.created_at || null
    },
    company,
    items: items || [],
    payments: payments || [],
    changeOrders: changeOrders || [],
    insurance: insurance || null,
    invoices: customerInvoices({
      invoices,
      payments,
      contractTotal: knownContractTotal({ amount: contact.amount, changeOrders })
    }),
    photos
  })
}

// An invoice link for a client with no job (D62). The client is the
// recipient; the invoices are the client's job less bills, projected to the
// customer visible columns and statuses; payments are the ones linked to
// those invoices. The page then renders the oldest open one as "this
// invoice" with no contract to reconcile against.
async function handleClientInvoice(supabase, req, link) {
  const brandUserId = await brandingUserIdFor(supabase, link)
  const [{ data: client }, { data: profile }, { data: invoices }] = await Promise.all([
    supabase.from('fh_clients').select('*').eq('id', link.client_id).match(linkScope(link)).maybeSingle(),
    supabase.from('profiles').select('*').eq('user_id', brandUserId).maybeSingle(),
    supabase
      .from('fh_invoices')
      .select(PUBLIC_INVOICE_COLUMNS)
      .eq('client_id', link.client_id)
      .is('contact_id', null)
      .in('status', ['sent', 'viewed', 'paid', 'overdue'])
      .order('sequence_number', { ascending: true })
  ])
  if (!client) {
    return json({ error: 'gone', message: 'This document is no longer available.' }, 404)
  }
  const invoiceIds = (invoices || []).map((inv) => inv.id)
  const { data: payments } = invoiceIds.length > 0
    ? await supabase.from('fh_payments').select(PUBLIC_PAYMENT_COLUMNS).in('invoice_id', invoiceIds).order('paid_on', { ascending: false })
    : { data: [] }
  // An invoice with no job is a contract of its own amount, paid only by
  // the payments linked to it (amountsDueByInvoice in invoiceSettlement.ts).
  // Another invoice's payments never come off this one.
  const due = new Map()
  for (const inv of invoices || []) {
    if (!isOpenInvoice(inv)) continue
    const own = allocateInvoiceDue({
      invoices: [inv],
      payments: (payments || []).filter((p) => p.invoice_id === inv.id),
      contractTotal: Number(inv.amount || 0)
    })
    due.set(inv.id, own.get(inv.id) ?? 0)
  }
  const rows = customerRows(invoices || [], due)
  // What the client still owes on these invoices, in whole cents.
  const amount = rows.reduce((s, inv) => s + Math.round(Number(inv.amount_due || 0) * 100), 0) / 100
  const contact = {
    id: client.id,
    name: client.name,
    address: client.address,
    phone: client.phone,
    email: client.email,
    job_title: null,
    job_type: null,
    stage: null,
    created_at: client.created_at,
    amount
  }
  const settled = await Promise.allSettled([recordPublicLinkView(supabase, req, link, contact)])
  for (const result of settled) {
    if (result.status === 'rejected') console.warn('[public-link] side effect failed', result.reason)
  }
  return json({
    ok: true,
    kind: 'invoice',
    change_order_id: null,
    contact,
    company: { ...buildCompany(profile), timezone: await companyTimeZone(supabase, link.org_id) },
    items: [],
    payments: payments || [],
    changeOrders: [],
    insurance: null,
    invoices: rows,
    photos: []
  })
}

// Who approved a job's proposal, and when: the name typed at approval and
// its time, from the approved version the job points at, and nothing else
// from that row. The customer's page prints both beside what is due and on
// the signature line. Null while the proposal is not approved; never throws.
async function approvedJobProposal(supabase, contact) {
  if (String(contact.proposal_status || '').toLowerCase() !== 'approved' || !contact.approved_quote_version_id) return null
  try {
    const { data } = await supabase
      .from('fh_quote_versions')
      .select('approved_by_name, approved_at, created_at')
      .eq('id', contact.approved_quote_version_id)
      .eq('contact_id', contact.id)
      .maybeSingle()
    return data || null
  } catch {
    return null
  }
}

// Who to ask about a link that was revoked or has expired: the company's
// name and phone, which the document itself printed, and nothing else.
async function refusedLinkCompany(supabase, link) {
  try {
    const brandUserId = await brandingUserIdFor(supabase, link)
    const { data: profile } = await supabase.from('profiles').select('company_name, full_name, company_phone').eq('user_id', brandUserId).maybeSingle()
    const name = profile?.company_name || profile?.full_name || ''
    if (!name) return undefined
    return { name, phone: profile?.company_phone || '' }
  } catch {
    return undefined
  }
}

// The company's time zone (fh_org_settings.timezone), so the customer's
// phone prints the dates the company set, not the next day for a customer
// east of it (formats-2). Central time when the company set none, the
// default the server uses for the company's other times. Never throws.
async function companyTimeZone(supabase, orgId) {
  if (!orgId) return DEFAULT_TIME_ZONE
  try {
    const { data } = await supabase.from('fh_org_settings').select('timezone').eq('org_id', orgId).maybeSingle()
    return (typeof data?.timezone === 'string' && data.timezone.trim()) || DEFAULT_TIME_ZONE
  } catch {
    return DEFAULT_TIME_ZONE
  }
}
const DEFAULT_TIME_ZONE = 'America/Chicago'

// Company branding block shared by every document kind. Mirrors what
// the in-app surfaces pass to the templates so the customer sees the
// contractor's brand, never FieldHorse's.
function buildCompany(profile) {
  return profile ? {
    name: profile.company_name || profile.full_name || 'My Company',
    address: profile.company_address || '',
    phone: profile.company_phone || '',
    email: profile.company_email || profile.email || '',
    website: profile.company_website || '',
    logo_url: profile.logo_url || null,
    brand_accent_hex: profile.brand_accent_hex || null,
    estimate_template: profile.estimate_template || 'classic',
    license_number: profile.license_number || '',
    insured_text: profile.insured_text || '',
    warranty_default: profile.warranty_default || '',
    payment_link: profile.payment_link || '',
    payment_instructions: profile.payment_instructions || ''
  } : { name: 'My Company' }
}

// Quote path (Task 11). The link points at fh_quotes: the quote, its
// client, its lines and the approved version are read by quote id. The
// payload keeps the shape the job path returns, with the client standing
// in for the contact and the quote for the job, so the customer page and
// portalView.ts keep working; it also carries quote_id and the quote's own
// status, which the page reads first. Payments, change orders, invoices
// and photos belong to a job, so they come from the job made from the
// quote when there is one, and are empty otherwise.
async function handleQuote(supabase, req, link) {
  const brandUserId = await brandingUserIdFor(supabase, link)
  const [{ quote, client }, { data: profile }, { data: items }, { data: versions }] = await Promise.all([
    loadQuoteForLink(supabase, link),
    supabase.from('profiles').select('*').eq('user_id', brandUserId).maybeSingle(),
    supabase.from('fh_quote_items').select('*').eq('quote_id', link.quote_id).order('sort_order', { ascending: true }),
    supabase
      .from('fh_quote_versions')
      .select('id, version_number, status, approved_by_name, approved_at, created_at, base_total, snapshot')
      .eq('quote_id', link.quote_id)
      .eq('status', 'approved')
      .order('version_number', { ascending: false })
      .limit(1)
  ])

  if (!quote) {
    return json({ error: 'gone', message: 'This document is no longer available.' }, 404)
  }

  let job = null
  let payments = []
  let changeOrders = []
  let invoices = []
  let photos = []
  if (quote.job_id) {
    const [{ data: jobRow }, { data: pay }, { data: cos }, { data: inv }, { data: photoRows }] = await Promise.all([
      supabase.from('fh_contacts').select('id, stage, amount').eq('id', quote.job_id).match(linkScope(link)).maybeSingle(),
      supabase.from('fh_payments').select(PUBLIC_PAYMENT_COLUMNS).eq('contact_id', quote.job_id).order('paid_on', { ascending: false }),
      supabase.from('fh_change_orders').select(PUBLIC_CHANGE_ORDER_COLUMNS).eq('contact_id', quote.job_id).in('status', ['sent', 'approved']).order('sequence_number', { ascending: true }),
      // Void ones too, for the allocation only (see the invoice link).
      supabase
        .from('fh_invoices')
        .select(PUBLIC_INVOICE_COLUMNS)
        .eq('contact_id', quote.job_id)
        .order('sequence_number', { ascending: true }),
      supabase
        .from('fh_job_files')
        .select('id, storage_path, caption, section_tag, uploaded_at')
        .eq('job_id', quote.job_id)
        .eq('kind', 'photo')
        .order('uploaded_at', { ascending: true })
        .limit(12)
    ])
    job = jobRow || null
    payments = pay || []
    changeOrders = cos || []
    invoices = customerInvoices({
      invoices: inv,
      payments: payments,
      contractTotal: knownContractTotal({ amount: jobRow?.amount, changeOrders })
    })
    photos = await signPhotos(supabase, photoRows, quote.job_id)
  }

  const approvedVersion = Array.isArray(versions) && versions.length > 0 ? versions[0] : null
  const company = { ...buildCompany(profile), timezone: await companyTimeZone(supabase, link.org_id || quote.org_id) }
  const status = String(quote.status || 'draft').toLowerCase()
  // An approved quote shows what the customer approved: the approved
  // version's lines, scope, terms and total. Lines edited afterwards are
  // the contractor's working copy, not the agreement.
  const agreed = status === 'approved' && Array.isArray(approvedVersion?.snapshot?.items) ? approvedVersion.snapshot : null
  const shownItems = agreed
    ? agreed.items.map((it, i) => ({ id: `${approvedVersion.id}-${i}`, quote_id: quote.id, ...it }))
    : (items || [])
  const shownAmount = agreed && approvedVersion.base_total != null ? Number(approvedVersion.base_total) : quote.amount
  const pick = (field) => (agreed ? agreed[field] : quote[field]) || null

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000)
  const shouldNotify = !link.last_viewed_at || new Date(link.last_viewed_at) < oneHourAgo
  const who = client?.name || null
  const sideEffects = [recordPublicLinkView(supabase, req, link, quote)]
  if (shouldNotify) {
    const { kindLabel, detailLink } = viewedLabelFor(link)
    sideEffects.push(
      alertLinkRecipients(supabase, {
        orgId: link.org_id || quote.org_id || null,
        creatorId: link.user_id,
        notification: {
          kind: 'public_link_viewed',
          title: `Customer viewed your ${kindLabel}`,
          body: who ? `${who}${quote.title ? ` · ${quote.title}` : ''}` : null,
          link: detailLink
        },
        push: {
          title: `Customer is viewing your ${kindLabel}`,
          body: who ? `${who}${quote.title ? ` · ${quote.title}` : ''}` : `Tap to open the ${kindLabel}`,
          link: detailLink,
          tag: `link-viewed-${link.id}`
        }
      })
    )
  }
  const settled = await Promise.allSettled(sideEffects)
  for (const result of settled) {
    if (result.status === 'rejected') {
      console.warn('[public-link] quote side effect failed', result.reason)
    }
  }

  return json({
    ok: true,
    kind: link.kind,
    change_order_id: null,
    quote_id: quote.id,
    status,
    // The version the page posts back with an approval (public-link-approve).
    updated_at: quote.updated_at || null,
    contact: {
      id: quote.id,
      name: client?.name || null,
      address: client?.address || null,
      phone: client?.phone || null,
      email: client?.email || null,
      job_title: quote.title || null,
      job_type: quote.job_type || null,
      stage: quoteStage(quote, job),
      proposal_status: status,
      quote_change_request_note: quote.change_request_note || null,
      quote_change_requested_at: quote.change_requested_at || null,
      quote_sent_at: quote.sent_at || null,
      quote_expires_at: quote.expires_at || null,
      created_at: quote.created_at,
      terms_text: pick('terms_text'),
      scope_text: pick('scope_text'),
      exclusions_text: pick('exclusions_text'),
      amount: shownAmount,
      approved_by_name: approvedVersion?.approved_by_name || null,
      approved_at: approvedVersion?.approved_at || approvedVersion?.created_at || null
    },
    company,
    items: shownItems,
    payments,
    changeOrders,
    insurance: null,
    invoices,
    photos
  })
}

/**
 * Whether a job file's storage_path may be signed for a link to `jobId`.
 * Photos are stored as {user id}/{job id}/{file}; the row's job_id is the
 * link's job, but the path is whatever the row says, so a row pointing at
 * another company's folder would come back signed. Only a plain path whose
 * second segment is this job is signed: no empty, "." or ".." segment and
 * no encoded or escape characters.
 */
export function isJobPhotoPath(path, jobId) {
  if (typeof path !== 'string' || !jobId) return false
  const parts = path.split('/')
  if (parts.length < 3) return false
  const plain = (p) => p && p !== '.' && p !== '..' && !/[%\\]/.test(p) && ![...p].some((c) => c.charCodeAt(0) < 32)
  if (!parts.every(plain)) return false
  return parts[1] === String(jobId)
}

// Signed photo URLs for the public viewer, 24h TTL: generous enough that
// an emailed link can be reopened the next day, short enough that revoked
// photos do not linger. Only paths in the link's job folder are signed
// (isJobPhotoPath), and a row that fails to sign is left out so one bad
// row never kills the response.
async function signPhotos(supabase, photoRows, jobId) {
  if (!Array.isArray(photoRows) || photoRows.length === 0) return []
  photoRows = photoRows.filter((r) => isJobPhotoPath(r?.storage_path, jobId))
  const paths = photoRows.map((r) => r.storage_path).filter(Boolean)
  if (paths.length === 0) return []
  const { data: signedRes } = await supabase.storage
    .from('job-photos')
    .createSignedUrls(paths, 60 * 60 * 24)
  const signedByPath = new Map((signedRes || []).map((s) => [s.path, s.signedUrl]))
  return photoRows
    .map((r) => {
      const url = signedByPath.get(r.storage_path)
      if (!url) return null
      return {
        url,
        section_tag: (r.section_tag || '').trim() || (r.caption || '').trim() || null,
        caption: r.caption || null
      }
    })
    .filter(Boolean)
}

// Statement path — client-scoped rollup of every open job. Loads the
// client, all their jobs (scoped to the link's company),
// and the payments + approved change orders across those jobs, then
// returns the shape the public StatementView renders.
async function handleStatement(supabase, req, link) {
  const brandUserId = await brandingUserIdFor(supabase, link)
  const [{ data: client }, { data: profile }, { data: jobs }, { data: directInvoices }] = await Promise.all([
    supabase.from('fh_clients').select('*').eq('id', link.client_id).match(linkScope(link)).maybeSingle(),
    supabase.from('profiles').select('*').eq('user_id', brandUserId).maybeSingle(),
    // Billing stages only (src/lib/statement.ts BILLING_STAGES): moved,
    // lost and quote rows never leave the server, with or without amounts.
    supabase
      .from('fh_contacts')
      .select('id, name, job_title, job_type, stage, amount, address, created_at')
      .eq('client_id', link.client_id)
      .match(linkScope(link))
      .in('stage', ['job', 'invoice', 'closed'])
      .order('created_at', { ascending: true }),
    // Invoices billed to the client directly, with no job (D62). Void ones
    // too, as the in app statement reads them; customerRows() never sends one.
    supabase
      .from('fh_invoices')
      .select(PUBLIC_INVOICE_COLUMNS)
      .eq('client_id', link.client_id)
      .is('contact_id', null)
      .match(linkScope(link))
  ])

  if (!client) {
    return json({ error: 'gone', message: 'This statement is no longer available.' }, 404)
  }

  const jobRows = Array.isArray(jobs) ? jobs : []
  const jobIds = jobRows.map((j) => j.id)
  const directIds = (directInvoices || []).map((inv) => inv.id)

  let payments = []
  let changeOrders = []
  let jobInvoices = []
  let directPayments = []
  if (jobIds.length > 0) {
    const [{ data: pay }, { data: cos }, { data: inv }] = await Promise.all([
      supabase.from('fh_payments').select(PUBLIC_PAYMENT_COLUMNS).in('contact_id', jobIds).order('paid_on', { ascending: false }),
      supabase.from('fh_change_orders').select(PUBLIC_CHANGE_ORDER_COLUMNS).in('contact_id', jobIds).eq('status', 'approved'),
      // Void ones too: money paid on a voided bill pays the job's other
      // bills, as Money and the in app statement allocate it (flows-ops-2).
      supabase.from('fh_invoices').select(PUBLIC_INVOICE_COLUMNS).in('contact_id', jobIds)
    ])
    payments = pay || []
    changeOrders = cos || []
    jobInvoices = inv || []
  }
  if (directIds.length > 0) {
    const { data: pay } = await supabase.from('fh_payments').select(PUBLIC_PAYMENT_COLUMNS).in('invoice_id', directIds).order('paid_on', { ascending: false })
    directPayments = (pay || []).filter((p) => !p.contact_id)
  }
  payments = [...payments, ...directPayments]

  // What each issued invoice still owes, by the allocator Money and the
  // in app statement use, drafts included in the allocation; only issued
  // rows go to the page (gatherStatement reads their amount_due).
  const allInvoices = [...jobInvoices, ...(directInvoices || [])]
  const contractByJob = new Map(jobRows.map((j) => [
    j.id,
    knownContractTotal({ amount: j.amount, changeOrders: changeOrders.filter((co) => co.contact_id === j.id) })
  ]))
  const due = amountsDueByInvoice({
    invoices: allInvoices,
    payments,
    contractFor: (id) => contractByJob.get(id) ?? null
  })
  const invoices = customerRows(allInvoices, due)

  const company = { ...buildCompany(profile), timezone: await companyTimeZone(supabase, link.org_id || client.org_id) }

  // View audit + debounced contractor notification, same policy as the
  // job-scoped path. Awaited: Netlify freezes the function once the
  // response is returned, so the old fire-and-forget calls were dropped
  // intermittently, which also broke the one hour debounce. The audit RPC
  // bumps view_count and last_viewed_at and writes fh_public_link_events.
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000)
  const shouldNotify = !link.last_viewed_at || new Date(link.last_viewed_at) < oneHourAgo

  const sideEffects = [recordPublicLinkView(supabase, req, link, client)]
  if (shouldNotify) {
    const who = client.company_name || client.name || 'A customer'
    sideEffects.push(
      alertLinkRecipients(supabase, {
        orgId: link.org_id || client.org_id || null,
        creatorId: link.user_id,
        notification: {
          kind: 'public_link_viewed',
          title: 'Customer viewed your statement',
          body: who,
          link: `/clients/${link.client_id}`
        },
        push: {
          title: 'Customer is viewing your statement',
          body: who,
          link: `/clients/${link.client_id}`,
          tag: `link-viewed-${link.id}`
        }
      })
    )
  }
  const settled = await Promise.allSettled(sideEffects)
  for (const result of settled) {
    if (result.status === 'rejected') {
      console.warn('[public-link] statement side effect failed', result.reason)
    }
  }

  return json({
    ok: true,
    kind: 'statement',
    client: {
      id: client.id,
      name: client.name,
      company_name: client.company_name || null,
      email: client.email || null,
      address: client.address || null
    },
    company,
    jobs: jobRows,
    payments,
    changeOrders,
    invoices
  })
}

async function recordPublicLinkView(supabase, req, link, contact) {
  const params = buildPublicLinkViewEvent(req, link, contact)
  const { error } = await supabase.rpc('fh_record_public_link_view', params)
  if (!error) return

  console.warn('[public-link] audit rpc failed; falling back to direct writes', error)
  const fallbackEvent = publicLinkEventRowFromRpcParams(params)
  const settled = await Promise.allSettled([
    supabase
      .from('fh_public_links')
      .update({
        view_count: (link.view_count || 0) + 1,
        last_viewed_at: new Date().toISOString()
      })
      .eq('id', link.id),
    supabase.from('fh_public_link_events').insert(fallbackEvent)
  ])
  for (const result of settled) {
    if (result.status === 'rejected') {
      console.warn('[public-link] audit fallback failed', result.reason)
    }
  }
}

function publicLinkEventRowFromRpcParams(params) {
  return {
    public_link_id: params.p_public_link_id,
    org_id: params.p_org_id,
    user_id: params.p_user_id,
    contact_id: params.p_contact_id,
    kind: params.p_kind,
    event_type: 'view',
    user_agent: params.p_user_agent,
    referer: params.p_referer,
    ip_hash: params.p_ip_hash,
    metadata: params.p_metadata
  }
}

export const config = { path: '/api/public-link' }
