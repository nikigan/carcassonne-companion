import { describe, expect, it } from 'vitest'
import { tokenEntries, tokenSummary } from './VoiceConfirmModal'
import type { Strings } from '../i18n'

/**
 * A token row stores a `TokenDelta` while its editors are the scoring sheet's
 * goods form — four steppers, so a row that arrives carrying one good can be
 * edited into several, or emptied. These two read the delta back, and are the
 * only part of the confirmation card testable without a DOM setup (this repo
 * has none — components are verified by running the app).
 */

const t = {
  voiceTokenRow: (token: string, count: number) => `${token} ×${count}`,
  goodNames: { wine: 'Wine', grain: 'Grain', cloth: 'Cloth' },
  goldIngots: 'Gold ingots',
} as unknown as Strings

describe('tokenEntries', () => {
  it('reads the single good a normalized row carries', () => {
    expect(tokenEntries({ wine: 2 })).toEqual([{ good: 'wine', count: 2 }])
    expect(tokenEntries({ gold: 5 })).toEqual([{ good: 'gold', count: 5 }])
  })

  // The goods form writes every stepper it renders, so an untouched good sits
  // in the delta as 0 — reporting it would hand out a good nobody collected.
  it('skips a zeroed good rather than reporting it', () => {
    expect(tokenEntries({ wine: 0, cloth: 3 })).toEqual([{ good: 'cloth', count: 3 }])
  })

  it('reports every good on an edited multi-good row', () => {
    expect(tokenEntries({ wine: 2, grain: 1 })).toEqual([
      { good: 'wine', count: 2 },
      { good: 'grain', count: 1 },
    ])
  })

  // An emptied row is what `isZero` flags: applying it would move no counter
  // while looking like it did.
  it('reports nothing for an empty or all-zero delta', () => {
    expect(tokenEntries({})).toEqual([])
    expect(tokenEntries({ wine: 0, gold: 0 })).toEqual([])
  })
})

describe('tokenSummary', () => {
  it('names the good and its count', () => {
    expect(tokenSummary({ wine: 2 }, t)).toBe('🛢️ Wine ×2')
  })

  // `gold` is an ingot, not a trade good, so it is absent from `t.goodNames`
  // and from GOODS_EMOJI — both fall back rather than rendering "undefined".
  it('handles gold, which is not a trade good', () => {
    expect(tokenSummary({ gold: 3 }, t)).toBe('🟨 Gold ingots ×3')
  })

  it('lists every good on a multi-good row', () => {
    expect(tokenSummary({ wine: 2, cloth: 1 }, t)).toBe('🛢️ Wine ×2, 🧣 Cloth ×1')
  })

  it('is empty when the row hands out nothing', () => {
    expect(tokenSummary({ grain: 0 }, t)).toBe('')
  })
})
