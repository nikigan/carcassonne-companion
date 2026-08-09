import { describe, expect, it } from 'vitest'
import { activeExpansions, buildVoiceContext, playerRefs } from './context'
import type { GameState, Player } from '../types'
import { emptyGoods } from '../types'
import { BASE_ONLY } from '../expansions'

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

  it('gives a custom hex no color key, so only the name can address them', () => {
    const ctx = buildVoiceContext(game([player('a', 'Настя', '#123456')]), 'ru')
    expect(ctx.players[0].color).toBeNull()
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
  it('maps refs back to real ids in the same order buildVoiceContext used', () => {
    const state = game([player('a1', 'A', '#D33A2C'), player('b2', 'B', '#2C6FD3')])
    expect(playerRefs(state).get('p2')).toBe('b2')
  })
})

describe('activeExpansions', () => {
  it('agrees exactly with what buildVoiceContext puts in the context', () => {
    const state = game([player('a', 'A', '#D33A2C')], {
      expansions: { ...BASE_ONLY, circus: true, abbot: true },
    })
    expect(activeExpansions(state)).toEqual(buildVoiceContext(state, 'en').expansions)
  })
})
