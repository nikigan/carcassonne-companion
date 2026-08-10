import type { ScoreDescriptor } from '../types'
import type { ExpansionId } from '../expansions'

/**
 * Every intent the voice assistant can express, and the fields each one
 * carries. This single table drives three things — the JSON Schema handed to
 * the LLM, the validation in `normalize.ts`, and the inline editors on the
 * confirmation card — so a future expansion is one entry here plus its terms,
 * exactly as `EXPANSIONS` already drives the picker and the gating.
 */
export type VoiceKind =
  // `gold` and `goodsBonus` are excluded on purpose: those descriptors exist in
  // the log but are produced by the reducer's end-of-game payouts, never named
  // by a speaker.
  | Exclude<ScoreDescriptor['kind'], 'gold' | 'goodsBonus'>
  // Hands a player trade goods or ingots. Moves a counter, scores nothing.
  | 'token'

export interface EnumOption {
  value: string | number
  /** Gate this single option, independently of the field and the kind. */
  requires?: ExpansionId
}

interface FieldBase {
  key: string
  /** Gate this field. A gated-off field is absent from the schema and the
   *  editors, and `normalize.ts` supplies the descriptor's default. */
  requires?: ExpansionId
  /**
   * The value to use when the speaker did not say this field (omitted, or
   * gated off by an inactive expansion). A field with NO `default` is the
   * command's magnitude, or one of them — omitting it means we do not know
   * what was scored, so `normalize.ts` rejects the command rather than
   * inventing a number. `completed` is the one exception: it is never given a
   * `default` here because it derives from the game's endgame flag, not from
   * a constant.
   */
  default?: string | number | boolean
}

export type VoiceField =
  | (FieldBase & { type: 'int'; min: number; max: number })
  | (FieldBase & { type: 'bool' })
  | (FieldBase & { type: 'enum'; options: readonly EnumOption[] })

export interface VoiceKindSpec {
  /** Absent = a scoring kind. `token` marks the counter-only kind. */
  effect?: 'token'
  requires?: ExpansionId
  fields: readonly VoiceField[]
}

/** The mage/witch rides on roads and cities alike — a modifier, defaults off. */
const MAGIC: VoiceField = {
  key: 'magic', type: 'enum', requires: 'mageWitch', default: 'none',
  options: [{ value: 'none' }, { value: 'mage' }, { value: 'witch' }],
}

