// The tab title of a page outside the signed in shell (a11y-14): Sign in,
// Create a workspace, Reset your password, the policies, Support, Quick
// guides, the welcome page, onboarding and invites each name themselves
// from their own heading, "Sign in · Fieldhorse", and follow it when it
// changes (Sign in and Create a workspace share a page). The shell titles
// the signed in screens itself (lib/screenArrival.ts).
//
// It also opens each of those pages at its top. Help sits at the end of
// Workspace, so a phone taps it with the page scrolled, and only the
// shell resets the scroll on a move: without this, Privacy or Terms
// opened in the middle of the text with its title and its way back out
// of view (native-feel-19). Back and Forward keep the browser's own place.
// And it tells the shell which page it is, so coming back into the app
// moves focus as any move does (a11y-5).
import { useEffect, useLayoutEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { APP_NAME, isPublicPage, publicPageName } from '../lib/pageTitle.ts'
import { noteOutsideShell } from '../lib/screenArrival.ts'

/** The page's main heading: the first h1 on show that is not still loading. */
function heading(): HTMLElement | null {
  for (const h of document.querySelectorAll<HTMLElement>('h1')) {
    if (h.getClientRects().length > 0 && !h.closest('[aria-busy="true"]')) return h
  }
  return null
}

export default function PublicPageTitle() {
  const { pathname } = useLocation()
  const navigationType = useNavigationType()
  // Before the first paint, so the page never shows mid text. The shell's
  // own rule for a new screen (signed in, the root is Today) is the same.
  useLayoutEffect(() => {
    if (navigationType !== 'POP' && isPublicPage(pathname)) window.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname, navigationType])
  useEffect(() => {
    if (!isPublicPage(pathname)) return
    // So Back from here into the app is a move, and focus finds its row.
    if (!document.getElementById('fh-main')) noteOutsideShell(pathname)
    let raf = 0
    const name = () => {
      raf = 0
      // Signed in at the root is Today, inside the shell: it titles itself.
      if (document.getElementById('fh-main')) {
        observer.disconnect()
        return
      }
      const h = heading()
      const named = h ? publicPageName(pathname, h.innerText) : null
      document.title = named ? `${named} · ${APP_NAME}` : APP_NAME
    }
    const observer = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(name) })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    name()
    return () => {
      observer.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [pathname])
  return null
}
