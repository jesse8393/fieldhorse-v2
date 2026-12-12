// The keyboard shortcuts screen, /shortcuts (craft-wide-9). Question mark
// opens it from anywhere, the palette lists it, and Escape or Back leaves
// it. A screen, not a pop up (D57). It lists every key the app answers,
// printed for the keyboard in front of the person (⌘ on a Mac, Ctrl
// elsewhere), and holds the one setting the keys have: the single key
// shortcuts can be turned off for someone who speaks to their computer
// (WCAG 2.1.4).

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import PageHeader from '../components/fh/PageHeader.tsx'
import KeyCap from '../components/fh/KeyCap.tsx'
import { Switch } from '../components/ui/switch.tsx'
import { browserEnv, desktopShortcut, setSingleKeyShortcuts, shortcutList, singleKeyShortcutsOn } from '../lib/shortcutKeys.ts'
import { goLetters, primaryItems } from '../lib/navItems.ts'
import { useNavAccess } from '../lib/useNavAccess.ts'
import { useEngineEnabled } from '../lib/inbox.ts'
import { hapticTap } from '../lib/haptics.ts'
import './shortcuts.css'

export default function Shortcuts() {
  const navigate = useNavigate()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const env = useMemo(browserEnv, [])
  // G then a letter is listed for the tabs this person's bar carries.
  const { canSee, fieldRole } = useNavAccess()
  const engineEnabled = useEngineEnabled()
  const groups = shortcutList(env, goLetters(primaryItems({ canSee, engineEnabled, fieldRole })))
  const [single, setSingle] = useState(singleKeyShortcutsOn)

  useEffect(() => { titleRef.current?.focus({ preventScroll: true }) }, [])

  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/', { replace: true })
  }

  function setSingleKeys(on: boolean) {
    setSingleKeyShortcuts(on)
    setSingle(on)
  }

  return (
    // A list: the reading width, under the one page header (craft-wide-12).
    <div className="fhks fh-page-reading">
      <PageHeader onBack={goBack} title="Keyboard shortcuts" titleRef={titleRef} />

      <div className="fhks-body">
        {groups.map((group, g) => (
          <section key={group.title} className="fhks-group" aria-labelledby={`fhks-group-${g}`}>
            <h2 className="fhks-group__title" id={`fhks-group-${g}`}>{group.title}</h2>
            <ul className="fhks-list">
              {group.rows.map((row) => (
                <li key={row.what} className="fhks-row">
                  <span className="fhks-row__text">
                    <span className="fhks-row__what">{row.what}</span>
                    {row.detail && <span className="fhks-row__detail">{row.detail}</span>}
                  </span>
                  <span className="fhks-row__keys">
                    {row.keys.map((key) => <KeyCap key={key.text} label={key.label}>{key.text}</KeyCap>)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <section className="fhks-group" aria-labelledby="fhks-setting-title">
          <h2 className="fhks-group__title" id="fhks-setting-title">Setting</h2>
          <div className="fhks-setting">
            <label className="fhks-row__text" htmlFor="fhks-single">
              <span className="fhks-row__what">Single key shortcuts</span>
              <span className="fhks-row__detail" id="fhks-single-help">
                Slash, question mark, N, G and the letter after it, J and K. Turn them off if you speak to your computer or they get in your way. {desktopShortcut('K', env).keys}, {desktopShortcut('J', env).keys} and esc stay on.
              </span>
            </label>
            <Switch
              id="fhks-single"
              checked={single}
              onCheckedChange={setSingleKeys}
              aria-label="Single key shortcuts"
              aria-describedby="fhks-single-help"
            />
          </div>
        </section>
      </div>
    </div>
  )
}
