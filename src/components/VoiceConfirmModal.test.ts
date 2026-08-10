import { describe, expect, it } from 'vitest'
import { tokenDelta, tokenEntry } from './VoiceConfirmModal'

/**
 * A token row stores a `TokenDelta` while its editors are the ordinary
 * `token`/`count` fields from `VOICE_KINDS`. These two bridge the shapes, and
 * are the only part of the confirmation card that can be tested without a DOM
 * setup (this repo has none — components are verified by running the app).
 */
describe('tokenEntry / tokenDelta', () => {
  it('reads the single good a normalized row carries', () => {
    expect(tokenEntry({ wine: 2 })).toEqual({ good: 'wine', count: 2 })
    expect(tokenEntry({ gold: 5 })).toEqual({ good: 'gold', count: 5 })
  })

  // `normalize.ts` builds the delta as `{ [good]: count }`, so extra keys
  // should never appear — but a zero must not be mistaken for the answer if
  // an edit ever leaves one behind.
  it('skips a zeroed good rather than reporting it', () => {
    expect(tokenEntry({ wine: 0, cloth: 3 })).toEqual({ good: 'cloth', count: 3 })
  })

  it('falls back to a usable pair for an empty delta', () => {
    expect(tokenEntry({})).toEqual({ good: 'wine', count: 1 })
  })

  it('round-trips through tokenDelta', () => {
    const back = tokenDelta('grain', 4)
    expect(back).toEqual({ grain: 4 })
    expect(tokenEntry(back)).toEqual({ good: 'grain', count: 4 })
  })

  // Switching the good must REPLACE it, never accumulate — a row that ended
  // up as { wine: 1, grain: 1 } would hand out two goods for one command.
  it('replaces the good rather than accumulating', () => {
    const first = tokenDelta('wine', 2)
    const switched = tokenDelta('cloth', tokenEntry(first).count)
    expect(switched).toEqual({ cloth: 2 })
    expect(Object.keys(switched)).toHaveLength(1)
  })
})
