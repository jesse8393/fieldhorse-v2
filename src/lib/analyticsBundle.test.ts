import { describe, expect, it, vi } from 'vitest'
import { fetchAnalyticsBundle } from './queries.ts'
import { wonYTD } from './rollups.ts'

// Exercise PostgREST filters and paging without any network requests.
const mock = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }))
vi.mock('./supabase.ts', async importOriginal => {
  const original = await importOriginal<typeof import('./supabase.ts')>()
  const { createClient } = await import('@supabase/supabase-js')
  const { restResponse } = await import('../../scripts/qa-mock.mjs')
  const supabase = createClient('https://qa-mock.supabase.co', 'anon', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (request, init) => {
        const url = request instanceof Request ? request.url : String(request)
        const headers = Object.fromEntries(new Headers(init?.headers).entries())
        const r = restResponse(url, { method: 'GET', headers, tables: mock.tables })
        return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json', ...r.headers } })
      }
    }
  })
  return { ...original, supabase }
})

describe('reports win history', () => {
  it('loads earlier wins across pages without including another company', async () => {
    const org = { org_id: 'shop', user_id: 'user' }
    const close = { ...org, to_stage: 'closed', transitioned_at: '2026-05-01T12:00:00Z' }
    mock.tables = {
      fh_contacts: [
        { ...org, id: 'old', stage: 'closed', amount: 10000, created_at: '2026-02-01' },
        { ...org, id: 'new', stage: 'job', amount: 200, created_at: '2025-04-01' }
      ],
      fh_mileage: [], fh_payments: [], fh_invoices: [], fh_change_orders: [], fh_clients: [], fh_leads: [], fh_quotes: [],
      fh_stage_transitions: [
        { ...close, contact_id: 'old', id: 'start', to_stage: 'job', transitioned_at: '2025-12-01T12:00:00Z' },
        { ...close, contact_id: 'new', id: 'foreign', org_id: 'another', transitioned_at: '2025-04-01T12:00:00Z' },
        { ...close, contact_id: 'old', id: 'close' },
        ...Array.from({ length: 4001 }, (_, i) => ({ ...close, contact_id: 'j' + i, id: String(i) })),
        { ...close, contact_id: 'new', id: 'latest', to_stage: 'job', transitioned_at: '2026-07-20T12:00:00Z' }
      ]
    }
    const data = await fetchAnalyticsBundle('user', 'shop')
    expect(data.stageTransitions).toHaveLength(4004)
    expect(new Set(data.stageTransitions.map(row => row.contact_id)).size).toBe(4003)
    expect(wonYTD(data.contacts, data.stageTransitions, new Date(2026, 8, 1))).toBe(200)
  })
})
