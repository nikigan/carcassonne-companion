import { describe, expect, it } from 'vitest'
import { applyAction, emptyGame, type GameAction } from './reducer'
import type { GameState, TokenType } from '../types'
import { emptyGoods } from '../types'
import { ALL_ON } from '../expansions'
import { RANSOM_COST } from '../scoring'

function gameWith(players: Array<{ id: string; score?: number }>): GameState {
  return {
    ...emptyGame,
    started: true,
    expansions: ALL_ON,
    players: players.map((p) => ({
      id: p.id, name: p.id, color: '#fff', score: p.score ?? 0,
      goods: emptyGoods(), gold: 0,
    })),
  }
}

describe('applyAction', () => {
  it('addScore adds points and prepends a log entry', () => {
    const s0 = gameWith([{ id: 'a' }])
    const act: GameAction = {
      type: 'addScore', id: 'e1', playerId: 'a', amount: 5,
      desc: { kind: 'castle', value: 5 }, timestamp: 1000,
    }
    const s1 = applyAction(s0, act)
    expect(s1.players[0].score).toBe(5)
    expect(s1.log[0]).toMatchObject({ id: 'e1', playerId: 'a', amount: 5 })
    expect(s0.players[0].score).toBe(0) // input not mutated
  })

  it('is deterministic: same base + action twice are equal', () => {
    const s0 = gameWith([{ id: 'a' }])
    const act: GameAction = {
      type: 'addScore', id: 'e1', playerId: 'a', amount: 5,
      desc: { kind: 'castle', value: 5 }, timestamp: 1000,
    }
    expect(applyAction(s0, act)).toEqual(applyAction(s0, act))
  })

  it('coalesces manual changes inside the merge window', () => {
    const s0 = gameWith([{ id: 'a' }])
    const a1: GameAction = { type: 'addScore', id: 'm1', playerId: 'a', amount: 2, desc: { kind: 'manual', amount: 2 }, timestamp: 1000 }
    const a2: GameAction = { type: 'addScore', id: 'm2', playerId: 'a', amount: 3, desc: { kind: 'manual', amount: 3 }, timestamp: 2000 }
    const s2 = applyAction(applyAction(s0, a1), a2)
    expect(s2.players[0].score).toBe(5)
    expect(s2.log).toHaveLength(1)
    expect(s2.log[0]).toMatchObject({ id: 'm1', amount: 5 })
  })

  it('starts a fresh manual entry after the window lapses', () => {
    const s0 = gameWith([{ id: 'a' }])
    const a1: GameAction = { type: 'addScore', id: 'm1', playerId: 'a', amount: 2, desc: { kind: 'manual', amount: 2 }, timestamp: 1000 }
    const a2: GameAction = { type: 'addScore', id: 'm2', playerId: 'a', amount: 3, desc: { kind: 'manual', amount: 3 }, timestamp: 9000 }
    const s2 = applyAction(applyAction(s0, a1), a2)
    expect(s2.log).toHaveLength(2)
  })

  it('setEntryCancelled crosses out an entry and removes its points', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 5, desc: { kind: 'castle', value: 5 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
    expect(s2.players[0].score).toBe(0)
    expect(s2.log).toHaveLength(1)
    expect(s2.log[0].cancelled).toBe(true)
  })

  it('setEntryCancelled restores the points when un-cancelled', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 5, desc: { kind: 'castle', value: 5 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
    const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'e1', cancelled: false })
    expect(s3.players[0].score).toBe(5)
    expect(s3.log[0].cancelled).toBe(false)
  })

  it('setEntryCancelled is idempotent — cancelling twice does not double-subtract', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 5, desc: { kind: 'castle', value: 5 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
    const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
    expect(s3.players[0].score).toBe(0)
    expect(s3).toEqual(s2)
  })

  it('cancelling a token entry takes the tokens back, not points', () => {
    const s0 = gameWith([{ id: 'a', score: 12 }])
    const s1 = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 2 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'tk-0', cancelled: true })
    expect(s2.players[0].goods.wine).toBe(0)
    expect(s2.players[0].score).toBe(12)
    const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'tk-0', cancelled: false })
    expect(s3.players[0].goods.wine).toBe(2)
    expect(s3.players[0].score).toBe(12)
  })

  it('cancelling a gold payout refunds the ingots so they can be re-scored', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { gold: 5 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'scoreGoldIngots', id: 'g', timestamp: 2 })
    expect(s2.players[0].score).toBe(10) // 5 ingots at rate 2
    expect(s2.players[0].gold).toBe(0)
    const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'g-0', cancelled: true })
    expect(s3.players[0].score).toBe(0)
    expect(s3.players[0].gold).toBe(5)
    // Re-scoring now yields exactly the same payout.
    const s4 = applyAction(s3, { type: 'scoreGoldIngots', id: 'g2', timestamp: 3 })
    expect(s4.players[0].score).toBe(10)
    expect(s4.players[0].gold).toBe(0)
  })

  // Built by hand rather than through `scoreTradeGoods`, which does not write
  // `tokens` until Task 5 — this pins the cancel branch on its own.
  it('cancelling a goods majority refunds the goods it consumed', () => {
    const s0 = gameWith([{ id: 'a', score: 10 }])
    s0.log = [{ id: 'gb', playerId: 'a', amount: 10, timestamp: 1, desc: { kind: 'goodsBonus', good: 'wine', tokens: 3 } }]
    const s1 = applyAction(s0, { type: 'setEntryCancelled', entryId: 'gb', cancelled: true })
    expect(s1.players[0].score).toBe(0)
    expect(s1.players[0].goods.wine).toBe(3)
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'gb', cancelled: false })
    expect(s2.players[0].score).toBe(10)
    expect(s2.players[0].goods.wine).toBe(0)
  })

  // A goodsBonus entry written before the log became a token ledger carries no
  // `tokens`; cancelling it must refund nothing rather than crash or drift.
  it('refunds nothing for a pre-ledger goods entry', () => {
    const s0 = gameWith([{ id: 'a', score: 10 }])
    s0.log = [{ id: 'old', playerId: 'a', amount: 10, timestamp: 1, desc: { kind: 'goodsBonus', good: 'wine' } }]
    const s1 = applyAction(s0, { type: 'setEntryCancelled', entryId: 'old', cancelled: true })
    expect(s1.players[0].score).toBe(0)
    expect(s1.players[0].goods.wine).toBe(0)
  })

  // A pre-ledger entry moves no tally at all, so the negative-tally guard has
  // nothing to weigh and must not block its score-only reversal. The tally here
  // is already negative — only reachable from a save written by an older,
  // buggier reducer, which is exactly the state a player would need to undo out
  // of rather than be locked into.
  it('still reverses a pre-ledger goods entry when the tally is negative', () => {
    const s0 = gameWith([{ id: 'a', score: 10 }])
    s0.players[0].goods = { wine: -1, grain: 0, cloth: 0 }
    s0.log = [{ id: 'old', playerId: 'a', amount: 10, timestamp: 1, desc: { kind: 'goodsBonus', good: 'wine' } }]
    const s1 = applyAction(s0, { type: 'setEntryCancelled', entryId: 'old', cancelled: true })
    expect(s1.players[0].score).toBe(0)
    expect(s1.players[0].goods.wine).toBe(-1)
    expect(s1.log[0].cancelled).toBe(true)
  })

  it('copyEntry copies desc + amount to each target and adds to their score', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }, { id: 'c' }])
    const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 8, desc: { kind: 'city', tiles: 4, pennants: 0, completed: true, cathedral: false, magic: 'none' }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: ['b', 'c'], timestamp: 2 })
    expect(s2.players.find((p) => p.id === 'b')!.score).toBe(8)
    expect(s2.players.find((p) => p.id === 'c')!.score).toBe(8)
    expect(s2.players.find((p) => p.id === 'a')!.score).toBe(8) // source untouched
    expect(s2.log[0]).toMatchObject({ id: 'cp-0', playerId: 'b', amount: 8, desc: { kind: 'city' } })
    expect(s2.log[1]).toMatchObject({ id: 'cp-1', playerId: 'c', amount: 8 })
    expect(s2.log).toHaveLength(3)
  })

  it('copyEntry ignores unknown or empty targets', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 4, desc: { kind: 'castle', value: 4 }, timestamp: 1 })
    const sUnknown = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: ['ghost'], timestamp: 2 })
    expect(sUnknown).toEqual(s1)
    const sEmpty = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: [], timestamp: 2 })
    expect(sEmpty).toEqual(s1)
  })

  it('copyEntry produces independent copies — cancelling the source leaves them intact', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 6, desc: { kind: 'castle', value: 6 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: ['b'], timestamp: 2 })
    const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
    expect(s3.players.find((p) => p.id === 'b')!.score).toBe(6) // copy unaffected
    expect(s3.log.find((e) => e.id === 'cp-0')!.cancelled).toBeUndefined()
  })

  it('copyEntry dedupes duplicate target ids — one copy, one score bump', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 5, desc: { kind: 'castle', value: 5 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: ['b', 'b'], timestamp: 2 })
    expect(s2.players.find((p) => p.id === 'b')!.score).toBe(5)
    expect(s2.log.filter((e) => e.playerId === 'b')).toHaveLength(1)
  })

  it('copyEntry hands a token row\'s tokens to the targets, and no points', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    const s1 = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 2 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'tk-0', targetIds: ['b'], timestamp: 2 })
    const b = s2.players.find((p) => p.id === 'b')!
    expect(b.goods.wine).toBe(2)
    expect(b.score).toBe(0)
    expect(s2.players.find((p) => p.id === 'a')!.goods.wine).toBe(2) // source untouched
    expect(s2.log.filter((e) => e.playerId === 'b')).toHaveLength(1)
  })

  it('copyEntry refuses a cash-in row, which carries a spend', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    s0.players[0].gold = 3
    const s1 = applyAction(s0, { type: 'scoreGoldIngots', id: 'g', timestamp: 1 })
    expect(applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'g-0', targetIds: ['b'], timestamp: 2 })).toBe(s1)
  })

  // A `gold`-only refusal check would pass even if a `goodsBonus` cash-in row
  // slipped through the guard, so this pins the other cash-in kind on its own.
  it('copyEntry refuses a goodsBonus row, which carries a spend', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    s0.players[0].goods = { wine: 3, grain: 0, cloth: 0 }
    const s1 = applyAction(s0, { type: 'scoreTradeGoods', id: 'tg', timestamp: 1 })
    expect(applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'tg-0', targetIds: ['b'], timestamp: 2 })).toBe(s1)
  })

  it('scoreTradeGoods awards majorities with deterministic entry ids; ties shared', () => {
    const s0: GameState = { ...gameWith([{ id: 'a' }, { id: 'b' }]) }
    s0.players[0].goods = { wine: 3, grain: 1, cloth: 0 }
    s0.players[1].goods = { wine: 3, grain: 2, cloth: 0 }
    const s1 = applyAction(s0, { type: 'scoreTradeGoods', id: 'tg', timestamp: 5 })
    // wine tie (a,b +10 each), grain b (+10)
    expect(s1.players[0].score).toBe(10)
    expect(s1.players[1].score).toBe(20)
    expect(s1.players[0].goods).toEqual(emptyGoods())
    expect(s1.log.every((e) => e.id.startsWith('tg-'))).toBe(true)
    expect(s1.log).toHaveLength(4) // wine ×2 (tie, both paid), grain ×2 (b paid, a not)
  })

  it('scoreTradeGoods logs a zero-point row for a holder who wins no majority', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    s0.players[0].goods = { wine: 3, grain: 0, cloth: 0 }
    s0.players[1].goods = { wine: 1, grain: 0, cloth: 0 }
    const s1 = applyAction(s0, { type: 'scoreTradeGoods', id: 'tg', timestamp: 5 })
    expect(s1.players[0].score).toBe(10)
    expect(s1.players[1].score).toBe(0)
    const rows = s1.log.filter((e) => e.desc.kind === 'goodsBonus')
    expect(rows).toHaveLength(2)
    expect(rows.find((e) => e.playerId === 'a')).toMatchObject({
      amount: 10, desc: { kind: 'goodsBonus', good: 'wine', tokens: 3 },
    })
    expect(rows.find((e) => e.playerId === 'b')).toMatchObject({
      amount: 0, desc: { kind: 'goodsBonus', good: 'wine', tokens: 1 },
    })
  })

  it('a cancelled goods payout hands the goods back, re-scorable', () => {
    const s0 = gameWith([{ id: 'a' }])
    s0.players[0].goods = { wine: 3, grain: 0, cloth: 0 }
    const s1 = applyAction(s0, { type: 'scoreTradeGoods', id: 'tg', timestamp: 2 })
    expect(s1.players[0].score).toBe(10)
    expect(s1.players[0].goods.wine).toBe(0)
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'tg-0', cancelled: true })
    expect(s2.players[0].score).toBe(0)
    expect(s2.players[0].goods.wine).toBe(3)
    // Re-scoring now yields exactly the same payout.
    const s3 = applyAction(s2, { type: 'scoreTradeGoods', id: 'tg2', timestamp: 3 })
    expect(s3.players[0].score).toBe(10)
    expect(s3.players[0].goods.wine).toBe(0)
  })

  // Regression: collect → cash in → cancel → cash in again → restore the
  // first (now-stale) cash-in. Before the refusal guard this double-paid the
  // 10 points and drove wine to -3.
  it('refuses to restore a trade-goods cash-in once its tokens were spent by a later payout', () => {
    const s0 = gameWith([{ id: 'a' }])
    let s = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 3 }, timestamp: 1 })
    s = applyAction(s, { type: 'scoreTradeGoods', id: 'tg', timestamp: 2 })
    expect(s.players[0].score).toBe(10)
    s = applyAction(s, { type: 'setEntryCancelled', entryId: 'tg-0', cancelled: true })
    expect(s.players[0].score).toBe(0)
    expect(s.players[0].goods.wine).toBe(3)
    s = applyAction(s, { type: 'scoreTradeGoods', id: 'tg2', timestamp: 3 })
    expect(s.players[0].score).toBe(10)
    expect(s.players[0].goods.wine).toBe(0)
    const restored = applyAction(s, { type: 'setEntryCancelled', entryId: 'tg-0', cancelled: false })
    expect(restored.players[0].score).toBe(10) // not 20
    expect(restored.players[0].goods.wine).toBe(0) // not -3
  })

  // The gold equivalent of the regression above.
  it('refuses to restore a gold cash-in once its ingots were spent by a later payout', () => {
    const s0 = gameWith([{ id: 'a' }])
    let s = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { gold: 5 }, timestamp: 1 })
    s = applyAction(s, { type: 'scoreGoldIngots', id: 'g', timestamp: 2 })
    expect(s.players[0].score).toBe(10) // 5 ingots at rate 2
    s = applyAction(s, { type: 'setEntryCancelled', entryId: 'g-0', cancelled: true })
    expect(s.players[0].score).toBe(0)
    expect(s.players[0].gold).toBe(5)
    s = applyAction(s, { type: 'scoreGoldIngots', id: 'g2', timestamp: 3 })
    expect(s.players[0].score).toBe(10)
    expect(s.players[0].gold).toBe(0)
    const restored = applyAction(s, { type: 'setEntryCancelled', entryId: 'g-0', cancelled: false })
    expect(restored.players[0].score).toBe(10) // not 20
    expect(restored.players[0].gold).toBe(0) // not -5
  })

  it('refuses to cancel a token row once its tokens were already cashed in', () => {
    const s0 = gameWith([{ id: 'a' }])
    let s = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 3 }, timestamp: 1 })
    s = applyAction(s, { type: 'scoreTradeGoods', id: 'tg', timestamp: 2 })
    const attempted = applyAction(s, { type: 'setEntryCancelled', entryId: 'tk-0', cancelled: true })
    expect(attempted).toBe(s) // refused, state unchanged
  })

  // Guard-doesn't-overreach: a token row with nothing spent against it yet
  // still cancels and restores exactly as it always has.
  it('still cancels and restores a token row that has not yet been cashed in', () => {
    const s0 = gameWith([{ id: 'a', score: 12 }])
    const s1 = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 2 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'tk-0', cancelled: true })
    expect(s2.players[0].goods.wine).toBe(0)
    expect(s2.players[0].score).toBe(12)
    const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'tk-0', cancelled: false })
    expect(s3.players[0].goods.wine).toBe(2)
    expect(s3.players[0].score).toBe(12)
  })

  /** The tally the log says a player holds: collected, less what was cashed in. */
  function ledgerOf(s: GameState, playerId: string, token: TokenType): number {
    return s.log
      .filter((e) => e.playerId === playerId && !e.cancelled)
      .reduce((n, e) => {
        const d = e.desc
        if (d.kind === 'token' && d.token === token) return n + d.count
        if (d.kind === 'gold' && token === 'gold') return n - d.ingots
        if (d.kind === 'goodsBonus' && d.good === token) return n - (d.tokens ?? 0)
        return n
      }, 0)
  }

  /** The tally the player record actually holds. */
  function heldOf(s: GameState, playerId: string, token: TokenType): number {
    const p = s.players.find((x) => x.id === playerId)!
    return token === 'gold' ? p.gold : p.goods[token]
  }

  it('holds the ledger invariant across collect, cash-in, cancel and restore', () => {
    let s = gameWith([{ id: 'a' }, { id: 'b' }])
    s = applyAction(s, { type: 'recordTokens', id: 't1', playerId: 'a', delta: { wine: 3, gold: 2 }, timestamp: 1 })
    s = applyAction(s, { type: 'recordTokens', id: 't2', playerId: 'b', delta: { wine: 1 }, timestamp: 2 })
    s = applyAction(s, { type: 'setEntryCancelled', entryId: 't1-0', cancelled: true })
    s = applyAction(s, { type: 'setEntryCancelled', entryId: 't1-0', cancelled: false })
    s = applyAction(s, { type: 'scoreTradeGoods', id: 'tg', timestamp: 3 })
    s = applyAction(s, { type: 'scoreGoldIngots', id: 'g', timestamp: 4 })
    s = applyAction(s, { type: 'setEntryCancelled', entryId: 'g-0', cancelled: true })
    // t1-0 (a's wine) was already consumed by the trade-goods payout above —
    // an attempt to cancel it must be refused, and the invariant must survive
    // the attempt (not just the actions that actually applied).
    const spentCancelAttempt = applyAction(s, { type: 'setEntryCancelled', entryId: 't1-0', cancelled: true })
    expect(spentCancelAttempt).toBe(s)
    s = spentCancelAttempt

    for (const id of ['a', 'b']) {
      for (const token of ['wine', 'grain', 'cloth', 'gold'] as const) {
        // Compared as tuples so a failure names the player and token it broke on.
        expect([id, token, heldOf(s, id, token)]).toEqual([id, token, ledgerOf(s, id, token)])
      }
    }
  })

  it('recordTokens moves the tally and logs one zero-point entry per token', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, {
      type: 'recordTokens', id: 'tk', playerId: 'a',
      delta: { wine: 2, gold: 1 }, timestamp: 7,
    })
    expect(s1.players[0].goods.wine).toBe(2)
    expect(s1.players[0].gold).toBe(1)
    expect(s1.players[0].score).toBe(0)
    expect(s1.log).toHaveLength(2)
    expect(s1.log.map((e) => e.id)).toEqual(['tk-0', 'tk-1'])
    expect(s1.log.every((e) => e.amount === 0)).toBe(true)
    expect(s1.log[0].desc).toEqual({ kind: 'token', token: 'wine', count: 2 })
    expect(s1.log[1].desc).toEqual({ kind: 'token', token: 'gold', count: 1 })
  })

  it('recordTokens ignores a delta that hands out nothing', () => {
    const s0 = gameWith([{ id: 'a' }])
    expect(applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: {}, timestamp: 7 })).toBe(s0)
    expect(applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 0 }, timestamp: 7 })).toBe(s0)
  })

  it('recordTokens ignores an unknown player', () => {
    const s0 = gameWith([{ id: 'a' }])
    expect(applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'ghost', delta: { wine: 1 }, timestamp: 7 })).toBe(s0)
  })

  it('scoreGoldIngots scores progressively then clears gold', () => {
    const s0 = gameWith([{ id: 'a' }])
    s0.players[0].gold = 5 // 5 * rate(2) = 10
    const s1 = applyAction(s0, { type: 'scoreGoldIngots', id: 'g', timestamp: 5 })
    expect(s1.players[0].score).toBe(10)
    expect(s1.players[0].gold).toBe(0)
  })

  it('removePlayer prunes that player\'s log entries', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 5, desc: { kind: 'castle', value: 5 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'removePlayer', id: 'a' })
    expect(s2.players).toHaveLength(1)
    expect(s2.log).toHaveLength(0)
  })

  it('newGame resets but keeps the expansion selection', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, { type: 'newGame' })
    expect(s1.players).toHaveLength(0)
    expect(s1.started).toBe(false)
    expect(s1.expansions).toEqual(ALL_ON)
    expect(s1.pendingMessages).toEqual([])
  })

  describe('pendingMessages (The Messengers)', () => {
    it('earnMessage adds a player id and is idempotent', () => {
      const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
      const s1 = applyAction(s0, { type: 'earnMessage', playerId: 'a' })
      expect(s1.pendingMessages).toEqual(['a'])
      // Re-earning the same player is a no-op (returns the same reference).
      const s2 = applyAction(s1, { type: 'earnMessage', playerId: 'a' })
      expect(s2).toBe(s1)
      const s3 = applyAction(s2, { type: 'earnMessage', playerId: 'b' })
      expect(s3.pendingMessages).toEqual(['a', 'b'])
    })

    it('dismissMessage removes one badge, resolveMessages clears all', () => {
      let s = gameWith([{ id: 'a' }, { id: 'b' }])
      s = applyAction(s, { type: 'earnMessage', playerId: 'a' })
      s = applyAction(s, { type: 'earnMessage', playerId: 'b' })
      const dismissed = applyAction(s, { type: 'dismissMessage', playerId: 'a' })
      expect(dismissed.pendingMessages).toEqual(['b'])
      const resolved = applyAction(s, { type: 'resolveMessages' })
      expect(resolved.pendingMessages).toEqual([])
    })

    it('tolerates a legacy state with no pendingMessages field', () => {
      const legacy = gameWith([{ id: 'a' }]) as GameState
      delete (legacy as { pendingMessages?: string[] }).pendingMessages
      const s1 = applyAction(legacy, { type: 'earnMessage', playerId: 'a' })
      expect(s1.pendingMessages).toEqual(['a'])
    })

    it('resetScores clears pending badges', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'earnMessage', playerId: 'a' })
      const reset = applyAction(s, { type: 'resetScores' })
      expect(reset.pendingMessages).toEqual([])
    })

    it('removePlayer drops that player\'s badge', () => {
      let s = gameWith([{ id: 'a' }, { id: 'b' }])
      s = applyAction(s, { type: 'earnMessage', playerId: 'a' })
      s = applyAction(s, { type: 'earnMessage', playerId: 'b' })
      const s1 = applyAction(s, { type: 'removePlayer', id: 'a' })
      expect(s1.pendingMessages).toEqual(['b'])
    })

    it('turning The Messages off clears pending badges', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'earnMessage', playerId: 'a' })
      const off = applyAction(s, { type: 'setExpansion', expansion: 'messages', on: false })
      expect(off.pendingMessages).toEqual([])
    })
  })

  describe('endgame phase', () => {
    it('setEndgame on sets the flag and clears pending badges', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'earnMessage', playerId: 'a' })
      const on = applyAction(s, { type: 'setEndgame', on: true })
      expect(on.endgame).toBe(true)
      expect(on.pendingMessages).toEqual([])
    })

    it('setEndgame off clears the flag but leaves pending badges', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'setEndgame', on: true })
      s = applyAction(s, { type: 'earnMessage', playerId: 'a' })
      const off = applyAction(s, { type: 'setEndgame', on: false })
      expect(off.endgame).toBe(false)
      expect(off.pendingMessages).toEqual(['a'])
    })

    it('resetScores resets the endgame flag', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'setEndgame', on: true })
      const reset = applyAction(s, { type: 'resetScores' })
      expect(reset.endgame).toBe(false)
    })

    it('newGame starts back in play (endgame false)', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'setEndgame', on: true })
      const fresh = applyAction(s, { type: 'newGame' })
      expect(fresh.endgame).toBe(false)
    })
  })

  it('startGame stamps gameId and clubCode and marks started', () => {
    const s0 = { ...gameWith([{ id: 'a' }]), started: false }
    const s1 = applyAction(s0, { type: 'startGame', gameId: 'game-1', clubCode: 'MYCLUB' })
    expect(s1.started).toBe(true)
    expect(s1.gameId).toBe('game-1')
    expect(s1.clubCode).toBe('MYCLUB')
  })

  it('startGame with no clubCode leaves the game unbound', () => {
    const s0 = { ...gameWith([{ id: 'a' }]), started: false }
    const s1 = applyAction(s0, { type: 'startGame', gameId: 'game-1' })
    expect(s1.clubCode).toBeUndefined()
  })

  it('finishGame sets finishedAt only while started and not already finished', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, { type: 'finishGame', at: 42 })
    expect(s1.finishedAt).toBe(42)
    // idempotent: a second finish is a no-op
    expect(applyAction(s1, { type: 'finishGame', at: 99 })).toBe(s1)
    // a not-started game cannot finish
    const notStarted = { ...s0, started: false }
    expect(applyAction(notStarted, { type: 'finishGame', at: 1 })).toBe(notStarted)
  })

  it('addPlayer carries a rosterId when supplied', () => {
    const s0 = { ...emptyGame }
    const s1 = applyAction(s0, { type: 'addPlayer', id: 'p1', name: 'Al', color: '#fff', rosterId: 'r1' })
    expect(s1.players[0].rosterId).toBe('r1')
  })

  it('newGame clears gameId, clubCode and finishedAt', () => {
    let s = applyAction(gameWith([{ id: 'a' }]), { type: 'startGame', gameId: 'g', clubCode: 'C' })
    s = applyAction(s, { type: 'finishGame', at: 1 })
    const ng = applyAction(s, { type: 'newGame' })
    expect(ng.gameId).toBeUndefined()
    expect(ng.clubCode).toBeUndefined()
    expect(ng.finishedAt).toBeUndefined()
  })

  it('startGame clears a stale finishedAt (finish → editPlayers → startGame)', () => {
    let s = applyAction(gameWith([{ id: 'a' }]), { type: 'startGame', gameId: 'g1', clubCode: 'C' })
    s = applyAction(s, { type: 'finishGame', at: 5 })
    s = applyAction(s, { type: 'editPlayers' })
    const started = applyAction(s, { type: 'startGame', gameId: 'g2' })
    expect(started.started).toBe(true)
    expect(started.finishedAt).toBeUndefined()
  })

  it('resetScores clears finishedAt', () => {
    let s = applyAction(gameWith([{ id: 'a' }]), { type: 'startGame', gameId: 'g1' })
    s = applyAction(s, { type: 'finishGame', at: 5 })
    const reset = applyAction(s, { type: 'resetScores' })
    expect(reset.finishedAt).toBeUndefined()
  })

  describe('ransom (The Tower)', () => {
    const ransom = (over: Partial<GameAction & { type: 'ransom' }> = {}): GameAction => ({
      type: 'ransom', id: 'r1', payerId: 'a', captorId: 'b', timestamp: 1000, ...over,
    })

    it('moves the price from the payer to the captor', () => {
      const s0 = gameWith([{ id: 'a', score: 10 }, { id: 'b', score: 4 }])
      const s1 = applyAction(s0, ransom())
      expect(s1.players[0].score).toBe(10 - RANSOM_COST)
      expect(s1.players[1].score).toBe(4 + RANSOM_COST)
    })

    it('leaves the table total unchanged — it is a transfer, not a score', () => {
      const s0 = gameWith([{ id: 'a', score: 10 }, { id: 'b', score: 4 }, { id: 'c', score: 7 }])
      const total = (s: GameState) => s.players.reduce((n, p) => n + p.score, 0)
      expect(total(applyAction(s0, ransom()))).toBe(total(s0))
    })

    it('writes one entry per side, linked by a shared groupId', () => {
      const s1 = applyAction(gameWith([{ id: 'a', score: 10 }, { id: 'b' }]), ransom())
      expect(s1.log).toHaveLength(2)
      expect(s1.log[0]).toMatchObject({
        playerId: 'a', amount: -RANSOM_COST, desc: { kind: 'ransom', role: 'paid' }, groupId: 'r1',
      })
      expect(s1.log[1]).toMatchObject({
        playerId: 'b', amount: RANSOM_COST, desc: { kind: 'ransom', role: 'received' }, groupId: 'r1',
      })
    })

    // The rulebook: "If you do not have at least 3 points, you may not buy back
    // a meeple (this would drop your score below 0, which is not allowed)."
    it('refuses a payer who cannot afford the price', () => {
      const s0 = gameWith([{ id: 'a', score: RANSOM_COST - 1 }, { id: 'b' }])
      expect(applyAction(s0, ransom())).toBe(s0)
    })

    it('allows a payer with exactly the price, landing them on zero', () => {
      const s0 = gameWith([{ id: 'a', score: RANSOM_COST }, { id: 'b' }])
      expect(applyAction(s0, ransom()).players[0].score).toBe(0)
    })

    it('refuses a self-ransom and an unknown counterpart', () => {
      const s0 = gameWith([{ id: 'a', score: 10 }, { id: 'b' }])
      expect(applyAction(s0, ransom({ captorId: 'a' }))).toBe(s0)
      expect(applyAction(s0, ransom({ captorId: 'nobody' }))).toBe(s0)
      expect(applyAction(s0, ransom({ payerId: 'nobody' }))).toBe(s0)
    })

    // The point of the groupId: half a cancelled transfer would leave three
    // points minted out of nothing on the captor's side.
    it('cancels both halves together, from either side', () => {
      const s0 = gameWith([{ id: 'a', score: 10 }, { id: 'b', score: 4 }])
      const s1 = applyAction(s0, ransom())
      for (const entryId of ['r1-0', 'r1-1']) {
        const cancelled = applyAction(s1, { type: 'setEntryCancelled', entryId, cancelled: true })
        expect(cancelled.players[0].score).toBe(10)
        expect(cancelled.players[1].score).toBe(4)
        expect(cancelled.log.every((e) => e.cancelled)).toBe(true)
      }
    })

    it('restores both halves together', () => {
      const s1 = applyAction(gameWith([{ id: 'a', score: 10 }, { id: 'b', score: 4 }]), ransom())
      const off = applyAction(s1, { type: 'setEntryCancelled', entryId: 'r1-0', cancelled: true })
      const on = applyAction(off, { type: 'setEntryCancelled', entryId: 'r1-1', cancelled: false })
      expect(on.players[0].score).toBe(10 - RANSOM_COST)
      expect(on.players[1].score).toBe(4 + RANSOM_COST)
      expect(on.log.some((e) => e.cancelled)).toBe(false)
    })

    // A copy would award three points nobody paid, and carry no groupId to
    // cancel it back out with.
    it('copyEntry refuses a ransom row', () => {
      const s1 = applyAction(gameWith([{ id: 'a', score: 10 }, { id: 'b' }, { id: 'c' }]), ransom())
      const copied = applyAction(s1, {
        type: 'copyEntry', id: 'c1', entryId: 'r1-1', targetIds: ['c'], timestamp: 2000,
      })
      expect(copied).toBe(s1)
    })
  })
})
