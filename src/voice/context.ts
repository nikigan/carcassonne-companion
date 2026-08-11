import type { GameState } from '../types'
import type { Lang } from '../lang'
import { DEFAULT_COLORS, type ColorKey } from '../colors'
import { EXPANSIONS, type ExpansionId } from '../expansions'

export interface VoicePlayerRef {
  /** A short synthetic handle (`p1`…`pN`), not the real uid. Cheaper as a
   *  schema enum value, and nothing local leaks into the request. */
  ref: string
  name: string
  /** Null when the player picked a custom hex outside the palette — they can
   *  then only be addressed by name. */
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

const colorKeyOf = (hex: string): ColorKey | null =>
  DEFAULT_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.key ?? null

/**
 * The active expansions, ordered by `EXPANSIONS` so the prompt and the schema
 * are byte-stable across requests. Shared with `normalize.ts` so the gating it
 * validates against can never drift from the gating the model was given.
 */
export function activeExpansions(state: GameState): ExpansionId[] {
  return EXPANSIONS.filter((e) => state.expansions[e.id]).map((e) => e.id)
}

export function buildVoiceContext(state: GameState, lang: Lang): VoiceContext {
  return {
    lang,
    endgame: Boolean(state.endgame),
    players: state.players.map((p, i) => ({
      ref: refFor(i), name: p.name, color: colorKeyOf(p.color),
    })),
    expansions: activeExpansions(state),
  }
}

/** The inverse of `buildVoiceContext`'s ref assignment. Kept here so the two
 *  can never drift apart. */
export function playerRefs(state: GameState): Map<string, string> {
  return new Map(state.players.map((p, i) => [refFor(i), p.id]))
}
