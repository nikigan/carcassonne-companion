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

/** The mage/witch rides on roads and cities alike. */
const MAGIC: VoiceField = {
  key: 'magic', type: 'enum', requires: 'mageWitch',
  options: [{ value: 'none' }, { value: 'mage' }, { value: 'witch' }],
}

export const VOICE_KINDS: Record<VoiceKind, VoiceKindSpec> = {
  road: {
    fields: [
      { key: 'tiles', type: 'int', min: 1, max: 50 },
      { key: 'completed', type: 'bool' },
      { key: 'inn', type: 'bool', requires: 'innsCathedrals' },
      MAGIC,
    ],
  },
  city: {
    fields: [
      { key: 'tiles', type: 'int', min: 1, max: 50 },
      { key: 'pennants', type: 'int', min: 0, max: 50 },
      { key: 'completed', type: 'bool' },
      { key: 'cathedral', type: 'bool', requires: 'innsCathedrals' },
      MAGIC,
    ],
  },
  cloister: {
    fields: [
      { key: 'surrounding', type: 'int', min: 0, max: 8 },
      { key: 'completed', type: 'bool' },
    ],
  },
  garden: {
    requires: 'abbot',
    fields: [{ key: 'surrounding', type: 'int', min: 0, max: 8 }],
  },
  abbey: {
    requires: 'abbeyMayor',
    fields: [
      { key: 'surrounding', type: 'int', min: 0, max: 8 },
      { key: 'completed', type: 'bool' },
    ],
  },
  field: {
    fields: [
      { key: 'cities', type: 'int', min: 0, max: 30 },
      { key: 'pig', type: 'bool', requires: 'tradersBuilders' },
      { key: 'castles', type: 'int', min: 0, max: 10, requires: 'bridgesCastlesBazaars' },
      {
        key: 'mode', type: 'enum', requires: 'abbeyMayor',
        options: [{ value: 'farmer' }, { value: 'barn' }, { value: 'barnCut' }],
      },
    ],
  },
  castle: {
    requires: 'bridgesCastlesBazaars',
    fields: [{ key: 'value', type: 'int', min: 1, max: 50 }],
  },
  message: {
    requires: 'messages',
    fields: [{ key: 'points', type: 'int', min: 1, max: 100 }],
  },
  circus: {
    requires: 'circus',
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
    fields: [{ key: 'count', type: 'int', min: 1, max: 20 }],
  },
  ringmaster: {
    requires: 'circus',
    fields: [{ key: 'tiles', type: 'int', min: 1, max: 20 }],
  },
  fairy: {
    requires: 'princessDragon',
    fields: [{ key: 'bonus', type: 'enum', options: [{ value: 1 }, { value: 3 }] }],
  },
  manual: {
    fields: [{ key: 'amount', type: 'int', min: -100, max: 100 }],
  },
  token: {
    effect: 'token',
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
