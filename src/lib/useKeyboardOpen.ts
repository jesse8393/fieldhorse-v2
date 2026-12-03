import { useEffect, useState } from 'react'
import type { KeyboardEvent } from 'react'

// True while an on screen keyboard is open and a text field has focus. The
// dock hides then (spec 8.1), so it never rides up on top of the keyboard.
// A keyboard shows in one of two ways:
//
// * It covers part of the page: the visual viewport shrinks well below
//   the layout viewport and the window keeps its height. iPhones, and
//   Chrome on Android.
// * It makes the window itself shorter, so the two shrink together and
//   the first test never fires. An Android WebView that resizes for the
//   keyboard, as the phone app's can. The window is then at least
//   KEYBOARD_MIN_PX shorter than the tallest it has been at this width.

export const KEYBOARD_MIN_PX = 120

function isTextEntry(el: Element | null) {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement) return true
  if (el instanceof HTMLInputElement) {
    return !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(el.type)
  }
  return (el as HTMLElement).isContentEditable === true
}

/**
 * Whether a keyboard may resize the window here. Only Android does it. An
 * iPhone's browser bars slide in and out by almost as much as the
 * threshold, and a desktop window is resized by hand.
 */
export function resizedByKeyboard(userAgent: string): boolean {
  return /Android/i.test(userAgent)
}

/**
 * Watches one window's size. The function it returns takes the size now
 * and says whether the window is shorter than the tallest it has been at
 * this width by more than a keyboard's worth. A new width (the phone was
 * turned) starts again.
 */
export function shortenedWindow(width: number, height: number): (width: number, height: number) => boolean {
  let tallest = { width, height }
  return (w, h) => {
    if (w !== tallest.width) tallest = { width: w, height: h }
    else if (h > tallest.height) tallest.height = h
    return tallest.height - h > KEYBOARD_MIN_PX
  }
}

export function useKeyboardOpen() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const vv = window.visualViewport
    const shorter = resizedByKeyboard(window.navigator.userAgent)
      ? shortenedWindow(window.innerWidth, window.innerHeight)
      : null
    if (!vv && !shorter) return
    const check = () => {
      const covered = vv ? window.innerHeight - vv.height > KEYBOARD_MIN_PX : false
      const resized = shorter ? shorter(window.innerWidth, window.innerHeight) : false
      setOpen((covered || resized) && isTextEntry(document.activeElement))
    }
    vv?.addEventListener('resize', check)
    window.addEventListener('resize', check)
    window.addEventListener('focusin', check)
    window.addEventListener('focusout', check)
    return () => {
      vv?.removeEventListener('resize', check)
      window.removeEventListener('resize', check)
      window.removeEventListener('focusin', check)
      window.removeEventListener('focusout', check)
    }
  }, [])
  return open
}

/**
 * How far up from the bottom of the page's window the keyboard reaches
 * while it is open, in px, and 0 while it is closed. iOS and Android keep
 * the layout viewport the size it was and shrink only the visual one, so a
 * bar fixed or stuck to the bottom adds this to sit above the keyboard,
 * where the dock's height would leave it underneath. It follows the
 * visible part as the browser scrolls it to the field.
 */
export function useKeyboardInset() {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const check = () => {
      const open = window.innerHeight - vv.height > KEYBOARD_MIN_PX && isTextEntry(document.activeElement)
      setInset(open ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0)
    }
    vv.addEventListener('resize', check)
    vv.addEventListener('scroll', check)
    window.addEventListener('focusin', check)
    window.addEventListener('focusout', check)
    return () => {
      vv.removeEventListener('resize', check)
      vv.removeEventListener('scroll', check)
      window.removeEventListener('focusin', check)
      window.removeEventListener('focusout', check)
    }
  }, [])
  return inset
}

const NOT_ONE_LINE = ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']

/**
 * Enter, or the keyboard's Go key, pressed in a one line field that no
 * form or control has handled already: the moment a screen with a Save
 * button saves, as a form would, so there is no need to close the
 * keyboard first.
 */
export function isEnterToSave(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing) return false
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false
  const field = event.target
  return field instanceof HTMLInputElement && !field.form && !NOT_ONE_LINE.includes(field.type)
}
