import { beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  filters: [] as string[],
  result: null as Record<string, unknown> | null
}))
vi.mock('../../lib/supabase.ts', () => ({
  supabase: { from: () => {
    const q = {
      select: () => q,
      eq: (key: string, value: string) => { db.filters.push(key + '=' + value); return q },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: db.result, error: null })
    }
    return q
  } }
}))
import { readApprovedDocument } from './approvedDocument.ts'

const quote = { id: 'q1', approved_version_id: 'v1', status: 'approved' }
beforeEach(() => {
  db.filters = []
  db.result = {
    id: 'v1', quote_id: 'q1', approved_by_name: 'Sam Lopez', base_total: 450,
    signature_kind: 'typed', signature_data: 'Sam Lopez',
    snapshot: { items: [{ description: 'Porch', amount: 450 }], terms_text: 'At completion.' }
  }
})

it('reads approved terms, total and signer from a single matching version', async () => {
  const record = await readApprovedDocument(quote)
  expect(db.filters).toEqual(['quote_id=q1', 'status=approved', 'id=v1'])
  expect(record?.fields).toMatchObject({ amount: 450, terms_text: 'At completion.', scope_text: null })
  expect(record?.items[0].description).toBe('Porch')
  expect(record?.approval).toMatchObject({ clientName: 'Sam Lopez', clientSignatureDataUrl: null })
})

it('does not reuse an approval after a revision', async () => {
  expect(await readApprovedDocument({ ...quote, status: 'draft' })).toBeNull()
  expect(db.filters).toEqual([])
})

it('never stamps a different or missing version onto current lines', async () => {
  await expect(readApprovedDocument({ ...quote, approved_version_id: 'v2' })).rejects.toThrow(/verify/)
  db.result = null
  await expect(readApprovedDocument(quote)).rejects.toThrow(/verify/)
  expect(await readApprovedDocument({ ...quote, approved_version_id: null })).toBeNull()
})

it('keeps the approved site, customer and company even after live contact edits', async () => {
  db.result!.snapshot = {
    items: [{ description: 'Porch', amount: 450 }],
    contact: { id: 'old', name: 'Sam Lopez', address: '10 Oak Road', email: 'original@example.com', phone: null, job_title: 'Original porch' },
    company: { name: 'Original Builders', address: '1 Main Road', warranty_default: 'One year', payment_link: 'retired' }
  }
  const record = await readApprovedDocument(quote)
  const live = { id: 'q1', name: 'New owner', address: '25 Pine Road', email: 'delivery@example.com', phone: '5551234567', job_title: 'New project' }
  expect({ ...live, ...record?.fields }).toMatchObject({
    id: 'q1', name: 'Sam Lopez', address: '10 Oak Road', email: 'original@example.com', phone: null, job_title: 'Original porch'
  })
  expect({ name: 'New Builders', estimate_template: 'mint', ...record?.company }).toEqual({
    name: 'Original Builders', address: '1 Main Road', warranty_default: 'One year', estimate_template: 'mint'
  })
  const { buildQuotePdf, companyFromProfile } = await import('./quoteDocument.ts')
  const input = {
    quote: { ...quote, title: live.job_title, fh_clients: live, created_at: '2026-12-01' } as any,
    company: companyFromProfile({ company_name: 'New Builders' }),
    userId: 'user1', recipientEmail: live.email
  }
  const { doc } = await buildQuotePdf(input, [{ description: 'Edited scope', amount: 500 }])
  const text = String(doc.output())
  expect(text).toContain('10 Oak Road')
  expect(text).toContain('original@example.com')
  expect(text).toContain('Original porch')
  expect(text).toContain('Original Builders')
  expect(text).not.toMatch(/25 Pine Road|delivery@example.com|New Builders|New project|Edited scope/)
  expect(input.recipientEmail).toBe('delivery@example.com')
})
