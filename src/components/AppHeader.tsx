import { Camera, ChevronLeft, ChevronRight, Hand, Plus, Search } from 'lucide-react'
import { useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { headerFullName, headerName, profileCompanyIsWorkspace } from '../lib/headerName.ts'
import Icon from './fh/Icon.tsx'
import Monogram from './fh/Monogram.tsx'
import NotificationsBell from './NotificationsBell.tsx'
import { useDockItems } from './fh/Dock.tsx'
import OnTheClock from './OnTheClock.tsx'
import { WAITING, goLetters, isActive, menuItemFor, primaryItems, underMenu } from '../lib/navItems.ts'
import { useNavAccess } from '../lib/useNavAccess.ts'
import { useEngineEnabled } from '../lib/inbox.ts'
import { useAgentsOn, useWaiting } from '../lib/waiting.ts'
import { beginRouteSwitch, isPlainClick, prefetchRoute, usePendingRoute } from '../lib/routePrefetch.ts'
import { openCapture } from '../lib/captureAttach.ts'
import { browserEnv, desktopShortcut, keysCombo, withKeys, withLetters } from '../lib/shortcutKeys.ts'
import { useIsDesktop } from '../lib/useMediaQuery.ts'
import { AppBarContext, useAppBarScreen } from '../lib/appBar.ts'

// Single entry point for search. CommandPalette opens at 900px and up; below
// it the app shell takes the same event to the /search screen (D57).
function openSearch() {
  window.dispatchEvent(new CustomEvent('fh:open-palette'))
}

// The workspace menu is the screen /workspace (D57); the shell navigates.
// On a desktop the header initials open the account view of it instead,
// apart from More's list (nav-copy-14).
function openWorkspaceMenu(view?: 'account') {
  window.dispatchEvent(new CustomEvent('fh:open-menu', { detail: view ? { view } : undefined }))
}

// What the desktop bar steps back, in this order, each only when the ones
// before it left too little room (the review of nav-copy-14): Capture's
// word, the wordmark's name, the clock chip's words, the tabs' padding,
// then the gaps. light-glass.css draws each step from data-tight.
const BAR_STEPS = ['capture', 'mark', 'clock', 'tabs', 'gaps'] as const
// More's name beside More may take the bar up to this step; past it the
// name steps back instead (craft-wide-r1).
const NAME_STEPS = 3

// The desktop bar holds its mark, every tab, More's name from 1280 px,
// the actions and the initials, each on its own ground: nothing is pushed
// past the gutter and nothing runs under the actions. Measured, because
// what it carries changes with the company (the Inbox, Waits for you), a
// running shift and the screen's name. More's name sits out of the flow
// beside More, so the tabs never shift when it shows, and keeps its box
// while hidden, so it is measured the same way whether it shows or not.
// Should even the last step not be enough, the tabs scroll sideways in
// their own band.
function useBarFit(active: boolean, key: string | undefined, content: string) {
  const header = useRef<HTMLElement | null>(null)
  const nav = useRef<HTMLElement | null>(null)
  const crumb = useRef<HTMLSpanElement | null>(null)
  const actions = useRef<HTMLDivElement | null>(null)
  const [crowded, setCrowded] = useState(false)
  useLayoutEffect(() => {
    const bar = header.current
    const tabs = nav.current
    const group = actions.current
    if (!bar) return
    if (!active || !tabs || !group) {
      delete bar.dataset.tight
      setCrowded(false)
      return
    }
    const step = (count: number, scroll = false) => {
      const tight = [...BAR_STEPS.slice(0, count), ...(scroll ? ['scroll'] : [])].join(' ')
      if (tight) bar.dataset.tight = tight
      else delete bar.dataset.tight
    }
    const named = () => !!crumb.current && getComputedStyle(crumb.current).display !== 'none'
    const holds = (withName: boolean) => {
      const style = getComputedStyle(bar)
      const box = bar.getBoundingClientRect()
      const start = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
      const end = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)
      const first = bar.firstElementChild?.getBoundingClientRect()
      const last = bar.lastElementChild?.getBoundingClientRect()
      const links = Array.from(tabs.children, (el) => el.getBoundingClientRect())
      const shown = Array.from(group.children, (el) => el.getBoundingClientRect()).filter((b) => b.width > 0)
      const from = shown.length ? Math.min(...shown.map((b) => b.left)) : group.getBoundingClientRect().left
      if (!first || !last || !links.length) return true
      if (first.left < start - 0.5 || last.right > end + 0.5) return false
      if (Math.min(...links.map((b) => b.left)) < first.right + 8 - 0.5) return false
      if (Math.max(...links.map((b) => b.right)) + 8 > from + 0.5) return false
      if (!withName || !named()) return true
      return crumb.current!.getBoundingClientRect().right + 8 <= from + 0.5
    }
    const fit = () => {
      // With More's name first, within the steps it may take.
      for (let count = 0; count <= NAME_STEPS; count++) {
        step(count)
        if (holds(true)) {
          setCrowded(false)
          return
        }
      }
      for (let count = 0; count <= BAR_STEPS.length; count++) {
        step(count)
        if (holds(false)) {
          setCrowded(named())
          return
        }
      }
      step(BAR_STEPS.length, true)
      setCrowded(named())
      // The open tab in view in its band.
      const open = tabs.querySelector<HTMLElement>('[aria-current]')
      if (open) {
        const band = tabs.getBoundingClientRect()
        const tab = open.getBoundingClientRect()
        if (tab.right > band.right) tabs.scrollLeft += tab.right - band.right
        else if (tab.left < band.left) tabs.scrollLeft -= band.left - tab.left
      }
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    // A new size refits on the next frame, outside the observer's own turn.
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    })
    for (const el of [bar, tabs, group, crumb.current]) if (el) observer.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [active, key, content])
  return { header, nav, crumb, actions, crowded }
}

