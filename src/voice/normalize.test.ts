import { describe, expect, it } from 'vitest'
import { normalizeCommands } from './normalize'
import type { GameState, Player } from '../types'
import { emptyGoods } from '../types'
import { ALL_ON, BASE_ONLY } from '../expansions'
import { VOICE_KINDS, type VoiceKind } from './fields'

const player = (id: string, name: string): Player => ({
  id, name, color: '#E86AA6', score: 0, goods: emptyGoods(), gold: 0,
})

const game = (over: Partial<GameState> = {}): GameState => ({
  players: [player('a', 'Настя'), player('b', 'Женя')],
  log: [], started: true, endgame: false, expansions: { ...BASE_ONLY }, ...over,
} as GameState)

const run = (commands: unknown[], state = game()) =>
  normalizeCommands({ commands }, state)

describe('normalizeCommands', () => {
  it('resolves refs to real player ids and scores via scoring.ts', () => {
    const r = run([{ players: ['p1'], kind: 'city', tiles: 6, pennants: 1, completed: true }])
    expect(r.rejected).toEqual([])
    expect(r.commands).toEqual([
      { action: 'score', playerIds: ['a'],
        desc: { kind: 'city', tiles: 6, pennants: 1, completed: true, cathedral: false, magic: 'none' },
        amount: 14 },
    ])
  })

  it('keeps a multi-player command as one entry with both ids', () => {
    const r = run([{ players: ['p1', 'p2'], kind: 'road', tiles: 8, completed: true }])
    expect(r.commands[0]).toMatchObject({ playerIds: ['a', 'b'], amount: 8 })
  })

  it('defaults completed from the endgame flag', () => {
    expect(run([{ players: ['p1'], kind: 'road', tiles: 3 }]).commands[0])
      .toMatchObject({ desc: { completed: true } })
    expect(run([{ players: ['p1'], kind: 'road', tiles: 3 }], game({ endgame: true })).commands[0])
      .toMatchObject({ desc: { completed: false } })
  })

  it('supplies defaults for fields gated off by expansions', () => {
    expect(run([{ players: ['p1'], kind: 'field', cities: 2 }]).commands[0])
      .toMatchObject({ desc: { kind: 'field', cities: 2, pig: false, castles: 0, mode: 'farmer' }, amount: 6 })
  })

  it('drops a field the model volunteered for a disabled expansion', () => {
    const r = run([{ players: ['p1'], kind: 'road', tiles: 4, completed: true, inn: true }])
    expect(r.commands[0]).toMatchObject({ desc: { inn: false }, amount: 4 })
  })

  it('honours a field once its expansion is on', () => {
    const state = game({ expansions: { ...BASE_ONLY, innsCathedrals: true } })
    const r = run([{ players: ['p1'], kind: 'road', tiles: 4, completed: true, inn: true }], state)
    expect(r.commands[0]).toMatchObject({ amount: 8 })
  })

  it('builds a TokenDelta with no amount for the token kind', () => {
    const state = game({ expansions: { ...BASE_ONLY, tradersBuilders: true } })
    const r = run([{ players: ['p1', 'p2'], kind: 'token', token: 'wine', count: 2 }], state)
    expect(r.commands).toEqual([
      { action: 'tokens', playerIds: ['a', 'b'], delta: { wine: 2 } },
    ])
  })

  it('rejects a token type whose expansion is off', () => {
    const state = game({ expansions: { ...BASE_ONLY, tradersBuilders: true } })
    const r = run([{ players: ['p1'], kind: 'token', token: 'gold', count: 1 }], state)
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('out-of-range')
  })

  it('rejects an unknown player ref', () => {
    const r = run([{ players: ['p9'], kind: 'road', tiles: 3 }])
    expect(r.rejected[0].reason).toBe('unknown-player')
  })

  it('rejects a command naming nobody', () => {
    expect(run([{ players: [], kind: 'road', tiles: 3 }]).rejected[0].reason).toBe('no-player')
  })

  it.each([
    ['negative tiles', { players: ['p1'], kind: 'road', tiles: -2 }],
    ['tiles over the cap', { players: ['p1'], kind: 'road', tiles: 500 }],
    ['pennants over tiles', { players: ['p1'], kind: 'city', tiles: 2, pennants: 5 }],
    ['zero token count', { players: ['p1'], kind: 'token', token: 'wine', count: 0 }],
    ['negative token count', { players: ['p1'], kind: 'token', token: 'wine', count: -3 }],
    ['zero manual amount', { players: ['p1'], kind: 'manual', amount: 0 }],
    ['fractional tiles', { players: ['p1'], kind: 'road', tiles: 2.5 }],
  ])('rejects %s as out-of-range', (_label, cmd) => {
    const state = game({ expansions: { ...BASE_ONLY, tradersBuilders: true } })
    const r = run([cmd], state)
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('out-of-range')
  })

  it.each([
    ['a disabled kind', { players: ['p1'], kind: 'castle', value: 5 }],
    ['an unknown kind', { players: ['p1'], kind: 'dragon' }],
    ['a missing kind', { players: ['p1'] }],
    ['a non-object', 42],
    ['null', null],
  ])('rejects %s as bad-shape', (_label, cmd) => {
    const r = run([cmd])
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('bad-shape')
  })

  it.each([
    ['a non-object root', 42],
    ['a missing commands array', {}],
    ['commands as a string', { commands: 'nope' }],
    ['null', null],
  ])('returns an empty result for %s', (_label, raw) => {
    expect(normalizeCommands(raw, game())).toEqual({ commands: [], rejected: [] })
  })

  it('keeps the good commands from a partly-bad batch', () => {
    const r = run([
      { players: ['p1'], kind: 'road', tiles: 4, completed: true },
      { players: ['p9'], kind: 'road', tiles: 4 },
    ])
    expect(r.commands).toHaveLength(1)
    expect(r.rejected).toHaveLength(1)
  })

  it('dedupes a repeated player ref, preserving first-seen order', () => {
    const r = run([{ players: ['p1', 'p1'], kind: 'road', tiles: 4, completed: true }])
    expect(r.commands[0]).toMatchObject({ playerIds: ['a'], amount: 4 })

    const r2 = run([{ players: ['p2', 'p1', 'p2'], kind: 'road', tiles: 4, completed: true }])
    expect(r2.commands[0]).toMatchObject({ playerIds: ['b', 'a'] })
  })

  it.each([
    ['road missing tiles', { players: ['p1'], kind: 'road', completed: true }, {}],
    ['castle missing value', { players: ['p1'], kind: 'castle' }, { bridgesCastlesBazaars: true }],
    ['message missing points', { players: ['p1'], kind: 'message' }, { messages: true }],
    ['circus missing animal', { players: ['p1'], kind: 'circus', meeples: 2 }, { circus: true }],
    ['manual missing amount', { players: ['p1'], kind: 'manual' }, {}],
    ['acrobats missing count', { players: ['p1'], kind: 'acrobats' }, { circus: true }],
    ['circus missing meeples', { players: ['p1'], kind: 'circus', animal: 'bear' }, { circus: true }],
    ['fairy missing bonus', { players: ['p1'], kind: 'fairy' }, { princessDragon: true }],
    ['cloister missing surrounding', { players: ['p1'], kind: 'cloister', completed: false }, {}],
    ['garden missing surrounding', { players: ['p1'], kind: 'garden' }, { abbot: true }],
    ['abbey missing surrounding', { players: ['p1'], kind: 'abbey', completed: false }, { abbeyMayor: true }],
    ['token missing count', { players: ['p1'], kind: 'token', token: 'wine' }, { tradersBuilders: true }],
    ['field missing cities', { players: ['p1'], kind: 'field' }, {}],
  ])('rejects %s as missing-field, never inventing the magnitude', (_label, cmd, expansionsOn) => {
    const state = game({ expansions: { ...BASE_ONLY, ...expansionsOn } })
    const r = run([cmd], state)
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('missing-field')
  })

  it('never returns a non-finite amount, even from a batch mixing missing-field commands', () => {
    const state = game({ expansions: { ...BASE_ONLY, bridgesCastlesBazaars: true, messages: true, circus: true } })
    const r = run([
      { players: ['p1'], kind: 'road', completed: true },
      { players: ['p1'], kind: 'castle' },
      { players: ['p1'], kind: 'message' },
      { players: ['p1'], kind: 'circus', meeples: 2 },
      { players: ['p1'], kind: 'manual' },
      { players: ['p1'], kind: 'manual', amount: 7 },
    ], state)
    expect(r.commands).toHaveLength(1)
    expect(r.rejected).toHaveLength(5)
    for (const c of r.commands) {
      if (c.action === 'score') expect(Number.isFinite(c.amount)).toBe(true)
    }
  })

  it('applies the mage to a road: +1 point per tile on top of the base score', () => {
    const state = game({ expansions: { ...BASE_ONLY, mageWitch: true } })
    const r = run([{ players: ['p1'], kind: 'road', tiles: 5, completed: true, magic: 'mage' }], state)
    // scoreRoad(5, true, false) = 5; applyMagic(5, 5, 'mage') = 5 + 5 = 10.
    expect(r.commands[0]).toMatchObject({ amount: 10 })
  })

  it('applies the witch to a road: halves the base score, rounded up', () => {
    const state = game({ expansions: { ...BASE_ONLY, mageWitch: true } })
    const r = run([{ players: ['p1'], kind: 'road', tiles: 5, completed: true, magic: 'witch' }], state)
    // scoreRoad(5, true, false) = 5; applyMagic(5, 5, 'witch') = ceil(5 / 2) = 3.
    expect(r.commands[0]).toMatchObject({ amount: 3 })
  })

  it('scores the fairy turn bonus and feature bonus by their literal point values', () => {
    const state = game({ expansions: { ...BASE_ONLY, princessDragon: true } })
    // FAIRY_TURN_BONUS is 1, FAIRY_FEATURE_BONUS is 3 — pinned as literals so a
    // change to either constant is caught here, not just in scoring.test.ts.
    expect(run([{ players: ['p1'], kind: 'fairy', bonus: 1 }], state).commands[0])
      .toMatchObject({ amount: 1 })
    expect(run([{ players: ['p1'], kind: 'fairy', bonus: 3 }], state).commands[0])
      .toMatchObject({ amount: 3 })
  })

  it('scores a castle: the flat value of the triggering feature', () => {
    const state = game({ expansions: { ...BASE_ONLY, bridgesCastlesBazaars: true } })
    const r = run([{ players: ['p1'], kind: 'castle', value: 9 }], state)
    // scoreCastle(9) = clamp(9) = 9.
    expect(r.commands[0]).toMatchObject({ amount: 9 })
  })

  it('scores a message: the points entered directly', () => {
    const state = game({ expansions: { ...BASE_ONLY, messages: true } })
    const r = run([{ players: ['p1'], kind: 'message', points: 15 }], state)
    // scoreMessage(15) = clamp(15) = 15.
    expect(r.commands[0]).toMatchObject({ amount: 15 })
  })

  it('scores a circus animal: its Big Top value times the nearby meeples', () => {
    const state = game({ expansions: { ...BASE_ONLY, circus: true } })
    const r = run([{ players: ['p1'], kind: 'circus', animal: 'tiger', meeples: 3 }], state)
    // ANIMAL_VALUE.tiger = 6; scoreCircus('tiger', 3) = 6 * 3 = 18.
    expect(r.commands[0]).toMatchObject({ amount: 18 })
  })

  it('scores acrobats: 5 points each', () => {
    const state = game({ expansions: { ...BASE_ONLY, circus: true } })
    const r = run([{ players: ['p1'], kind: 'acrobats', count: 4 }], state)
    // ACROBAT_POINTS = 5; scoreAcrobats(4) = 4 * 5 = 20.
    expect(r.commands[0]).toMatchObject({ amount: 20 })
  })

  it('scores the ringmaster: 2 points per adjacent circus/acrobat tile', () => {
    const state = game({ expansions: { ...BASE_ONLY, circus: true } })
    const r = run([{ players: ['p1'], kind: 'ringmaster', tiles: 5 }], state)
    // RINGMASTER_PER_TILE = 2; scoreRingmaster(5) = 5 * 2 = 10.
    expect(r.commands[0]).toMatchObject({ amount: 10 })
  })

  it("scores a garden like a monastery, always at the incomplete rate", () => {
    const state = game({ expansions: { ...BASE_ONLY, abbot: true } })
    const r = run([{ players: ['p1'], kind: 'garden', surrounding: 4 }], state)
    // scoreCloister(4, false) = 1 + min(8, 4) = 5.
    expect(r.commands[0]).toMatchObject({ amount: 5 })
  })

  it('scores a completed abbey like a completed monastery: a flat 9', () => {
    const state = game({ expansions: { ...BASE_ONLY, abbeyMayor: true } })
    const r = run([{ players: ['p1'], kind: 'abbey', surrounding: 2, completed: true }], state)
    // scoreCloister(2, true) = 9 (completed monasteries always score 9).
    expect(r.commands[0]).toMatchObject({ amount: 9 })
  })

  // A closed monastery/abbey ("the monastery is closed") carries no number to
  // say — `surrounding` is provably irrelevant once `completed` is true (see
  // scoreCloister in scoring.ts) — so it must be accepted without it. An
  // incomplete one still needs its tile count; omitting it stays rejected.
  it.each(['cloister', 'abbey'] as const)(
    'accepts a completed %s with no surrounding stated, scoring the flat 9',
    (kind) => {
      const state = game({ expansions: { ...BASE_ONLY, abbeyMayor: true } })
      const r = run([{ players: ['p1'], kind, completed: true }], state)
      expect(r.rejected).toEqual([])
      expect(r.commands[0]).toMatchObject({ desc: { kind, completed: true, surrounding: 0 }, amount: 9 })
    },
  )

  it.each(['cloister', 'abbey'] as const)(
    'still rejects an incomplete %s with no surrounding stated as missing-field',
    (kind) => {
      const state = game({ expansions: { ...BASE_ONLY, abbeyMayor: true } })
      const r = run([{ players: ['p1'], kind, completed: false }], state)
      expect(r.commands).toEqual([])
      expect(r.rejected[0].reason).toBe('missing-field')
    },
  )

  it.each(['cloister', 'abbey'] as const)(
    "resolves %s's missing `completed` from the endgame flag before deciding whether surrounding is optional",
    (kind) => {
      const expansions = { ...BASE_ONLY, abbeyMayor: true }
      // Mid-game: `completed` defaults to true, so a bare `{ kind }` (no
      // `completed`, no `surrounding`) is accepted and scores the flat 9.
      const midGame = run([{ players: ['p1'], kind }], game({ expansions }))
      expect(midGame.rejected).toEqual([])
      expect(midGame.commands[0]).toMatchObject({ amount: 9 })

      // At endgame: `completed` defaults to false, so the same bare command
      // is rejected for lacking a tile count.
      const endgame = run([{ players: ['p1'], kind }], game({ expansions, endgame: true }))
      expect(endgame.commands).toEqual([])
      expect(endgame.rejected[0].reason).toBe('missing-field')
    },
  )

  // `garden` has no `completed` field at all (see fields.ts) — there is
  // nothing for the conditional exemption to key off, so `surrounding` stays
  // a plain, unconditional magnitude, unlike cloister/abbey above.
  it('never exempts garden\'s surrounding — it has no completed field to resolve', () => {
    const state = game({ expansions: { ...BASE_ONLY, abbot: true } })
    const r = run([{ players: ['p1'], kind: 'garden' }], state)
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('missing-field')
  })
})

