import { describe, expect, it } from 'vitest'
import { scoreCloister, scoreField } from './scoring'

describe('scoreField — farmer / barn / barnCut modes, pig & castles', () => {
  it('a farmer scores 3 points per completed city by default', () => {
    expect(scoreField(3, false, 0)).toBe(9)
    expect(scoreField(3, false, 0, 'farmer')).toBe(9)
  })

  it("a farmer's pig raises the rate to 4 per completed city", () => {
    expect(scoreField(3, true, 0, 'farmer')).toBe(12)
  })

  it('the barn owner pays a flat 4 per completed city', () => {
    expect(scoreField(3, false, 0, 'barn')).toBe(12)
  })

  it('the pig never applies to the barn — it stays 4 per city', () => {
    expect(scoreField(3, true, 0, 'barn')).toBe(12)
  })

  it('a field joined to a barn scores a reduced 1 per completed city', () => {
    expect(scoreField(3, false, 0, 'barnCut')).toBe(3)
  })

  it('a pig lifts the reduced barn-join rate to 2 per completed city', () => {
    expect(scoreField(3, true, 0, 'barnCut')).toBe(6)
  })

  it('adds a flat 1 per adjacent castle on top of the per-city rate', () => {
    expect(scoreField(3, false, 2)).toBe(11) // 3*3 + 2
    expect(scoreField(3, false, 2, 'barn')).toBe(14) // 3*4 + 2
  })

  it('defaults to the farmer mode when omitted', () => {
    expect(scoreField(2, false, 0)).toBe(scoreField(2, false, 0, 'farmer'))
  })
})

describe('gardens & abbeys reuse monastery scoring', () => {
  // Gardens and abbeys score exactly like a monastery: 1 for the tile + 1 per
  // surrounding tile, capped at 9. The ScoreModal computes both via scoreCloister.
  it('scores 1 + surrounding tiles', () => {
    expect(scoreCloister(4, false)).toBe(5)
    expect(scoreCloister(0, false)).toBe(1)
  })

  it('caps at 9 when fully surrounded', () => {
    expect(scoreCloister(8, true)).toBe(9)
  })
})
