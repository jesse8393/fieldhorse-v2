import { useEffect, useLayoutEffect, useRef } from 'react'
import { ChevronRight } from 'lucide-react'
import { fitScale } from '../../../lib/useFitWidth.ts'
import { hapticTap } from '../../../lib/haptics.ts'
import './job-phone.css'

// The job's money on one line under its title (flows-ops-10): contract,
// invoiced, paid and balance, each a tap into the section that explains
// it. For money roles only; the parent leaves it out for field roles. The
// figures are the ones the Contract balance section works from
// (contractTotals), so the line and the section always agree.
//
// The four figures share one size: when the widest does not fit its cell,
// all four scale down together, and before that size would drop under
// 14 px the line goes two by two, where each cell has twice the room.

export type MoneyLineItem = {
  label: string
  /** The amount as printed, or null while it is still being read. */
  value: string | null
  /** Opens the section behind the figure; left out when this viewer has no such section. */
  onOpen?: () => void
}

/** Below this share of the full 16 px size (14 px), the line goes two by two. */
export const WRAP_BELOW = 0.875

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** The scale that lets every figure fit its cell: the smallest of the four. */
function rowScale(list: HTMLElement): number {
  const values = Array.from(list.querySelectorAll<HTMLElement>('.fhj-moneyline__value:not(.is-loading)'))
  return values.reduce((least, el) => Math.min(least, fitScale(el.clientWidth, el.scrollWidth)), 1)
}

/** Fits the four figures at one size, two by two when one row would make them too small. */
export function fitMoneyLine(list: HTMLElement): void {
  list.style.removeProperty('--fh-fit')
  list.removeAttribute('data-wrap')
  let scale = rowScale(list)
  if (scale < WRAP_BELOW) {
    list.setAttribute('data-wrap', 'true')
    scale = rowScale(list)
  }
  // Text does not shrink exactly in step with its font, so measure again
  // after each step, as useFitWidth does.
  for (let step = 0; step < 4 && scale < 1; step++) {
    list.style.setProperty('--fh-fit', String(scale))
    const next = rowScale(list)
    if (next >= 1) break
    scale = Math.floor(scale * next * 1000) / 1000
  }
}

export default function JobMoneyLine({ items, label = 'Money on this job' }: { items: MoneyLineItem[]; label?: string }) {
  const ref = useRef<HTMLUListElement | null>(null)
  const text = items.map((item) => item.value ?? '').join('|')
  useIsomorphicLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    let width = -1
    const fit = () => { fitMoneyLine(list); width = list.clientWidth }
    fit()
    let stop = () => {}
    if (typeof ResizeObserver !== 'undefined') {
      // Only a new width measures again; going two by two changes the height.
      const observer = new ResizeObserver(() => { if (list.clientWidth !== width) fit() })
      observer.observe(list)
      stop = () => observer.disconnect()
    }
    // A font that loads later widens the figures without resizing the line.
    let live = true
    void document.fonts?.ready.then(() => { if (live) fit() })
    const onFont = () => { if (live) fit() }
    document.fonts?.addEventListener?.('loadingdone', onFont)
    return () => {
      live = false
      document.fonts?.removeEventListener?.('loadingdone', onFont)
      stop()
    }
  }, [text])
  return (
    <ul className="fhj-moneyline" aria-label={label} ref={ref}>
      {items.map((item) => <MoneyCell key={item.label} item={item} />)}
    </ul>
  )
}

function MoneyCell({ item }: { item: MoneyLineItem }) {
  const body = (
    <>
      <span className="fhj-moneyline__label">
        <span className="fhj-moneyline__name">{item.label}</span>
        {/* Says the figure opens its section, as a row's chevron does. */}
        {item.onOpen && <ChevronRight size={12} strokeWidth={2.25} aria-hidden="true" />}
      </span>
      {item.value == null
        ? <span className="fhj-moneyline__value is-loading" aria-label="Loading" />
        : <span className="fhj-moneyline__value">{item.value}</span>}
    </>
  )
  return (
    <li>
      {item.onOpen ? (
        <button type="button" className="fhj-moneyline__cell" onClick={() => { hapticTap(); item.onOpen?.() }}>{body}</button>
      ) : (
        <span className="fhj-moneyline__cell">{body}</span>
      )}
    </li>
  )
}
