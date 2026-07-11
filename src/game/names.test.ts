import { describe, it, expect } from 'vitest'
import { nameKey, duplicatePlayerName, classifyTypedName } from './names'
import type { Player, RosterPlayer } from '../types'

const player = (name: string, rosterId?: string): Pick<Player, 'name' | 'rosterId'> => ({ name, rosterId })
const roster = (id: string, name: string, deletedAt?: number): RosterPlayer => ({ id, name, createdAt: 0, deletedAt })

describe('nameKey', () => {
  it('trims and lowercases', () => {
    expect(nameKey('  Alice ')).toBe('alice')
  })
})

describe('duplicatePlayerName', () => {
  it('returns null when all names are distinct', () => {
    expect(duplicatePlayerName([player('Alice'), player('Bob')])).toBeNull()
  })
  it('detects a case/space-insensitive duplicate and returns the first spelling', () => {
    expect(duplicatePlayerName([player('Alice'), player(' alice ')])).toBe('Alice')
  })
  it('ignores blank names', () => {
    expect(duplicatePlayerName([player(''), player('  ')])).toBeNull()
  })
})

describe('classifyTypedName', () => {
  const rosterList = [roster('r1', 'Alice'), roster('r2', 'Bob'), roster('r3', 'Old', 1)]

  it('returns null for a fresh name', () => {
    expect(classifyTypedName('Carol', [], rosterList)).toBeNull()
  })
  it('flags a name already used by a current player', () => {
    expect(classifyTypedName('alice', [player('Alice', 'r1')], rosterList)).toEqual({ kind: 'player' })
  })
  it('suggests an active roster player not yet added', () => {
    expect(classifyTypedName('bob', [], rosterList)).toEqual({ kind: 'roster', player: rosterList[1] })
  })
  it('reports a player clash (not a roster suggestion) when that roster player is already in the game', () => {
    expect(classifyTypedName('bob', [player('Bob', 'r2')], rosterList)).toEqual({ kind: 'player' })
  })
  it('ignores soft-deleted roster players', () => {
    expect(classifyTypedName('old', [], rosterList)).toBeNull()
  })
  it('returns null for a blank name', () => {
    expect(classifyTypedName('   ', [], rosterList)).toBeNull()
  })
})
