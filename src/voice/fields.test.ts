import { describe, expect, it } from 'vitest'
import { VOICE_KINDS, type VoiceKind } from './fields'
import { EXPANSIONS, type ExpansionId } from '../expansions'

const EXPANSION_IDS = new Set<ExpansionId>(EXPANSIONS.map((e) => e.id))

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
})
