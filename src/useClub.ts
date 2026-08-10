import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  refresh: () => Promise<boolean>
  renamePlayer: (id: string, name: string) => Promise<void>
  deletePlayer: (id: string) => Promise<void>
  recordFinish: (state: GameState) => Promise<boolean>
  rotateToken: () => Promise<boolean>
  voiceCredential: () => { code: string; token: string } | null
}

/** Error string keys understood by the UI (mapped to localized copy there). */
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubRateLimited' | 'clubSessionExpired' | 'clubError'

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
      if (res.status === 429) { setError('clubRateLimited' as ErrKey); return false }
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
  // `quiet` suppresses only the `setError` calls on a failure path — a
  // successful call still persists the fresh view either way. It exists for
  // the mount refresh below, which must not surface errors of its own; it is
  // not part of the public `UseClub` surface.
  const authedFetch = useCallback(async (path: string, init?: RequestInit, quiet = false): Promise<boolean> => {
    const a = ref.current
    if (!a) return false
    try {
      const res = await fetch(`/api/club/${a.code}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}`, ...(init?.headers ?? {}) },
      })
      // A 401 here means the stored token is no longer the club's — someone
      // rotated it. Say so, and specifically do NOT clear the cached club:
      // losing the code because a token went stale is a worse bug than the one
      // being reported.
      if (res.status === 401) { if (!quiet) setError('clubSessionExpired' as ErrKey); return false }
      if (!res.ok) { if (!quiet) setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { club: ClubView }
      persist({ ...a, name: data.club.name, roster: data.club.roster, history: data.club.history, voice: data.club.voice })
      return true
    } catch { if (!quiet) setError('clubError' as ErrKey); return false }
  }, [persist])

  const refresh = useCallback((): Promise<boolean> => authedFetch('', { method: 'GET' }), [authedFetch])

  // Refresh the cached club once on mount, so a club just added to
  // VOICE_CLUBS reaches a member who already joined without them having to
  // open the club menu first (the only other refresh trigger) — otherwise
  // their cached `voice: false` would hide the mic until they happened to.
  // Revocation doesn't need this: it's enforced server-side on the very next
  // /api/voice call regardless of what's cached.
  //
  // A `useRef` guard, not an empty-deps effect alone: StrictMode's dev-mode
  // double-invoke would otherwise fire this twice, and a ref is what survives
  // that without depending on `authedFetch` staying referentially stable
  // forever.
  //
  // A failure here must stay invisible. This app is an installable PWA whose
  // ordinary cold start is offline solo play, which has no club and skips
  // this entirely — but a device *with* a cached club can just as easily
  // start offline, and a loud `authedFetch` would set `clubError` (or, worse,
  // `clubSessionExpired`) for a background call the user never asked for and
  // doesn't know happened. It used to work by setting that error and then
  // clearing it — but the clear was unconditional and the call is async, so
  // it could just as easily clear an error the user's *own* action set in
  // the meantime (e.g. a genuinely-401ing roster edit), wiping the recovery
  // banner and unmounting its password field mid-typing. So instead this
  // call is quiet by construction: it passes `quiet` to `authedFetch`, which
  // skips every `setError` on its failure paths but still persists a
  // *successful* response same as always. A real problem (a dead token, a
  // truly unreachable club) still surfaces the normal way the next time the
  // user does something that calls `authedFetch` on purpose — refresh() does
  // that loudly, precisely so this path stays reachable.
  const didMountRefresh = useRef(false)
  useEffect(() => {
    if (didMountRefresh.current) return
    didMountRefresh.current = true
    if (!ref.current) return
    void authedFetch('', { method: 'GET' }, true)
  }, [authedFetch])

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

  const rotateToken = useCallback(async (): Promise<boolean> => {
    const a = ref.current
    if (!a) return false
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/club/${a.code}/rotate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` },
      })
      if (res.status === 401) { setError('clubSessionExpired' as ErrKey); return false }
      if (!res.ok) { setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { token: string; club: ClubView }
      persist({
        ...a, token: data.token, name: data.club.name,
        roster: data.club.roster, history: data.club.history, voice: data.club.voice,
      })
      return true
    } catch { setError('clubError' as ErrKey); return false }
    finally { setBusy(false) }
  }, [persist])

  /**
   * The credential /api/voice needs, or null when this device has none.
   *
   * A getter over the ref, not a value: `send` in useVoice runs from a
   * MediaRecorder `onstop` handler that closed over an older render, and after
   * a rotation a stale token is a guaranteed 401. Returns null for an
   * un-entitled club too, so the request is never made rather than being made
   * and refused.
   */
  const voiceCredential = useCallback((): { code: string; token: string } | null => {
    const a = ref.current
    if (!a || !(a.voice ?? false)) return null
    return { code: a.code, token: a.token }
  }, [])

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

  return { club, busy, error, clearError, leaderboard, createClub, joinClub, leaveClub, refresh, renamePlayer, deletePlayer, recordFinish, rotateToken, voiceCredential }
}
