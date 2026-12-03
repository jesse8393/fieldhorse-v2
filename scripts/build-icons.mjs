// Renders design/icon-source.png (the operator's 1254 x 1254 brand artwork:
// a brushed gold F with a horse head on a glass panel, inside a painted
// frame) into every icon Fieldhorse ships: the web app's home screen icons
// in public/ and the phone app's icon, Android adaptive icon and splash in
// mobile/assets/. Run with `npm run build:icons` (requires sharp). The
// source stays outside public/ so the 2 MB original is never deployed.
//
// The owner chose on 2026-12-02 (owner call 9, finding native-feel-18) one
// mark everywhere: the horse in copper, the app's own accent, full bleed
// with no painted frame so the phone rounds the icon itself. So the source
// goes through three steps before it is sized:
//
//   1. Gold turns copper. Warm hues from 15 to 65 degrees move 33 degrees
//      toward red, saturation times 1.05, lightness times 0.9; greys and
//      every other hue stay. This is the transform on the mockup page the
//      owner chose from.
//   2. The frame goes. The glass panel inside the frame is kept; outside
//      it, the picture continues the panel's own edge, softened, so the
//      panel runs to all four edges with no ring, gold line or bevel.
//   3. Each icon frames the mark. The home screen icons show it at the size
//      the owner saw. The Android adaptive icon and the maskable web icon
//      show it smaller, so the whole horse sits inside the circle every
//      launcher shape keeps. The splash is the home screen icon, rounded,
//      on the splash colour.
//
// Web icons are palette PNGs (256 colours, dithered): visually lossless for
// this artwork and about a quarter of the size, which matters because the
// service worker precaches them on every install.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import sharp from 'sharp'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '..')
const SOURCE = resolve(rootDir, 'design', 'icon-source.png')
const SOURCE_SIZE = 1254

// The glass panel in source pixels: a rounded square 158 to 162 px in from
// each edge with corners about 110 px round, darker for its last few dozen
// px where its own bevel shades it. The kept area stops well inside that
// and fades out over FEATHER px. The fill outside grows smoothly out of a
// clean band of the panel further in still (FILL_BAND), leaving out any
// copper, so the panel's own tones run to the edges with no ring or rays.
const KEEP = { inset: 200, radius: 70 }
const FEATHER = 36
const FILL_BAND = { outer: { inset: 232, radius: 38 }, inner: { inset: 246, radius: 24 } }
const FILL_GRAIN = 1.5

// Where each icon looks, in source pixels. HOME is what the owner saw on
// the mockup. SAFE fits the horse inside Android's 66 dp safe circle (of
// 108 dp), with 4 percent to spare, which also clears the 40 percent circle
// a maskable web icon keeps.
const HOME = { cx: 627, cy: 627, size: 892 }
const SAFE = { cx: 640, cy: 624.5, size: 1682 }

const WEB = resolve(rootDir, 'public')
const PHONE = resolve(rootDir, 'mobile', 'assets')

const TARGETS = [
  { out: resolve(WEB, 'icon-192.png'), frame: HOME, size: 192, kind: 'web' },
  { out: resolve(WEB, 'icon-512.png'), frame: HOME, size: 512, kind: 'web' },
  { out: resolve(WEB, 'apple-touch-icon.png'), frame: HOME, size: 180, kind: 'web' },
  { out: resolve(WEB, 'icon-maskable-512.png'), frame: SAFE, size: 512, kind: 'web' },
  // The App Store refuses an icon with transparency.
  { out: resolve(PHONE, 'icon.png'), frame: HOME, size: 1024, kind: 'opaque' },
  { out: resolve(PHONE, 'adaptive-icon.png'), frame: SAFE, size: 1024, kind: 'opaque' },
  // Rounded like a home screen icon (iOS corners are about 22.37 percent).
  { out: resolve(PHONE, 'splash-icon.png'), frame: HOME, size: 1024, kind: 'rounded', corner: 0.2237 }
]

