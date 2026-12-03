// On a phone a toast sits just above the dock (or a job's action
// capsule), never over it, so the dock and the job's main actions stay
// reachable while it shows, even an error that stays until closed
// (states-10, flows-ops-15). Sitting above the dock it can cover a row of
// the page, so when one appears the page moves just enough to keep the
// place the person was working clear of it: the whole list they tapped
// in when that fits above the toast, or else the row they tapped (after a
// tick, the next task now in its place). A list longer than the screen is
// not moved for a tap well above the toast.

/** Space kept between the rows and the toast. */
export const TOAST_CLEAR_GAP = 8
/** Half a row, measured from the point tapped. */
const ROW_HALF = 32

export type Box = { top: number; bottom: number }

export type ClearInput = {
  /** The top of the highest toast on screen. */
  toastTop: number
  /** The bottom of the app header: nothing is lifted under it. */
  headerBottom: number
  /** Where the person last tapped. */
  tapY: number
  /** The list that tap was in, if any. */
  list: Box | null
}

/** How far to scroll the page down so the place being worked is clear of a toast; 0 to leave it. */
export function scrollToClear({ toastTop, headerBottom, tapY, list }: ClearInput): number {
  const limit = toastTop - TOAST_CLEAR_GAP
  const room = limit - headerBottom
  if (room <= 0) return 0
  if (list && list.bottom > limit && list.top < limit && list.bottom - list.top <= room) {
    return Math.max(0, Math.min(list.bottom - limit, list.top - headerBottom))
  }
  const row = tapY + ROW_HALF
  if (row <= limit) return 0
  return Math.max(0, Math.min(row - limit, tapY - ROW_HALF - headerBottom))
}
