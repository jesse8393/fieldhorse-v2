// The tab title of a page outside the signed in shell (a11y-14): Sign in,
// Create a workspace, Reset your password, the policies, Support, Quick
// guides, the welcome page, onboarding and invites each name themselves
// from their own heading, "Sign in · Fieldhorse", and follow it when it
// changes (Sign in and Create a workspace share a page). The shell titles
// the signed in screens itself (lib/screenArrival.ts).
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { APP_NAME, isPublicPage, publicPageName } from '../lib/pageTitle.ts'

/** The page's main heading: the first h1 on show that is not still loading. */
function heading(): HTMLElement | null {
  for (const h of document.querySelectorAll<HTMLElement>('h1')) {
    if (h.getClientRects().length > 0 && !h.closest('[aria-busy="true"]')) return h
  }
  return null
}

export default function PublicPageTitle() {
  const { pathname } = useLocation()
  useEffect(() => {
    if (!isPublicPage(pathname)) return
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
