import { Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Navigate, Outlet, UNSAFE_NavigationContext, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import AppHeader from './AppHeader.tsx'
import ConnectionLine from './ConnectionLine.tsx'
import PartBoundary from './PartBoundary.tsx'
import Dock from './fh/Dock.tsx'
import InstallPrompt from './InstallPrompt.tsx'
import AppUpdateNotice from './AppUpdateNotice.tsx'
import RouteErrorBoundary from './RouteErrorBoundary.tsx'
import { useIsDesktop } from '../lib/useMediaQuery.ts'
import { startOutboxSync } from '../lib/outbox.ts'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { layoutForPath } from '../lib/appLayout.ts'
import { captureRoute, type OpenCaptureDetail } from '../lib/captureAttach.ts'
import { useCaptureOutboxSync } from '../lib/captureOutbox.ts'
import { useScreenArrival } from '../lib/screenArrival.ts'
import { permissionRouteForPath } from '../lib/permissions.ts'
import { lazyWithRetry } from '../lib/lazyWithRetry.ts'
import { screenName } from '../lib/pageTitle.ts'
import { endRouteSwitch, prefetchRoute, usePendingRoute, warmOffDockScreens } from '../lib/routePrefetch.ts'
import { useDockItems } from './fh/Dock.tsx'
import { goTab, primaryItems, type NavItem } from '../lib/navItems.ts'
import { useNavAccess } from '../lib/useNavAccess.ts'
import { useEngineEnabled } from '../lib/inbox.ts'
import { GO_WAIT_MS, isTypingTarget, listRows, shellKeyAction, singleKeyShortcutsOn, type GoPlace } from '../lib/shortcutKeys.ts'
import { useRememberRecentRecord } from '../lib/recentRecords.ts'
import { AppBarContext, createAppBarStore } from '../lib/appBar.ts'
import { screenDrawn, withScreenMotion } from '../lib/screenMotion.ts'

// The command palette is the desktop keyboard overlay, so it (and cmdk
// and Radix with it) loads only at desktop widths: a phone never
// downloads it.
const CommandPalette = lazyWithRetry(() => import('./CommandPalette.tsx'))

/**
 * Mounts the palette on a desktop. An open asked for before its chunk
 * lands (Control or Cmd+K, the header's search button) is kept and
 * replayed once the palette is listening, so the first press is never
 * lost. The palette's own effects run before PaletteMounted's, as its
 * earlier sibling.
 */
function DesktopCommandPalette() {
  const mounted = useRef(false)
  const queued = useRef(false)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (mounted.current || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return
      e.preventDefault()
      queued.current = !queued.current
    }
    function onOpen() { if (!mounted.current) queued.current = true }
    window.addEventListener('keydown', onKey)
    window.addEventListener('fh:open-palette', onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('fh:open-palette', onOpen)
    }
  }, [])
  const onMounted = useCallback(() => {
    mounted.current = true
    if (queued.current) window.dispatchEvent(new CustomEvent('fh:open-palette'))
    queued.current = false
  }, [])
  return (
    <PartBoundary quiet>
      <Suspense fallback={null}>
        <CommandPalette />
        <PaletteMounted onMounted={onMounted} />
      </Suspense>
    </PartBoundary>
  )
}

function PaletteMounted({ onMounted }: { onMounted: () => void }) {
  useEffect(() => { onMounted() }, [onMounted])
  return null
}

