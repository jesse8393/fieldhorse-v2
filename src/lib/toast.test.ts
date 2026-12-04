import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls: { kind: string; message: string; options: Record<string, any> }[] = []
const dismissed: string[] = []
vi.mock('sonner', () => {
  const record = (kind: string) => (message: string, options: Record<string, any>) => { calls.push({ kind, message, options }) }
  return {
    toast: Object.assign(record('plain'), {
      success: record('success'),
      error: record('error'),
      dismiss: (id: string) => { dismissed.push(id) }
    })
  }
})

const { toastError, toastSuccess, toastInfo, toastUndo, dismissUndo, leaveRoute, settleOfflineUndo, UNDO_MS, UNDO_CLASS } = await import('./toast.ts')

let path = '/jobs/c-job1'

beforeEach(() => {
  calls.length = 0
  dismissed.length = 0
  path = '/jobs/c-job1'
  vi.stubGlobal('window', { get location() { return { pathname: path } } })
  vi.useFakeTimers()
})

afterEach(() => {
  dismissUndo()
  vi.useRealTimers()
})

const lastUndo = () => calls.filter((c) => c.options.className === UNDO_CLASS).at(-1)!

// A11Y-11: an error that vanishes on a timer is lost to a slow reader or
// a gloved hand (WCAG 2.2.1), so it stays until closed; the rest clear
// themselves.
describe('how long a toast stays', () => {
  it('keeps an error until it is closed', () => {
    toastError("Couldn't save", 'Check your connection.')
    expect(calls[0]).toMatchObject({ kind: 'error', options: { duration: Infinity } })
  })

  it('lets a success or a note clear itself', () => {
    toastSuccess('Saved')
    toastInfo('Synced')
    expect(calls.map(c => c.options.duration)).toEqual([4500, 4500])
  })

  // states-10, flows-ops-15: an Undo that never leaves sits over the list
  // being worked. It leaves by itself; lib/toast.ts holds it while it is
  // focused, pressed or pointed at (the e2e spec covers those).
  it('lets an Undo leave by itself after a few seconds', () => {
    toastUndo('Task completed', { description: 'Pull the forms', onUndo: () => {} })
    const { id } = lastUndo().options
    expect(lastUndo().options.action.label).toBe('Undo')
    vi.advanceTimersByTime(UNDO_MS - 1)
    expect(dismissed).toEqual([])
    vi.advanceTimersByTime(1)
    expect(dismissed).toEqual([id])
  })
})

describe('one Undo at a time (states-10)', () => {
  it('a different action takes the place of the last one', () => {
    toastUndo('Task completed', { description: 'Pull the forms', onUndo: () => {} })
    const first = lastUndo().options.id
    toastUndo('Note deleted', { description: 'Gate code', onUndo: () => {} })
    expect(dismissed).toEqual([first])
    expect(lastUndo().options.id).not.toBe(first)
  })

  it('the same action again joins it, and Undo puts all of them back, newest first', async () => {
    const undone: string[] = []
    for (const text of ['Photos of the finished drive', 'Saw cut joints', 'Apply cure and seal']) {
      toastUndo('Task completed', { description: text, onUndo: () => { undone.push(text) } })
    }
    const shown = lastUndo()
    expect(new Set(calls.map((c) => c.options.id)).size).toBe(1)
    expect(dismissed).toEqual([])
    expect(shown.options.description).toBe('Apply cure and seal, and 2 more')
    expect(shown.options.action.label).toBe('Undo all 3')
    shown.options.action.onClick()
    await vi.runAllTimersAsync()
    expect(undone).toEqual(['Apply cure and seal', 'Saw cut joints', 'Photos of the finished drive'])
  })

  it('joining starts the clock again', () => {
    toastUndo('Task completed', { description: 'A', onUndo: () => {} })
    vi.advanceTimersByTime(UNDO_MS - 1000)
    toastUndo('Task completed', { description: 'B', onUndo: () => {} })
    vi.advanceTimersByTime(UNDO_MS - 1)
    expect(dismissed).toEqual([])
  })

  it('leaves when the person moves to another screen, not when the same screen renders again', () => {
    toastUndo('Task deleted', { description: 'Pull the forms', onUndo: () => {} })
    const { id } = lastUndo().options
    leaveRoute('/jobs/c-job1')
    expect(dismissed).toEqual([])
    leaveRoute('/jobs')
    expect(dismissed).toEqual([id])
  })

  // A delete on an edit screen goes back to the list, and the Undo is for
  // that list (Delete event, states-18): it leaves with the screen after.
  it('an Undo made for the next screen goes with the person and leaves with the one after', () => {
    path = '/schedule/s-1/edit'
    toastUndo('Visit deleted', { description: 'Pour footings', onUndo: () => {}, forNextScreen: true })
    const { id } = lastUndo().options
    leaveRoute('/schedule/s-1/edit')
    leaveRoute('/schedule')
    expect(dismissed).toEqual([])
    leaveRoute('/schedule')
    expect(dismissed).toEqual([])
    leaveRoute('/jobs')
    expect(dismissed).toEqual([id])
  })

  it('an offline Undo leaves once the outbox has synced, any other stays', () => {
    toastUndo('Task completed', { description: 'Pull the forms', onUndo: () => {} })
    settleOfflineUndo()
    expect(dismissed).toEqual([])
    toastUndo('Task saved offline', { description: 'Pull the forms. Waiting to sync.', onUndo: () => {} })
    const { id } = lastUndo().options
    settleOfflineUndo()
    expect(dismissed.at(-1)).toBe(id)
  })
})

describe('the same words do not stack (states-10)', () => {
  it('an identical error is said again in place', () => {
    toastError("Couldn't send for approval", 'Something went wrong on our side. Try again in a minute.')
    toastError("Couldn't send for approval", 'Something went wrong on our side. Try again in a minute.')
    toastError("Couldn't save", 'No signal right now.')
    expect(calls[0].options.id).toBe(calls[1].options.id)
    expect(calls[2].options.id).not.toBe(calls[0].options.id)
  })

  it('once closed, the same words come back as a new toast', () => {
    toastError("Couldn't save", 'No signal right now.')
    calls[0].options.onDismiss()
    toastError("Couldn't save", 'No signal right now.')
    expect(calls[1].options.id).not.toBe(calls[0].options.id)
  })
})