/**
 * One fully-populated, legitimately-scoring command per kind (everything but
 * `players`/`kind`) — the baseline the table-driven guard below mutates by
 * deleting exactly one field at a time. Every value here must itself pass
 * every check normalize.ts runs (range, cross-field, non-zero) so that when a
 * test below deletes an unrelated field, the rejection it observes can only
 * be caused by that deletion.
 */
const FULL_COMMANDS: Record<VoiceKind, Record<string, unknown>> = {
  road: { tiles: 5, completed: true, inn: true, magic: 'mage' },
  city: { tiles: 5, pennants: 2, completed: true, cathedral: true, magic: 'none' },
  cloister: { surrounding: 4, completed: false },
  garden: { surrounding: 4 },
  abbey: { surrounding: 4, completed: false },
  field: { cities: 3, pig: true, castles: 2, mode: 'farmer' },
  castle: { value: 7 },
  message: { points: 10 },
  circus: { animal: 'bear', meeples: 2 },
  acrobats: { count: 3 },
  ringmaster: { tiles: 4 },
  fairy: { bonus: 3 },
  manual: { amount: 7 },
  token: { token: 'wine', count: 2 },
}

/**
 * Table-driven guard: for every field in VOICE_KINDS that has no `default`
 * (i.e. every magnitude), omitting it from an otherwise-fully-valid command
 * must reject as `missing-field`. Generated straight from the table rather
 * than hand-listed, so a future kind or field is covered automatically —
 * this is the property a flat, field-name-keyed default map never had, and
 * exactly the gap that let acrobats/circus/fairy/garden/abbey/cloister/token/
 * field slip through in an earlier round.
 */
describe('normalizeCommands — every magnitude field is mandatory', () => {
  const state = game({ expansions: { ...ALL_ON } })
  for (const [kind, spec] of Object.entries(VOICE_KINDS) as [VoiceKind, typeof VOICE_KINDS[VoiceKind]][]) {
    for (const f of spec.fields) {
      if (f.key === 'completed' || f.default !== undefined) continue
      it(`rejects ${kind} missing ${f.key} as missing-field`, () => {
        const full: Record<string, unknown> = { players: ['p1'], kind, ...FULL_COMMANDS[kind] }
        delete full[f.key]
        const r = run([full], state)
        expect(r.commands).toEqual([])
        expect(r.rejected[0].reason).toBe('missing-field')
      })
    }
  }
})
