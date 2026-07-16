import { describe, it, expect } from 'vitest'
import { nameKey, duplicatePlayerName, classifyTypedName, duplicateRosterName } from './names'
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

describe('duplicateRosterName', () => {
  const rosterList = [roster('r1', 'Alice'), roster('r2', 'Bob'), roster('r3', 'Old', 1)]

  it('returns null when players map to distinct club members', () => {
    expect(duplicateRosterName([player('Alice', 'r1'), player('Bob', 'r2')], rosterList)).toBeNull()
  })
  it('catches a renamed roster pick colliding with a typed namesake', () => {
    expect(duplicateRosterName([player('Alice K.', 'r1'), player('Alice')], rosterList)).toBe('Alice')
  })
  it('catches two typed players whose names match the same active roster member', () => {
    expect(duplicateRosterName([player('bob'), player('BOB')], rosterList)).toBe('BOB')
  })
  it('catches two typed namesakes with no roster entry (first spelling)', () => {
    expect(duplicateRosterName([player('Carol'), player('carol')], rosterList)).toBe('Carol')
  })
  it('returns null for distinct brand-new typed names', () => {
    expect(duplicateRosterName([player('Carol'), player('Dave')], rosterList)).toBeNull()
  })
  it('treats two typed names matching a soft-deleted roster member as typed namesakes', () => {
    expect(duplicateRosterName([player('Old'), player('old')], rosterList)).toBe('Old')
  })
  it('re-resolves a foreign rosterId by name, catching a cross-club collision', () => {
    // P1 carries rosterId 'rA1' from another club (not in this roster); on finish
    // the server drops the unknown id and re-matches by name to this club's Alice
    // (r1) — the same member P2 explicitly holds. The guard must catch it.
    expect(duplicateRosterName([player('Alice', 'rA1'), player('Bob', 'r1')], rosterList)).toBe('Bob')
  })
})
