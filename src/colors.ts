export type ColorKey =
  | 'red'
  | 'blue'
  | 'yellow'
  | 'green'
  | 'black'
  | 'pink'
  | 'gray'

/** The standard Carcassonne meeple colors plus the common expansion colors. */
export interface PaletteColor {
  key: ColorKey
  hex: string
}

export const DEFAULT_COLORS: PaletteColor[] = [
  { key: 'red', hex: '#D33A2C' },
  { key: 'blue', hex: '#2C6FD3' },
  { key: 'yellow', hex: '#F2C037' },
  { key: 'green', hex: '#3FA34D' },
  { key: 'black', hex: '#2B2B2B' },
  { key: 'pink', hex: '#E86AA6' },
  { key: 'gray', hex: '#9AA0A6' },
]

/** `#rgb` / `#rrggbb`, with or without the hash, as 0–255 channels. */
function channels(hex: string): [number, number, number] {
  const c = hex.replace('#', '')
  const full =
    c.length === 3
      ? c
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : c
  return [
    parseInt(full.slice(0, 2), 16) || 0,
    parseInt(full.slice(2, 4), 16) || 0,
    parseInt(full.slice(4, 6), 16) || 0,
  ]
}

/**
 * Returns a readable text color (black or white) for a given background hex,
 * based on perceived luminance.
 */
export function contrastText(hex: string): string {
  const [r, g, b] = channels(hex)
  // Perceived luminance (sRGB weighting)
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.6 ? '#1a1a1a' : '#ffffff'
}

/** Picks the first palette color not already used by a player. */
export function nextAvailableColor(usedHexes: string[]): string {
  const used = new Set(usedHexes.map((h) => h.toLowerCase()))
  const free = DEFAULT_COLORS.find((c) => !used.has(c.hex.toLowerCase()))
  return free ? free.hex : DEFAULT_COLORS[0].hex
}

/**
 * OKLab (Björn Ottosson, 2020). Perceptually uniform, so plain Euclidean
 * distance in it is a usable stand-in for "how different do these two look" —
 * which sRGB distance is not (it puts #000 and #00F further apart than #F00
 * and #FF8000, which no eye agrees with).
 */
function oklab(hex: string): [number, number, number] {
  const linear = (v: number) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = channels(hex).map(linear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/**
 * Below this OKLab chroma a color reads as a neutral — a gray, a white, a
 * near-black — rather than as a hue. `gray` itself sits at ~0.012 and the five
 * hued palette entries all sit above 0.14, so the band is wide and nothing in
 * the palette is near the edge of it.
 */
const NEUTRAL_CHROMA = 0.04

/**
 * How much lightness counts against hue and saturation. A color keeps its
 * NAME across a change in lightness far better than across a change in hue —
 * a pale red is still "red", a dark yellow is still "yellow" — so equal
 * weighting is wrong for naming even though OKLab is perceptually uniform for
 * *difference*. Unweighted, lightness swamped everything light: cyan and pale
 * pink both came out `yellow`, purely because `yellow` is the palette's
 * lightest hue. Halving it is enough; the neutral band is unaffected, since
 * there lightness is the only axis that differs at all and scaling it moves
 * every candidate equally.
 */
const LIGHTNESS_WEIGHT = 0.5

const chroma = ([, a, b]: [number, number, number]) => Math.hypot(a, b)

/**
 * The palette color a custom hex should be *called*.
 *
 * Distance is measured only within the matching band — neutral hexes against
 * the neutral palette entries (`black`, `gray`), hued ones against the rest.
 * Nearest-across-the-whole-palette would otherwise call a white meeple
 * "yellow"; a person looking at it would say "серый", or nothing at all.
 *
 * Total by construction: an empty band falls back to the whole palette, so a
 * later palette edit cannot make this return undefined.
 */
export function nearestColorKey(hex: string): ColorKey {
  const target = oklab(hex)
  const neutral = chroma(target) < NEUTRAL_CHROMA
  const band = DEFAULT_COLORS.filter(
    (c) => chroma(oklab(c.hex)) < NEUTRAL_CHROMA === neutral,
  )
  const candidates = band.length > 0 ? band : DEFAULT_COLORS

  let best = candidates[0]
  let bestDistance = Infinity
  for (const c of candidates) {
    const [L, a, b] = oklab(c.hex)
    const d = Math.hypot(
      (L - target[0]) * LIGHTNESS_WEIGHT,
      a - target[1],
      b - target[2],
    )
    if (d < bestDistance) {
      best = c
      bestDistance = d
    }
  }
  return best.key
}
