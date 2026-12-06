import { Camera, ChevronRight, Hand, Plus, Search } from 'lucide-react'
import { useMemo } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { headerFullName, headerName, profileCompanyIsWorkspace } from '../lib/headerName.ts'
import Icon from './fh/Icon.tsx'
import Monogram from './fh/Monogram.tsx'
import NotificationsBell from './NotificationsBell.tsx'
import { useDockItems } from './fh/Dock.tsx'
import OnTheClock from './OnTheClock.tsx'
import { WAITING, isActive, menuItemFor, primaryItems, underMenu } from '../lib/navItems.ts'
import { useNavAccess } from '../lib/useNavAccess.ts'
import { useEngineEnabled } from '../lib/inbox.ts'
import { useAgentsOn, useWaiting } from '../lib/waiting.ts'
import { beginRouteSwitch, isPlainClick, prefetchRoute, usePendingRoute } from '../lib/routePrefetch.ts'
import { openCapture } from '../lib/captureAttach.ts'
import { browserEnv, desktopShortcut, keysCombo, withKeys } from '../lib/shortcutKeys.ts'
import { useIsDesktop } from '../lib/useMediaQuery.ts'

// Single entry point for search. CommandPalette opens at 900px and up; below
// it the app shell takes the same event to the /search screen (D57).
function openSearch() {
  window.dispatchEvent(new CustomEvent('fh:open-palette'))
}

// The workspace menu is the screen /workspace (D57); the shell navigates.
function openWorkspaceMenu() {
  window.dispatchEvent(new CustomEvent('fh:open-menu'))
}

/** Shared glass navigation. The workspace menu retains every role-filtered
 * destination, workspace switching, theme controls, and sign out. */
export default function AppHeader() {
  const { profile } = useProfile()
  const { orgName, memberships, isOwner } = useMembership()
  const { pathname } = useLocation()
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
  const inMenu = underMenu(pathname, shown)
  const here = menuItemFor(pathname, shown)
  const home = primary[0]?.to ?? (canMenu ? '/workspace' : '/sub-portal')
  // A tab clicked before its screen's code is in lights at once (states-6).
  const pendingRoute = usePendingRoute()
  const lit = (item: (typeof primary)[number]) => (pendingRoute ? pendingRoute === item.to : isActive(item, pathname))

  return (
    <header className="fh-app-header fhs-header fh-glass-header">
      <Link className="fh-glass-wordmark" to={home} aria-label="Fieldhorse home"><svg className="fh-wordmark-symbol" viewBox="0 0 28 28" fill="none" aria-hidden="true"><path d="M5 25V4h20M10 25V10h15" stroke="currentColor" strokeWidth="2.5" /></svg><span className="fh-wordmark-text">fieldhorse<span aria-hidden="true">.</span></span></Link>
      <nav className="fh-glass-nav" aria-label="Primary">
        {primary.map(item => <Link key={item.to} to={item.to} aria-current={lit(item) ? 'page' : undefined}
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
            {here && <span className="fh-glass-nav__here"><Icon icon={ChevronRight} size={18} />{here.label}</span>}
          </Link>
        )}
      </nav>
      <div className="fhs-header__actions">
        <OnTheClock />
        {canSee('/capture') && (
          <button type="button" className="fh-glass-capture" aria-label={withKeys('Capture', captureKeys, 'spoken')} aria-keyshortcuts={keysCombo(captureKeys)} onClick={() => openCapture()} title={withKeys('Capture a note, photo, or update', captureKeys)}>
            <Icon icon={Camera} size={18} /><span>Capture</span>
          </button>
        )}
        {/* One New button (D58): the full screen with Lead, Quote, Job,
            Invoice and Client. The long press menu on the dock coin is gone.
            No key: the browser keeps Cmd or Ctrl+N for a new window (D09).
            Only for a role that may create, so crew never bounce off it. */}
        {canSee('/new') && (
          <Link to="/new" className="fhs-icon-btn" aria-label="New" title="New" aria-current={pathname === '/new' ? 'page' : undefined}>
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
          aria-label="Open workspace menu"
          aria-current={inMenu && !isDesktop ? 'page' : undefined}
          title={companyFull}
          onClick={openWorkspaceMenu}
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