export const VOICE_KINDS: Record<VoiceKind, VoiceKindSpec> = {
  road: {
    fields: [
      // The road's length — its magnitude. No default.
      { key: 'tiles', type: 'int', min: 1, max: 50 },
      { key: 'completed', type: 'bool' },
      { key: 'inn', type: 'bool', requires: 'innsCathedrals', default: false },
      MAGIC,
    ],
  },
  city: {
    fields: [
      // The city's size — its magnitude. No default.
      { key: 'tiles', type: 'int', min: 1, max: 50 },
      // A modifier on top of `tiles`; unstated shields default to none.
      { key: 'pennants', type: 'int', min: 0, max: 50, default: 0 },
      { key: 'completed', type: 'bool' },
      { key: 'cathedral', type: 'bool', requires: 'innsCathedrals', default: false },
      MAGIC,
    ],
  },
  cloister: {
    fields: [
      // The only number driving `scoreCloister`'s incomplete case — its
      // magnitude in that branch. No `default` here (defaulting a magnitude
      // would invent a score), but it is NOT unconditionally mandatory:
      // `scoreCloister` ignores `surrounding` entirely once `completed` is
      // true (see scoring.ts), so `normalize.ts` special-cases it —
      // conditionally optional on `completed`'s resolved value, in the same
      // spirit as `completed` itself being unconditionally exempt from
      // `default` below.
      { key: 'surrounding', type: 'int', min: 0, max: 8 },
      { key: 'completed', type: 'bool' },
    ],
  },
  garden: {
    requires: 'abbot',
    // Scores exactly like a monastery — `surrounding` is its sole magnitude.
    // Unlike cloister/abbey, a garden has no `completed` field at all (see
    // `GardenForm` in ScoreModal.tsx: a garden is always scored at its
    // current, possibly-incomplete size), so there is no resolved value that
    // could make `surrounding` conditionally optional here — it stays a
    // plain, unconditional magnitude.
    fields: [{ key: 'surrounding', type: 'int', min: 0, max: 8 }],
  },
  abbey: {
    requires: 'abbeyMayor',
    fields: [
      // Same conditional-on-`completed` exemption as cloister's
      // `surrounding` above — an abbey scores exactly like a monastery.
      { key: 'surrounding', type: 'int', min: 0, max: 8 },
      { key: 'completed', type: 'bool' },
    ],
  },
  field: {
    fields: [
      // How many completed cities the field touches — its magnitude. No
      // default: a farmer's field with an unstated city count is unscoreable,
      // not a field touching zero cities.
      { key: 'cities', type: 'int', min: 0, max: 30 },
      { key: 'pig', type: 'bool', requires: 'tradersBuilders', default: false },
      { key: 'castles', type: 'int', min: 0, max: 10, requires: 'bridgesCastlesBazaars', default: 0 },
      {
        key: 'mode', type: 'enum', requires: 'abbeyMayor', default: 'farmer',
        options: [{ value: 'farmer' }, { value: 'barn' }, { value: 'barnCut' }],
      },
    ],
  },
  castle: {
    requires: 'bridgesCastlesBazaars',
    // The whole score. No default.
    fields: [{ key: 'value', type: 'int', min: 1, max: 50 }],
  },
  message: {
    requires: 'messages',
    // The whole score. No default.
    fields: [{ key: 'points', type: 'int', min: 1, max: 100 }],
  },
  circus: {
    requires: 'circus',
    // Both fields are magnitudes: the animal picks the per-meeple rate,
    // meeples is the multiplier — neither has a sane invented value.
    fields: [
      {
        key: 'animal', type: 'enum',
        options: [
          { value: 'elephant' }, { value: 'tiger' }, { value: 'bear' },
          { value: 'seal' }, { value: 'monkey' }, { value: 'flea' },
        ],
      },
      { key: 'meeples', type: 'int', min: 1, max: 20 },
    ],
  },
  acrobats: {
    requires: 'circus',
    // The whole score (times a fixed per-acrobat rate). No default.
    fields: [{ key: 'count', type: 'int', min: 1, max: 20 }],
  },
  ringmaster: {
    requires: 'circus',
    // The whole score (times a fixed per-tile rate). No default.
    fields: [{ key: 'tiles', type: 'int', min: 1, max: 20 }],
  },
  fairy: {
    requires: 'princessDragon',
    // The whole score — picks the turn bonus or the feature bonus. No
    // default: defaulting to either legal value would invent which one the
    // speaker meant.
    fields: [{ key: 'bonus', type: 'enum', options: [{ value: 1 }, { value: 3 }] }],
  },
  manual: {
    // The whole score. No default.
    fields: [{ key: 'amount', type: 'int', min: -100, max: 100 }],
  },
  token: {
    effect: 'token',
    // Both fields are magnitudes: which good, and how many. Neither has a
    // sane invented value.
    fields: [
      {
        key: 'token', type: 'enum',
        options: [
          { value: 'wine', requires: 'tradersBuilders' },
          { value: 'grain', requires: 'tradersBuilders' },
          { value: 'cloth', requires: 'tradersBuilders' },
          { value: 'gold', requires: 'goldMines' },
        ],
      },
      { key: 'count', type: 'int', min: 1, max: 20 },
    ],
  },
}

/**
 * Kinds whose `surrounding` is a magnitude only while the feature is
 * INCOMPLETE. `scoreCloister` ignores `surrounding` entirely once `completed`
 * is true (see scoring.ts), so a speaker who says "the monastery is closed"
 * has stated everything the score needs and must not be forced to name a tile
 * count that would be thrown away.
 *
 * It lives here, beside the table both consumers read, because two modules
 * must agree on it: `normalize.ts` uses it to decide whether a missing
 * `surrounding` is a rejection, and `schema.ts` uses it to decide whether the
 * field is nullable under strict mode. Disagreement would mean the model is
 * forced to invent a number the validator would have excused — or forbidden
 * from omitting one the validator would have accepted.
 *
 * `garden` is deliberately absent: it carries no `completed` field at all, so
 * its `surrounding` is an unconditional magnitude.
 */
export const SURROUNDING_OPTIONAL_WHEN_COMPLETE = new Set<VoiceKind>(['cloister', 'abbey'])
