import type { GameState, Player } from '../types'
import type { Lang } from '../lang'
import { DEFAULT_COLORS, nearestColorKey, type ColorKey } from '../colors'
import { EXPANSIONS, type ExpansionId } from '../expansions'

export interface VoicePlayerRef {
  /** A short synthetic handle (`p1`…`pN`), not the real uid. Cheaper as a
   *  schema enum value, and nothing local leaks into the request. */
  ref: string
  name: string
  /** The color word that identifies this player — the palette key they picked,
   *  or the nearest one to their custom hex. Null when no word identifies them
   *  ALONE, since an ambiguous word is worse than none. See `colorWords`. */
  color: ColorKey | null
}

/** The slice of GameState the STT vocabulary and the response schema need. */
export interface VoiceContext {
  lang: Lang
  endgame: boolean
  players: VoicePlayerRef[]
  expansions: ExpansionId[]
}

const refFor = (index: number) => `p${index + 1}`

const exactKeyOf = (hex: string): ColorKey | null =>
  DEFAULT_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.key ?? null

/**
 * The color word for each player, positionally.
 *
 * A word only earns its place if it points at exactly one player — the LLM
 * picks a `ref` from it and STT is biased toward hearing it — so this is an
 * assignment across the whole roster, not a per-player lookup:
 *
 * 1. A palette hex claims its own key.
 * 2. A custom hex claims `nearestColorKey`, so «фиолетовый» can reach a player
 *    on a purple — but never a key an exact pick already holds, or a lookalike
 *    would take «красный» away from the player who literally chose red.
 * 3. A key two players still share is dropped from both. Guessing between them
 *    would put points on the wrong scoreboard, which is this feature's worst
 *    failure; falling back to their names costs only that one word.
 */
function colorWords(players: Player[]): (ColorKey | null)[] {
  const exact = players.map((p) => exactKeyOf(p.color))
  const taken = new Set(exact.filter((k) => k !== null))
  const keys = players.map((p, i) => {
    const own = exact[i]
    if (own) return own
    const near = nearestColorKey(p.color)
    return taken.has(near) ? null : near
  })

  const holders = new Map<ColorKey, number>()
  for (const k of keys) if (k) holders.set(k, (holders.get(k) ?? 0) + 1)
  return keys.map((k) => (k && holders.get(k) === 1 ? k : null))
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