/** Gold to copper, in place, on RGBA bytes. */
function goldToCopper(px) {
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
    if (mx === mn) continue
    const l = (mx + mn) / 2
    const d = mx - mn
    const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60
    if (s < 0.12 || h < 15 || h > 65) continue
    const nh = h - 33, ns = Math.min(1, s * 1.05), nl = l * 0.9
    const q = nl < 0.5 ? nl * (1 + ns) : nl + ns - nl * ns
    const p = 2 * nl - q
    const channel = (t) => {
      t = ((t + 360) % 360) / 360
      if (t < 1 / 6) return p + (q - p) * 6 * t
      if (t < 1 / 2) return q
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
      return p
    }
    px[i] = Math.round(channel(nh + 120) * 255)
    px[i + 1] = Math.round(channel(nh) * 255)
    px[i + 2] = Math.round(channel(nh - 120) * 255)
  }
}

/** Signed distance from (x, y) to a rounded square inside the source: negative inside. */
function roundedDistance(x, y, { inset, radius }) {
  const lo = inset + radius
  const hi = SOURCE_SIZE - inset - radius
  const qx = Math.min(Math.max(x, lo), hi)
  const qy = Math.min(Math.max(y, lo), hi)
  const dx = x - qx, dy = y - qy
  if (dx !== 0 || dy !== 0) return Math.hypot(dx, dy) - radius
  return -Math.min(x - inset, y - inset, SOURCE_SIZE - inset - x, SOURCE_SIZE - inset - y)
}

/**
 * Fills every pixel with weight below 1 from the weighted ones around it,
 * smoothly at every distance (pull push: average down a pyramid, then
 * blend back up). color holds RGB floats, weight 0 to 1.
 */
function pullPush(color, weight, size) {
  const levels = [{ c: Float32Array.from(color, (v, i) => v * weight[Math.floor(i / 3)]), w: Float32Array.from(weight), n: size }]
  while (levels[levels.length - 1].n > 1) {
    const { c, w, n } = levels[levels.length - 1]
    const m = Math.ceil(n / 2)
    const cc = new Float32Array(m * m * 3)
    const cw = new Float32Array(m * m)
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < m; i++) {
        let sw = 0, r = 0, g = 0, b = 0
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const x = 2 * i + dx, y = 2 * j + dy
            if (x >= n || y >= n) continue
            const k = y * n + x
            sw += w[k]; r += c[3 * k]; g += c[3 * k + 1]; b += c[3 * k + 2]
          }
        }
        const k = j * m + i
        const cap = Math.min(1, sw)
        const scale = sw > 0 ? cap / sw : 0
        cw[k] = cap; cc[3 * k] = r * scale; cc[3 * k + 1] = g * scale; cc[3 * k + 2] = b * scale
      }
    }
    levels.push({ c: cc, w: cw, n: m })
  }
  const top = levels[levels.length - 1]
  let full = Float32Array.from([0, 1, 2].map((ch) => (top.w[0] > 0 ? top.c[ch] / top.w[0] : 0)))
  for (let l = levels.length - 2; l >= 0; l--) {
    const { c, w, n } = levels[l]
    const m = levels[l + 1].n
    const next = new Float32Array(n * n * 3)
    for (let y = 0; y < n; y++) {
      const fy = Math.min(m - 1, Math.max(0, (y + 0.5) / 2 - 0.5))
      const y0 = Math.floor(fy), y1 = Math.min(m - 1, y0 + 1), ty = fy - y0
      for (let x = 0; x < n; x++) {
        const fx = Math.min(m - 1, Math.max(0, (x + 0.5) / 2 - 0.5))
        const x0 = Math.floor(fx), x1 = Math.min(m - 1, x0 + 1), tx = fx - x0
        const k = y * n + x
        for (let ch = 0; ch < 3; ch++) {
          const a = full[3 * (y0 * m + x0) + ch] * (1 - tx) + full[3 * (y0 * m + x1) + ch] * tx
          const b = full[3 * (y1 * m + x0) + ch] * (1 - tx) + full[3 * (y1 * m + x1) + ch] * tx
          next[3 * k + ch] = c[3 * k + ch] + (1 - w[k]) * (a * (1 - ty) + b * ty)
        }
      }
    }
    full = next
  }
  return full
}

/** True for the copper the mark is made of, so the fill leaves it out. */
function isCopper(r, g, b) {
  return r - b > 30 && r > 70
}

