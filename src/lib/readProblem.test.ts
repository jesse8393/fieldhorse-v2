import { beforeEach, describe, expect, it } from 'vitest'
import { READ_PROBLEM_FRESH_MS, forgetReadProblem, lastReadProblem, noteReadDied, noteReadStatus } from './readProblem.ts'

// states-16: an error state names the kind of failure, not a guess at the signal.
describe('how the last failed read failed', () => {
  beforeEach(() => forgetReadProblem())

  it('names the server, a sign in that ran out, a role, a busy server and the signal', () => {
    noteReadStatus(500, 0)
    expect(lastReadProblem(1)).toBe('server')
    noteReadStatus(401, 2)
    expect(lastReadProblem(3)).toBe('session')
    noteReadStatus(403, 4)
    expect(lastReadProblem(5)).toBe('permission')
    noteReadStatus(429, 6)
    expect(lastReadProblem(7)).toBe('busy')
    noteReadDied(8)
    expect(lastReadProblem(9)).toBe('offline')
  })

  it('an answer that worked, or a refusal of another sort, leaves the last failure as it was', () => {
    noteReadStatus(503, 0)
    noteReadStatus(200, 1)
    noteReadStatus(406, 2)
    expect(lastReadProblem(3)).toBe('server')
  })

  it('a failure from long ago explains nothing', () => {
    noteReadStatus(500, 0)
    expect(lastReadProblem(READ_PROBLEM_FRESH_MS - 1)).toBe('server')
    expect(lastReadProblem(READ_PROBLEM_FRESH_MS)).toBeNull()
  })
})
