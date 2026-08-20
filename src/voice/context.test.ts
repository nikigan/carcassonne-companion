import { describe, expect, it } from 'vitest'
import { activeExpansions, buildVoiceContext, playerRefs } from './context'
import type { GameState, Player } from '../types'
import { emptyGoods } from '../types'
import { BASE_ONLY, EXPANSIONS, type ExpansionConfig } from '../expansions'

const player = (id: string, name: string, color: string): Player => ({
  id, name, color, score: 0, goods: emptyGoods(), gold: 0,
})

const game = (players: Player[], over: Partial<GameState> = {}): GameState => ({
  players, log: [], started: true, endgame: false,
  expansions: { ...BASE_ONLY }, ...over,
} as GameState)

describe('buildVoiceContext', () => {
  it('assigns short sequential refs, not the real player ids', () => {
    const ctx = buildVoiceContext(game([
      player('a1b2c3', 'Настя', '#E86AA6'),
      player('d4e5f6', 'Женя', '#2C6FD3'),
    ]), 'ru')
    expect(ctx.players.map((p) => p.ref)).toEqual(['p1', 'p2'])
    expect(JSON.stringify(ctx)).not.toContain('a1b2c3')
  })

  it('resolves a palette hex to its color key, case-insensitively', () => {
    const ctx = buildVoiceContext(game([player('a', 'Настя', '#e86aa6')]), 'ru')
    expect(ctx.players[0].color).toBe('pink')
  })

  it('passes a custom hex through for the model to read', () => {
    const ctx = buildVoiceContext(game([player('a', 'Настя', '#8000FF')]), 'ru')
    expect(ctx.players[0].color).toBe('#8000ff')
  })

  // The case this exists for: a swatch and a custom color that a
  // nearest-swatch rule would collapse onto the same word.
  it('keeps a custom color distinct from the swatch nearest to it', () => {
    const ctx = buildVoiceContext(game([
      player('a', 'Женя', '#2C6FD3'), // the palette blue
      player('b', 'Ваня', '#8000FF'), // a custom purple
    ]), 'ru')
    expect(ctx.players.map((p) => p.color)).toEqual(['blue', '#8000ff'])
  })

  it('lowercases a hex, so the same color is the same string every request', () => {
    const ctx = buildVoiceContext(game([player('a', 'Настя', '#8000FF')]), 'ru')
    expect(ctx.players[0].color).toBe('#8000ff')
    expect(buildVoiceContext(game([player('a', 'Настя', '#8000ff')]), 'ru')).toEqual(ctx)
  })

  it('leaves two different custom colors both addressable', () => {
    const ctx = buildVoiceContext(game([
      player('a', 'Ваня', '#8000FF'),
      player('b', 'Крис', '#fc9803'),
    ]), 'ru')
    expect(ctx.players.map((p) => p.color)).toEqual(['#8000ff', '#fc9803'])
  })

  it('blanks a color two players share, rather than guessing between them', () => {
    const ctx = buildVoiceContext(game([
      player('a', 'Крис', '#D33A2C'),
      player('b', 'Настя', '#d33a2c'),
      player('c', 'Женя', '#2C6FD3'),
    ]), 'ru')
    expect(ctx.players.map((p) => p.color)).toEqual([null, null, 'blue'])
  })

  it('blanks a shared custom color too', () => {
    const ctx = buildVoiceContext(game([
      player('a', 'Крис', '#8000FF'),
      player('b', 'Настя', '#8000ff'),
    ]), 'ru')
    expect(ctx.players.map((p) => p.color)).toEqual([null, null])
  })

  it('lists only the active expansions', () => {
    const ctx = buildVoiceContext(
      game([player('a', 'A', '#D33A2C')], {
        expansions: { ...BASE_ONLY, innsCathedrals: true, circus: true },
      }), 'en')
    expect(ctx.expansions).toEqual(['innsCathedrals', 'circus'])
  })

  it('carries lang and endgame through', () => {
    const ctx = buildVoiceContext(game([player('a', 'A', '#D33A2C')], { endgame: true }), 'ru')
    expect(ctx.lang).toBe('ru')
    expect(ctx.endgame).toBe(true)
  })
})

describe('playerRefs', () => {
  it('round-trips: every ref buildVoiceContext assigns resolves back to that player', () => {
    const state = game([
      player('a1', 'Настя', '#D33A2C'),
      player('b2', 'Женя', '#2C6FD3'),
      player('c3', 'Custom', '#123456'),
    ])
    const ctx = buildVoiceContext(state, 'en')
    const refs = playerRefs(state)
    expect(ctx.players.map((p) => refs.get(p.ref))).toEqual(state.players.map((p) => p.id))
  })
})

describe('activeExpansions', () => {
  it('agrees exactly with what buildVoiceContext puts in the context', () => {
    const state = game([player('a', 'A', '#D33A2C')], {
      expansions: { ...BASE_ONLY, circus: true, abbot: true },
    })
    expect(activeExpansions(state)).toEqual(buildVoiceContext(state, 'en').expansions)
  })

  it('orders by the EXPANSIONS registry, not by object key order', () => {
    // Keys written abbeyMayor-first; the registry puts innsCathedrals first.
    const expansions = EXPANSIONS.reduce(
      (acc, e) => { acc[e.id] = false; return acc },
      {} as ExpansionConfig,
    )
    const outOfOrder: ExpansionConfig = { ...expansions }
    delete (outOfOrder as Record<string, unknown>).abbeyMayor
    delete (outOfOrder as Record<string, unknown>).innsCathedrals
    const config = { abbeyMayor: true, ...outOfOrder, innsCathedrals: true } as ExpansionConfig

    const state = game([player('a', 'A', '#D33A2C')], { expansions: config })
    expect(activeExpansions(state)).toEqual(['innsCathedrals', 'abbeyMayor'])
  })
})
