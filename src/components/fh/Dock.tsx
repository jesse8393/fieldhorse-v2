import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Camera, Moon } from 'lucide-react'
import Icon from './Icon.tsx'
import { DOCK_WIDE_QUERY, TODAY, dockItems, isActive, type NavItem } from '../../lib/navItems.ts'
import { useEngineEnabled } from '../../lib/inbox.ts'
import { useNavAccess } from '../../lib/useNavAccess.ts'
import { useDockHidden } from '../../lib/dockVisibility.ts'
import { useKeyboardOpen } from '../../lib/useKeyboardOpen.ts'
import { useMediaQuery } from '../../lib/useMediaQuery.ts'
import { useTheme } from '../../contexts/ThemeContext.tsx'
import { hapticMedium } from '../../lib/haptics.ts'
import { beginRouteSwitch, isPlainClick, prefetchRoute } from '../../lib/routePrefetch.ts'
import { openCapture } from '../../lib/captureAttach.ts'
import { browserEnv, desktopShortcut, keysCombo, withKeys } from '../../lib/shortcutKeys.ts'

// The phone dock (spec 8.1): a floating onyx capsule with Today, Jobs,
// the brushed gold Capture coin, Money and Schedule. The fifth slot is
// Inbox instead of Schedule once the company's messaging engine is on and
// the role may open it (decision D9). From 600 px wide the dock holds six
// tabs, the desktop's main list (craft-wide-5). Items follow the role
// filter and the coin stays centered on whatever remains. Hidden
// at desktop widths (the sidebar takes over), while the keyboard is
// open, and on screens that carry their own action capsule.
//
// Portaled to body: screens animate with transforms, which would
// otherwise re-anchor position: fixed.

// A tap on the tab you are on, at its top level, brings its screen back
// to the top, as a phone's tab bar does (native-feel-22).
function scrollToTop() {
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
}

/**
 * Marks a tab's history entry as opened from the home tab (Today, or Crew
 * home for a field role), which still sits under it in Back.
 */
type DockState = { fhFromHome?: boolean } | null

