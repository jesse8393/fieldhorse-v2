// The workspace screen, /workspace (spec 8.2; Phase 9, Task 14, D57). The
// header monogram opens it on every phone screen. It took the place of
// the workspace menu sheet and keeps everything it did: the role filter,
// the crew only Team group, the workspace switcher, sign out, Delete my
// account and the Auto, Day and Night control (Settings is owner and
// admin only, and every role must be able to delete their account). Every
// route is still two taps away: the monogram, then the row.
//
// Open it from anywhere with: window.dispatchEvent(new CustomEvent('fh:open-menu'))

import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronRight, LogOut } from 'lucide-react'
import Icon from '../components/fh/Icon.tsx'
import PageHeader from '../components/fh/PageHeader.tsx'
import Monogram from '../components/fh/Monogram.tsx'
import ThemeModeControl from '../components/fh/ThemeModeControl.tsx'
import OrgSwitcher from '../components/OrgSwitcher.tsx'
import DeleteAccountRow from '../components/DeleteAccount.tsx'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { HELP_ITEMS, SETTINGS, WAITING, deskMenu, isActive, phoneMenu, primaryItems, type NavItem } from '../lib/navItems.ts'
import { useEngineEnabled } from '../lib/inbox.ts'
import { useDockItems } from '../components/fh/Dock.tsx'
import { useIsDesktop } from '../lib/useMediaQuery.ts'
import { useAgentsOn, useWaiting } from '../lib/waiting.ts'
import { usePendingTimesheets } from '../lib/homeDashboard.ts'
import { useNavAccess } from '../lib/useNavAccess.ts'
import { hapticTap } from '../lib/haptics.ts'
import { useGoBack } from '../lib/useGoBack.ts'
import { headerFullName, profileCompanyIsWorkspace } from '../lib/headerName.ts'
import { nativeShell } from '../lib/nativeShell.ts'
import './workspace.css'

declare const __FH_BUILD_SHA__: string

const TIMESHEETS_PATH = '/timesheets'

/** "Version 1.0.0, build 9b27f7c" in the app, "Build 9b27f7c" in a browser. */
function versionLine() {
  const build = typeof __FH_BUILD_SHA__ === 'string' ? __FH_BUILD_SHA__.slice(0, 7) : 'dev'
  const app = nativeShell()
  return app ? `Version ${app.version}, build ${build}` : `Build ${build}`
}