/**
 * Whether the screen's large title has scrolled up under the bar, so the
 * bar shows the title in its place, as a phone app's large title does
 * (native-feel-10). Watched, not read on every scroll.
 */
function useTitleUnderBar(bar: RefObject<HTMLElement | null>, heading: HTMLElement | null) {
  const [under, setUnder] = useState(false)
  useLayoutEffect(() => {
    const header = bar.current
    setUnder(false)
    if (!header || !heading || typeof IntersectionObserver === 'undefined') return
    let observer: IntersectionObserver | null = null
    let height = -1
    const watch = () => {
      const now = Math.round(header.getBoundingClientRect().bottom)
      if (now === height) return
      height = now
      observer?.disconnect()
      // The window less the bar: the title is under the bar once none of it
      // shows below the bar's edge and it sits above it.
      observer = new IntersectionObserver(([entry]) => {
        if (!entry) return
        setUnder(!entry.isIntersecting && entry.boundingClientRect.bottom <= height + 1)
      }, { rootMargin: `${-height}px 0px 0px 0px` })
      observer.observe(heading)
    }
    watch()
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(watch)
    sized?.observe(header)
    return () => {
      observer?.disconnect()
      sized?.disconnect()
    }
  }, [bar, heading])
  return under
}

/** A tab's name with the keys that go to it, "Jobs (G then J)" (craft-wide-9). */
function goTitle(label: string, letters: { letter: string; label: string }[]): string | undefined {
  const letter = letters.find((it) => it.label === label)?.letter
  return letter ? withLetters(label, `G then ${letter.toUpperCase()}`) : undefined
}

/** Shared glass navigation. The workspace menu retains every role-filtered
 * destination, workspace switching, theme controls, and sign out. */
