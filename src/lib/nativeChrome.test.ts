import { describe, expect, it } from 'vitest'
import { colorUnder, isDark, parseColor, toneOf } from './nativeChrome.ts'

// Inside the phone app the status bar (clock, signal, battery) is drawn
// over the top of the page. The page works out whether that strip is dark
// or light from what is painted there, and tells the app (a 'chrome'
// message), so the clock is always readable.

describe('parseColor', () => {
  it('reads the colours a browser reports', () => {
    expect(parseColor('rgb(32, 32, 32)')).toEqual({ r: 32, g: 32, b: 32, a: 1 })
    expect(parseColor('rgba(32, 32, 32, 0.97)')).toEqual({ r: 32, g: 32, b: 32, a: 0.97 })
    expect(parseColor('rgb(255 255 255 / 50%)')).toEqual({ r: 255, g: 255, b: 255, a: 0.5 })
    expect(parseColor('color(srgb 1 0.5 0 / 0.25)')).toEqual({ r: 255, g: 128, b: 0, a: 0.25 })
    expect(parseColor('color(srgb 0.0784 0.0784 0.0784)')).toEqual({ r: 20, g: 20, b: 20, a: 1 })
  })

  it('reads nothing from what is not a colour', () => {
    expect(parseColor('transparent')).toBeNull()
    expect(parseColor('none')).toBeNull()
    expect(parseColor('')).toBeNull()
  })
})

describe('isDark', () => {
  it('calls the app header, Sign in and the splash dark', () => {
    expect(isDark({ r: 32, g: 32, b: 32, a: 1 })).toBe(true)
    expect(isDark({ r: 20, g: 20, b: 20, a: 1 })).toBe(true)
  })

  it('calls paper and plaster light', () => {
    expect(isDark({ r: 255, g: 255, b: 255, a: 1 })).toBe(false)
    expect(isDark({ r: 246, g: 244, b: 239, a: 1 })).toBe(false)
  })

  it('picks the clock colour that reads better on a mid tone', () => {
    // Brushed gold: a dark clock has more contrast on it than a light one.
    expect(isDark({ r: 201, g: 150, b: 58, a: 1 })).toBe(false)
    // Clay red: a light clock has more.
    expect(isDark({ r: 168, g: 62, b: 40, a: 1 })).toBe(true)
  })
})

describe('colorUnder', () => {
  const none = { color: 'rgba(32, 32, 32, 0)', image: 'none', picture: false }

  it('takes the first solid layer from the top', () => {
    expect(colorUnder([none, { ...none, color: 'rgba(32, 32, 32, 0.97)' }, { ...none, color: 'rgb(255, 255, 255)' }]))
      .toMatchObject({ r: 32, g: 32, b: 32 })
  })

  it('looks through a clear layer to the page behind it', () => {
    expect(colorUnder([none, none, { ...none, color: 'rgb(255, 255, 255)' }])).toEqual({ r: 255, g: 255, b: 255, a: 1 })
  })

  it('mixes a veil with what is behind it', () => {
    const mixed = colorUnder([{ ...none, color: 'rgba(20, 20, 20, 0.5)' }, { ...none, color: 'rgb(255, 255, 255)' }])
    expect(mixed).toMatchObject({ r: 138, g: 138, b: 138 })
  })

  it('reads the top of a gradient', () => {
    const gradient = { ...none, image: 'linear-gradient(rgb(20, 20, 20) 0%, rgba(20, 20, 20, 0) 100%)' }
    expect(colorUnder([gradient, { ...none, color: 'rgb(255, 255, 255)' }])).toEqual({ r: 20, g: 20, b: 20, a: 1 })
  })

  it('puts a gradient over the same element\'s colour', () => {
    const both = { color: 'rgb(255, 255, 255)', image: 'linear-gradient(rgba(20, 20, 20, 0.97), rgb(20, 20, 20))', picture: false }
    expect(colorUnder([both])).toEqual({ r: 20, g: 20, b: 20, a: 1 })
  })

  it('counts a photo as dark: the app draws its own dark veil and light controls over photos', () => {
    expect(isDark(colorUnder([{ ...none, picture: true }, { ...none, color: 'rgb(255, 255, 255)' }])!)).toBe(true)
    expect(isDark(colorUnder([{ ...none, image: 'url("https://x.test/a.jpg")' }, { ...none, color: 'rgb(255, 255, 255)' }])!)).toBe(true)
  })

  it('has no answer when nothing is painted there', () => {
    expect(colorUnder([none, none])).toBeNull()
    expect(colorUnder([])).toBeNull()
  })
})

describe('toneOf', () => {
  const none = { color: 'rgba(32, 32, 32, 0)', image: 'none', picture: false }

  it('says dark or light for what is painted', () => {
    expect(toneOf([{ ...none, color: 'rgba(32, 32, 32, 0.97)' }], 'light')).toBe('dark')
    expect(toneOf([{ ...none, color: 'rgb(255, 255, 255)' }], 'dark')).toBe('light')
  })

  it('falls back to the theme when nothing is painted', () => {
    expect(toneOf([none], 'dark')).toBe('dark')
    expect(toneOf([none], 'light')).toBe('light')
  })
})
