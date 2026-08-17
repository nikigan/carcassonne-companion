import { describe, expect, it } from 'vitest'
import { amountOf } from './amount'
import { RANSOM_COST, SURROUNDING_FULL } from '../scoring'

/**
 * `amountOf` is the one place a `ScoreDescriptor` becomes points, and both
 * scoring UIs price their forms through it — the sheet's Apply bar and the
 * voice card's per-row total. These cover the mappings a caller could plausibly
 * get wrong; the underlying math is `scoring.test.ts`'s job.
 */
describe('amountOf', () => {
  it('applies the magic figure on top of a road or city', () => {
    expect(amountOf({ kind: 'road', tiles: 4, completed: true, inn: false, magic: 'none' })).toBe(4)
    expect(amountOf({ kind: 'road', tiles: 4, completed: true, inn: false, magic: 'mage' })).toBe(8)
    expect(amountOf({ kind: 'road', tiles: 4, completed: true, inn: false, magic: 'witch' })).toBe(2)
  })

  it('counts a city\'s coats of arms with its tiles', () => {
    const city = { kind: 'city', completed: true, cathedral: false, magic: 'none' } as const
    expect(amountOf({ ...city, tiles: 4, pennants: 2 })).toBe(12)
    // Which is exactly why the sheet may collapse them into one stepper when
    // the mage — the only figure that cares about the split — is out of play.
    expect(amountOf({ ...city, tiles: 6, pennants: 0 })).toBe(12)
  })

  // A garden never takes the completed branch, yet a fully surrounded one must
  // still be worth the same 9 as a finished monastery: `1 + 8` already is 9.
  it('scores a full garden like a completed monastery', () => {
    expect(amountOf({ kind: 'garden', surrounding: SURROUNDING_FULL })).toBe(9)
    expect(amountOf({ kind: 'cloister', surrounding: SURROUNDING_FULL, completed: true })).toBe(9)
    expect(amountOf({ kind: 'abbey', surrounding: SURROUNDING_FULL, completed: true })).toBe(9)
  })

  it('ignores the pig on a barn', () => {
    const field = { kind: 'field', cities: 2, castles: 0 } as const
    expect(amountOf({ ...field, mode: 'barn', pig: false })).toBe(8)
    expect(amountOf({ ...field, mode: 'barn', pig: true })).toBe(8)
    expect(amountOf({ ...field, mode: 'farmer', pig: true })).toBe(8)
  })

  it('passes a manual adjustment through with its sign', () => {
    expect(amountOf({ kind: 'manual', amount: -5 })).toBe(-5)
  })

  // These are produced by the reducer rather than by a form, but they are part
  // of the descriptor union and must still price.
  it('prices the reducer-only descriptors', () => {
    expect(amountOf({ kind: 'gold', ingots: 4 })).toBe(8)
    expect(amountOf({ kind: 'goodsBonus', good: 'wine' })).toBe(10)
    expect(amountOf({ kind: 'goodsBonus', good: 'wine', tokens: 3 })).toBe(10)
  })

  // A collected token is worth nothing at the moment it is collected; its value
  // arrives later, through the cash-in entry that consumes it.
  it('prices a collected token at zero', () => {
    expect(amountOf({ kind: 'token', token: 'wine', count: 2 })).toBe(0)
    expect(amountOf({ kind: 'token', token: 'gold', count: 5 })).toBe(0)
  })

  // The Tower's buy-back is a transfer, so its two halves must be exact
  // opposites — anything else would leak or mint points across the table.
  it('prices the two halves of a ransom as opposites', () => {
    expect(amountOf({ kind: 'ransom', role: 'paid' })).toBe(-RANSOM_COST)
    expect(amountOf({ kind: 'ransom', role: 'received' })).toBe(RANSOM_COST)
    expect(
      amountOf({ kind: 'ransom', role: 'paid' }) + amountOf({ kind: 'ransom', role: 'received' }),
    ).toBe(0)
  })
})
