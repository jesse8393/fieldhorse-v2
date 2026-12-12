import { describe, expect, it } from 'vitest'
import { logoBackdrop, logoInkMode, inkRecolor } from './logoContrast.ts'
import { DOC_COLORS, hexToRgb } from '../components/documents/tokens.ts'

describe('document logo contrast', () => {
  it('backs transparent white marks with ink', () => {
    expect(logoBackdrop(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0]))).toBe(DOC_COLORS.ink)
  })
  it('backs transparent dark marks with paper', () => {
    expect(logoBackdrop(new Uint8ClampedArray([20, 20, 20, 255, 0, 0, 0, 0]))).toBe(DOC_COLORS.paper)
  })
  it('does not count transparent RGB pixels as visible logo artwork', () => {
    expect(logoBackdrop(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(DOC_COLORS.ink)
  })
  it('preserves opaque logo backgrounds and empty images', () => {
    expect(logoBackdrop(new Uint8ClampedArray([255, 255, 255, 255, 20, 20, 20, 255]))).toBeNull()
    expect(logoBackdrop(new Uint8ClampedArray([0, 0, 0, 0]))).toBeNull()
    expect(logoBackdrop(new Uint8ClampedArray())).toBeNull()
  })
})

describe('light single-colour logos print as ink', () => {
  // 2x2 images, RGBA.
  const white = [255, 255, 255, 255]
  const clear = [0, 0, 0, 0]
  const black = [0, 0, 0, 255]
  it('repaints a white wordmark on transparent as ink', () => {
    const px = new Uint8ClampedArray([...white, ...clear, ...clear, ...white])
    expect(logoInkMode(px, 2)).toBe('transparent')
    inkRecolor(px, 'transparent')
    expect(Array.from(px.slice(0, 4))).toEqual([...hexToRgb(DOC_COLORS.ink), 255])
    expect(px[7]).toBe(0)
  })
  it('lifts a white wordmark off its own black box', () => {
    const px = new Uint8ClampedArray([...black, ...black, ...black, ...black, ...white, ...black, ...black, ...black, ...black])
    expect(logoInkMode(px, 3)).toBe('plate')
    inkRecolor(px, 'plate')
    expect(px[3]).toBe(0)
    expect(px[16 + 3]).toBe(255)
  })
  it('keeps a white wordmark on a dark brand colour plate as it is', () => {
    const teal = [23, 42, 45, 255]
    expect(logoInkMode(new Uint8ClampedArray([...teal, ...teal, ...teal, ...teal, ...white, ...teal, ...teal, ...teal, ...teal]), 3)).toBeNull()
  })
  it('leaves colour artwork, dark marks and light photos alone', () => {
    expect(logoInkMode(new Uint8ClampedArray([200, 40, 40, 255, ...clear]), 2)).toBeNull()
    expect(logoInkMode(new Uint8ClampedArray([20, 20, 20, 255, ...clear]), 2)).toBeNull()
    expect(logoInkMode(new Uint8ClampedArray([...white, ...black, ...black, ...white]), 2)).toBeNull()
  })
})
