import { describe, expect, it } from 'vitest'
import {
  DEFAULT_COLORS,
  contrastText,
  nearestColorKey,
  nextAvailableColor,
} from './colors'

describe('nearestColorKey', () => {
  it('maps every palette hex to its own key', () => {
    for (const c of DEFAULT_COLORS) {
      expect(nearestColorKey(c.hex), c.key).toBe(c.key)
    }
  })

  it('ignores case and an omitted hash', () => {
    expect(nearestColorKey('#e86aa6')).toBe('pink')
    expect(nearestColorKey('E86AA6')).toBe('pink')
  })

  it('expands 3-digit shorthand', () => {
    expect(nearestColorKey('#f00')).toBe('red')
    expect(nearestColorKey('#00f')).toBe('blue')
  })

  it('names a hue by the palette color it looks like', () => {
    expect(nearestColorKey('#FF8000')).toBe('red') // orange
    expect(nearestColorKey('#7B1E14')).toBe('red') // maroon
    expect(nearestColorKey('#8B4513')).toBe('red') // brown
    expect(nearestColorKey('#8000FF')).toBe('blue') // purple
    expect(nearestColorKey('#191970')).toBe('blue') // midnight blue
    expect(nearestColorKey('#008080')).toBe('green') // teal
    expect(nearestColorKey('#7CFC00')).toBe('green') // lawn green
    expect(nearestColorKey('#FFD700')).toBe('yellow') // gold
    expect(nearestColorKey('#FF1493')).toBe('pink') // deep pink
  })

  /**
   * The regression that forced `LIGHTNESS_WEIGHT`. `yellow` is the palette's
   * lightest hue, so with lightness weighted equally it won every light color
   * outright — pale pink and cyan both came out `yellow`.
   */
  it('names a light color by its hue, not by how light it is', () => {
    expect(nearestColorKey('#FFC0CB')).toBe('pink')
    expect(nearestColorKey('#40E0D0')).toBe('green') // turquoise
  })

  /**
   * The regression that forced the neutral band. Pure white is nearer to
   * `yellow` than to `gray` in raw OKLab, and no one calls a white meeple
   * yellow.
   */
  it('keeps neutrals among the neutrals, and tells them apart by lightness', () => {
    expect(nearestColorKey('#FFFFFF')).toBe('gray')
    expect(nearestColorKey('#F5F5F0')).toBe('gray')
    expect(nearestColorKey('#C0C0C0')).toBe('gray')
    expect(nearestColorKey('#444444')).toBe('black')
    expect(nearestColorKey('#000000')).toBe('black')
  })

  it('is total — every 6-digit hex gets a key', () => {
    for (let r = 0; r < 256; r += 51) {
      for (let g = 0; g < 256; g += 51) {
        for (let b = 0; b < 256; b += 51) {
          const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
          expect(DEFAULT_COLORS.some((c) => c.key === nearestColorKey(hex)), hex).toBe(true)
        }
      }
    }
  })
})

describe('contrastText', () => {
  it('picks dark text on light backgrounds and light text on dark ones', () => {
    expect(contrastText('#F2C037')).toBe('#1a1a1a')
    expect(contrastText('#2B2B2B')).toBe('#ffffff')
  })

  it('accepts 3-digit shorthand', () => {
    expect(contrastText('#fff')).toBe('#1a1a1a')
    expect(contrastText('#000')).toBe('#ffffff')
  })
})

describe('nextAvailableColor', () => {
  it('returns the first palette hex nobody has taken', () => {
    expect(nextAvailableColor(['#D33A2C', '#2c6fd3'])).toBe('#F2C037')
  })

  it('falls back to the first palette hex once every color is taken', () => {
    expect(nextAvailableColor(DEFAULT_COLORS.map((c) => c.hex))).toBe('#D33A2C')
  })
})
