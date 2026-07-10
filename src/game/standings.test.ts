import { describe, expect, it } from 'vitest'
import { computeStandings, computeLeaderboard } from './standings'
import type { Player, FinishedGame, RosterPlayer } from '../types'
import { emptyGoods } from '../types'
import { BASE_ONLY } from '../expansions'

const player = (id: string, name: string, score: number, rosterId?: string): Player => ({
  id, name, color: '#fff', score, goods: emptyGoods(), gold: 0, rosterId,
})

describe('computeStandings', () => {
  it('ranks by score desc; ties share a rank', () => {
    const st = computeStandings([
      player('a', 'A', 50, 'ra'),
      player('b', 'B', 100, 'rb'),
      player('c', 'C', 100, 'rc'),
    ])
    expect(st.map((s) => [s.name, s.rank])).toEqual([['B', 1], ['C', 1], ['A', 3]])
  })

  it('maps a typed-in player (no rosterId) to an empty rosterId', () => {
    const st = computeStandings([player('a', 'A', 10)])
    expect(st[0].rosterId).toBe('')
  })
})

describe('computeLeaderboard', () => {
  const roster: RosterPlayer[] = [
    { id: 'ra', name: 'Alice', createdAt: 1 },
    { id: 'rb', name: 'Bob', createdAt: 1 },
    { id: 'rc', name: 'Carol', createdAt: 1, deletedAt: 2 },
  ]
  const history: FinishedGame[] = [
    { id: 'g1', playedAt: 1, expansions: BASE_ONLY, standings: [
      { rosterId: 'ra', name: 'Alice', color: '#f00', score: 80, rank: 1 },
      { rosterId: 'rb', name: 'Bob', color: '#00f', score: 60, rank: 2 },
      { rosterId: 'rc', name: 'Carol', color: '#0f0', score: 90, rank: 1 },
    ] },
    { id: 'g2', playedAt: 2, expansions: BASE_ONLY, standings: [
      { rosterId: 'ra', name: 'Alice', color: '#f00', score: 100, rank: 1 },
      { rosterId: 'rb', name: 'Bob', color: '#00f', score: 100, rank: 1 },
    ] },
  ]

  it('aggregates wins/played/avg/best, excludes deleted, sorts by wins→winRate→avg', () => {
    const rows = computeLeaderboard(history, roster)
    expect(rows.map((r) => r.name)).toEqual(['Alice', 'Bob']) // Carol excluded (deleted)
    const alice = rows[0]
    expect(alice).toMatchObject({ played: 2, wins: 2, best: 100 })
    expect(alice.winRate).toBeCloseTo(1)
    expect(alice.avg).toBeCloseTo(90)
    const bob = rows[1]
    expect(bob).toMatchObject({ played: 2, wins: 1, best: 100 })
    expect(bob.winRate).toBeCloseTo(0.5)
    expect(bob.avg).toBeCloseTo(80)
  })
})