export default function Workspace() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { signOut, user } = useAuth()
  const { profile } = useProfile()
  const { memberships, orgName, isOwner, orgId, loading: membershipLoading, canApproveTimesheets } = useMembership()
  const { canSee, offers, hasCrew, fieldRole } = useNavAccess()
  // The header initials open the account on a desktop (?view=account):
  // the company, how the app looks, Help and Sign out, apart from More's
  // list (nav-copy-14).
  const [params] = useSearchParams()
  const account = params.get('view') === 'account'

  // Waits for you leads the menu for a company with agents on (Parker leads
  // phase 1, Tasks 9 and 10), with how many wait.
  const agentsOn = useAgentsOn()
  const canWaiting = agentsOn === true && canSee(WAITING.to)
  const waiting = useWaiting({ enabled: canWaiting })
  const waitingCount = canWaiting ? waiting.data?.length ?? 0 : 0

  // The shifts waiting for approval end the Timesheets row, for those who
  // approve them: the read Today's Needs an answer uses (nav-copy-17).
  const canApprove = !membershipLoading && canApproveTimesheets && canSee(TIMESHEETS_PATH)
  const shiftsWaiting = usePendingTimesheets(orgId, canApprove).data?.count ?? 0
  const counts: Record<string, { count: number; what: string }> = {
    [WAITING.to]: { count: waitingCount, what: 'waiting' },
    [TIMESHEETS_PATH]: { count: canApprove ? shiftsWaiting : 0, what: shiftsWaiting === 1 ? 'shift waiting' : 'shifts waiting' }
  }

  // On a phone the rows people open most come first, and the dock's own
  // screens are not repeated (nav-copy-3). On a desktop More holds what
  // the top bar does not carry (nav-copy-14).
  const isDesktop = useIsDesktop()
  const dock = useDockItems()
  const engineEnabled = useEngineEnabled()
  const bar = primaryItems({ canSee, engineEnabled, fieldRole, waiting: canWaiting })
  const menu = isDesktop ? { first: [] as NavItem[], groups: deskMenu(agentsOn, bar) } : phoneMenu(agentsOn, [...dock.left, ...dock.right])
  const first = menu.first.filter(offers)
  const groups = menu.groups
    .filter((g) => !g.crewOnly || hasCrew)
    .map((g) => ({ ...g, items: g.items.filter(offers) }))
    .filter((g) => g.items.length > 0)

  const company = headerFullName(orgName, profile?.company_name, profile?.full_name)
  const ownCompany = profileCompanyIsWorkspace({ orgName, companyName: profile?.company_name, ownsWorkspace: isOwner, workspacesOwned: memberships.filter(m => m.role === 'owner').length })

  // Back to the screen the monogram was tapped on.
  const goBack = useGoBack('/')

  async function handleSignOut() {
    await signOut()
    navigate('/login', { replace: true })
  }

  function go(to: string) {
    const [pathAndSearch, hash = ''] = to.split('#')
    const [path, search = ''] = pathAndSearch.split('?')
    // The screen the row opens takes this one's place in history, so Back
    // from there returns to the page the menu was opened on.
    navigate({ pathname: path, search: search ? `?${search}` : '', hash: hash ? `#${hash}` : '' }, { replace: true })
  }

  function row(it: NavItem) {
    const active = isActive(it, pathname)
    const count = counts[it.to]
    return (
      <li key={it.to}>
        <button
          type="button"
          className={`fhws-row${active ? ' is-active' : ''}`}
          aria-current={active ? 'page' : undefined}
          onClick={() => { hapticTap(); go(it.to) }}
        >
          <Icon icon={it.icon} size={22} className="fhws-row__icon" />
          <span className="fhws-row__label">{it.label}</span>
          {count && count.count > 0 && (
            <span className="fhws-row__count">
              {count.count}
              <span className="fhc-vh"> {count.what}</span>
            </span>
          )}
          <Icon icon={ChevronRight} size={18} className="fhws-row__chevron" />
        </button>
      </li>
    )
  }

  return (
    // A menu: the reading width under the dock, and the record width for
    // its columns on a desktop, under the one page header (craft-wide-12).
    <div className={`fhws ${isDesktop && !account ? 'fh-page-record' : 'fh-page-reading'}${account ? ' fhws--account' : ''}`}>
      <PageHeader onBack={goBack} title={account ? 'Account' : 'Workspace'} />

      <div className="fhws-who">
        <Monogram name={company} logoUrl={ownCompany ? profile?.logo_url : null} size={48} />
        <div className="fhws-who__text">
          <span className="fhws-who__company">{company}</span>
          {user?.email && <span className="fhws-who__email">{user.email}</span>}
        </div>
      </div>

      {/* One column on a phone; on a desktop the groups sit side by side
          with the account column beside them (craft-wide-8). */}
      <div className="fhws-cols">
        {!account && <nav className="fhws-body" aria-label="Workspace">
          {(canSee(SETTINGS.to) || first.length > 0) && (
            <div className="fhws-account">
              {canSee(SETTINGS.to) && (
                <button type="button" className="fhws-row" onClick={() => { hapticTap(); go(SETTINGS.to) }}>
                  <Icon icon={SETTINGS.icon} size={22} className="fhws-row__icon" />
                  <span className="fhws-row__label">{SETTINGS.label}</span>
                  <Icon icon={ChevronRight} size={18} className="fhws-row__chevron" />
                </button>
              )}
              {first.length > 0 && <ul className="fhws-list">{first.map(row)}</ul>}
            </div>
          )}
          {groups.map((g) => (
            <section key={g.label} className="fhws-group" aria-labelledby={`fhws-${g.label}`}>
              <h2 className="fhws-group__title" id={`fhws-${g.label}`}>{g.label}</h2>
              <ul className="fhws-list">{g.items.map(row)}</ul>
            </section>
          ))}
        </nav>}

        <div className="fhws-side">
          <section className="fhws-group fhws-group--settings">
            <ThemeModeControl />
            {memberships.length > 1 && (
              <div className="fhws-switcher">
                <OrgSwitcher />
              </div>
            )}
          </section>

          <section className="fhws-group fhws-help" aria-labelledby="fhws-help">
            <h2 className="fhws-group__title" id="fhws-help">Help</h2>
            <ul className="fhws-list">
              {/* Help, the policies and the version, for every role (lib/navItems.ts). */}
              {HELP_ITEMS.map((it) => (
                <li key={it.to}>
                  {/* Unlike the rows above, these pages sit outside the app's
                      bar and dock, so Workspace stays in history: Back from
                      Privacy returns here (native-feel-19). */}
                  <Link to={it.to} className="fhws-row" onClick={() => hapticTap()}>
                    <Icon icon={it.icon} size={22} className="fhws-row__icon" />
                    <span className="fhws-row__label">{it.label}</span>
                    <Icon icon={ChevronRight} size={18} className="fhws-row__chevron" />
                  </Link>
                </li>
              ))}
            </ul>
            <p className="fhws-version">{versionLine()}</p>
          </section>

          <footer className="fhws-foot">
            <button type="button" className="fhws-signout" onClick={handleSignOut}>
              <Icon icon={LogOut} size={22} />
              Sign out
            </button>
            <DeleteAccountRow onDone={handleSignOut} />
          </footer>
        </div>
      </div>
    </div>
  )
}
