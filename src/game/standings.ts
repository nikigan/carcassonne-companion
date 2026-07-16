import type { Player, Standing, FinishedGame, RosterPlayer } from '../types'

/** Rank players by score desc; equal scores share a rank (1,1,3,…). A typed-in
 *  player with no rosterId gets `''` — the server resolves it on finish. */
export function computeStandings(players: Player[]): Standing[] {
  const sorted = [...players].sort((a, b) => b.score - a.score)
  const out: Standing[] = []
  sorted.forEach((p, i) => {
    const rank = i > 0 && sorted[i - 1].score === p.score ? out[i - 1].rank : i + 1
    out.push({ rosterId: p.rosterId ?? '', name: p.name, color: p.color, score: p.score, rank })
  })
  return out
}

export interface LeaderRow {
  rosterId: string
  name: string
  played: number
  wins: number
  winRate: number
  avg: number
  best: number
}

/** Cross-game ranking derived from history. Excludes soft-deleted roster
 *  players. Sort: wins → win rate → average → name. */
export function computeLeaderboard(history: FinishedGame[], roster: RosterPlayer[]): LeaderRow[] {
  const active = new Map(roster.filter((p) => !p.deletedAt).map((p) => [p.id, p]))
  const agg = new Map<string, { scores: number[]; wins: number }>()
  for (const g of history) {
    for (const s of g.standings) {
      if (!active.has(s.rosterId)) continue
      const cur = agg.get(s.rosterId) ?? { scores: [], wins: 0 }
      cur.scores.push(s.score)
      if (s.rank === 1) cur.wins += 1
      agg.set(s.rosterId, cur)
    }
  }
  const rows: LeaderRow[] = [...agg.entries()].map(([rosterId, v]) => {
    const played = v.scores.length
    const total = v.scores.reduce((a, b) => a + b, 0)
    return {
      rosterId,
      name: active.get(rosterId)!.name,
      played,
      wins: v.wins,
      winRate: played ? v.wins / played : 0,
      avg: played ? total / played : 0,
      best: played ? Math.max(...v.scores) : 0,
    }
  })
  rows.sort((a, b) => b.wins - a.wins || b.winRate - a.winRate || b.avg - a.avg || a.name.localeCompare(b.name))
  return rows
}
