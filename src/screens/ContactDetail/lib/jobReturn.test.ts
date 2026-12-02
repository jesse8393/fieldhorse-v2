import { describe, expect, it } from 'vitest'
import { FROM_JOB, cameFromJob, jobStepsBack, readJobStepsBack, requestJobEdit, takeJobEditRequest } from './jobReturn.ts'

describe('jobReturn', () => {
  it('knows a screen opened from the job page', () => {
    expect(cameFromJob(FROM_JOB)).toBe(true)
    expect(cameFromJob(null)).toBe(false)
    expect(cameFromJob({ fromJob: 'yes' })).toBe(false)
  })

  it('reads how far back the job page is', () => {
    expect(readJobStepsBack(jobStepsBack(2))).toBe(2)
    expect(readJobStepsBack(null)).toBeNull()
    expect(readJobStepsBack({ jobSteps: 0 })).toBeNull()
    expect(readJobStepsBack({ jobSteps: 1.5 })).toBeNull()
  })

  it('hands an edit request to its own job once', () => {
    requestJobEdit('c-1')
    expect(takeJobEditRequest('c-2')).toBe(false)
    expect(takeJobEditRequest('c-1')).toBe(true)
    expect(takeJobEditRequest('c-1')).toBe(false)
    expect(takeJobEditRequest(undefined)).toBe(false)
  })
})
