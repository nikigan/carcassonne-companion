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

  it('scores a fully surrounded abbey like a completed monastery: a flat 9', () => {
    const state = game({ expansions: { ...BASE_ONLY, abbeyMayor: true } })
    const r = run([{ players: ['p1'], kind: 'abbey', surrounding: 8 }], state)
    // scoreCloister(8, true) = 9 (completed monasteries always score 9).
    expect(r.commands[0]).toMatchObject({ amount: 9, desc: { completed: true } })
  })

  // `completed` is NOT an input for a monastery-like feature: it is
  // `surrounding >= SURROUNDING_FULL`, which is exactly how CloisterForm and
  // AbbeyForm derive it in ScoreModal.tsx. Voice must not be able to mint a
  // descriptor the scoring sheet cannot produce.
  it.each(['cloister', 'abbey'] as const)(
    'derives %s completion from the tile count',
    (kind) => {
      const state = game({ expansions: { ...BASE_ONLY, abbeyMayor: true } })
      const full = run([{ players: ['p1'], kind, surrounding: 8 }], state)
      expect(full.commands[0]).toMatchObject({ amount: 9, desc: { completed: true } })

      const partial = run([{ players: ['p1'], kind, surrounding: 3 }], state)
      // scoreCloister(3, false) = 1 + 3.
      expect(partial.commands[0]).toMatchObject({ amount: 4, desc: { completed: false } })
    },
  )

  // The bug this replaced: `completed` was an independent field, so a stated
  // `completed: true` scored a flat 9 against a three-tile monastery — a
  // descriptor ScoreModal cannot produce. It is now ignored as an unknown key.
  it.each(['cloister', 'abbey'] as const)(
    'ignores a stated completed on %s rather than letting it override the count',
    (kind) => {
      const state = game({ expansions: { ...BASE_ONLY, abbeyMayor: true } })
      const r = run([{ players: ['p1'], kind, surrounding: 3, completed: true }], state)
      expect(r.commands[0]).toMatchObject({ amount: 4, desc: { completed: false } })
    },
  )

  // Previously a missing `completed` fell back to `!endgame`, so mid-game a
  // three-tile monastery silently became a flat 9. Completion now comes from
  // the count the speaker actually gave, whatever phase the game is in.
  it.each(['cloister', 'abbey'] as const)(
    "does not let the endgame flag change %s's completion",
    (kind) => {
      const expansions = { ...BASE_ONLY, abbeyMayor: true }
      const cmd = [{ players: ['p1'], kind, surrounding: 3 }]
      expect(run(cmd, game({ expansions })).commands[0]).toMatchObject({ amount: 4 })
      expect(run(cmd, game({ expansions, endgame: true })).commands[0]).toMatchObject({ amount: 4 })
    },
  )

  // `surrounding` is the magnitude for every monastery-like kind now that
  // none of them carries a `completed` to excuse it.
  it.each(['cloister', 'abbey'] as const)(
    'rejects %s with no surrounding stated as missing-field',
    (kind) => {
      const state = game({ expansions: { ...BASE_ONLY, abbeyMayor: true } })
      const r = run([{ players: ['p1'], kind }], state)
      expect(r.commands).toEqual([])
      expect(r.rejected[0].reason).toBe('missing-field')
    },
  )

  // `garden` is scored at its current size and has no completion at all, so
  // `surrounding` was always an unconditional magnitude here.
  it('rejects a garden with no surrounding stated', () => {
    const state = game({ expansions: { ...BASE_ONLY, abbot: true } })
    const r = run([{ players: ['p1'], kind: 'garden' }], state)
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('missing-field')
  })
})

/**
 * The schema pins these kinds to one player with `maxItems: 1`; this is the
 * backstop for a decoder that does not honour it.
 *
 * Rejecting rather than repairing is the point. The command that provoked this
 * — «у розового три человека рядом, у зелёного два» → one circus command,
 * `meeples: 5`, both players — carries no way to say who had how many, so
 * splitting it would hand BOTH players the 5 that was already wrong.
 */
