import { DOC_COLORS, hexToRgb } from '../components/documents/tokens.ts'

function luminance(r: number, g: number, b: number) {
  const linear = [r, g, b].map((channel) => {
    const s = channel / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
}

const surfaces = [DOC_COLORS.ink, DOC_COLORS.paper]
const surfaceLight = surfaces.map((surface) => luminance(...hexToRgb(surface)))

/** Choose a contrasting document surface without changing opaque artwork. */
export function logoBackdrop(pixels: Uint8ClampedArray): string | null {
  if (!pixels.length) return null
  let transparent = 0
  let visibleWeight = 0
  const scores = [0, 0]
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255
    if (alpha < 0.98) transparent++
    if (alpha < 0.1) continue
    visibleWeight += alpha
    const light = luminance(pixels[i], pixels[i + 1], pixels[i + 2])
    for (let s = 0; s < scores.length; s++) {
      const contrast = (Math.max(light, surfaceLight[s]) + 0.05) / (Math.min(light, surfaceLight[s]) + 0.05)
      scores[s] += Math.log(contrast) * alpha
    }
  }
  // Anti-aliased edges alone do not justify adding a plate to opaque art.
  if (transparent / (pixels.length / 4) < 0.02 || !visibleWeight) return null
  return surfaces[scores[0] > scores[1] ? 0 : 1]
}

export type LogoInkMode = 'transparent' | 'plate'

/**
 * Decide whether a logo is a single-colour light mark that should be
 * printed as dark ink on the paper instead of sitting on a black plate.
 *
 * 'transparent': light, near-neutral marks on a transparent background
 *   (a white wordmark). logoBackdrop would back these with an ink box.
 * 'plate': opaque artwork whose own background is a dark, neutral plate
 *   with light marks on it (a white wordmark saved on black).
 * null: anything else, including colour artwork, which keeps its look.
 */
export function logoInkMode(pixels: Uint8ClampedArray, width = 0): LogoInkMode | null {
  if (!pixels.length) return null
  const count = pixels.length / 4
  let transparent = 0
  let visibleWeight = 0
  let lightWeight = 0
  let colouredWeight = 0
  let darkCount = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255
    if (alpha < 0.98) transparent++
    if (alpha < 0.1) continue
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    visibleWeight += alpha
    if (Math.max(r, g, b) - Math.min(r, g, b) > 48) colouredWeight += alpha
    const light = luminance(r, g, b)
    if (light > 0.5) lightWeight += alpha
    // The plate must be near black and neutral: a dark brand colour such
    // as a deep teal is the contractor's look, not a box to remove.
    if (alpha > 0.9 && light < 0.006 && Math.max(r, g, b) - Math.min(r, g, b) <= 10) darkCount++
  }
  if (!visibleWeight) return null
  // Colour artwork is the contractor's brand: never repaint it.
  if (colouredWeight / visibleWeight > 0.05) return null
  if (transparent / count >= 0.02) {
    return lightWeight / visibleWeight > 0.6 ? 'transparent' : null
  }
  // Opaque: the four corners must be the dark plate, and the plate must
  // be most of the image, so a dark photo or a dark mark on white is left alone.
  if (width > 0) {
    const height = count / width
    const corners = [0, width - 1, (height - 1) * width, height * width - 1]
    for (const c of corners) {
      const i = c * 4
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
      if (luminance(r, g, b) >= 0.006 || Math.max(r, g, b) - Math.min(r, g, b) > 10) return null
    }
  }
  return darkCount / count > 0.4 && lightWeight > 0 ? 'plate' : null
}

/** Repaint a light mark as document ink, in place, keeping its shape. */
export function inkRecolor(pixels: Uint8ClampedArray, mode: LogoInkMode): void {
  const [ir, ig, ib] = hexToRgb(DOC_COLORS.ink)
  for (let i = 0; i < pixels.length; i += 4) {
    if (mode === 'plate') {
      // How far each pixel sits above the dark plate is how much ink it carries.
      const light = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / (3 * 255)
      const strength = Math.max(0, Math.min(1, (light - 0.12) / 0.78))
      pixels[i + 3] = Math.round(strength * pixels[i + 3])
    }
    pixels[i] = ir
    pixels[i + 1] = ig
    pixels[i + 2] = ib
  }
}
