import { describe, expect, it } from 'vitest'
import { tokenEntries, tokenSpend } from './tokens'

/**
 * The fan-out both the reducer and the voice confirmation card read a
 * `TokenDelta` through. Order is fixed rather than taken from the delta's own
 * keys: the reducer derives `${id}-${i}` entry ids from this list, and two
 * clients in a room must derive the same ids from the same action.
 */
describe('tokenEntries', () => {
  it('reads the single token a normalized voice row carries', () => {
    expect(tokenEntries({ wine: 2 })).toEqual([{ good: 'wine', count: 2 }])
    expect(tokenEntries({ gold: 5 })).toEqual([{ good: 'gold', count: 5 }])
  })

  // The goods form writes every stepper it renders, so an untouched good sits
  // in the delta as 0 — reporting it would hand out a good nobody collected.
  it('skips a zeroed good rather than reporting it', () => {
    expect(tokenEntries({ wine: 0, cloth: 3 })).toEqual([{ good: 'cloth', count: 3 }])
  })

  it('reports every token on an edited multi-good row', () => {
    expect(tokenEntries({ wine: 2, grain: 1 })).toEqual([
      { good: 'wine', count: 2 },
      { good: 'grain', count: 1 },
    ])
  })

  it('reports nothing for an empty or all-zero delta', () => {
    expect(tokenEntries({})).toEqual([])
    expect(tokenEntries({ wine: 0, gold: 0 })).toEqual([])
  })

  // Two clients in a room reduce the same action; a delta that reached them
  // with different key order must still produce the same list, in the same
  // order, or their `${id}-${i}` entry ids diverge.
  it('is canonically ordered, not delta-key ordered', () => {
    expect(tokenEntries({ gold: 1, wine: 2 })).toEqual([
      { good: 'wine', count: 2 },
      { good: 'gold', count: 1 },
    ])
    expect(tokenEntries({ gold: 1, wine: 2 })).toEqual(tokenEntries({ wine: 2, gold: 1 }))
  })
})

/**
 * Read by two callers that must never disagree: the log row's debit chip, and
 * the reducer's cancel guard deciding what reversing the entry hands back.
 */
describe('tokenSpend', () => {
  it('reports what each end-of-game payout consumed', () => {
    expect(tokenSpend({ kind: 'gold', ingots: 5 })).toEqual({ token: 'gold', count: 5 })
    expect(tokenSpend({ kind: 'goodsBonus', good: 'wine', tokens: 3 }))
      .toEqual({ token: 'wine', count: 3 })
  })

  // A non-majority holder's row pays nothing but still spent their tokens, so
  // it carries a debit like any other payout.
  it('reports the spend on a zero-point row', () => {
    expect(tokenSpend({ kind: 'goodsBonus', good: 'cloth', tokens: 1 }))
      .toEqual({ token: 'cloth', count: 1 })
  })

  // Written before the log became a token ledger: there is nothing to show and
  // nothing to refund, which is not the same as a spend of zero.
  it('reports nothing for a pre-ledger goods entry', () => {
    expect(tokenSpend({ kind: 'goodsBonus', good: 'wine' })).toBeNull()
  })

  it('reports nothing for kinds that consume no tokens', () => {
    expect(tokenSpend({ kind: 'token', token: 'wine', count: 2 })).toBeNull()
    expect(tokenSpend({ kind: 'castle', value: 5 })).toBeNull()
    expect(tokenSpend({ kind: 'manual', amount: -3 })).toBeNull()
  })
})
