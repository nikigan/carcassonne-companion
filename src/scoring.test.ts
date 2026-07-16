import { describe, expect, it } from 'vitest'
import { scoreCloister, scoreField } from './scoring'

describe('scoreField — pig, barn & castles', () => {
  it('scores 3 points per completed city by default', () => {
    expect(scoreField(3, false, 0)).toBe(9)
  })

  it('a pig raises the rate to 4 per completed city', () => {
    expect(scoreField(3, true, 0)).toBe(12)
  })

  it('a barn also pays 4 per completed city', () => {
    expect(scoreField(3, false, 0, true)).toBe(12)
  })

  it('pig and barn do not stack — the rate caps at 4', () => {
    expect(scoreField(3, true, 0, true)).toBe(12)
  })

  it('adds a flat 1 per adjacent castle on top of the per-city rate', () => {
    expect(scoreField(3, false, 2)).toBe(11) // 3*3 + 2
    expect(scoreField(3, false, 2, true)).toBe(14) // 3*4 + 2
  })

  it('defaults barn to off when the argument is omitted', () => {
    expect(scoreField(2, false, 0)).toBe(scoreField(2, false, 0, false))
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
