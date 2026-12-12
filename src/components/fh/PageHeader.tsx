import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import IconButton from './IconButton.tsx'
import { cx } from './cx.ts'
import { AppBarContext } from '../../lib/appBar.ts'
import { useIsDesktop } from '../../lib/useMediaQuery.ts'
import { markBack } from '../../lib/screenMotion.ts'

// The one page header (the one look kit, craft-phone-5). Every screen draws
// its title this way:
//
//   Back      one 44 px button, its chevron on the left gutter
//   Title     the title step (30 / 600) under Back, one h1 per screen
//   Status    an optional line under the title: the record's chip and a
//             few words ("Sent yesterday, follow up Oct 12")
//   Action    at most one, at the right of the title: a filled create
//             button or an icon button
//
// One left edge: the header draws the page gutter itself (--fh-page-gutter,
// 20 px on a phone and 28 px from 900 px wide), so Back's chevron, the
// title and the status line start on it, and the action ends on the right
// one. Put it at the top of the screen, outside any padded column.
//
// The five dock roots have no Back; every other screen has one. Back goes
// a step back when the screen was reached from another one, else to the
// back target (back). A screen with its own rule passes onBack instead.
//
// On a phone (under 900 px) inside the app shell, Back lives in the shell's
// pinned bar instead, where it stays under the thumb at any scroll, and the
// bar shows the title once the large title has scrolled under it
// (native-feel-10, lib/appBar.ts). The header then draws no Back of its
// own, so there is one. Outside the shell (the component sheet) it does.
//
//   <PageHeader back="/quotes" title={quote.title} status={<Chip ... />} />
//   <PageHeader title="Quotes" action={<Button variant="primary" to="/quotes/new">New quote</Button>} />

export type PageHeaderProps = {
  title: ReactNode
  /** Where Back goes when this screen was the first one opened. Gives the header a Back. */
  back?: string
  /** Back's own rule, in place of a step back or the back target. Gives the header a Back. */
  onBack?: () => void
  /** Back's name for a screen reader. "Back" unless the screen says where. */
  backLabel?: string
  /** A line under the title: the record's status chip and a few words. */
  status?: ReactNode
  /** At most one: a filled create button or an icon button. */
  action?: ReactNode
  /** The title's id, for a region labelled by it. */
  titleId?: string
  /** The title, for a screen that moves focus to it when it opens. */
  titleRef?: Ref<HTMLHeadingElement>
  className?: string
}

type HistoryState = { idx?: number } | null | undefined

/**
 * Where Back goes: a step back (-1) when the screen was reached from
 * another one in the app, else the back target, replacing this entry.
 */
export function backStep(state: HistoryState, target: string): -1 | string {
  return (state?.idx ?? 0) > 0 ? -1 : target
}

const shown = (node: ReactNode) => node != null && node !== false && node !== ''

export default function PageHeader({
  title,
  back,
  onBack,
  backLabel = 'Back',
  status,
  action,
  titleId,
  titleRef,
  className
}: PageHeaderProps) {
  const navigate = useNavigate()
  const hasBack = back !== undefined || onBack !== undefined
  const appBar = useContext(AppBarContext)
  const isDesktop = useIsDesktop()
  const inBar = hasBack && appBar !== null && !isDesktop

  function goBack() {
    // Back slides back, even where it opens the parent in this screen's place.
    markBack()
    if (onBack) {
      onBack()
      return
    }
    const step = backStep(window.history.state as HistoryState, back ?? '/')
    if (step === -1) navigate(-1)
    else navigate(step, { replace: true })
  }

  // The bar calls the latest rule, through one function that never changes.
  const goBackRef = useRef(goBack)
  goBackRef.current = goBack
  // This header's own key in the bar.
  const [owner] = useState(() => ({}))
  const barBack = useCallback(() => goBackRef.current(), [])
  const heading = useRef<HTMLHeadingElement | null>(null)
  const setHeading = useCallback((el: HTMLHeadingElement | null) => {
    heading.current = el
    if (typeof titleRef === 'function') titleRef(el)
    else if (titleRef) (titleRef as { current: HTMLHeadingElement | null }).current = el
  }, [titleRef])

  // In the bar while on show at a phone width; out of it on leaving.
  useLayoutEffect(() => {
    if (!appBar || !inBar) return
    return () => appBar.remove(owner)
  }, [appBar, inBar, owner])
  // The title as the large title reads, after every draw (it may load late).
  useLayoutEffect(() => {
    if (!appBar || !inBar) return
    appBar.set(owner, {
      title: (heading.current?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      backLabel,
      back: barBack,
      heading: heading.current
    })
  })

  return (
    <header className={cx('fhc-pagehead', hasBack && !inBar && 'has-back', className)}>
      {hasBack && !inBar && (
        <div className="fhc-pagehead__bar">
          <IconButton
            aria-label={backLabel}
            icon={ChevronLeft}
            iconSize={24}
            variant="plain"
            size={44}
            className="fhc-pagehead__back"
            onClick={goBack}
          />
        </div>
      )}
      <div className="fhc-pagehead__main">
        <div className="fhc-pagehead__text">
          <h1 id={titleId} ref={setHeading} tabIndex={titleRef ? -1 : undefined} className="fhc-pagehead__title">
            {title}
          </h1>
          {shown(status) && <div className="fhc-pagehead__status">{status}</div>}
        </div>
        {shown(action) && <div className="fhc-pagehead__action">{action}</div>}
      </div>
    </header>
  )
}
