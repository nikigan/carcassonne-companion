import type { GameState, Player } from '../types'
import type { Lang } from '../lang'
import { DEFAULT_COLORS, type ColorKey } from '../colors'
import { EXPANSIONS, type ExpansionId } from '../expansions'

/**
 * How a player can be addressed by color.
 *
 * Either one of the picker's swatches — a `ColorKey`, which `terms.ts` has a
 * spoken word for in both languages — or the raw `#rrggbb` the player chose
 * from the custom input, which it does not. A hex is passed through verbatim
 * and the extraction model reads it: it already knows `#fc9803` is orange, and
 * the alternative was to name custom colors ourselves by distance to the
 * nearest swatch, which cannot express a color the palette does not have. A
 * purple would come out "blue" — the word the player who actually picked blue
 * owns — so the two would be indistinguishable exactly when telling them apart
 * matters.
 *
 * The `#` is the discriminator; no `ColorKey` starts with one.
 */
export type VoiceColor = ColorKey | `#${string}`

export const isCustomColor = (c: VoiceColor): c is `#${string}` => c.startsWith('#')

export interface VoicePlayerRef {
  /** A short synthetic handle (`p1`…`pN`), not the real uid. Cheaper as a
   *  schema enum value, and nothing local leaks into the request. */
  ref: string
  name: string
  /** Null when color cannot single this player out — see `colorWords`. */
  color: VoiceColor | null
}

/** The slice of GameState the STT vocabulary and the response schema need. */
export interface VoiceContext {
  lang: Lang
  endgame: boolean
  players: VoicePlayerRef[]
  expansions: ExpansionId[]
}

const refFor = (index: number) => `p${index + 1}`

const paletteKeyOf = (hex: string): ColorKey | null =>
  DEFAULT_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.key ?? null

/**
 * How each player is addressed by color, positionally.
 *
 * A swatch becomes its key, so the prompt can print the word for it and STT
 * can be biased toward hearing that word. Anything else stays a hex for the
 * model to read.
 *
 * Two players on the SAME color are then blanked, both of them. Color no
 * longer picks either one out, and a guess between them puts points on the
 * wrong scoreboard — this feature's worst failure. Falling back to their names
 * costs only that one word. Two players on two different customs are fine and
 * are left alone: distinct hexes are distinct colors, which is the whole point
 * of sending the hex.
 */
function colorWords(players: Player[]): (VoiceColor | null)[] {
  const shown = players.map(
    (p): VoiceColor => paletteKeyOf(p.color) ?? (p.color.toLowerCase() as `#${string}`),
  )
  const holders = new Map<VoiceColor, number>()
  for (const c of shown) holders.set(c, (holders.get(c) ?? 0) + 1)
  return shown.map((c) => (holders.get(c) === 1 ? c : null))
}

/**
 * The active expansions, ordered by `EXPANSIONS` so the prompt and the schema
 * are byte-stable across requests. Shared with `normalize.ts` so the gating it
 * validates against can never drift from the gating the model was given.
 */
export function activeExpansions(state: GameState): ExpansionId[] {
  return EXPANSIONS.filter((e) => state.expansions[e.id]).map((e) => e.id)
}

export function buildVoiceContext(state: GameState, lang: Lang): VoiceContext {
  const colors = colorWords(state.players)
  return {
    lang,
    endgame: Boolean(state.endgame),
    players: state.players.map((p, i) => ({
      ref: refFor(i), name: p.name, color: colors[i] ?? null,
    })),
    expansions: activeExpansions(state),
  }
}

/** The inverse of `buildVoiceContext`'s ref assignment. Kept here so the two
 *  can never drift apart. */
export function playerRefs(state: GameState): Map<string, string> {
  return new Map(state.players.map((p, i) => [refFor(i), p.id]))
}
