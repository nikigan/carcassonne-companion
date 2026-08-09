import { describe, expect, it } from 'vitest'
import { normalizeCommands } from './normalize'
import type { GameState, Player } from '../types'
import { emptyGoods } from '../types'
import { BASE_ONLY } from '../expansions'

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
})
