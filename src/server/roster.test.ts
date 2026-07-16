import { describe, expect, it } from 'vitest'
import { mergeRoster } from './roster'
import type { RosterPlayer, Standing } from '../types'

const standing = (name: string, rosterId = ''): Standing => ({ rosterId, name, color: '#fff', score: 10, rank: 1 })

describe('mergeRoster', () => {
  it('keeps an existing rosterId', () => {
    const roster: RosterPlayer[] = [{ id: 'r1', name: 'Alice', createdAt: 1 }]
    const { roster: next, resolved } = mergeRoster(roster, [standing('Alice', 'r1')], { now: 5, genId: () => 'X' })
    expect(next).toHaveLength(1)
    expect(resolved[0].rosterId).toBe('r1')
  })

  it('dedupes a typed-in name against an existing (case-insensitive) roster player', () => {
    const roster: RosterPlayer[] = [{ id: 'r1', name: 'Alice', createdAt: 1 }]
    const { roster: next, resolved } = mergeRoster(roster, [standing('  alice ')], { now: 5, genId: () => 'X' })
    expect(next).toHaveLength(1)
    expect(resolved[0].rosterId).toBe('r1')
  })

  it('creates a new roster player for a genuinely new name', () => {
    const { roster: next, resolved } = mergeRoster([], [standing('Zoe')], { now: 7, genId: () => 'new-1' })
    expect(next).toEqual([{ id: 'new-1', name: 'Zoe', createdAt: 7 }])
    expect(resolved[0].rosterId).toBe('new-1')
  })

  it('does not reuse a soft-deleted player for name dedupe (creates fresh)', () => {
    const roster: RosterPlayer[] = [{ id: 'r1', name: 'Alice', createdAt: 1, deletedAt: 2 }]
    const { resolved } = mergeRoster(roster, [standing('Alice')], { now: 5, genId: () => 'new-1' })
    expect(resolved[0].rosterId).toBe('new-1')
  })
})
