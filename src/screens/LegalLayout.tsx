// src/screens/LegalLayout.tsx, shared shell for the public legal pages.
// Self-contained inline styles so it renders correctly logged-out. The
// colors come from the theme tokens so the page flips with the daylight
// theme like every other screen: a hardcoded dark background here once
// left the light theme's dark ink invisible on it.
import type { MouseEvent, ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

const BG = 'var(--v3-bg)'
const INK = 'var(--v3-text)'
const MUTED = 'var(--v3-text-muted)'
const GOLD = 'var(--v3-primary-text)'
const RULE = 'color-mix(in srgb, var(--v3-text) 10%, transparent)'

// Back goes where the person came from (Settings, the sign up form) when
// the page was opened inside the app, and to the start when it was opened
// on its own. A 44 px row, named Back to Fieldhorse.
function BackToApp() {
  const navigate = useNavigate()
  function back(e: MouseEvent<HTMLAnchorElement>) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) {
      e.preventDefault()
      navigate(-1)
    }
  }
  return (
    <Link
      to="/"
      onClick={back}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, minWidth: 44, paddingRight: 12, color: GOLD, textDecoration: 'none', fontWeight: 700, fontSize: 15 }}
    >
      <ArrowLeft size={18} aria-hidden="true" />
      Back to Fieldhorse
    </Link>
  )
}

export default function LegalLayout({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    // .fh-legal lets global.css retint the inline gold mailto links in
    // Privacy and Terms for the light theme.
    //
    // The way back stays at the top while the page scrolls, as a pushed
    // page's bar does in an app, on the page's colour that runs up behind
    // the status bar, so no line of the page passes under the clock
    // (native-feel-x3). Its top padding adds the status bar's height and
    // the page's bottom the home indicator's or the system buttons'. Both
    // come from --fh-safe-top and --fh-safe-bottom, as the app header's
    // do, so the Android app's own sizes count when its WebView reports
    // none (native-feel-m2).
    <div
      className="fh-legal"
      style={{
        minHeight: '100vh',
        background: BG,
        color: INK,
        padding: '0 24px calc(32px + var(--fh-safe-bottom))'
      }}
    >
      {/* Landmarks: the way back, the page itself, and the small print. */}
      <header style={{ position: 'sticky', top: 0, zIndex: 1, margin: '0 -24px', padding: 'calc(12px + var(--fh-safe-top)) 24px 0', background: BG }}>
        <div style={{ maxWidth: 760, margin: '0 auto' }}>
          <BackToApp />
        </div>
      </header>
      <div style={{ maxWidth: 760, margin: '0 auto' }}>
        <main>
          <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: 0, marginTop: 12, marginBottom: 4 }}>{title}</h1>
          <p style={{ color: MUTED, fontSize: 14, marginTop: 0, marginBottom: 28 }}>Last updated: {updated}</p>
          <div style={{ fontSize: 14, lineHeight: 1.7 }}>{children}</div>
        </main>
        <footer>
          <p style={{ color: MUTED, fontSize: 12, marginTop: 40, marginBottom: 0, borderTop: `1px solid ${RULE}`, paddingTop: 16 }}>
            © {new Date().getFullYear()} Fieldhorse. All rights reserved.
          </p>
        </footer>
      </div>
    </div>
  )
}

export function H2({ children }: { children: ReactNode }) {
  return <h2 style={{ fontSize: 20, fontWeight: 800, color: GOLD, marginTop: 28, marginBottom: 8 }}>{children}</h2>
}

export function P({ children }: { children: ReactNode }) {
  return <p style={{ color: INK, marginTop: 0, marginBottom: 12 }}>{children}</p>
}

export function UL({ items }: { items: string[] }) {
  return (
    <ul style={{ color: INK, marginTop: 0, marginBottom: 12, paddingLeft: 24 }}>
      {items.map((it, i) => <li key={i} style={{ marginBottom: 6 }}>{it}</li>)}
    </ul>
  )
}
