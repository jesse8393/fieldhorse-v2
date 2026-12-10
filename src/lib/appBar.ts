// The phone app bar's screen (native-feel-10). Below 900 px the shell's
// pinned bar (AppHeader) carries the open screen's Back, and its title once
// the large title has scrolled under the bar, in place of the wordmark.
// A screen gets that by drawing its header with PageHeader: PageHeader
// puts its title, Back's name and Back's rule here while it is on show,
// and takes them away when it leaves. The shell (AppShell) makes the
// store; AppHeader reads it.
//
// A store outside React's state, so a screen naming itself never draws
// the shell again, only the bar.

import { createContext, useSyncExternalStore } from 'react'

export type AppBarScreen = {
  /** The screen's title, as its large title reads. */
  title: string
  /** Back's name for a screen reader: where it goes, or "Back". */
  backLabel: string
  /** What Back does on this screen. */
  back: () => void
  /** The large title, watched so the bar shows the title once it has scrolled under the bar. */
  heading: HTMLElement | null
}

export type AppBarStore = {
  /** Puts this screen in the bar, or updates it. `owner` is the PageHeader's own key. */
  set(owner: object, screen: AppBarScreen): void
  /** Takes the screen this owner put there out of the bar. */
  remove(owner: object): void
  subscribe(listener: () => void): () => void
  /** The screen in the bar: the last one put there that is still on show. */
  current(): AppBarScreen | null
}

const same = (a: AppBarScreen, b: AppBarScreen) =>
  a.title === b.title && a.backLabel === b.backLabel && a.back === b.back && a.heading === b.heading

export function createAppBarStore(): AppBarStore {
  let entries: { owner: object; screen: AppBarScreen }[] = []
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach((listener) => listener())
  return {
    set(owner, screen) {
      const at = entries.findIndex((entry) => entry.owner === owner)
      if (at >= 0) {
        if (same(entries[at].screen, screen)) return
        entries = entries.map((entry, i) => (i === at ? { owner, screen } : entry))
      } else {
        entries = [...entries, { owner, screen }]
      }
      tell()
    },
    remove(owner) {
      const next = entries.filter((entry) => entry.owner !== owner)
      if (next.length === entries.length) return
      entries = next
      tell()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    current() {
      return entries.length ? entries[entries.length - 1].screen : null
    }
  }
}

/** The shell's store. Outside the shell (the design sheet, a test) there is none, and PageHeader draws its own Back. */
export const AppBarContext = createContext<AppBarStore | null>(null)

const none = () => () => undefined
const nothing = () => null

/** The screen in the bar, or null for the wordmark. */
export function useAppBarScreen(store: AppBarStore | null): AppBarScreen | null {
  return useSyncExternalStore(store ? store.subscribe : none, store ? store.current : nothing, nothing)
}