describe('normalizeCommands — a per-player magnitude names one player', () => {
  const state = () => game({ expansions: { ...BASE_ONLY, circus: true, princessDragon: true } })

  it.each(['circus', 'acrobats', 'ringmaster', 'fairy'] as const)(
    'rejects a %s command naming two players', (kind) => {
      const magnitudes = {
        circus: { animal: 'monkey', meeples: 5 },
        acrobats: { count: 2 },
        ringmaster: { tiles: 2 },
        fairy: { bonus: 3 },
      }[kind]
      const r = run([{ players: ['p1', 'p2'], kind, ...magnitudes }], state())
      expect(r.commands).toEqual([])
      expect(r.rejected[0].reason).toBe('too-many-players')
    },
  )

  it('accepts the same utterance as one command per player', () => {
    const r = run([
      { players: ['p1'], kind: 'circus', animal: 'monkey', meeples: 3 },
      { players: ['p2'], kind: 'circus', animal: 'monkey', meeples: 2 },
    ], state())
    expect(r.rejected).toEqual([])
    expect(r.commands.map((c) => c.action === 'score' && c.amount)).toEqual([9, 6])
  })

  // A ref repeated is still one player, so it must survive the arity check the
  // same way it survives the rest of the pipeline.
  it('counts a repeated ref as the one player it resolves to', () => {
    const r = run([{ players: ['p1', 'p1'], kind: 'acrobats', count: 2 }], state())
    expect(r.rejected).toEqual([])
    expect(r.commands[0]).toMatchObject({ playerIds: ['a'], amount: 10 })
  })

  // A genuinely shared feature is unaffected: both owners score the same road.
  it('still allows several players on a shared feature', () => {
    const r = run([{ players: ['p1', 'p2'], kind: 'road', tiles: 4 }], state())
    expect(r.rejected).toEqual([])
    expect(r.commands[0]).toMatchObject({ playerIds: ['a', 'b'], amount: 4 })
  })
})

/**
 * The same class of bug as the monastery's `completed`: a pairing of values the
 * scoring sheet cannot produce, because it hides the pig the moment the barn is
 * picked. `scoreField` ignores the pig on a barn, so the pairing changes no
 * score — it changes the LOG, printing a 🐷 on an entry that never counted one.
 */
