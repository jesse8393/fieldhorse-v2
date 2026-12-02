import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

// Owner call 9 (2026-12-02, finding native-feel-18): the icon people tap
// was a gold horse inside its own painted frame, while the app that opens
// is copper. The owner chose the horse in copper, full bleed with no
// painted frame so the phone rounds it, and the shell's own spinner,
// button and notification tint in the app's copper accent. One mark,
// everywhere: the phone app's icon, adaptive icon and splash, and the web
// app's home screen icons. scripts/build-icons.mjs makes them all.

const ROOT = process.cwd()
const ACCENT = '#AD4029'
const OLD_GOLD = /#C9963A/i

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  const channel = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function hsl(r: number, g: number, b: number) {
  const R = r / 255, G = g / 255, B = b / 255
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B)
  const l = (mx + mn) / 2
  if (mx === mn) return { h: 0, s: 0, l }
  const d = mx - mn
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  let h = mx === R ? (G - B) / d + (G < B ? 6 : 0) : mx === G ? (B - R) / d + 2 : (R - G) / d + 4
  h *= 60
  return { h, s, l }
}

type Px = { r: number; g: number; b: number; a: number; x: number; y: number }

async function pixels(rel: string) {
  const { data, info } = await sharp(join(ROOT, rel)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const meta = await sharp(join(ROOT, rel)).metadata()
  const at = (x: number, y: number): Px => {
    const i = (y * info.width + x) * 4
    return { r: data[i], g: data[i + 1], b: data[i + 2], a: data[i + 3], x, y }
  }
  const all: Px[] = []
  for (let y = 0; y < info.height; y += 2) for (let x = 0; x < info.width; x += 2) all.push(at(x, y))
  return { width: info.width, height: info.height, channels: meta.channels, hasAlpha: meta.hasAlpha, at, all }
}

// Brushed gold: a warm yellow, well saturated (the artwork sits near 0.55),
// neither dark nor a pale glint.
const isGold = ({ r, g, b, a }: Px) => {
  const { h, s, l } = hsl(r, g, b)
  return a > 0 && h >= 32 && h <= 60 && s > 0.4 && l > 0.2 && l < 0.85
}
// Copper: the red orange of the accent.
const isCopper = ({ r, g, b, a }: Px) => {
  const { h, s, l } = hsl(r, g, b)
  return a > 0 && (h <= 22 || h >= 350) && s > 0.3 && l > 0.2 && l < 0.85
}
const isWarm = (p: Px) => isGold(p) || isCopper(p)

type Img = Awaited<ReturnType<typeof pixels>>

function edgeStrip(img: Img, depth: number) {
  return img.all.filter(({ x, y }) => x < depth || y < depth || x >= img.width - depth || y >= img.height - depth)
}

// A painted frame is a line running along the edge: from the edge inward
// the brightness jumps where the line starts and ends. Averaged along the
// middle half of each side, and along each corner's diagonal, a frameless
// icon changes gently. Returns the largest step between neighbours, 0 to
// 255: the frameless icons measure 4 to 11, the gold badge 87 to 176, and
// the copper badge with only its frame arcs left at the corners 123.
function sharpestEdgeStep(img: Img, depth: number) {
  const lum = (p: Px) => 0.2126 * p.r + 0.7152 * p.g + 0.0722 * p.b
  const n = img.width
  const along = Array.from({ length: Math.floor(n / 2) }, (_, i) => Math.floor(n / 4) + i)
  const sides = [
    (k: number) => along.map((i) => img.at(i, k)),
    (k: number) => along.map((i) => img.at(i, n - 1 - k)),
    (k: number) => along.map((i) => img.at(k, i)),
    (k: number) => along.map((i) => img.at(n - 1 - k, i)),
    (k: number) => [img.at(k, k)],
    (k: number) => [img.at(n - 1 - k, k)],
    (k: number) => [img.at(k, n - 1 - k)],
    (k: number) => [img.at(n - 1 - k, n - 1 - k)]
  ]
  let worst = 0
  for (const side of sides) {
    const profile = Array.from({ length: depth }, (_, k) => {
      const line = side(k)
      return line.reduce((sum, p) => sum + lum(p), 0) / line.length
    })
    for (let k = 1; k < profile.length; k++) worst = Math.max(worst, Math.abs(profile[k] - profile[k - 1]))
  }
  return worst
}

describe('the shell wears the app accent', () => {
  const index = readFileSync(join(ROOT, 'mobile/app/index.tsx'), 'utf8')
  const app = JSON.parse(readFileSync(join(ROOT, 'mobile/app.json'), 'utf8'))

  it('spinner, No signal button and notification tint are copper', () => {
    expect(index).not.toMatch(OLD_GOLD)
    expect(index).toMatch(/<ActivityIndicator color="#AD4029"/)
    expect(index).toMatch(/button: \{[^}]*backgroundColor: '#AD4029'/)
    const notifications = app.expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-notifications')
    expect(notifications[1].color).toBe(ACCENT)
  })

  it('the Try again label reads on copper', () => {
    const ink = index.match(/buttonText: \{[^}]*color: '(#[0-9A-Fa-f]{6})'/)?.[1]
    expect(ink).toBeTruthy()
    expect(ratio(ink as string, ACCENT)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('one copper horse on every icon', () => {
  it('the home screen icon is a full bleed square with no frame and no gold', async () => {
    const img = await pixels('mobile/assets/icon.png')
    expect([img.width, img.height]).toEqual([1024, 1024])
    // The App Store refuses an icon with transparency.
    expect(img.hasAlpha).toBe(false)
    expect(img.all.filter(isGold)).toHaveLength(0)
    expect(img.all.filter(isCopper).length).toBeGreaterThan(20_000)
    expect(edgeStrip(img, 48).filter(isWarm)).toHaveLength(0)
    // Diagonals reach about 140 px in, past where a frame's corner bends.
    expect(sharpestEdgeStep(img, 100)).toBeLessThan(30)
  })

  it('the Android adaptive icon fills its layer and keeps the horse in the safe zone', async () => {
    const img = await pixels('mobile/assets/adaptive-icon.png')
    expect([img.width, img.height]).toEqual([1024, 1024])
    expect(img.at(0, 0).a).toBe(255)
    expect(img.at(1023, 1023).a).toBe(255)
    expect(img.all.filter(isGold)).toHaveLength(0)
    const copper = img.all.filter(isCopper)
    expect(copper.length).toBeGreaterThan(5_000)
    // Android shows the middle 72 of 108 dp and keeps a 66 dp circle safe.
    const safe = 1024 * (33 / 108)
    const far = Math.max(...copper.map(({ x, y }) => Math.hypot(x - 511.5, y - 511.5)))
    expect(far).toBeLessThanOrEqual(safe)
  })

  const splashPlugin = () => {
    const app = JSON.parse(readFileSync(join(ROOT, 'mobile/app.json'), 'utf8'))
    return app.expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-splash-screen')[1]
  }

  it('the splash shows the same icon, rounded, on the splash colour', async () => {
    const config = splashPlugin()
    expect(config.backgroundColor).toBe('#141414')
    expect(config.image).toBe('./assets/splash-icon.png')
    const img = await pixels('mobile/assets/splash-icon.png')
    expect([img.width, img.height]).toEqual([1024, 1024])
    expect(img.at(0, 0).a).toBe(0)
    expect(img.at(512, 512).a).toBe(255)
    expect(img.all.filter(isGold)).toHaveLength(0)
    // Pixel for pixel the home screen icon wherever the splash is opaque,
    // so a frame or another mark cannot come back on the splash alone.
    const icon = await pixels('mobile/assets/icon.png')
    const opaque = img.all.filter((p) => p.a === 255)
    expect(opaque.length).toBeGreaterThan(img.all.length * 0.9)
    const diff = opaque.reduce((sum, p) => {
      const q = icon.at(p.x, p.y)
      return sum + Math.abs(p.r - q.r) + Math.abs(p.g - q.g) + Math.abs(p.b - q.b)
    }, 0) / (opaque.length * 3)
    expect(diff).toBeLessThan(3)
  })

  // Android 12 and later draw the splash icon on a 288 dp canvas and show
  // only the middle circle, 192 dp across. The whole horse must sit inside.
  it('on Android the splash circle keeps the whole horse', async () => {
    const config = { ...splashPlugin(), ...splashPlugin().android }
    const file = String(config.image).replace(/^\.\//, 'mobile/')
    const img = await pixels(file)
    const copper = img.all.filter(isCopper)
    expect(copper.length).toBeGreaterThan(5_000)
    const far = Math.max(...copper.map(({ x, y }) => Math.hypot(x - (img.width - 1) / 2, y - (img.height - 1) / 2)))
    expect((far / img.width) * config.imageWidth).toBeLessThanOrEqual(96)
  })

  it('the web app home screen icons match', async () => {
    for (const [file, size] of [['public/icon-192.png', 192], ['public/icon-512.png', 512], ['public/apple-touch-icon.png', 180]] as const) {
      const img = await pixels(file)
      expect([img.width, img.height], file).toEqual([size, size])
      expect(img.at(0, 0).a, file).toBe(255)
      expect(img.all.filter(isGold), file).toHaveLength(0)
      expect(img.all.filter(isCopper).length, file).toBeGreaterThan(size * size * 0.02)
      expect(edgeStrip(img, Math.round(size * 0.047)).filter(isWarm), file).toHaveLength(0)
      expect(sharpestEdgeStep(img, Math.round(size * 0.1)), file).toBeLessThan(30)
    }
    // The maskable icon keeps the horse inside the 40% safe circle.
    const mask = await pixels('public/icon-maskable-512.png')
    const copper = mask.all.filter(isCopper)
    expect(copper.length).toBeGreaterThan(1_000)
    expect(Math.max(...copper.map(({ x, y }) => Math.hypot(x - 255.5, y - 255.5)))).toBeLessThanOrEqual(512 * 0.4)
  })
})
