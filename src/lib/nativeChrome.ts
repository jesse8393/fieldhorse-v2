// What is under the phone's status bar.
//
// Inside the phone app the clock, signal and battery are drawn over the
// top strip of the page. The app header, Sign in and photo heroes are dark
// in Day and in Night; the legal pages, the landing page and a customer's
// document are light by day. The page theme follows sunrise and sunset
// where the company works, not the phone's Light or Dark setting, so the
// phone cannot guess. The page reads what is painted at the top and tells
// the app 'dark' or 'light' (a 'chrome' message, sent by NativeNavigation),
// and the app draws the clock in the colour that reads on it.
//
// The colour work here is pure, so it is tested without a browser.

export type Rgba = { r: number; g: number; b: number; a: number }

/** One element under the point, top first: its background colour and image, and whether it is itself a picture. */
export type Layer = { color: string; image: string; picture: boolean }

export type Tone = 'dark' | 'light'

/** How far down the page the status bar is sampled, in CSS px: inside the bar on every phone. */
export const STATUS_BAR_SAMPLE_Y = 20

const channel = (value: number) => Math.max(0, Math.min(255, Math.round(value)))
const unit = (value: number) => Math.max(0, Math.min(1, value))

function alphaOf(text: string | undefined): number {
  if (text === undefined) return 1
  return unit(text.endsWith('%') ? parseFloat(text) / 100 : parseFloat(text))
}

/** Reads a computed colour: rgb(), rgba() or color(srgb ...). Null for anything else, and for fully clear. */
export function parseColor(text: string): Rgba | null {
  const rgb = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/.exec(text)
  if (rgb) return { r: channel(+rgb[1]), g: channel(+rgb[2]), b: channel(+rgb[3]), a: alphaOf(rgb[4]) }
  const srgb = /color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)/.exec(text)
  if (srgb) return { r: channel(+srgb[1] * 255), g: channel(+srgb[2] * 255), b: channel(+srgb[3] * 255), a: alphaOf(srgb[4]) }
  return null
}

function linear(value: number) {
  const v = value / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

/**
 * True when a light clock reads better on this colour than a dark one:
 * its WCAG relative luminance is under 0.179, where white and black text
 * have the same contrast.
 */
export function isDark(color: Rgba): boolean {
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b) < 0.179
}

// A photo under the status bar: the app draws a dark veil and light
// controls over its photos, so the clock is light there too.
const PHOTO: Rgba = { r: 20, g: 20, b: 20, a: 1 }

/** What one element paints, top first: its picture or background image, then its background colour. */
function paintsOf(layer: Layer): Rgba[] {
  if (layer.picture) return [PHOTO]
  const paints: Rgba[] = []
  if (layer.image && layer.image !== 'none') {
    const top = layer.image.includes('gradient(') ? parseColor(layer.image) : layer.image.includes('url(') ? PHOTO : null
    if (top) paints.push(top)
  }
  const color = parseColor(layer.color)
  if (color) paints.push(color)
  return paints
}

/**
 * The colour a stack of layers shows, top first: each clear or half clear
 * layer lets the ones under it through. Null when nothing is painted.
 */
export function colorUnder(layers: Layer[]): Rgba | null {
  let r = 0
  let g = 0
  let b = 0
  let a = 0
  for (const paint of layers.flatMap(paintsOf)) {
    if (paint.a <= 0) continue
    const share = (1 - a) * paint.a
    r += paint.r * share
    g += paint.g * share
    b += paint.b * share
    a += share
    if (a >= 0.95) break
  }
  if (a < 0.5) return null
  return { r: channel(r / a), g: channel(g / a), b: channel(b / a), a: 1 }
}

/** Dark or light for a stack of layers, or the theme's own answer when nothing is painted there. */
export function toneOf(layers: Layer[], theme: Tone): Tone {
  const color = colorUnder(layers)
  if (!color) return theme
  return isDark(color) ? 'dark' : 'light'
}

const PICTURES = new Set(['IMG', 'VIDEO', 'CANVAS', 'PICTURE'])

/**
 * Dark or light for the strip under the status bar of the page on screen
 * now. Null outside a browser.
 */
export function statusBarTone(): Tone | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null
  if (typeof document.elementsFromPoint !== 'function') return null
  const x = Math.round(window.innerWidth / 2)
  const y = Math.min(STATUS_BAR_SAMPLE_Y, Math.max(0, window.innerHeight - 1))
  const layers = document.elementsFromPoint(x, y).map((el) => {
    const style = window.getComputedStyle(el)
    return { color: style.backgroundColor, image: style.backgroundImage, picture: PICTURES.has(el.tagName) }
  })
  const theme: Tone = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
  return toneOf(layers, theme)
}