export default function AppHeader() {
  const { profile } = useProfile()
  const { orgName, memberships, isOwner } = useMembership()
  const { pathname, search } = useLocation()
  const { canSee, fieldRole } = useNavAccess()
  const engineEnabled = useEngineEnabled()
  const env = useMemo(() => browserEnv(), [])
  const captureKeys = desktopShortcut('J', env)
  const searchKeys = desktopShortcut('K', env)
  // Waits for you shows only for a company with agents on (the engine on and
  // an owner alert phone set, Parker leads phase 1, Tasks 9 and 10), for the
  // roles that can approve. The count is the list the screen reads, so the
  // badge and the screen agree. Every other company keeps its nav as it was.
  const agentsOn = useAgentsOn()
  const canWaiting = agentsOn === true && canSee(WAITING.to)
  const waiting = useWaiting({ enabled: canWaiting })
  const waitingCount = canWaiting ? waiting.data?.length ?? 0 : 0
  // Crew and foremen get Crew home in Today's place, as in the dock (nav-copy-8).
  const primary = primaryItems({ canSee, engineEnabled, fieldRole, waiting: canWaiting })
  // G then a letter goes to a tab the bar carries, and its title says so.
  const letters = goLetters(primary)
  const company = headerName(orgName, profile?.company_name, profile?.full_name)
  const companyFull = headerFullName(orgName, profile?.company_name, profile?.full_name)
  const ownCompany = profileCompanyIsWorkspace({ orgName, companyName: profile?.company_name, ownsWorkspace: isOwner, workspacesOwned: memberships.filter(m => m.role === 'owner').length })
  // Each control shows only when its screen will open for this person. With
  // no company role that is just the sub portal (dead-ends-2).
  const canMenu = canSee('/workspace')
  // More lights on every screen it leads to, not just on itself, and on a
  // wide screen names the one that is open (nav-copy-14). Below 900 px the
  // menu button does, unless the dock carries the screen (nav-copy-3).
  const isDesktop = useIsDesktop()
  const dock = useDockItems()
  const shown = isDesktop ? primary : [...dock.left, ...dock.right]
  // On a desktop the initials own the account view; More owns the rest.
  const onAccount = isDesktop && pathname === '/workspace' && new URLSearchParams(search).get('view') === 'account'
  const inMenu = underMenu(pathname, shown) && !onAccount
  const here = menuItemFor(pathname, shown)
  const home = primary[0]?.to ?? (canMenu ? '/workspace' : '/sub-portal')
  // A tab clicked before its screen's code is in lights at once (states-6).
  const pendingRoute = usePendingRoute()
  const lit = (item: (typeof primary)[number]) => (pendingRoute ? pendingRoute === item.to : isActive(item, pathname))
  const room = useBarFit(isDesktop, here?.to, `${pathname} ${primary.map((item) => item.to).join(' ')} ${waitingCount}`)
  // Below 900 px a screen drawn with PageHeader puts its Back, and its title
  // once the large title has scrolled away, in this bar in place of the
  // wordmark (native-feel-10, lib/appBar.ts). The dock's roots have no Back
  // and keep the wordmark.
  const barScreen = useAppBarScreen(useContext(AppBarContext))
  const screen = isDesktop ? null : barScreen
  const titleUnder = useTitleUnderBar(room.header, screen?.heading ?? null)

  return (
    <header ref={room.header} className={`fh-app-header fhs-header fh-glass-header${screen ? ' has-back' : ''}`}>
      {screen ? (
        <>
          {/* One 44 px Back, its chevron on the gutter, named for where it goes. */}
          <button type="button" className="fhs-header__back" data-app-bar-back="" aria-label={screen.backLabel} onClick={screen.back}>
            <Icon icon={ChevronLeft} size={24} />
          </button>
          {/* The page's h1 stays the screen's heading; this only shows its words. */}
          <span className={`fhs-header__title${titleUnder ? ' is-shown' : ''}`} aria-hidden="true">{screen.title}</span>
        </>
      ) : <Link className="fh-glass-wordmark" to={home} aria-label="Fieldhorse home"><svg className="fh-wordmark-symbol" viewBox="0 0 28 28" fill="none" aria-hidden="true"><path d="M5 25V4h20M10 25V10h15" stroke="currentColor" strokeWidth="2.5" /></svg><span className="fh-wordmark-text">fieldhorse<span aria-hidden="true">.</span></span></Link>}
      <nav ref={room.nav} className="fh-glass-nav" aria-label="Primary">
        {primary.map(item => <Link key={item.to} to={item.to} aria-current={lit(item) ? 'page' : undefined} title={goTitle(item.label, letters)}
          onPointerEnter={() => prefetchRoute(item.to)} onFocus={() => prefetchRoute(item.to)}
          onClick={(e) => { if (isPlainClick(e) && !isActive(item, pathname)) beginRouteSwitch(item.to) }}>
          {item.to === WAITING.to && waitingCount > 0 ? (
            <span className="fhs-nav-label">
              {item.label}
              <span className="fhs-nav-count" aria-hidden="true">{waitingCount > 99 ? '99+' : waitingCount}</span>
              <span className="fhc-vh">, {waitingCount} waiting</span>
            </span>
          ) : item.label}
        </Link>)}
        {canMenu && (
          <Link to="/workspace" aria-current={inMenu && !pendingRoute ? 'page' : undefined}>
            More
            {here && <span ref={room.crumb} className={`fh-glass-nav__here${room.crowded ? ' is-crowded' : ''}`}><Icon icon={ChevronRight} size={18} />{here.label}</span>}
          </Link>
        )}
      </nav>
      <div ref={room.actions} className="fhs-header__actions">
        <OnTheClock />
        {canSee('/capture') && (
          <button type="button" className="fh-glass-capture" aria-label={withKeys('Capture', captureKeys, 'spoken')} aria-keyshortcuts={keysCombo(captureKeys)} onClick={() => openCapture()} title={withKeys('Capture a note, photo, or update', captureKeys)}>
            <Icon icon={Camera} size={18} /><span>Capture</span>
          </button>
        )}
        {/* One New button (D58): the full screen with Lead, Quote, Job,
            Invoice and Client. The long press menu on the dock coin is gone.
            No key: the browser keeps Cmd or Ctrl+N for a new window (D09).
            Only for a role that may create, so crew never bounce off it. A
            phone screen with Back in the bar gives its room to the title. */}
        {canSee('/new') && !screen && (
          <Link to="/new" className="fhs-icon-btn" aria-label="New" title={withLetters('New', 'N')} aria-current={pathname === '/new' ? 'page' : undefined}>
            <Icon icon={Plus} size={22} />
          </Link>
        )}
        {canSee('/search') && (
          <button type="button" className="fhs-icon-btn" aria-label="Search everything" aria-keyshortcuts={keysCombo(searchKeys)} title={withKeys('Search', searchKeys)} onClick={openSearch}>
            <Icon icon={Search} size={22} />
          </button>
        )}
        {/* On a phone the nav is hidden, so what waits shows here, only when something does. */}
        {waitingCount > 0 && (
          <Link to={WAITING.to} className="fhs-icon-btn fhs-header__waiting" aria-label={`Waits for you, ${waitingCount} waiting`} title="Waits for you">
            <Icon icon={Hand} size={22} />
            <span aria-hidden="true" className="fhs-icon-btn__badge">{waitingCount > 9 ? '9+' : waitingCount}</span>
          </Link>
        )}
        {canSee('/notifications') && <NotificationsBell />}
      </div>
      {/* Last in the markup as on screen, so focus runs left to right
          (craft-wide-17). */}
      {canMenu && (
        <button
          type="button"
          className="fhs-header__menu"
          // Named for what it opens: the menu on a phone, the account on a
          // desktop (nav-copy-14).
          aria-label={isDesktop ? 'Account' : 'Open workspace menu'}
          aria-current={(inMenu && !isDesktop) || onAccount ? 'page' : undefined}
          title={companyFull}
          onClick={() => openWorkspaceMenu(isDesktop ? 'account' : undefined)}
        >
          <Monogram name={company} logoUrl={ownCompany ? profile?.logo_url : null} size={40} />
          {/* The word under the mark says what it opens (nav-copy-3); the
              desktop bar says More instead. */}
          <span className="fhs-header__menu-label" aria-hidden="true">Menu</span>
        </button>
      )}
    </header>
  )
}
