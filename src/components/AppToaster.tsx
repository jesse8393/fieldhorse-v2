import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { Toaster as SonnerToaster } from 'sonner'
import { leaveRoute } from '../lib/toast.ts'
import './AppToaster.css'

/**
 * Single toast system: Sonner only, mounted once at the root (main.tsx)
 * so a toast fired on a route outside the app shell (onboarding,
 * invites) or right before a navigation is still shown. Sonner does not
 * replay toasts fired while no Toaster is mounted.
 *
 * Redesign (spec section 7): every toast is an onyx card with linen
 * text, in both themes, so Sonner runs in its dark theme for its own
 * description, action and close colors. Sonner announces toasts in a
 * polite live region. Every toast has a 44 px close button inside the
 * card, and its action is a 44 px button (AppToaster.css). Errors stay
 * until closed; an Undo leaves by itself unless it is held, and leaves
 * when the person moves to another screen (lib/toast.ts).
 *
 * Phone: in the dock's own band at the bottom, the width of the dock and
 * of a job's action capsule, so a toast covers no row of the list being
 * worked (states-10, flows-ops-15). Desktop: bottom right, left of the
 * corner plus button column (Jobs keeps its New deal button there).
 */
export default function AppToaster() {
  const { pathname } = useLocation()
  useEffect(() => { leaveRoute(pathname) }, [pathname])

  return (
    <SonnerToaster
      position="bottom-right"
      theme="dark"
      visibleToasts={3}
      closeButton
      offset={{ bottom: '20px', right: '92px' }}
      mobileOffset={{ bottom: 'var(--fh-dock-gap)', left: '16px', right: '16px' }}
      toastOptions={{
        className: 'fhs-toast fh-onyx-scope',
        style: {
          maxWidth: 'min(380px, calc(100vw - 32px))',
          background: 'var(--fh-onyx)',
          color: 'var(--fh-linen)',
          border: '1px solid var(--fh-onyx-line)',
          borderRadius: 14,
          boxShadow: 'var(--fh-shadow-overlay)',
          fontFamily: 'var(--fh-font-body)'
        }
      }}
    />
  )
}
