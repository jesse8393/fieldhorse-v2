// A record opens with its name on it, taken from what the app has already
// read (UI and UX audit, states-14).
import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { cachedHeading, findCachedRow, recordHeading } from './cachedRecord.ts'

function cache() {
  const client = new QueryClient()
  client.setQueryData(['jobs', 'user-1'], [
    { id: 'job-1', name: 'Plumbing Bellevue', job_title: 'Slab + trench', address: '412 Burkitt Station Rd', fh_clients: { id: 'cl-1', name: 'Jeff Roy', company_name: null } },
    { id: 'job-2', name: 'Harold Wickham', job_title: '', address: '' }
  ])
  client.setQueryData(['invoices', 'user-1', null], { invoices: [{ id: 'inv-1', title: 'Deposit', fh_clients: { id: 'cl-2', name: 'Marisol Avery' } }], totals: { due: 12 } })
  client.setQueryData(['leads', 'user-1'], [{ id: 'lead-1', title: 'Retaining wall', job_type: 'Concrete', fh_clients: { id: 'cl-3', name: 'Lily Grace North' } }])
  client.setQueryData(['flag'], true)
  client.setQueryData(['nothing'], null)
  return client
}

describe('findCachedRow', () => {
  it('finds a list row by id', () => {
    expect(findCachedRow(cache(), 'job-2')).toMatchObject({ name: 'Harold Wickham' })
  })

  it('finds a row inside a bundle and a client joined inside another row', () => {
    const client = cache()
    expect(findCachedRow(client, 'inv-1')).toMatchObject({ title: 'Deposit' })
    expect(findCachedRow(client, 'cl-2')).toMatchObject({ name: 'Marisol Avery' })
  })

  it('is null for an id nothing has read, and for no id', () => {
    const client = cache()
    expect(findCachedRow(client, 'job-404')).toBeNull()
    expect(findCachedRow(client, undefined)).toBeNull()
    expect(findCachedRow(client, '')).toBeNull()
  })

  it('never matches a row that only points at the id', () => {
    const client = new QueryClient()
    client.setQueryData(['schedule'], [{ id: 'ev-1', contact_id: 'job-1', title: 'Pour slab' }])
    expect(findCachedRow(client, 'job-1')).toBeNull()
  })

  it('survives a cache that loops back on itself', () => {
    const client = new QueryClient()
    const a: Record<string, unknown> = { id: 'a' }
    a.self = a
    client.setQueryData(['loop'], a)
    expect(findCachedRow(client, 'missing')).toBeNull()
  })
})

describe('recordHeading', () => {
  it('titles a job the way the job page does', () => {
    const client = cache()
    expect(recordHeading('job', findCachedRow(client, 'job-1'))).toEqual({ name: 'Slab + trench', sub: 'Plumbing Bellevue, 412 Burkitt Station Rd' })
    // No job title: the customer is the title and is not repeated under it.
    expect(recordHeading('job', findCachedRow(client, 'job-2'))).toEqual({ name: 'Harold Wickham', sub: '' })
  })

  it('titles a client, a lead and an invoice', () => {
    const client = cache()
    expect(recordHeading('client', findCachedRow(client, 'cl-1'))).toEqual({ name: 'Jeff Roy', sub: '' })
    expect(recordHeading('lead', findCachedRow(client, 'lead-1'))).toEqual({ name: 'Lily Grace North', sub: 'Retaining wall' })
    expect(recordHeading('invoice', findCachedRow(client, 'inv-1'))).toEqual({ name: 'Deposit', sub: 'Marisol Avery' })
  })

  it('is null when there is no row or no name to show', () => {
    expect(recordHeading('job', null)).toBeNull()
    expect(recordHeading('job', { id: 'x', job_title: '  ' })).toBeNull()
    expect(recordHeading('lead', { id: 'x', title: 'Fence' })).toBeNull()
  })
})

describe('cachedHeading', () => {
  it('passes over a thin copy of the row for one that has a name', () => {
    const client = new QueryClient()
    client.setQueryData(['today'], [{ id: 'job-1', stop: 'Pour slab' }])
    client.setQueryData(['jobs'], [{ id: 'job-1', name: 'Plumbing Bellevue', job_title: 'Slab + trench' }])
    expect(cachedHeading(client, 'job', 'job-1')).toEqual({ name: 'Slab + trench', sub: 'Plumbing Bellevue' })
    expect(cachedHeading(client, 'job', 'job-2')).toBeNull()
  })

  it('prefers the row that has the title column, so the name does not change when the record loads', () => {
    const client = new QueryClient()
    // A picker read that kept only the customer's name.
    client.setQueryData(['a-picker'], [{ id: 'job-1', name: 'Harold Wickham' }])
    client.setQueryData(['jobs'], [{ id: 'job-1', name: 'Harold Wickham', job_title: 'Driveway replacement' }])
    expect(cachedHeading(client, 'job', 'job-1')).toEqual({ name: 'Driveway replacement', sub: 'Harold Wickham' })
    // With only the thin copy, its name is still better than gray bars.
    const thin = new QueryClient()
    thin.setQueryData(['a-picker'], [{ id: 'job-1', name: 'Harold Wickham' }])
    expect(cachedHeading(thin, 'job', 'job-1')).toEqual({ name: 'Harold Wickham', sub: '' })
  })
})
