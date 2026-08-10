import { describe, expect, it } from 'vitest'
import { activeFields, activeKinds, buildResponseSchema } from './schema'
import type { VoiceContext } from './context'

const ctx = (over: Partial<VoiceContext> = {}): VoiceContext => ({
  lang: 'ru', endgame: false,
  players: [
    { ref: 'p1', name: 'Настя', color: 'pink' },
    { ref: 'p2', name: 'Женя', color: 'blue' },
  ],
  expansions: [], ...over,
})

const props = (s: object): any => (s as any).properties.commands.items.properties

describe('activeKinds', () => {
  it('offers the base kinds when no expansion is on', () => {
    expect(activeKinds([])).toEqual(['road', 'city', 'cloister', 'field', 'manual'])
  })
  it('adds a kind when its expansion turns on', () => {
    expect(activeKinds(['bridgesCastlesBazaars'])).toContain('castle')
  })
  it('drops token entirely when every token type is gated off', () => {
    expect(activeKinds([])).not.toContain('token')
  })
  it('keeps token when only one of its providers is on', () => {
    expect(activeKinds(['goldMines'])).toContain('token')
  })
})

describe('activeFields', () => {
  it('omits a gated-off field', () => {
    expect(activeFields('road', []).map((f) => f.key)).toEqual(['tiles', 'completed'])
  })
  it('includes it once the expansion is on', () => {
    expect(activeFields('road', ['innsCathedrals']).map((f) => f.key))
      .toEqual(['tiles', 'completed', 'inn'])
  })

  it('keeps only cities on field with no expansion on', () => {
    expect(activeFields('field', []).map((f) => f.key)).toEqual(['cities'])
  })

  it('adds pig to field once tradersBuilders is on', () => {
    expect(activeFields('field', ['tradersBuilders']).map((f) => f.key))
      .toEqual(['cities', 'pig'])
  })

  it('adds castles once bridgesCastlesBazaars joins tradersBuilders, without dropping the field kind for its still-gated mode', () => {
    expect(activeFields('field', ['tradersBuilders', 'bridgesCastlesBazaars']).map((f) => f.key))
      .toEqual(['cities', 'pig', 'castles'])
    // The over-drop guard: `mode`'s enum is gated off for this set, but `field`
    // has other, ungated fields — it must not be dropped from activeKinds.
    expect(activeKinds(['tradersBuilders', 'bridgesCastlesBazaars'])).toContain('field')
  })

  it('adds the mode enum with all three options once abbeyMayor is on', () => {
    const fields = activeFields('field', ['abbeyMayor'])
    expect(fields.map((f) => f.key)).toEqual(['cities', 'mode'])
    const mode = fields.find((f) => f.key === 'mode')
    expect(mode?.type).toBe('enum')
    if (mode?.type === 'enum') {
      expect(mode.options.map((o) => o.value)).toEqual(['farmer', 'barn', 'barnCut'])
    }
  })
})

describe('buildResponseSchema', () => {
  it('enumerates the actual roster refs', () => {
    expect(props(buildResponseSchema(ctx())).players.items.enum).toEqual(['p1', 'p2'])
  })

  it('requires at least one player', () => {
    expect(props(buildResponseSchema(ctx())).players.minItems).toBe(1)
    expect((buildResponseSchema(ctx()) as any).properties.commands.items.required)
      .toEqual(['players', 'kind'])
  })

  it('omits a disabled expansion kind and its fields entirely', () => {
    const p = props(buildResponseSchema(ctx()))
    expect(p.kind.enum).not.toContain('castle')
    expect(p).not.toHaveProperty('cathedral')
  })

  it('includes them once enabled', () => {
    const p = props(buildResponseSchema(ctx({ expansions: ['innsCathedrals'] })))
    expect(p).toHaveProperty('cathedral')
    expect(p.cathedral).toEqual({ type: 'boolean' })
  })

  it('gates individual token enum values', () => {
    const p = props(buildResponseSchema(ctx({ expansions: ['goldMines'] })))
    expect(p.token.enum).toEqual(['gold'])
  })

  it('merges a field shared by two kinds without duplicating it', () => {
    const p = props(buildResponseSchema(ctx({ expansions: ['abbot'] })))
    expect(p.surrounding).toEqual({ type: 'integer' })
  })

  it('emits an integer enum for a numeric-valued field and a string enum for a string-valued one', () => {
    const numeric = props(buildResponseSchema(ctx({ expansions: ['princessDragon'] })))
    expect(numeric.bonus).toEqual({ type: 'integer', enum: [1, 3] })

    const stringy = props(buildResponseSchema(ctx({ expansions: ['circus'] })))
    expect(stringy.animal).toEqual({
      type: 'string',
      enum: ['elephant', 'tiger', 'bear', 'seal', 'monkey', 'flea'],
    })
  })
})
