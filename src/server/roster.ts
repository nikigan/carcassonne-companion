import type { RosterPlayer, Standing } from '../types'

export interface MergeOpts {
  now: number
  genId: () => string
}

/**
 * Reconcile a finished game's standings against the roster. For each standing:
 *   1. an existing `rosterId` is kept,
 *   2. else a non-deleted roster player whose name matches (trimmed,
 *      case-insensitive) is reused,
 *   3. else a new roster player is created.
 * Returns the (possibly grown) roster and the standings with resolved rosterIds.
 */
export function mergeRoster(
  roster: RosterPlayer[],
  standings: Standing[],
  opts: MergeOpts,
): { roster: RosterPlayer[]; resolved: Standing[] } {
  const next = [...roster]
  const byId = new Map(next.map((p) => [p.id, p]))
  const nameKey = (n: string) => n.trim().toLowerCase()
  const activeByName = new Map(next.filter((p) => !p.deletedAt).map((p) => [nameKey(p.name), p]))

  const resolved = standings.map((st) => {
    if (st.rosterId && byId.has(st.rosterId)) return st
    const match = activeByName.get(nameKey(st.name))
    if (match) return { ...st, rosterId: match.id }
    const player: RosterPlayer = { id: opts.genId(), name: st.name.trim(), createdAt: opts.now }
    next.push(player)
    byId.set(player.id, player)
    activeByName.set(nameKey(player.name), player)
    return { ...st, rosterId: player.id }
  })

  return { roster: next, resolved }
}
