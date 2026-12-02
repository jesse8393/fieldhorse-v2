// POST /api/public-link-request-changes
//
// Customer-side quote revision request through a secure proposal link.
// The public token identifies the tenant and quote. The endpoint updates
// the quote lifecycle, preserves the request in job activity, and alerts
// the contractor through the inbox and web push.
//
// A change order link carries a question the same way (first-impression-23):
// the customer asks about the change, or says no to it, and the words land
// as an activity note on the job with an alert to the contractor. The
// change order itself is left as it was, so the customer can still approve
// it and the contractor decides what to do.

import { createClient } from '@supabase/supabase-js'
import { supabaseServiceConfig } from './lib/serviceConfig.js'
import { clientIp, hashIdentifier, checkRateLimit } from './lib/rateLimit.js'
import { alertLinkRecipients } from './lib/linkAlerts.js'
import { linkScope } from './lib/linkScope.js'
import { loadQuoteForLink } from './lib/quoteApproval.js'

const MAX_TOKEN_LENGTH = 256
const MAX_NAME_LENGTH = 200
const MAX_REQUEST_LENGTH = 2000

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  }
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...corsHeaders()
    }
  })
}

export function parseQuoteChangeRequest(body) {
  const token = String(body?.token || '').trim()
  const requesterName = String(body?.requester_name || '').trim()
  const requestText = String(body?.request_text || '').trim()

  if (!token) return { error: 'missing_token' }
  if (token.length > MAX_TOKEN_LENGTH) return { error: 'invalid_token' }
  if (!requesterName) return { error: 'missing_requester_name' }
  if (requesterName.length > MAX_NAME_LENGTH) return { error: 'name_too_long' }
  // Two letters at least: a customer's "No" to a change order is an answer.
  if (requestText.length < 2) return { error: 'request_too_short' }
  if (requestText.length > MAX_REQUEST_LENGTH) return { error: 'request_too_long' }

  return {
    value: {
      token,
      requesterName,
      requestText
    }
  }
}

