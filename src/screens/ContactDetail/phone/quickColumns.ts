import { useLayoutEffect, useState, type RefObject } from 'react'

// A job's quick actions sit four to a row. At the phone's largest text a
// word like Message is wider than a quarter of a 360 px phone, so the row
// goes two to a row instead, each icon beside its word. The words are
// measured as drawn, so the choice follows the font, the text size (an
// iPhone's setting or Android's text zoom) and the width alike.

/** Clear space kept between a word and its tile's padding, in px. */
export const QUICK_ROOM = 2

/**
 * How many tiles go on a row: all of them when the widest word fits a tile
 * of that row with room to spare, otherwise two.
 */
export function quickColumns(count: number, rowWidth: number, gap: number, tileInset: number, widestWord: number, room = QUICK_ROOM): number {
  if (count <= 2) return count
  const inside = (rowWidth - gap * (count - 1)) / count - tileInset
  return widestWord + room * 2 <= inside ? count : 2
}

/** The widest single word among the labels, as drawn. */
function widestWord(list: HTMLElement): number {
  let widest = 0
  const range = document.createRange()
  for (const label of Array.from(list.querySelectorAll('.fhj-quick__label'))) {
    const node = label.firstChild
    if (!node || node.nodeType !== Node.TEXT_NODE) continue
    for (const word of (node.textContent || '').matchAll(/\S+/g)) {
      range.setStart(node, word.index ?? 0)
      range.setEnd(node, (word.index ?? 0) + word[0].length)
      widest = Math.max(widest, range.getBoundingClientRect().width)
    }
  }
  return widest
}

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * The number of columns the quick actions in `ref` take. The tiles keep
 * the same padding and gap in either layout, so the answer does not change
 * when the layout does, and the row settles at once.
 */
export function useQuickColumns(ref: RefObject<HTMLElement | null>, count: number, labels: string): number {
  const [columns, setColumns] = useState(count)
  useLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    let live = true
    const measure = () => {
      if (!live) return
      const tile = list.querySelector<HTMLElement>('.fhj-quick__action')
      if (!tile) return
      const row = getComputedStyle(list)
      const each = getComputedStyle(tile)
      const width = list.clientWidth - px(row.paddingLeft) - px(row.paddingRight)
      const inset = px(each.paddingLeft) + px(each.paddingRight) + px(each.borderLeftWidth) + px(each.borderRightWidth)
      setColumns(quickColumns(count, width, px(row.columnGap), inset, widestWord(list)))
    }
    measure()
    // A new width, a new text size or the font arriving changes the answer.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(list)
    list.querySelectorAll('.fhj-quick__label').forEach((label) => observer?.observe(label))
    document.fonts?.ready.then(measure).catch(() => {})
    return () => { live = false; observer?.disconnect() }
  }, [ref, count, labels])
  return columns
}
