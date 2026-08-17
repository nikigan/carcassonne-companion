import { describe, expect, it } from 'vitest'
import { BASE_ONLY, type ExpansionConfig } from './expansions'
import { computeMeepleSet, type PieceId, type PieceRow } from './meepleSet'

const on = (...ids: (keyof ExpansionConfig)[]): ExpansionConfig => ({
  ...BASE_ONLY,
  ...Object.fromEntries(ids.map((id) => [id, true])),
})

const count = (rows: PieceRow[], id: PieceId): number | undefined =>
  rows.find((r) => r.id === id)?.count

describe('computeMeepleSet — base game', () => {
  it('hands out 7 followers, not the 8 in the box', () => {
    expect(count(computeMeepleSet(BASE_ONLY, 3).perPlayer, 'meeple')).toBe(7)
  })

  it('names the 8th follower as the scoreboard marker this app replaces', () => {
    expect(computeMeepleSet(BASE_ONLY, 3).inTheBox).toEqual([{ id: 'meeple', count: 1 }])
  })

  it('lists nothing on the table with no expansions', () => {
    expect(computeMeepleSet(BASE_ONLY, 3).onTheTable).toEqual([])
  })

  it('leaves the abbot out until its expansion is on', () => {
    expect(count(computeMeepleSet(BASE_ONLY, 3).perPlayer, 'abbot')).toBeUndefined()
    expect(count(computeMeepleSet(on('abbot'), 3).perPlayer, 'abbot')).toBe(1)
  })
})

describe('computeMeepleSet — per-player figures', () => {
  it('adds one large follower for Inns & Cathedrals', () => {
    expect(count(computeMeepleSet(on('innsCathedrals'), 3).perPlayer, 'largeMeeple')).toBe(1)
  })

  it('adds a builder and a pig for Traders & Builders', () => {
    const set = computeMeepleSet(on('tradersBuilders'), 3)
    expect(count(set.perPlayer, 'builder')).toBe(1)
    expect(count(set.perPlayer, 'pig')).toBe(1)
  })

  it('adds mayor, wagon, barn and an abbey tile for Abbey & Mayor', () => {
    const set = computeMeepleSet(on('abbeyMayor'), 3)
    for (const id of ['mayor', 'wagon', 'barn', 'abbeyTile'] as const) {
      expect(count(set.perPlayer, id)).toBe(1)
    }
  })

  it('adds a ringmaster for the circus', () => {
    expect(count(computeMeepleSet(on('circus'), 3).perPlayer, 'ringmaster')).toBe(1)
  })
})

describe('computeMeepleSet — counts that scale with the table', () => {
  it('deals 3 bridges and castles up to 4 players, 2 beyond', () => {
    for (const players of [2, 3, 4]) {
      const set = computeMeepleSet(on('bridgesCastlesBazaars'), players)
      expect(count(set.perPlayer, 'bridge')).toBe(3)
      expect(count(set.perPlayer, 'castle')).toBe(3)
    }
    for (const players of [5, 6]) {
      const set = computeMeepleSet(on('bridgesCastlesBazaars'), players)
      expect(count(set.perPlayer, 'bridge')).toBe(2)
      expect(count(set.perPlayer, 'castle')).toBe(2)
    }
  })

  it('reads the ends of the rules table for counts outside 2-6 players', () => {
    const solo = computeMeepleSet(on('bridgesCastlesBazaars'), 1)
    expect(count(solo.perPlayer, 'bridge')).toBe(3)
    const crowd = computeMeepleSet(on('bridgesCastlesBazaars'), 9)
    expect(count(crowd.perPlayer, 'bridge')).toBe(2)
  })
})

describe('computeMeepleSet — shared pools', () => {
  it('puts the dragon and fairy on the table, not in a player supply', () => {
    const set = computeMeepleSet(on('princessDragon'), 3)
    expect(set.onTheTable).toEqual([
      { id: 'dragon', count: 1 },
      { id: 'fairy', count: 1 },
    ])
    expect(set.perPlayer.map((r) => r.id)).toEqual(['meeple'])
  })

  it('splits the goods tokens 9 wine / 6 grain / 5 cloth', () => {
    const set = computeMeepleSet(on('tradersBuilders'), 3)
    expect(count(set.onTheTable, 'wine')).toBe(9)
    expect(count(set.onTheTable, 'grain')).toBe(6)
    expect(count(set.onTheTable, 'cloth')).toBe(5)
  })

  it('puts the big top out with its 16 animal tokens', () => {
    const set = computeMeepleSet(on('circus'), 3)
    expect(count(set.onTheTable, 'bigTop')).toBe(1)
    expect(count(set.onTheTable, 'animals')).toBe(16)
  })

  it('puts out 16 gold ingots and 8 message tiles', () => {
    expect(count(computeMeepleSet(on('goldMines'), 3).onTheTable, 'gold')).toBe(16)
    expect(count(computeMeepleSet(on('messages'), 3).onTheTable, 'messageTile')).toBe(8)
  })
})

describe('computeMeepleSet — figures this app replaces', () => {
  it('boxes the messenger too, since it also only ever stands on the scoreboard', () => {
    const set = computeMeepleSet(on('messages'), 3)
    expect(set.inTheBox).toEqual([
      { id: 'meeple', count: 1 },
      { id: 'messenger', count: 1 },
    ])
    // The messenger is never handed out — the app plays it.
    expect(count(set.perPlayer, 'messenger')).toBeUndefined()
  })
})

describe('computeMeepleSet — the Tower', () => {
  it('lists no tower floors while the expansion is off', () => {
    expect(count(computeMeepleSet(BASE_ONLY, 3).perPlayer, 'towerFloor')).toBeUndefined()
  })

  it('deals floors from the rules table, which shrinks as the table grows', () => {
    const withTower = (players: number) => computeMeepleSet(on('tower'), players)
    expect(count(withTower(2).perPlayer, 'towerFloor')).toBe(10)
    expect(count(withTower(3).perPlayer, 'towerFloor')).toBe(9)
    expect(count(withTower(4).perPlayer, 'towerFloor')).toBe(7)
    expect(count(withTower(5).perPlayer, 'towerFloor')).toBe(6)
    expect(count(withTower(6).perPlayer, 'towerFloor')).toBe(5)
  })
})