// Route-loading skeleton, matches Onyx bg so split-chunk fetches don't
// flash a white screen. AppHeader and the dock stay mounted around it.
//
// Audit found Client detail + Notes feeling broken because the chunk
// load + initial data fetch combined for ~2-3 s of mostly-empty
// screen. The fallback now renders a mini skeleton header + 3 row
// placeholders so the user sees structure instead of a spinner that
// reads as "broken".
//
// It carries the screen's name when known, so a tab's first tap reads as
// answered at once (states-6).
function RouteFallback({ title }: { title?: string | null }) {
  return (
    <div className="fh-route-fallback" aria-busy="true" style={{ padding: '24px var(--fh-page-gutter) 48px' }}>
      <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span style={{ width: 100, height: 11, borderRadius: 10, background: 'var(--v3-glass-tint-2)' }} />
        {title
          ? <p className="fh-route-fallback__title">{title}</p>
          : <span style={{ width: '60%', maxWidth: 280, height: 28, borderRadius: 10, background: 'var(--v3-glass-tint-2)', marginBottom: 6 }} />}
        <span style={{ width: '100%', height: 64, borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', opacity: 0.55 }} />
        <span style={{ width: '100%', height: 64, borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', opacity: 0.4 }} />
        <span style={{ width: '100%', height: 64, borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', opacity: 0.28 }} />
      </div>
      <span className="fhc-vh">Loading</span>
    </div>
  )
}

/**
 * Route → layout mode resolver. V3-SYSTEM-1A2 / Phase 1 desktop shell.
 *
 * Three modes are defined in global.css and applied via the
 * .fh-app--layout-{mode} class on the shell root. Both the content
 * column cap and the bottom-nav cap key off this single class so the
 * dock and the page always agree.
 *
 *   'mobile-frame'  centered ~440px premium mobile frame
 *   'prose'         centered 640px prose width (read-heavy detail screens)
 *   'responsive'    multi-column canvas: the full width under the dock
 *                   from 744 px (the tablet tier, craft-wide-4), capped
 *                   at the canvas width from 900 px
 *
 * Phase 1 of the Responsive Desktop Command Center promotes Home (`/`)
 * to 'responsive'. Jobs, Clients, Schedule, Job Detail follow in Phase
 * 2/3. Screens stay layout-agnostic, they don't read the mode, they
 * just render their mobile-first markup and the shell decides how much
 * canvas they get.
 */
function fallbackRouteForRole(role: string | null) {
  if (!role) return '/sub-portal'
  if (role === 'crew' || role === 'foreman') return '/crew'
  return '/'
}

const MAX_RESTORE_FRAMES = 20

// Scroll position per history entry, so Back and Forward return to where
// the user left a long list instead of its top. Kept for the whole visit,
// not in the shell, so it outlasts a trip to a page outside the shell:
// Back from Privacy returns to Help at the end of Workspace.
const scrollByEntry = new Map<string, number>()

/**
 * Every in-app move inside the shell, the shell's own included, goes
 * through the router's navigator wrapped by lib/screenMotion.ts, so a push
 * slides in on a phone and Back slides out (native-feel-25).
 */
function ScreenMotion({ children }: { children: ReactNode }) {
  const router = useContext(UNSAFE_NavigationContext)
  const value = useMemo(() => ({ ...router, navigator: withScreenMotion(router.navigator) }), [router])
  return <UNSAFE_NavigationContext.Provider value={value}>{children}</UNSAFE_NavigationContext.Provider>
}

export default function AppShell() {
  return (
    <ScreenMotion>
      <Shell />
    </ScreenMotion>
  )
}

function Shell() {
  const location = useLocation()
  const navigationType = useNavigationType()
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const { canViewRoute, role, loading: membershipLoading, error: membershipError } = useMembership()
  // The open screen's Back and title, for the phone app bar (lib/appBar.ts).
  const [appBar] = useState(createAppBarStore)

  // The browser's own scroll restore runs before React renders the page
  // it belongs to, so the shell takes it over while it is mounted
  // (scrollByEntry).
  const lastPathname = useRef<string | null>(null)

  useLayoutEffect(() => {
    const { history } = window
    const previous = history.scrollRestoration
    try { history.scrollRestoration = 'manual' } catch { /* unsupported */ }
    return () => {
      try { history.scrollRestoration = previous } catch { /* unsupported */ }
    }
  }, [])

  // A layout effect, so the listener moves to the new entry before the
  // browser reports any scroll the page swap causes. While something pins
  // the body (position fixed), scrollY reads 0, so those readings are
  // skipped.
  useLayoutEffect(() => {
    const key = location.key
    const remember = () => {
      if (document.body.style.position === 'fixed') return
      scrollByEntry.set(key, window.scrollY)
    }
    // A tab or filter change replaces the entry in place: it is where the
    // page is now, even if nothing scrolls before the next screen opens,
    // so Back to it returns there (nav-copy-1).
    if (navigationType === 'REPLACE' && lastPathname.current === location.pathname) remember()
    window.addEventListener('scroll', remember, { passive: true })
    return () => window.removeEventListener('scroll', remember)
  }, [location.key, location.pathname, navigationType])

  // A passive effect on purpose: effect cleanups that scroll (a screen
  // leaving) run before this.
  useEffect(() => {
    const pathChanged = lastPathname.current !== location.pathname
    lastPathname.current = location.pathname
    const target = navigationType === 'POP' ? scrollByEntry.get(location.key) : undefined
    if (target == null) {
      // A new page starts at the top (tab or filter changes in the
      // query string keep their place).
      if (pathChanged) window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    // Back or Forward: the list may still be filling in from the cache,
    // so retry for a few frames until the page is tall enough.
    let frames = 0
    let raf = 0
    const restore = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight
      window.scrollTo({ top: Math.min(target, Math.max(0, max)), behavior: 'instant' })
      if (max >= target || ++frames >= MAX_RESTORE_FRAMES) return
      raf = requestAnimationFrame(restore)
    }
    restore()
    return () => cancelAnimationFrame(raf)
  }, [location.key, location.pathname, navigationType])

  // The new screen is drawn and at its scroll place: a slide to it can
  // take its picture now (lib/screenMotion.ts).
  useEffect(() => { screenDrawn() }, [location.key])
  // A move out of the shell (sign out, a Help page) is drawn when it goes.
  useEffect(() => () => screenDrawn(), [])

  // Each screen names itself in the tab title, a move to another screen
  // inside the app is read out politely (the first screen is announced by
  // the page load itself), and focus goes to the new screen's heading, or
  // on Back to the row the person came from (a11y-5). One rule for every
  // screen: lib/screenArrival.ts. Leaving the shell (sign out) gives the
  // title back to the app.
  const announcement = useScreenArrival(location.pathname, navigationType === 'POP', location.key)

  // A tab's first tap (states-6): while the tapped screen's code is on its
  // way the shell shows its loading shape instead of the old screen. The
  // route changing ends that, and the screen now open counts as loaded.
  const pendingRoute = usePendingRoute()
  useLayoutEffect(() => {
    endRouteSwitch()
    prefetchRoute(location.pathname)
  }, [location.pathname])
  // The record on screen joins Search's recent records (nav-copy-13).
  useRememberRecentRecord(location.pathname)
  // The dock's screens load in the background once the app is idle, so
  // that wait is rare in the first place, and then the screens off the
  // dock a person opens most (the bell, Settings, Team).
  const dock = useDockItems()
  const dockPaths = [...dock.left, ...dock.right].map((it) => it.to).join(' ')
  const canOpenRef = useRef(canViewRoute)
  canOpenRef.current = canViewRoute
  // The bar's tabs, which G then a letter goes to (craft-wide-9).
  const { canSee, fieldRole } = useNavAccess()
  const engineEnabled = useEngineEnabled()
  const barRef = useRef<NavItem[]>([])
  barRef.current = primaryItems({ canSee, engineEnabled, fieldRole })
  const signedIn = !membershipLoading && role !== null
  useEffect(() => {
    const warm = () => {
      dockPaths.split(' ').forEach((to) => prefetchRoute(to))
      if (signedIn) warmOffDockScreens((path) => canOpenRef.current(permissionRouteForPath(path)))
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 4000 })
      return () => window.cancelIdleCallback(id)
    }
    const timer = window.setTimeout(warm, 1500)
    return () => window.clearTimeout(timer)
  }, [dockPaths, signedIn])

  // Offline outbox: drain queued writes on app start, on regaining
  // network, and whenever the tab becomes visible. See lib/outbox.ts.
  useEffect(() => startOutboxSync(), [])
  // Captures taken with no signal sync as notes once it is back, from
  // whichever screen is open (the Capture screen has usually been left).
  useCaptureOutboxSync()

  // Role gate, decided while rendering so a screen this role may not
  // open never mounts (it would fire its queries, and the persisted
  // cache would keep the rows) before the redirect. A membership FETCH
  // ERROR (offline / transient) leaves role null, which is
  // indistinguishable from "confirmed not a member", don't hard-eject
  // an authenticated user to /sub-portal on a network blip. The
  // persisted cache covers reads until membership resolves.
  const route = permissionRouteForPath(location.pathname)
  const redirectTo =
    !membershipLoading &&
    !(membershipError && role === null) &&
    route !== '/sub-portal' &&
    !(role && canViewRoute(route))
      ? fallbackRouteForRole(role)
      : null

  // Global navigation event so chrome buttons inside Build components
  // (bell, footer links, etc.) can navigate without each component
  // pulling in react-router. Dispatch from anywhere via:
  //   window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/activity' } }))
  useEffect(() => {
    function onNav(e: any) {
      const to = e?.detail?.to
      if (typeof to === 'string' && to.length > 0) navigate(to)
    }
    window.addEventListener('fh:navigate', onNav as EventListener)
    return () => window.removeEventListener('fh:navigate', onNav as EventListener)
  }, [navigate])

  // The pop ups are screens (SPEC D57). Capture answers openCapture() (the
  // `fh:open-capture` event, with the job on screen attached) and Cmd or
  // Ctrl+J; the workspace menu is /workspace; search below 900 px is
  // /search, while the command palette stays the one keyboard overlay on a
  // desktop. The keys leave a field the person is typing in alone, so they
  // never take them off a half typed form (D09). New has no key: the
  // browser keeps Cmd or Ctrl+N for a new window, so the page never gets
  // it, and the palette lists New lead, New quote and New job.
  useEffect(() => {
    // The screen already open is not stacked on itself.
    function go(to: string) {
      const here = `${window.location.pathname}${window.location.search}`
      if (here === to) return
      if (window.location.pathname === to.split('?')[0]) navigate(to, { replace: true })
      else navigate(to)
    }
    function onCapture(e: Event) {
      go(captureRoute((e as CustomEvent<OpenCaptureDetail | null | undefined>).detail ?? {}))
    }
    // Escape on a flow presses the screen's own Back control, so it leaves
    // exactly as Back does (each screen knows where Back goes): the app
    // bar's on a phone, or the one in the page.
    function pressBack() {
      const back = Array.from(document.querySelectorAll<HTMLElement>('.fh-app-header [data-app-bar-back], #fh-main button[aria-label="Back"]'))
        .find((el) => el.getClientRects().length > 0)
      if (back) back.click()
      else if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) navigate(-1)
    }
    // G waits this long for the letter of a tab (craft-wide-9).
    let goUntil = 0
    // Where G then a letter goes: that tab of the bar (Today is Crew home
    // for a field role), or nowhere when the bar does not carry it.
    function placePath(place: GoPlace): string | null {
      return goTab(place, barRef.current)?.to ?? null
    }
    // J, K and the arrows move the focus through the list rows on screen,
    // from the first one in view when none has it yet; Enter then opens
    // the row, as it opens any link.
    function moveRow(step: 1 | -1, rows: HTMLElement[]) {
      if (rows.length === 0) return
      const at = rows.indexOf(document.activeElement as HTMLElement)
      let next: HTMLElement
      if (at < 0) {
        const top = document.querySelector('header.fh-app-header')?.getBoundingClientRect().bottom ?? 0
        next = rows.find((row) => row.getBoundingClientRect().top >= top) ?? rows[0]
      } else {
        next = rows[Math.min(rows.length - 1, Math.max(0, at + step))]
      }
      next.focus({ preventScroll: true })
      next.scrollIntoView({ block: 'nearest' })
    }
    function onKey(e: KeyboardEvent) {
      // Slash opens search, question mark the shortcuts screen, Escape
      // leaves a flow like Back, N starts New, G then a letter goes to a
      // tab, and J, K and the arrows move through a list (craft-wide-9).
      // The rule, including never while typing, is shellKeyAction in
      // lib/shortcutKeys.ts.
      const target = e.target instanceof HTMLElement ? e.target : null
      const main = document.getElementById('fh-main')
      const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp'
      const rows = arrow && main ? listRows(main) : null
      const goPending = Date.now() < goUntil
      const action = shellKeyAction(e, {
        pathname: window.location.pathname,
        typing: isTypingTarget(e.target),
        expanded: target?.getAttribute('aria-expanded') === 'true',
        dialogOpen: document.querySelector('[role="dialog"], [role="alertdialog"]') !== null,
        singleKeys: singleKeyShortcutsOn(),
        goPending,
        onRow: !!rows && rows.includes(document.activeElement as HTMLElement),
      })
      // Whatever follows G ends the wait, a letter that names no tab too.
      if (goPending && e.key.length === 1) goUntil = 0
      if (action) {
        e.preventDefault()
        const open = (path: string) => { if (canOpenRef.current(permissionRouteForPath(path))) go(path) }
        if (action === 'search') window.dispatchEvent(new CustomEvent('fh:open-palette'))
        else if (action === 'shortcuts') go('/shortcuts')
        else if (action === 'leave-field') target?.blur()
        else if (action === 'new') open('/new')
        else if (action === 'go-prefix') goUntil = Date.now() + GO_WAIT_MS
        else if (action.startsWith('go:')) {
          const to = placePath(action.slice(3) as GoPlace)
          if (to) open(to)
        }
        else if (action === 'next-row' || action === 'prev-row') moveRow(action === 'next-row' ? 1 : -1, rows ?? (main ? listRows(main) : []))
        else pressBack()
        return
      }
      if (isTypingTarget(e.target)) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        go(captureRoute())
      }
      // Below 900 px there is no palette mounted (it loads at desktop
      // widths only), so the shell takes Control or Cmd+K to the search
      // screen, as the header's Search does.
      if (window.innerWidth < 900 && !e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        go('/search')
      }
    }
    // The header initials on a desktop open the account view (nav-copy-14).
    function onMenu(e: Event) {
      const view = (e as CustomEvent<{ view?: string } | null | undefined>).detail?.view
      go(view === 'account' ? '/workspace?view=account' : '/workspace')
    }
    function onPalette() {
      if (typeof window !== 'undefined' && window.innerWidth < 900) go('/search')
    }
    window.addEventListener('fh:open-capture', onCapture)
    window.addEventListener('keydown', onKey)
    window.addEventListener('fh:open-menu', onMenu)
    window.addEventListener('fh:open-palette', onPalette)
    return () => {
      window.removeEventListener('fh:open-capture', onCapture)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('fh:open-menu', onMenu)
      window.removeEventListener('fh:open-palette', onPalette)
    }
  }, [navigate])

  const layoutMode = layoutForPath(location.pathname)

  return (
    <AppBarContext.Provider value={appBar}>
    <div
      className={`fh-app fh-app--glass fh-app--layout-${layoutMode}`}
      data-layout={layoutMode}
      style={{ position: 'relative' }}
    >
      {/* Skip-to-content link, only visible when keyboard-focused.
          Bumps a11y so keyboard users don't have to tab through every
          header + nav control to reach the screen body. */}
      <a href="#fh-main" className="fh-skip-link">Skip to content</a>
      <div id="fh-route-announcer" className="fhc-vh" aria-live="polite" aria-atomic="true">{announcement}</div>
      {/* Removed for v3:
          - <Aurora />          three large gold radial blobs (atmosphere)
          - <GridPattern />     drifting 40px white grid (the "grid texture")
          - <div .fh-page-corners> four gold corner brackets, the
            bottom-left bracket was reading as a stray gold "+" once
            legacy gold tokens were aliased to the v3 (brighter) gold.
          v3 page atmosphere is provided by .v3-screen background only. */}

      {/* Desktop-only persistent left rail. CSS hides this under 900px
          so phones / narrow tablets keep the BottomNav-driven mobile
          experience verbatim. */}
      <AppHeader />
      {/* One line that says when there is no signal (components/ConnectionLine.tsx). */}
      <ConnectionLine />

      {/* Routed screen content.
          Previously wrapped in <AnimatePresence mode="wait"> + <motion.main>
          which caused a black-screen race on browser-Back: with mode="wait"
          the new motion.main couldn't mount until the old finished its
          exit animation, but the new one's lazy <Outlet /> chunk could
          suspend mid-cycle and leave the screen stuck at opacity:0
          (header + nav still mounted, page content invisible).
          Switched to a plain <main> + Suspense + RouteErrorBoundary so
          navigation always completes and any per-screen crash falls back
          to a v3 error card instead of a blank page.

          The inner wrapper sets the responsive content width. Global
          navigation stays in the shared header at desktop sizes. */}
      <main
        id="fh-main"
        className="fh-app__main"
        style={{ position: 'relative', zIndex: 1 }}
      >
        <div className="fh-app__main-inner">
          <AppUpdateNotice />
          <Suspense fallback={<RouteFallback title={screenName(location.pathname)} />}>
            <RouteErrorBoundary resetKey={location.key}>
              {redirectTo
                ? <Navigate to={redirectTo} replace />
                : pendingRoute
                  ? <RouteFallback title={screenName(pendingRoute)} />
                  : <Outlet />}
            </RouteErrorBoundary>
          </Suspense>
          <InstallPrompt />
        </div>
      </main>

      {/* Phone navigation and Capture remain in the dock; desktop Capture
          lives in the header. The command palette is shared. */}
      {!isDesktop && <Dock />}
      {isDesktop && <DesktopCommandPalette />}
      {/* Toasts: one Sonner Toaster at the app root (components/AppToaster.tsx). */}
    </div>
    </AppBarContext.Provider>
  )
}