describe('normalizeCommands — the pig never rides the barn', () => {
  const state = () => game({ expansions: { ...BASE_ONLY, abbeyMayor: true, tradersBuilders: true } })

  it('clears a pig stated alongside barn mode', () => {
    const r = run([{ players: ['p1'], kind: 'field', cities: 2, mode: 'barn', pig: true }], state())
    expect(r.rejected).toEqual([])
    expect(r.commands[0]).toMatchObject({ desc: { mode: 'barn', pig: false }, amount: 8 })
  })

  it('keeps the pig on both farmer modes', () => {
    const farmer = run([{ players: ['p1'], kind: 'field', cities: 2, mode: 'farmer', pig: true }], state())
    expect(farmer.commands[0]).toMatchObject({ desc: { pig: true }, amount: 8 })
    const cut = run([{ players: ['p1'], kind: 'field', cities: 2, mode: 'barnCut', pig: true }], state())
    expect(cut.commands[0]).toMatchObject({ desc: { pig: true }, amount: 4 })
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

/**
 * The magnitude names — `tiles`, `surrounding`, `cities`, `count`, `points`,
 * `meeples`, `value`, `amount` — are `ScoreDescriptor` keys, read by
 * `scoring.ts`, `formatDescriptor`, `storage.ts`'s migrations and both scoring
 * UIs. Collapsing them all to one `value` would be a rename across the app and
 * would cost the log its readability, so the variety stays — and what it costs
 * is the model reaching for the wrong word. «Никита закрыл город на четыре
 * клетки» came back as `{kind: "city", count: 4}`, whose kind, player and
 * number were all correct, and was thrown away as `missing-field`.
 *
 * This is the ONE place the pipeline reinterprets rather than rejects, so the
 * boundaries matter more than the happy path.
 */
describe('normalizeCommands — a magnitude under another kind\'s name', () => {
  it('reads the historical failure as the city it was', () => {
    const { commands, rejected } = run([{ players: ['p1'], kind: 'city', count: 4 }])
    expect(rejected).toEqual([])
    expect(commands[0]).toMatchObject({
      desc: { kind: 'city', tiles: 4, completed: true },
    })
  })

  it('works whichever kind lent the name', () => {
    expect(run([{ players: ['p1'], kind: 'road', points: 5 }]).commands[0])
      .toMatchObject({ desc: { kind: 'road', tiles: 5 } })
    expect(run([{ players: ['p1'], kind: 'cloister', tiles: 8 }]).commands[0])
      .toMatchObject({ desc: { kind: 'cloister', surrounding: 8, completed: true } })
  })

  // The boundary that keeps this a repair rather than a guess: only a word some
  // kind actually uses for an amount, never any spare number in the object.
  it('ignores a number under a name no kind uses', () => {
    const { commands, rejected } = run([{ players: ['p1'], kind: 'road', foo: 5 }])
    expect(commands).toEqual([])
    expect(rejected.map((r) => r.reason)).toEqual(['missing-field'])
  })

  it('will not choose between two candidates', () => {
    const { commands, rejected } = run([{ players: ['p1'], kind: 'road', count: 5, points: 9 }])
    expect(commands).toEqual([])
    expect(rejected.map((r) => r.reason)).toEqual(['missing-field'])
  })

  it('leaves a command alone when its own magnitude is present', () => {
    const { commands } = run([{ players: ['p1'], kind: 'road', tiles: 3, count: 99 }])
    expect(commands[0]).toMatchObject({ desc: { kind: 'road', tiles: 3 } })
  })

  // Two magnitudes missing is not one slot to fill — `circus` needs an animal
  // as well, so there is no unambiguous home for the number.
  it('does not rescue a kind that is missing more than the number', () => {
    const { commands, rejected } = run(
      [{ players: ['p1'], kind: 'circus', tiles: 4 }],
      game({ expansions: { ...ALL_ON } }),
    )
    expect(commands).toEqual([])
    expect(rejected.map((r) => r.reason)).toEqual(['missing-field'])
  })

  it('still range-checks the recovered value', () => {
    const { commands, rejected } = run([{ players: ['p1'], kind: 'cloister', count: 99 }])
    expect(commands).toEqual([])
    expect(rejected.map((r) => r.reason)).toEqual(['out-of-range'])
  })
})

/**
 * The Tower's buy-back is the only command naming two players in DIFFERENT
 * roles, so it is the only one where "which player goes where" can be wrong
 * without the row looking wrong.
 */
describe('normalizeCommands — ransom', () => {
  const tower = () => game({ expansions: { ...BASE_ONLY, tower: true } })

  it('resolves both roles and emits a ransom command', () => {
    const r = run([{ players: ['p1'], kind: 'ransom', captor: 'p2' }], tower())
    expect(r.rejected).toEqual([])
    expect(r.commands).toEqual([{ action: 'ransom', playerIds: ['a'], captorId: 'b' }])
  })

  // No `amount`: the price is a constant the reducer applies to both halves.
  it('carries no amount of its own', () => {
    const [cmd] = run([{ players: ['p1'], kind: 'ransom', captor: 'p2' }], tower()).commands
    expect(cmd).not.toHaveProperty('amount')
  })

  it('rejects a captor ref that resolves to nobody', () => {
    const { commands, rejected } = run(
      [{ players: ['p1'], kind: 'ransom', captor: 'p9' }], tower())
    expect(commands).toEqual([])
    expect(rejected.map((x) => x.reason)).toEqual(['unknown-player'])
  })

  // Both names in `players` is the obvious misreading of «Никита выкупил мипла
  // у Кристины» — it would charge them both and pay nobody. The schema caps
  // `players` at one; this is the backstop for a decoder that ignores it.
  it('rejects both players named as payers', () => {
    const { commands, rejected } = run(
      [{ players: ['p1', 'p2'], kind: 'ransom', captor: 'p2' }], tower())
    expect(commands).toEqual([])
    expect(rejected.map((x) => x.reason)).toEqual(['too-many-players'])
  })

  it('rejects a self-ransom', () => {
    const { commands, rejected } = run(
      [{ players: ['p1'], kind: 'ransom', captor: 'p1' }], tower())
    expect(commands).toEqual([])
    expect(rejected.map((x) => x.reason)).toEqual(['out-of-range'])
  })

  // A buy-back with nobody to pay is not a buy-back, and there is no sane
  // opponent to invent — the same rule as an omitted magnitude.
  it('rejects a ransom with no captor at all', () => {
    const { commands, rejected } = run([{ players: ['p1'], kind: 'ransom' }], tower())
    expect(commands).toEqual([])
    expect(rejected.map((x) => x.reason)).toEqual(['missing-field'])
  })

  it('is absent entirely when The Tower is off', () => {
    const { commands, rejected } = run([{ players: ['p1'], kind: 'ransom', captor: 'p2' }])
    expect(commands).toEqual([])
    expect(rejected.map((x) => x.reason)).toEqual(['bad-shape'])
  })
})