export default async function handler(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() })
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }

  const parsed = parseQuoteChangeRequest(body)
  if (parsed.error) return json({ error: parsed.error }, 400)
  const { token, requesterName, requestText } = parsed.value

  const { url: SUPABASE_URL, secretKey: SERVICE_KEY } = supabaseServiceConfig()
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return json({ error: 'server_misconfigured' }, 500)
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  })

  const allowed = await checkRateLimit(supabase, {
    scope: 'public-link-request-changes',
    identifier: hashIdentifier(clientIp(request)),
    limit: 20
  })
  if (!allowed) {
    return json({
      error: 'rate_limited',
      message: 'Too many requests. Please try again in a minute.'
    }, 429)
  }

  const { data: link, error: linkError } = await supabase
    .from('fh_public_links')
    .select('id, user_id, org_id, contact_id, quote_id, change_order_id, kind, revoked_at, expires_at')
    .eq('token', token)
    .maybeSingle()
  if (linkError) return json({ error: 'link_lookup_failed' }, 500)
  const isChangeOrder = link?.kind === 'change_order' && Boolean(link.change_order_id)
  if (!link || (!isChangeOrder && (link.kind !== 'proposal' || (!link.contact_id && !link.quote_id)))) {
    return json({ error: 'not_found' }, 404)
  }
  if (link.revoked_at) return json({ error: 'revoked' }, 404)
  if (link.expires_at && new Date(link.expires_at) < new Date()) {
    return json({ error: 'expired' }, 404)
  }

  if (isChangeOrder) {
    return askAboutChangeOrder(supabase, link, { requesterName, requestText })
  }

  // A link minted for a quote record writes the request on the quote
  // (Task 11); contact links keep the job path below.
  if (link.quote_id) {
    return requestQuoteChanges(supabase, link, { requesterName, requestText })
  }

  const { data: contact, error: contactError } = await supabase
    .from('fh_contacts')
    .select('id, user_id, org_id, name, job_title, stage, proposal_status, follow_up_on, quote_change_request_note, quote_change_requested_at')
    .eq('id', link.contact_id)
    .match(linkScope(link))
    .maybeSingle()
  if (contactError) return json({ error: 'contact_lookup_failed' }, 500)
  if (!contact) return json({ error: 'gone' }, 410)

  const status = String(contact.proposal_status || 'draft').toLowerCase()
  if (status === 'approved') return json({ error: 'already_approved' }, 409)
  if (status === 'rejected' || status === 'expired') {
    return json({ error: 'gone' }, 410)
  }
  if (['job', 'invoice', 'closed', 'lost'].includes(String(contact.stage || '').toLowerCase())) {
    return json({ error: 'gone' }, 410)
  }

  const requestedAt = new Date().toISOString()
  const { data: updatedRows, error: updateError } = await supabase
    .from('fh_contacts')
    .update({
      proposal_status: 'changes_requested',
      quote_change_request_note: requestText,
      quote_change_requested_at: requestedAt
    })
    .eq('id', contact.id)
    .match(linkScope(link))
    .or('proposal_status.is.null,proposal_status.in.(draft,sent,viewed,changes_requested)')
    .select('id')
  if (updateError) return json({ error: 'request_failed' }, 500)
  if (!updatedRows?.length) return json({ error: 'gone' }, 410)

  const activityText = `Quote changes requested by ${requesterName}: ${requestText}`
  const { error: noteError } = await supabase.from('fh_notes').insert({
    user_id: link.user_id,
    org_id: contact.org_id || link.org_id || null,
    contact_id: contact.id,
    text: activityText,
    category: 'activity'
  })
  if (noteError) {
    await supabase
      .from('fh_contacts')
      .update({
        proposal_status: contact.proposal_status || 'sent',
        follow_up_on: contact.follow_up_on || null,
        quote_change_request_note: contact.quote_change_request_note || null,
        quote_change_requested_at: contact.quote_change_requested_at || null
      })
      .eq('id', contact.id)
      .match(linkScope(link))
      .eq('proposal_status', 'changes_requested')
      .eq('quote_change_requested_at', requestedAt)
    return json({ error: 'activity_write_failed' }, 500)
  }

  const project = contact.job_title || contact.name || 'Quote'
  // Best effort: the status and activity row remain the durable record.
  await alertLinkRecipients(supabase, {
    orgId: contact.org_id || link.org_id || null,
    creatorId: link.user_id,
    notification: {
      kind: 'quote_changes_requested',
      title: 'Quote changes requested',
      body: `${requesterName} requested changes for ${project}: ${requestText}`,
      link: `/quotes/${contact.id}?tab=quote`
    },
    push: {
      title: 'Quote changes requested',
      body: `${requesterName} left feedback for ${project}.`,
      link: `/quotes/${contact.id}?tab=quote`,
      tag: `quote-changes-${contact.id}`
    }
  })

  return json({
    ok: true,
    requested_by: requesterName,
    requested_at: requestedAt
  })
}

