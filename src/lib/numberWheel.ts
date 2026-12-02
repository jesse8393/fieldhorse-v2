// A number field that has focus steps its value when the mouse wheel rolls
// over it, in every desktop browser, and the page does not move. Someone
// scrolling down a form with the cursor resting on a price changed the
// price (forms-4: a job's Amount went from 33100 to 33097).
//
// One listener for the whole app: when the wheel rolls over the number
// field that has focus, the field lets go of focus before the browser acts
// on the wheel, so the number stays as typed and the page scrolls. The
// listener is passive, so it never holds up scrolling.

let installed = false

function letGo(event: WheelEvent) {
  const field = event.target
  if (field instanceof HTMLInputElement && field.type === 'number' && field === document.activeElement) field.blur()
}

/** Installs the listener once. Safe to call again. */
export function installNumberWheelGuard() {
  if (installed || typeof document === 'undefined') return
  installed = true
  document.addEventListener('wheel', letGo, { capture: true, passive: true })
}
