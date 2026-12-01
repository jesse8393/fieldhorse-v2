// An editor that opens inside the page, such as Edit details on a lead (no
// sheet, no dialog). Opening one puts the keyboard and a screen reader in a
// field of the editor, and closing it hands focus back to the control that
// opened it, so neither is left on nothing (WCAG 2.4.3).
//
// The control that opens the editor is drawn again when the editor closes,
// so it is named by a getter (a ref read), not by the element that was
// pressed.

import { useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

type Find = () => HTMLElement | null | undefined

export function useInlineEditor() {
  const [open, setOpen] = useState(false)
  const opener = useRef<Find | null>(null)

  /** Opens the editor and focuses `field`. `from` is the control that was pressed. */
  const openAt = useCallback((field: Find, from: Find) => {
    opener.current = from
    // Drawn now, so focus lands inside this tap, which is what lets a phone
    // raise its keyboard.
    flushSync(() => setOpen(true))
    field()?.focus()
  }, [])

  /**
   * Closes the editor and gives focus back. `settle` runs in the same draw
   * (forgetting a draft, say), and `fallback` names the control to focus
   * when the one that opened the editor is no longer on the screen.
   */
  const close = useCallback((options: { settle?: () => void; fallback?: Find } = {}) => {
    flushSync(() => {
      options.settle?.()
      setOpen(false)
    })
    const back = opener.current?.() ?? options.fallback?.()
    opener.current = null
    back?.focus()
  }, [])

  return { open, openAt, close }
}
