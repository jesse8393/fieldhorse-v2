// The room a list of choices that opens under a field may take on a form
// with a Save band (CreateShell and EditShell): from the list's top to the
// band's top, less the band's fade, so no row sits behind the band where a
// press would land on Save. The customer matches (ClientField, forms-r1) and
// a record picker's results (Link to on Add visit, forms-5) both use it.
//
// It is measured again whenever the list could have moved or its room
// changed: the page scrolls, a phone keyboard opens or closes and lifts the
// band, the line under the field comes or goes, or the rows change. With
// less room than two rows, the page moves the field up to make some, as far
// as just under the app's header. A scroll the person makes never moves the
// page back.
//
// On a small phone with the keyboard up even that can leave less than a
// row. The band then steps down behind the keyboard while the list is open
// (new.css), the list takes the room down to the keyboard, and the band is
// back as soon as the list closes.

import { useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'
import { KEYBOARD_MIN_PX } from '../lib/useKeyboardOpen.ts'

// The fade over the fields above the band (new.css).
const FADE = 16
// Two rows of a list with a second line under each name: the room worth
// moving the page for, unless a list asks for more.
const WANT = 136
// One row: the least a list is any use with.
const ROW = 48
// Space kept under the header, and above the keyboard.
const GAP = 8

/**
 * The height the list may take, or null while it is not shown or there is
 * no Save band to keep clear of. `boxRef` is the field and its list: what
 * the page moves up. `wanted` is the room worth moving the page for.
 */
export function useListRoom(
  shown: boolean,
  listRef: RefObject<HTMLElement | null>,
  boxRef: RefObject<HTMLElement | null>,
  wanted = WANT
): number | null {
  const [room, setRoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!shown) { setRoom(null); return }
    const list = listRef.current
    const box = boxRef.current
    const form = box?.closest('form')
    const band = form?.querySelector<HTMLElement>('.fhnew-save, .fhedit-save')
    if (!list || !box || !form || !band) return
    let frame = 0
    let pendingMove = false
    let shape = ''
    const space = () => Math.floor(band.getBoundingClientRect().top - list.getBoundingClientRect().top - FADE)
    const measure = (mayMove: boolean) => {
      // The line under the field, an error, or the rows changed since the
      // last look: the list's room is worth making again.
      const now = `${Math.round(list.getBoundingClientRect().top - box.getBoundingClientRect().top)}:${list.scrollHeight}`
      if (now !== shape) { shape = now; mayMove = true }
      const vv = window.visualViewport
      const viewTop = vv?.offsetTop ?? 0
      const want = Math.min(wanted, list.scrollHeight)
      if (mayMove && space() < want) {
        const header = document.querySelector('.fh-app-header')?.getBoundingClientRect().bottom ?? 0
        const by = Math.min(want - space(), Math.floor(box.getBoundingClientRect().top - Math.max(viewTop, header) - GAP))
        if (by > 0) window.scrollBy({ top: by, behavior: 'instant' })
      }
      const keyboard = !!vv && window.innerHeight - vv.height > KEYBOARD_MIN_PX
      const aside = keyboard && space() < ROW
      if (aside) form.dataset.listRoom = 'keyboard'
      else delete form.dataset.listRoom
      const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight
      setRoom(Math.max(0, aside ? Math.floor(viewBottom - list.getBoundingClientRect().top - GAP) : space()))
    }
    const later = (mayMove: boolean) => () => {
      pendingMove ||= mayMove
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const move = pendingMove
        pendingMove = false
        measure(move)
      })
    }
    measure(true)
    const vv = window.visualViewport
    const moved = later(true)
    const scrolled = later(false)
    // The band is lifted onto a keyboard, or set down again, by a change
    // to its own style once the screen has drawn the keyboard's height.
    const lifted = new MutationObserver(moved)
    lifted.observe(band, { attributes: true, attributeFilter: ['style', 'class'] })
    // The field and the list change size: the line under the field, an
    // error, rows that come and go. measure() tells these from its own cap.
    const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(scrolled) : null
    resized?.observe(box)
    resized?.observe(list)
    window.addEventListener('scroll', scrolled, { passive: true })
    window.addEventListener('resize', moved)
    vv?.addEventListener('resize', moved)
    vv?.addEventListener('scroll', scrolled)
    return () => {
      cancelAnimationFrame(frame)
      lifted.disconnect()
      resized?.disconnect()
      window.removeEventListener('scroll', scrolled)
      window.removeEventListener('resize', moved)
      vv?.removeEventListener('resize', moved)
      vv?.removeEventListener('scroll', scrolled)
      delete form.dataset.listRoom
    }
  }, [shown, listRef, boxRef, wanted])
  return room
}
