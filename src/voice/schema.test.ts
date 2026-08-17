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

/** The per-kind branches under `commands.items` — an `anyOf` list, or the
 *  single schema it collapses to when only one kind is active. */
const branches = (s: object): any[] => {
  const items = (s as any).properties.commands.items
  return items.anyOf ?? [items]
}

const branch = (s: object, kind: string): any =>
  branches(s).find((b) => b.properties.kind.enum[0] === kind)

const props = (s: object, kind: string): any => branch(s, kind).properties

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
    expect(props(buildResponseSchema(ctx()), 'city').players.items.enum).toEqual(['p1', 'p2'])
  })

  it('requires at least one player', () => {
    expect(props(buildResponseSchema(ctx()), 'city').players.minItems).toBe(1)
  })

  // A shared feature genuinely scores every owner the same points, so `city`
  // stays open-ended. `circus` counts THIS player's meeples, so two players are
  // two commands — the schema says so with `maxItems`, which strict mode
  // supports, rather than leaving it to prose the model already weighed against
  // the neighbouring "several players is one command" rule and lost.
  it('caps a per-player kind at one player, leaving shared features open', () => {
    const s = buildResponseSchema(ctx({ expansions: ['circus'] }))
    expect(props(s, 'circus').players.maxItems).toBe(1)
    expect(props(s, 'acrobats').players.maxItems).toBe(1)
    expect(props(s, 'ringmaster').players.maxItems).toBe(1)
    expect(props(s, 'city').players).not.toHaveProperty('maxItems')
    expect(props(s, 'field').players).not.toHaveProperty('maxItems')
  })

  it('caps the fairy too — it stands beside a single follower', () => {
    const s = buildResponseSchema(ctx({ expansions: ['princessDragon'] }))
    expect(props(s, 'fairy').players.maxItems).toBe(1)
  })

  it('omits a disabled expansion kind entirely', () => {
    expect(branch(buildResponseSchema(ctx()), 'castle')).toBeUndefined()
    expect(branch(buildResponseSchema(ctx({ expansions: ['bridgesCastlesBazaars'] })), 'castle'))
      .toBeDefined()
  })

  it('omits a gated-off field from the kind that carries it', () => {
    expect(props(buildResponseSchema(ctx()), 'city')).not.toHaveProperty('cathedral')
    const on = props(buildResponseSchema(ctx({ expansions: ['innsCathedrals'] })), 'city')
    expect(on).toHaveProperty('cathedral')
  })

  // `token` is a magnitude (no default), so it stays non-nullable and its
  // enum carries no null — the model cannot answer "which good" with nothing.
  it('gates individual token enum values', () => {
    expect(props(buildResponseSchema(ctx({ expansions: ['goldMines'] })), 'token').token)
      .toEqual({ type: 'string', enum: ['gold'] })
  })

  // The whole point of per-kind branches: `count` belongs to acrobats and
  // token, and a live model put it on a city because the flat schema made
  // that legal. Now it is not in the city branch at all, and the branch
  // forbids anything it does not list.
  it('confines a field to the kinds that actually carry it', () => {
    const s = buildResponseSchema(ctx({ expansions: ['circus', 'tradersBuilders'] }))
    expect(props(s, 'city')).not.toHaveProperty('count')
    expect(props(s, 'acrobats')).toHaveProperty('count')
    expect(branches(s).every((b) => b.additionalProperties === false)).toBe(true)
  })

  // Strict mode requires every property in `required`; optionality is carried
  // by nullable types instead. Both halves must hold or the schema is invalid.
  it('lists every property as required in every branch', () => {
    for (const b of branches(buildResponseSchema(ctx({ expansions: ['innsCathedrals', 'mageWitch'] })))) {
      expect(b.required.slice().sort()).toEqual(Object.keys(b.properties).sort())
    }
  })

  it('keeps a magnitude non-nullable so it cannot be answered with null', () => {
    const city = props(buildResponseSchema(ctx()), 'city')
    expect(city.tiles.type).toBe('integer')
    expect(city.tiles).toMatchObject({ minimum: 1, maximum: 50 })
  })

  it('makes a defaulted field and completed nullable', () => {
    const city = props(buildResponseSchema(ctx()), 'city')
    expect(city.pennants.type).toEqual(['integer', 'null'])
    expect(city.completed.type).toEqual(['boolean', 'null'])
  })

  // `enum` restricts the value set independently of `type`, so a nullable
  // enum has to list null or null would be excluded straight back out.
  it('lists null in a nullable enum', () => {
    const magic = props(buildResponseSchema(ctx({ expansions: ['mageWitch'] })), 'city').magic
    expect(magic.type).toEqual(['string', 'null'])
    expect(magic.enum).toEqual(['none', 'mage', 'witch', null])
  })

  it('emits an integer enum for a numeric-valued field', () => {
    expect(props(buildResponseSchema(ctx({ expansions: ['princessDragon'] })), 'fairy').bonus)
      .toEqual({ type: 'integer', enum: [1, 3] })
  })

  // A monastery-like feature carries no `completed` — it is derived from the
  // tile count — so `surrounding` is an unconditional magnitude for all of
  // them and the model can never answer it with null.
  it('keeps surrounding mandatory and offers no completed on monastery-likes', () => {
    const s = buildResponseSchema(ctx({ expansions: ['abbot', 'abbeyMayor'] }))
    for (const kind of ['cloister', 'garden', 'abbey']) {
      expect(props(s, kind).surrounding.type, kind).toBe('integer')
      expect(props(s, kind), kind).not.toHaveProperty('completed')
    }
  })

  it('pins each branch to its own kind and forbids extra keys at the root', () => {
    const s = buildResponseSchema(ctx())
    expect(props(s, 'road').kind).toEqual({ type: 'string', enum: ['road'] })
    expect((s as any).additionalProperties).toBe(false)
    expect((s as any).required).toEqual(['commands'])
  })
})

/**
 * A `player`-typed field is the only one whose value set is not in `fields.ts`:
 * it comes from the roster in the context, exactly as `players` does. If the
 * two ever disagreed, a ransom could name a captor who is not in the game.
 */
describe('a second player in a role of its own', () => {
  const towered = () => buildResponseSchema(ctx({ expansions: ['tower'] }))

  it('enumerates the same roster refs `players` offers', () => {
    const captor = props(towered(), 'ransom').captor
    expect(captor).toEqual({ type: 'string', enum: ['p1', 'p2'] })
    expect(captor.enum).toEqual(props(towered(), 'ransom').players.items.enum)
  })

  it('keeps the captor mandatory — a buy-back with nobody to pay is not one', () => {
    expect(props(towered(), 'ransom').captor.type).toBe('string')
    expect(branch(towered(), 'ransom').required).toContain('captor')
  })

  // The payer and the captor are opposite sides of one transfer, so `players`
  // holds exactly one name and the other goes in `captor`.
  it('caps the payer list at one', () => {
    expect(props(towered(), 'ransom').players.maxItems).toBe(1)
  })

  it('is absent entirely when The Tower is off', () => {
    expect(activeKinds([])).not.toContain('ransom')
    expect(branch(buildResponseSchema(ctx()), 'ransom')).toBeUndefined()
  })
})