/** Fine grain for the fill, the same at the same source pixel in every icon. */
function grain(x, y) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  const u1 = ((h >>> 0) & 0xffff) / 0xffff
  const u2 = ((h >>> 16) & 0xffff) / 0xffff
  return (u1 + u2 - 1) * FILL_GRAIN * 2.45
}

/** The copper, frameless picture over one frame, at source resolution. */
function render(copper, frame) {
  const size = Math.round(frame.size)
  const left = frame.cx - frame.size / 2
  const top = frame.cy - frame.size / 2
  const color = new Float32Array(size * size * 3)
  const weight = new Float32Array(size * size)
  const inSource = (x, y) => x >= 0 && y >= 0 && x < SOURCE_SIZE && y < SOURCE_SIZE
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      const x = left + u + 0.5, y = top + v + 0.5
      if (!inSource(x, y)) continue
      if (roundedDistance(x, y, FILL_BAND.outer) > 0 || roundedDistance(x, y, FILL_BAND.inner) <= 0) continue
      const si = (Math.floor(y) * SOURCE_SIZE + Math.floor(x)) * 4
      if (isCopper(copper[si], copper[si + 1], copper[si + 2])) continue
      const k = v * size + u
      weight[k] = 1
      color[3 * k] = copper[si]; color[3 * k + 1] = copper[si + 1]; color[3 * k + 2] = copper[si + 2]
    }
  }
  const fill = pullPush(color, weight, size)
  const out = Buffer.alloc(size * size * 4)
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      const x = left + u + 0.5, y = top + v + 0.5
      const keep = inSource(x, y) ? Math.min(1, Math.max(0, -roundedDistance(x, y, KEEP) / FEATHER)) : 0
      const k = v * size + u
      const o = k * 4
      const n = grain(x, y) * (1 - keep)
      const si = keep > 0 ? (Math.floor(y) * SOURCE_SIZE + Math.floor(x)) * 4 : 0
      for (let c = 0; c < 3; c++) {
        const panel = keep > 0 ? copper[si + c] : 0
        out[o + c] = Math.round(Math.min(255, Math.max(0, panel * keep + fill[3 * k + c] * (1 - keep) + n)))
      }
      out[o + 3] = 255
    }
  }
  return { out, size }
}

/** Clears the corners outside a rounded square, with a soft edge. */
function roundCorners(px, size, corner) {
  const r = corner * size
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      const x = u + 0.5, y = v + 0.5
      const qx = Math.min(Math.max(x, r), size - r)
      const qy = Math.min(Math.max(y, r), size - r)
      const d = Math.hypot(x - qx, y - qy) - r
      const a = Math.min(1, Math.max(0, 0.5 - d))
      px[(v * size + u) * 4 + 3] = Math.round(a * 255)
    }
  }
}

async function main() {
  const { data, info } = await sharp(await readFile(SOURCE)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  if (info.width !== SOURCE_SIZE || info.height !== SOURCE_SIZE) {
    throw new Error(`design/icon-source.png is ${info.width} x ${info.height}; this script measures a ${SOURCE_SIZE} px source`)
  }
  goldToCopper(data)

  const rendered = new Map()
  for (const frame of [HOME, SAFE]) rendered.set(frame, render(data, frame))

  for (const t of TARGETS) {
    const { out, size: from } = rendered.get(t.frame)
    let img = sharp(out, { raw: { width: from, height: from, channels: 4 } }).resize(t.size, t.size, { kernel: 'lanczos3' })
    if (t.kind === 'rounded') {
      const px = await img.raw().toBuffer()
      roundCorners(px, t.size, t.corner)
      img = sharp(px, { raw: { width: t.size, height: t.size, channels: 4 } }).png({ compressionLevel: 9 })
    } else if (t.kind === 'opaque') {
      img = img.removeAlpha().png({ compressionLevel: 9 })
    } else {
      img = img.removeAlpha().png({ palette: true, quality: 90, effort: 10, compressionLevel: 9 })
    }
    const buf = await img.toBuffer()
    await writeFile(t.out, buf)
    console.log(`wrote ${t.out.slice(rootDir.length + 1)} (${t.size} x ${t.size}, ${buf.length} bytes)`)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
