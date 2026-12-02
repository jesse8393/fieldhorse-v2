import { describe, expect, it } from 'vitest'
import { holdsWork } from './draftSession.ts'

const EMPTY = { requestId: 'new-id', clientRequestId: 'new-client-id', client: '', clientId: '', title: '', jobType: 'Driveway', price: '' }

describe('holdsWork', () => {
  it('is false for a form that was only opened: the ids it mints are nobody\'s work', () => {
    expect(holdsWork({ ...EMPTY, requestId: 'old-id', clientRequestId: 'old-client-id' }, EMPTY)).toBe(false)
  })

  it('is false when the only difference is a field that was emptied', () => {
    expect(holdsWork({ ...EMPTY, jobType: '' }, EMPTY)).toBe(false)
    expect(holdsWork({ ...EMPTY, title: '   ' }, EMPTY)).toBe(false)
  })

  it('is true once something is typed, picked or chosen', () => {
    expect(holdsWork({ ...EMPTY, title: 'Shed slab' }, EMPTY)).toBe(true)
    expect(holdsWork({ ...EMPTY, clientId: 'cl-1' }, EMPTY)).toBe(true)
    expect(holdsWork({ ...EMPTY, jobType: 'Patio' }, EMPTY)).toBe(true)
  })

  it('does not count what the screen filled in by itself', () => {
    const opened = { ...EMPTY, client: 'Jeff Roy', clientId: 'cl-1' }
    expect(holdsWork({ ...opened, requestId: 'old-id' }, opened)).toBe(false)
    expect(holdsWork({ ...opened, title: 'Driveway replacement' }, opened)).toBe(true)
  })
})
