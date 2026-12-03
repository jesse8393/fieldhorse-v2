// The job's own screens (More, Set follow up, Edit job details from More)
// return to the job they were opened from by stepping back to it, never by
// stacking a second copy of it. A second copy made the job's Back land on
// More and then on the job again (native-feel-11).

/** The state the job page puts on the history entry of its More screen. */
export const FROM_JOB = { fromJob: true } as const

/** True when this screen was opened from the job page, which is one step back. */
export function cameFromJob(state: unknown): boolean {
  return !!state && typeof state === 'object' && (state as { fromJob?: unknown }).fromJob === true
}

/** The state for a screen whose job page is `steps` entries back. */
export function jobStepsBack(steps: number) {
  return { jobSteps: steps }
}

/** How many entries back the job page is, or null when it is not behind this screen. */
export function readJobStepsBack(state: unknown): number | null {
  const steps = !!state && typeof state === 'object' ? (state as { jobSteps?: unknown }).jobSteps : null
  return typeof steps === 'number' && Number.isInteger(steps) && steps > 0 ? steps : null
}

// Edit job details on More steps back to the job and asks it to open its
// editor. Kept in memory: the step back happens in this same page.
let editRequest: string | null = null

export function requestJobEdit(id: string) {
  editRequest = id
}

/** True once, on the job page the request was made for. */
export function takeJobEditRequest(id: string | undefined): boolean {
  if (!id || editRequest !== id) return false
  editRequest = null
  return true
}
