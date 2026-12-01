// How often a failed read is tried again (UI and UX audit, states-7).
import { describe, expect, it, vi } from 'vitest'

vi.mock('./reportClientError.ts', () => ({ reportClientError: () => {} }))

import { queryClient } from './queryClient.ts'

type Retry = (failureCount: number, error: unknown) => boolean
const retry = queryClient.getDefaultOptions().queries?.retry as Retry

describe('the default retry for reads', () => {
  it('does not add a second round to a read that got no answer', () => {
    // supabase-js has already asked four times over seven seconds.
    expect(retry(0, { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' })).toBe(false)
    expect(retry(0, new TypeError('Load failed'))).toBe(false)
    expect(retry(0, { message: 'Network request failed: no answer in 15 seconds', code: '' })).toBe(false)
  })

  it('still tries a server error once more, and only once', () => {
    const serverError = { message: 'internal server error', code: 'XX000', status: 500 }
    expect(retry(0, serverError)).toBe(true)
    expect(retry(1, serverError)).toBe(false)
  })
})
