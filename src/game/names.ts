import type { Player, RosterPlayer } from '../types'

/** Canonical name key — identical to the server's mergeRoster nameKey. */
export const nameKey = (n: string) => n.trim().toLowerCase()

/** The first name shared (by nameKey) by two players, or null. Blank names are
 *  ignored so unnamed rows never count as duplicates. Returns the first
 *  occurrence's original spelling for display. */
export function duplicatePlayerName(players: Pick<Player, 'name'>[]): string | null {
  const seen = new Map<string, string>()
  for (const p of players) {
    const k = nameKey(p.name)
    if (!k) continue
    if (seen.has(k)) return seen.get(k)!
    seen.set(k, p.name)
  }
  return null
}

/** Like duplicatePlayerName, but collision-detects on the club member a player
 *  will RESOLVE to on finish — mirroring the server's mergeRoster: a player's
 *  own rosterId *only when it belongs to this roster* (mergeRoster's `byId.has`
 *  guard), else an active roster member matched by name. A foreign rosterId
 *  (e.g. carried over from another club before a mid-setup club switch) is
 *  re-resolved by name, just as the server does. Catches a renamed roster pick
 *  whose typed namesake would still merge onto the same member. Falls back to
 *  duplicatePlayerName for two typed names with no roster entry. Returns the
 *  name of the second colliding player, or null. */
export function duplicateRosterName(
  players: Pick<Player, 'name' | 'rosterId'>[],
  roster: RosterPlayer[],
): string | null {
  const byName = new Map(roster.filter((r) => !r.deletedAt).map((r) => [nameKey(r.name), r.id]))
  const knownIds = new Set(roster.map((r) => r.id))
  const seen = new Set<string>()
  for (const p of players) {
    const rid = p.rosterId && knownIds.has(p.rosterId) ? p.rosterId : byName.get(nameKey(p.name))
    if (!rid) continue
    if (seen.has(rid)) return p.name
    seen.add(rid)
  }
  return duplicatePlayerName(players)
}

export type NameClash =
  | { kind: 'player' }
  | { kind: 'roster'; player: RosterPlayer }
  | null

/** Classify a typed-in name against the current game + club roster:
 *   - 'player'  → already used by someone in this game (rename required)
 *   - 'roster'  → matches an active roster player not yet added (suggest them)
 *   - null      → no collision (or blank name) */
export function classifyTypedName(
  name: string,
  players: Pick<Player, 'name' | 'rosterId'>[],
  roster: RosterPlayer[],
): NameClash {
  const k = nameKey(name)
  if (!k) return null
  if (players.some((p) => nameKey(p.name) === k)) return { kind: 'player' }
  const taken = new Set(players.map((p) => p.rosterId).filter(Boolean))
  const match = roster.find((r) => !r.deletedAt && !taken.has(r.id) && nameKey(r.name) === k)
  return match ? { kind: 'roster', player: match } : null
}
