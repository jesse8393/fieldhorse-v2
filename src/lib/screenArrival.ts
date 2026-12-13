// Arriving on a screen inside the shell. One rule for every screen, so no
// screen has to carry its own copy:
//
// - The tab title names the screen (pageTitle.ts). On a record (a job, a
//   quote, a customer, a lead, an invoice) the record's own name leads
//   once it has loaded: "Slab + trench · Job · Fieldhorse" (a11y-14).
// - A move to another screen is read out politely: the screen's name, and
//   on a record its name too ("Job, Slab + trench").
// - Focus goes to the new screen's main heading, so the next Tab starts on
//   the screen and not back at the top of the page (a11y-5). A screen that
//   puts focus somewhere itself (the first field of a form) keeps it. Back
//   and Forward put it on the control the person opened the next screen
//   with (a row that is a button, a visit on the calendar), else on the
//   row that links to the screen they came from, and on the heading
//   otherwise. The first screen of a visit
//   leaves focus where the browser puts it. Coming in from a page outside
//   the shell (a Help page, sign in) is a move like any other, so Back
//   from Privacy puts focus on Workspace's Privacy row.
//
// The main heading is the first h1 on show in the shell's main region.
import { useEffect, useRef, useState } from 'react'
import { APP_NAME, NOT_FOUND, isRecordScreen, pageTitle, recordName, screenName } from './pageTitle.ts'

/** The shell's main region (AppShell). */
const MAIN_ID = 'fh-main'
/** How long a screen has to show its heading, its code and data included. */
const HEADING_WAIT_MS = 10_000
/** On Back, how long the list has to show the row the person came from. */
const ROW_WAIT_MS = 1_200
/** How long a record's name has to load before the move is read out without it. */
const NAME_WAIT_MS = 2_500

function onShow(el: Element): boolean {
  return el.getClientRects().length > 0
}

/** The screen's main heading: the first h1 on show in the main region. */
function mainHeading(main: HTMLElement): HTMLElement | null {
  for (const h of main.querySelectorAll<HTMLElement>('h1')) if (onShow(h)) return h
  return null
}

/** The link on show in the main region that opens `path`, if there is one. */
function rowFor(main: HTMLElement, path: string): HTMLElement | null {
  for (const a of main.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (a.pathname === path && onShow(a)) return a
  }
  return null
}

/**
 * A control the person used, found again by its kind and its name, a
 * link by where it goes first, and among controls that read alike by its
 * place among them.
 */
type Used = { tag: string; name: string; href: string | null; index: number }

const CONTROL = 'a[href], button, summary, [role="button"], [role="link"], [role="tab"]'

function nameOf(el: Element): string {
  return (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200)
}

/**
 * The control each history entry was left by, so Back to that entry can
 * put focus on it. Kept for the whole visit, as the scroll places are.
 */
const usedByEntry = new Map<string, Used>()

/** The controls on show in the main region of this kind. */
function controlsIn(main: HTMLElement, tag: string): HTMLElement[] {
  return Array.from(main.querySelectorAll<HTMLElement>(tag)).filter((el) => el.matches(CONTROL) && onShow(el))
}

/** What to note about a control the person used, to find it again. */
function usedOf(main: HTMLElement, control: HTMLElement, name: string): Used {
  const tag = control.tagName.toLowerCase()
  const alike = controlsIn(main, tag).filter((el) => nameOf(el) === name)
  return { tag, name, href: control.getAttribute('href'), index: Math.max(0, alike.indexOf(control)) }
}

/**
 * The control on show in the main region that the person used last time,
 * if it is there again: a link that goes to the same place (with the same
 * name first), else the one in the same place among those that read alike.
 */
function usedIn(main: HTMLElement, used: Used | undefined): HTMLElement | null {
  if (!used) return null
  const controls = controlsIn(main, used.tag)
  if (used.href !== null) {
    const there = controls.filter((el) => el.getAttribute('href') === used.href)
    const link = there.find((el) => nameOf(el) === used.name) ?? there[0]
    if (link) return link
  }
  const alike = controls.filter((el) => nameOf(el) === used.name)
  return alike[used.index] ?? alike[0] ?? null
}

/** The record's name the heading shows, once it has loaded. */
function nameIn(heading: HTMLElement, screen: string): string | null {
  return recordName(heading.textContent ?? '', screen, heading.closest('[aria-busy="true"]') !== null)
}

/**
 * The page outside the shell on show last, if the shell has not shown a
 * screen since. Those pages note themselves (PublicPageTitle), as the
 * shell is not there to see them.
 */
let outside: string | null = null

/** Notes a page outside the shell, for the shell's next screen to count the move from it. */
export function noteOutsideShell(pathname: string) {
  outside = pathname
}

/**
 * Sets the tab title and moves focus for the screen at `pathname`, and
 * returns what the route announcer says. `pop` is a Back or Forward;
 * `entry` is the history entry's key.
 */
