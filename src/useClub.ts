import { useCallback, useMemo, useRef, useState } from 'react'
import type { ClubView, FinishedGame, GameState, RosterPlayer } from './types'
import { computeStandings, computeLeaderboard, type LeaderRow } from './game/standings'
import { loadClub, saveClub, clearClub, uid } from './storage'

export interface ActiveClub {
  code: string
  name: string
  token: string
  roster: RosterPlayer[]
  history: FinishedGame[]
  /** Optional on purpose: a cache written before voice existed has no value
   *  here, and `?? false` below fails it closed until the next refresh. */
  voice?: boolean
}

export interface UseClub {
  club: ClubView | null
  busy: boolean
  error: string | null
  clearError: () => void
  leaderboard: LeaderRow[]
  createClub: (code: string, name: string, password: string) => Promise<boolean>
  joinClub: (code: string, password: string) => Promise<boolean>
  leaveClub: () => void
  refresh: () => Promise<void>
  renamePlayer: (id: string, name: string) => Promise<void>
  deletePlayer: (id: string) => Promise<void>
  recordFinish: (state: GameState) => Promise<boolean>
}

/** Error string keys understood by the UI (mapped to localized copy there). */
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubRateLimited' | 'clubError'

const normalizeCode = (code: string) => code.trim().toUpperCase()

export function useClub(): UseClub {
  const [active, setActive] = useState<ActiveClub | null>(() => loadClub<ActiveClub>())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A ref mirror so recordFinish reads the latest token/code without stale closures.
  const ref = useRef<ActiveClub | null>(active)
  ref.current = active

  const persist = useCallback((next: ActiveClub | null) => {
    setActive(next)
    ref.current = next
    if (next) saveClub(next); else clearClub()
  }, [])

  const clearError = useCallback(() => setError(null), [])

  const createClub = useCallback(async (code: string, name: string, password: string): Promise<boolean> => {
    const c = normalizeCode(code)
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/club/${c}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password }),
      })
      if (res.status === 409) { setError('clubCodeTaken' as ErrKey); return false }
      if (!res.ok) { setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { token: string; club: ClubView }
      persist({ code: data.club.code, name: data.club.name, token: data.token, roster: data.club.roster, history: data.club.history, voice: data.club.voice })
      return true
    } catch { setError('clubError' as ErrKey); return false }
    finally { setBusy(false) }
  }, [persist])

  const joinClub = useCallback(async (code: string, password: string): Promise<boolean> => {
    const c = normalizeCode(code)
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/club/${c}/auth`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (res.status === 404) { setError('clubNotFound' as ErrKey); return false }
      if (res.status === 401) { setError('wrongPassword' as ErrKey); return false }
      if (res.status === 429) { setError('clubRateLimited' as ErrKey); return false }
      if (!res.ok) { setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { token: string; club: ClubView }
      persist({ code: data.club.code, name: data.club.name, token: data.token, roster: data.club.roster, history: data.club.history, voice: data.club.voice })
      return true
    } catch { setError('clubError' as ErrKey); return false }
    finally { setBusy(false) }
  }, [persist])

  const leaveClub = useCallback(() => { persist(null); setError(null) }, [persist])

  // Authenticated helper that folds the returned club into the active cache.
  const authedFetch = useCallback(async (path: string, init?: RequestInit): Promise<boolean> => {
    const a = ref.current
    if (!a) return false
    try {
      const res = await fetch(`/api/club/${a.code}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}`, ...(init?.headers ?? {}) },
      })
      if (!res.ok) { setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { club: ClubView }
      persist({ ...a, name: data.club.name, roster: data.club.roster, history: data.club.history, voice: data.club.voice })
      return true
    } catch { setError('clubError' as ErrKey); return false }
  }, [persist])

  const refresh = useCallback(async () => { await authedFetch('', { method: 'GET' }) }, [authedFetch])

  const renamePlayer = useCallback(async (id: string, name: string) => {
    await authedFetch(`/roster/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) })
  }, [authedFetch])

  const deletePlayer = useCallback(async (id: string) => {
    await authedFetch(`/roster/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }, [authedFetch])

  const recordFinish = useCallback(async (state: GameState): Promise<boolean> => {
    const a = ref.current
    if (!a) return false
    const game: FinishedGame = {
      id: state.gameId ?? uid(),
      playedAt: Date.now(),
      expansions: state.expansions,
      standings: computeStandings(state.players),
    }
    setError(null)
    return authedFetch('/games', { method: 'POST', body: JSON.stringify({ game }) })
  }, [authedFetch])

  const club: ClubView | null = active
    ? {
      code: active.code, name: active.name,
      roster: active.roster, history: active.history,
      voice: active.voice ?? false,
    }
    : null

  const leaderboard = useMemo(
    () => (active ? computeLeaderboard(active.history, active.roster) : []),
    [active],
  )

  return { club, busy, error, clearError, leaderboard, createClub, joinClub, leaveClub, refresh, renamePlayer, deletePlayer, recordFinish }
}
