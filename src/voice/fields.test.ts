import { describe, expect, it } from 'vitest'
import { COMPLETED_FROM_SURROUNDING, VOICE_KINDS, type VoiceKind } from './fields'
import { EXPANSIONS, type ExpansionId } from '../expansions'
import type { ScoreDescriptor } from '../types'

const EXPANSION_IDS = new Set<ExpansionId>(EXPANSIONS.map((e) => e.id))

/** One legal descriptor per scoring kind. The `satisfies
 *  Record<Exclude<VoiceKind, 'token'>, ScoreDescriptor>` below is a type-only
 *  annotation — it does NOT fail the build if a property is misspelled or
 *  missing: `tsconfig.app.json` excludes `src/**\/*.test.ts` and no tsconfig
 *  includes test files, so `tsc -b` never type-checks this file at all
 *  (verified by hand: misspelling a key here still leaves `npm run build`
 *  exiting 0). What actually catches a typo is the RUNTIME assertion below
 *  ('pins every scoring kind to the exact fields its ScoreDescriptor
 *  carries'), which compares `Object.keys(sample)` against
 *  `VOICE_KINDS[kind].fields` and fails the *test* on any mismatch —
 *  `satisfies` here only sharpens editor autocomplete while writing this
 *  file. The genuine build-level guard is `VOICE_KINDS`'s own declared type,
 *  `Record<VoiceKind, VoiceKindSpec>` in fields.ts: that IS type-checked by
 *  `tsc -b`, so a missing `VoiceKind` entry (or an extra one) fails the build. */
const SAMPLES = {
  road: { kind: 'road', tiles: 3, completed: true, inn: false, magic: 'none' },
  city: { kind: 'city', tiles: 3, pennants: 1, completed: true, cathedral: false, magic: 'none' },
  cloister: { kind: 'cloister', surrounding: 4, completed: false },
  garden: { kind: 'garden', surrounding: 4 },
  abbey: { kind: 'abbey', surrounding: 4, completed: false },
  field: { kind: 'field', cities: 2, pig: false, castles: 0, mode: 'farmer' },
  castle: { kind: 'castle', value: 5 },
  message: { kind: 'message', points: 4 },
  circus: { kind: 'circus', animal: 'bear', meeples: 2 },
  acrobats: { kind: 'acrobats', count: 2 },
  ringmaster: { kind: 'ringmaster', tiles: 2 },
  fairy: { kind: 'fairy', bonus: 3 },
  manual: { kind: 'manual', amount: 5 },
} satisfies Record<Exclude<VoiceKind, 'token'>, ScoreDescriptor>

describe('VOICE_KINDS', () => {
  it('excludes the reducer-produced descriptors', () => {
    const kinds = Object.keys(VOICE_KINDS) as VoiceKind[]
    expect(kinds).not.toContain('gold')
    expect(kinds).not.toContain('goodsBonus')
  })

  it('offers every other descriptor kind plus token', () => {
    const kinds = Object.keys(VOICE_KINDS)
    for (const k of ['road', 'city', 'cloister', 'garden', 'abbey', 'field',
                     'castle', 'message', 'circus', 'acrobats', 'ringmaster',
                     'fairy', 'manual', 'token']) {
      expect(kinds).toContain(k)
    }
  })

  it('only ever gates on a real expansion id', () => {
    for (const spec of Object.values(VOICE_KINDS)) {
      if (spec.requires) expect(EXPANSION_IDS).toContain(spec.requires)
      for (const f of spec.fields) {
        if (f.requires) expect(EXPANSION_IDS).toContain(f.requires)
        if (f.type === 'enum') {
          for (const o of f.options) {
            if (o.requires) expect(EXPANSION_IDS).toContain(o.requires)
          }
        }
      }
    }
  })

  it('gives every int field a sane range', () => {
    for (const spec of Object.values(VOICE_KINDS)) {
      for (const f of spec.fields) {
        if (f.type === 'int') expect(f.min).toBeLessThanOrEqual(f.max)
      }
    }
  })

  it('marks token as the only counter-only kind', () => {
    const tokenish = Object.entries(VOICE_KINDS).filter(([, s]) => s.effect === 'token')
    expect(tokenish.map(([k]) => k)).toEqual(['token'])
  })

  it('gates each token type behind its own expansion', () => {
    const field = VOICE_KINDS.token.fields.find((f) => f.key === 'token')
    expect(field?.type).toBe('enum')
    if (field?.type !== 'enum') throw new Error('unreachable')
    expect(field.options).toEqual([
      { value: 'wine', requires: 'tradersBuilders' },
      { value: 'grain', requires: 'tradersBuilders' },
      { value: 'cloth', requires: 'tradersBuilders' },
      { value: 'gold', requires: 'goldMines' },
    ])
  })

  // Every descriptor key must be either a declared voice field or an
  // explicitly derived one — `completed` on a monastery-like feature is
  // `surrounding >= SURROUNDING_FULL`, never spoken. Listing the derivation
  // here keeps the guard as strict as before: a typo or a genuinely forgotten
  // field still fails.
  it('pins every scoring kind to the exact fields its ScoreDescriptor carries', () => {
    for (const [kind, sample] of Object.entries(SAMPLES)) {
      const derived = COMPLETED_FROM_SURROUNDING.has(kind as VoiceKind) ? ['completed'] : []
      const declared = [...VOICE_KINDS[kind as VoiceKind].fields.map((f) => f.key), ...derived].sort()
      const actual = Object.keys(sample).filter((k) => k !== 'kind').sort()
      expect(declared, `VOICE_KINDS.${kind} fields + derived`).toEqual(actual)
    }
  })
})