export function useScreenArrival(pathname: string, pop: boolean, entry = ''): string {
  const [announcement, setAnnouncement] = useState('')
  const entryRef = useRef(entry)
  entryRef.current = entry

  // The control a tap, a click or Enter used on this screen, noted before
  // the screen it opens takes over.
  useEffect(() => {
    function note(e: Event) {
      const main = document.getElementById(MAIN_ID)
      const target = e.target instanceof Element ? e.target.closest<HTMLElement>(CONTROL) : null
      if (!main || !target || !main.contains(target)) return
      const name = nameOf(target)
      if (name) usedByEntry.set(entryRef.current, usedOf(main, target, name))
    }
    document.addEventListener('click', note, true)
    return () => document.removeEventListener('click', note, true)
  }, [])
  // The path before this one. Kept apart from the effect's runs, so the
  // development double run of an effect reads the same move twice.
  const paths = useRef<{ now: string | null; before: string | null }>({ now: null, before: null })
  const popRef = useRef(pop)
  popRef.current = pop

  useEffect(() => {
    if (paths.current.now !== pathname) {
      // The shell's first screen after a page outside it comes from that page.
      const before = paths.current.now ?? (outside !== pathname ? outside : null)
      paths.current = { now: pathname, before }
    }
    outside = null
    const from = paths.current.before
    const back = popRef.current
    const arrivalEntry = entryRef.current
    const used = back ? usedByEntry.get(arrivalEntry) : undefined
    document.title = pageTitle(pathname)
    const main = document.getElementById(MAIN_ID)
    if (!main) return

    const first = from === null
    const screen = screenName(pathname) ?? NOT_FOUND
    const record = isRecordScreen(pathname)
    const started = performance.now()
    const timers: number[] = []
    let raf = 0
    let named = !record
    let focused = first
    let announced = first

    const say = (text: string) => {
      announced = true
      // Cleared first, so the same words twice (one job to another) are read again.
      setAnnouncement('')
      timers.push(window.setTimeout(() => setAnnouncement(text), 100))
    }
    if (!record && !announced) say(screen)
    else if (!announced) timers.push(window.setTimeout(() => { if (!announced) say(screen) }, NAME_WAIT_MS))

    // A tap, a click or a key while the screen loads is the person moving
    // on: from then focus is theirs.
    let theirs = false
    const yours = () => { theirs = true; focused = true }
    window.addEventListener('pointerdown', yours, true)
    window.addEventListener('keydown', yours, true)

    // What focus was put on. A record that is still loading shows its name
    // in a heading of its own (RecordLoading), and the screen's heading
    // takes its place once the record is read: until the wait is over,
    // focus follows when what it was put on leaves the page.
    let settled: HTMLElement | null = null
    let settledAt = 0
    const settle = (el: HTMLElement) => {
      focused = true
      settled = el
      settledAt = performance.now()
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
      el.focus({ preventScroll: true })
    }

    // On Back, a screen that still puts focus on its own heading as it
    // mounts (an older copy of this rule) can do so just after the row has
    // it. For a moment after, focus goes back to the row then, unless the
    // person has moved on.
    const keepRow = (e: FocusEvent) => {
      const row = settled
      const to = e.target
      if (entryRef.current !== arrivalEntry) return
      if (!row || row.tagName === 'H1' || theirs || performance.now() - settledAt > ROW_WAIT_MS) return
      if (!(to instanceof HTMLElement) || to.tagName !== 'H1' || !main.contains(to)) return
      queueMicrotask(() => {
        if (document.activeElement === to && row.isConnected && onShow(row)) row.focus({ preventScroll: true })
      })
    }
    if (back) document.addEventListener('focusin', keepRow)

    let watched: HTMLElement | null = null
    const check = () => {
      raf = 0
      const heading = watched ?? mainHeading(main)
      if (record && heading) {
        const name = nameIn(heading, screen)
        if (name) {
          document.title = pageTitle(pathname, name)
          if (!announced) say(`${screen}, ${name}`)
          named = true
        }
      }
      // Focus was put on a heading or row that has since left the page, and
      // nothing has taken it since: put it on the screen's own.
      if (focused && settled && !settled.isConnected && !theirs && (document.activeElement === null || document.activeElement === document.body)) {
        focused = false
        settled = null
      }
      // A new panel or tab at this path handles its own keyboard order.
      if (entryRef.current !== arrivalEntry) focused = true
      if (!focused) {
        const now = document.activeElement
        const waited = performance.now() - started
        if (now instanceof HTMLElement && now !== document.body && now.tagName !== 'H1' && main.contains(now) && onShow(now)) {
          // The screen, or the person, put focus on something of its own.
          focused = true
        } else if (back && from) {
          const row = usedIn(main, used) ?? rowFor(main, from)
          if (row) settle(row)
          else if (heading && waited >= ROW_WAIT_MS) settle(heading)
        } else if (heading) {
          if (now === heading) { focused = true; settled = heading }
          else settle(heading)
        }
      }
      if (!focused || !named) return
      // The region is watched for the whole wait while focus sits on what
      // was put there, in case it gives way.
      if (settled && performance.now() - started < HEADING_WAIT_MS) return
      // Done with the region. A record's heading is still watched while it
      // is open, so a rename shows in the tab.
      observer.disconnect()
      if (record && heading && !watched) {
        watched = heading
        observer.observe(heading, { childList: true, subtree: true, characterData: true })
      }
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(check) }
    const observer = new MutationObserver(schedule)
    observer.observe(main, { childList: true, subtree: true, characterData: true })
    // On Back the row may never come: look again once its wait is over.
    if (back) timers.push(window.setTimeout(schedule, ROW_WAIT_MS + 50))
    // A screen with no heading in time is left as it is.
    timers.push(window.setTimeout(() => {
      focused = true
      named = true
      settled = null
      schedule()
    }, HEADING_WAIT_MS))
    check()

    return () => {
      observer.disconnect()
      window.removeEventListener('pointerdown', yours, true)
      window.removeEventListener('keydown', yours, true)
      document.removeEventListener('focusin', keepRow)
      if (raf) cancelAnimationFrame(raf)
      timers.forEach((t) => window.clearTimeout(t))
    }
  }, [pathname])

  // Leaving the shell (signing out) gives the title back to the app.
  useEffect(() => () => { document.title = APP_NAME }, [])

  return announcement
}
