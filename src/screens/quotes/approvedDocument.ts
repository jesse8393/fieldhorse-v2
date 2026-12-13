import { supabase } from '../../lib/supabase.ts'
import type { PublicDocItem } from '../../lib/portalView.ts'
import type { QuoteWithClient } from './quoteShape.ts'

// Never copy a snapshot's record IDs, permissions or delivery settings.
// Keep explicit nulls so an empty field at approval stays empty.
function recordedFields<K extends string>(source: unknown, keys: K[]) {
  const fields: Partial<Record<K, string | null>> = {}
  if (source && typeof source === 'object') {
    for (const key of keys) {
      const value = (source as Record<string, unknown>)[key]
      if (typeof value === 'string' || value === null) fields[key] = value
    }
  }
  return fields
}

// A signature belongs to a particular version. Never put a customer's
// name or drawing on edited lines or another quote from the same job.
export async function readApprovedDocument(quote: Pick<QuoteWithClient, 'id' | 'status' | 'approved_version_id'>) {
  if (quote.status !== 'approved') return null
  let query = supabase.from('fh_quote_versions')
    .select('id, quote_id, snapshot, approved_by_name, approved_at, approval_method, signature_kind, signature_data, base_total')
    .eq('quote_id', quote.id)
    .eq('status', 'approved')
  if (quote.approved_version_id) query = query.eq('id', quote.approved_version_id)
  const { data, error } = await query.order('version_number', { ascending: false }).limit(1).maybeSingle()
  if (!data && !error && !quote.approved_version_id) return null
  if (error || !data || data.quote_id !== quote.id || (quote.approved_version_id && data.id !== quote.approved_version_id)) {
    throw new Error('Could not verify this approved quote. Try again.')
  }
  const snapshot = data.snapshot as {
    items?: PublicDocItem[]
    contact?: unknown
    company?: unknown
    scope_text?: string | null
    terms_text?: string | null
    exclusions_text?: string | null
    quote_expires_at?: string | null
  } | null
  if (!Array.isArray(snapshot?.items)) throw new Error('Saved approval details unavailable. Try again.')
  return {
    items: snapshot.items,
    company: recordedFields(snapshot.company, [
      'name', 'address', 'phone', 'email', 'website', 'logo_url', 'brand_accent_hex',
      'estimate_template', 'license_number', 'insured_text', 'warranty_default'
    ]),
    fields: {
      ...recordedFields(snapshot.contact, ['name', 'address', 'phone', 'email', 'job_title']),
      amount: data.base_total,
      scope_text: snapshot.scope_text || null,
      terms_text: snapshot.terms_text || null,
      exclusions_text: snapshot.exclusions_text || null,
      quote_expires_at: snapshot.quote_expires_at || null,
      approved_by_name: data.approved_by_name,
      approved_at: data.approved_at
    },
    approval: {
      mode: 'approved',
      method: data.approval_method,
      clientName: data.approved_by_name,
      clientApprovedAt: data.approved_at,
      clientSignatureDataUrl: data.signature_kind === 'drawn' && /^data:image\/(png|jpeg);base64,/i.test(data.signature_data || '') ? data.signature_data : null
    }
  }
}