function DockItem({ item, pathname, night, tapped, onTap, fromTab, onHome, fromHome, isHome }: {
  item: NavItem
  pathname: string
  night: boolean
  /** The tab just tapped, lit at once while its screen swaps in (states-6). */
  tapped: string | null
  onTap: (to: string) => void
  /** The open screen is one of the dock's tabs. */
  fromTab: boolean
  /** The open screen is the home tab, the dock's first. */
  onHome: boolean
  /** The open tab was opened from the home tab, which is one step back. */
  fromHome: boolean
  /** This is the home tab. */
  isHome: boolean
}) {
  const navigate = useNavigate()
  const active = tapped ? tapped === item.to : isActive(item, pathname)
  // Today shows the moon after sunset, as in the night render.
  const glyph = item === TODAY && night ? Moon : item.icon
  // The tabs keep the home tab under them, as a phone app's tab bar does
  // (native-feel-22): leaving it adds one step, moving between the other
  // tabs takes the place of the tab you leave, and the home tab goes back
  // to that step. So Back from any tab returns home, then leaves the app,
  // and the tabs never pile up in Back. From a record, a tab still adds a
  // step, so Back returns to the record.
  const backHome = isHome && fromTab && fromHome
  return (
    <Link
      to={item.to}
      replace={fromTab && !onHome}
      state={fromTab && (onHome || fromHome) ? ({ fhFromHome: true } satisfies DockState) : undefined}
      className={`fhs-dock__item${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onPointerEnter={() => prefetchRoute(item.to)}
      onFocus={() => prefetchRoute(item.to)}
      onClick={(e) => {
        if (!isPlainClick(e)) return
        if (pathname === item.to) {
          e.preventDefault()
          scrollToTop()
          return
        }
        if (isActive(item, pathname)) return
        onTap(item.to)
        beginRouteSwitch(item.to)
        if (backHome) {
          e.preventDefault()
          navigate(-1)
        }
      }}
    >
      <Icon icon={glyph} size={22} />
      <span className="fhs-dock__label">{item.label}</span>
      <span className="fhs-dock__dot" aria-hidden="true" />
    </Link>
  )
}

// The labels give way first. When one no longer fits beside its
// neighbours (zoom, or the phone's text made bigger) the dock shows its
// icons alone, so no tab is pushed off the screen. Each label stays in the
// page as its tab's name. A label is measured at its own width, centered
// on its tab, whether it is showing or not, so the choice never flips.
function labelsCollide(nav: HTMLElement) {
  const box = nav.getBoundingClientRect()
  const spans = Array.from(nav.querySelectorAll<HTMLElement>('.fhs-dock__label'), (label) => {
    const holder = (label.parentElement ?? label).getBoundingClientRect()
    const middle = holder.left + holder.width / 2
    return { left: middle - label.scrollWidth / 2, right: middle + label.scrollWidth / 2 }
  }).sort((a, b) => a.left - b.left)
  // Closer than 6 px, two labels read as one ("MoneySchedule").
  return spans.some((span, i) => span.left < box.left + 2 || span.right > box.right - 2 || (i > 0 && span.left < spans[i - 1].right + 6))
}

// `tabs` names the tabs shown: the labels are watched again only when
// that set changes, not on every render. Size, zoom and text size changes
// reach the watcher on their own.
function useIconsOnly(tabs: string) {
  const ref = useRef<HTMLElement | null>(null)
  const [iconsOnly, setIconsOnly] = useState(false)
  useLayoutEffect(() => {
    const nav = ref.current
    if (!nav) return
    const check = () => setIconsOnly(labelsCollide(nav))
    check()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(check)
    observer.observe(nav)
    nav.querySelectorAll('.fhs-dock__label').forEach((label) => observer.observe(label))
    return () => observer.disconnect()
  }, [tabs])
  return { ref, iconsOnly }
}

/** The dock's tabs either side of the coin, for this person and width. */
export function useDockItems() {
  const { canSee, fieldRole } = useNavAccess()
  const engineEnabled = useEngineEnabled()
  const wide = useMediaQuery(DOCK_WIDE_QUERY)
  // A role that cannot open the Inbox keeps Schedule in the fifth slot.
  return dockItems({ canSee, engineEnabled, wide, fieldRole })
}

export default function Dock() {
  const { pathname, state } = useLocation()
  const { canSee } = useNavAccess()
  const { theme } = useTheme()
  const hiddenByScreen = useDockHidden()
  const keyboardOpen = useKeyboardOpen()
  const { left, right } = useDockItems()
  // A tapped tab lights before its screen has swapped in; the route
  // changing hands the lit state back to the path.
  const [tapped, setTapped] = useState<{ to: string; from: string } | null>(null)
  const lit = tapped && tapped.from === pathname ? tapped.to : null
  useLayoutEffect(() => { setTapped(null) }, [pathname])
  const tap = (to: string) => setTapped({ to, from: pathname })
  const fromTab = [...left, ...right].some((it) => it.to === pathname)
  const home = left[0] ?? null
  const onHome = home !== null && home.to === pathname
  const fromHome = Boolean((state as DockState)?.fhFromHome)
  const { ref, iconsOnly } = useIconsOnly([...left, ...right].map((it) => it.to).join(' '))

  if (typeof document === 'undefined') return null

  const hidden = hiddenByScreen || keyboardOpen
  const night = theme === 'dark'
  const captureShortcut = desktopShortcut('J', browserEnv())
  // With no company role nothing here opens (dead-ends-2): no dock.
  const canCapture = canSee('/capture')
  if (!left.length && !right.length && !canCapture) return null

  const item = (it: NavItem) => (
    <DockItem key={it.to} item={it} pathname={pathname} night={night} tapped={lit} onTap={tap}
      fromTab={fromTab} onHome={onHome} fromHome={fromHome} isHome={it === home} />
  )

  const dock = (
    <nav
      ref={ref}
      className={`fhs-dock${hidden ? ' is-hidden' : ''}${iconsOnly ? ' is-icons-only' : ''}${left.length + right.length > 4 ? ' is-wide' : ''}`}
      aria-label="Primary"
    >
      <div className="fhs-dock__side">
        {left.map(item)}
      </div>
      {canCapture && <div className="fhs-dock__center">
        <button
          type="button"
          className="fhs-dock__coin"
          aria-label="Capture a note, photo or update"
          title={withKeys('Capture', captureShortcut)}
          aria-keyshortcuts={keysCombo(captureShortcut)}
          onClick={() => {
            hapticMedium()
            openCapture()
          }}
        >
          {/* Capture's one glyph, as on Today and the desktop header: the
              plus means New (craft-phone-7). */}
          <Icon icon={Camera} size={24} />
        </button>
        <span className="fhs-dock__label fhs-dock__label--coin" aria-hidden="true">Capture</span>
      </div>}
      <div className="fhs-dock__side">
        {right.map(item)}
      </div>
    </nav>
  )

  return createPortal(dock, document.body)
}