// The quote path. Refused once the quote is approved (409), once it is
// lost, rejected or expired (410), and once a job was made from it (410),
// as the job path refuses a started job. The request lands on
// fh_quotes.status, change_request_note and change_requested_at, with the
// activity note and the alerts the job path writes.
async function requestQuoteChanges(supabase, link, { requesterName, requestText }) {
  const { quote, client } = await loadQuoteForLink(supabase, link)
  if (!quote) return json({ error: 'gone' }, 410)

  const status = String(quote.status || 'draft').toLowerCase()
  if (status === 'approved') return json({ error: 'already_approved' }, 409)
  if (status === 'rejected' || status === 'expired' || status === 'lost') {
    return json({ error: 'gone' }, 410)
  }
  if (quote.job_id) return json({ error: 'gone' }, 410)

  const requestedAt = new Date().toISOString()
  const { data: updatedRows, error: updateError } = await supabase
    .from('fh_quotes')
    .update({
      status: 'changes_requested',
      change_request_note: requestText,
      change_requested_at: requestedAt
    })
    .eq('id', quote.id)
    .match(linkScope(link))
    .in('status', ['draft', 'sent', 'viewed', 'changes_requested'])
    .select('id')
  if (updateError) return json({ error: 'request_failed' }, 500)
  if (!updatedRows?.length) return json({ error: 'gone' }, 410)

  const activityText = `Quote changes requested by ${requesterName}: ${requestText}`
  const { error: noteError } = await supabase.from('fh_notes').insert({
    user_id: link.user_id,
    org_id: quote.org_id || link.org_id || null,
    contact_id: null,
    quote_id: quote.id,
    text: activityText,
    category: 'activity'
  })
  if (noteError) {
    await supabase
      .from('fh_quotes')
      .update({
        status: quote.status || 'sent',
        change_request_note: quote.change_request_note || null,
        change_requested_at: quote.change_requested_at || null
      })
      .eq('id', quote.id)
      .match(linkScope(link))
      .eq('status', 'changes_requested')
      .eq('change_requested_at', requestedAt)
    return json({ error: 'activity_write_failed' }, 500)
  }

  const project = quote.title || client?.name || 'Quote'
  // Best effort: the status and activity row remain the durable record.
  await alertLinkRecipients(supabase, {
    orgId: quote.org_id || link.org_id || null,
    creatorId: link.user_id,
    notification: {
      kind: 'quote_changes_requested',
      title: 'Quote changes requested',
      body: `${requesterName} requested changes for ${project}: ${requestText}`,
      link: `/quotes/${quote.id}`
    },
    push: {
      title: 'Quote changes requested',
      body: `${requesterName} left feedback for ${project}.`,
      link: `/quotes/${quote.id}`,
      tag: `quote-changes-${quote.id}`
    }
  })

  return json({
    ok: true,
    requested_by: requesterName,
    requested_at: requestedAt
  })
}

// The change order path. Only a change order that is out for the
// customer's answer (sent) takes a question: once it is approved the answer
// is given (409), and a declined, void or draft one is not open (410). The
// question is kept as an activity note on the job, and the contractor is
// alerted; the change order is not changed.
async function askAboutChangeOrder(supabase, link, { requesterName, requestText }) {
  const { data: co, error: coError } = await supabase
    .from('fh_change_orders')
    .select('id, contact_id, org_id, sequence_number, title, status')
    .eq('id', link.change_order_id)
    .match(linkScope(link))
    .maybeSingle()
  if (coError) return json({ error: 'change_order_lookup_failed' }, 500)
  if (!co) return json({ error: 'gone' }, 410)
  const status = String(co.status || '').toLowerCase()
  if (status === 'approved') return json({ error: 'already_approved' }, 409)
  if (status !== 'sent') return json({ error: 'gone' }, 410)

  const label = `change order #${co.sequence_number}${co.title ? `, ${co.title}` : ''}`
  const orgId = co.org_id || link.org_id || null
  const { error: noteError } = await supabase.from('fh_notes').insert({
    user_id: link.user_id,
    org_id: orgId,
    contact_id: co.contact_id,
    text: `Question about ${label}, from ${requesterName}: ${requestText}`,
    category: 'activity'
  })
  if (noteError) return json({ error: 'activity_write_failed' }, 500)

  const jobLink = `/jobs/${co.contact_id}?tab=change_orders`
  // Best effort: the activity note is the durable record.
  await alertLinkRecipients(supabase, {
    orgId,
    creatorId: link.user_id,
    notification: {
      kind: 'change_order_question',
      title: 'Question about a change order',
      body: `${requesterName} asked about ${label}: ${requestText}`,
      link: jobLink
    },
    push: {
      title: 'Question about a change order',
      body: `${requesterName} asked about ${label}.`,
      link: jobLink,
      tag: `co-question-${co.id}`
    }
  })

  return json({
    ok: true,
    requested_by: requesterName,
    requested_at: new Date().toISOString()
  })
}

export const config = { path: '/api/public-link-request-changes' }
