import type { FieldMode, GameState, Player, ScoreEntry } from './types'
import { emptyGoods } from './types'
import { ALL_ON, normalizeConfig } from './expansions'
import { emptyGame } from './game/reducer'
export { emptyGame }

const STORAGE_KEY = 'carcassonne-companion:game'

export function loadGame(): GameState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyGame
    const parsed = JSON.parse(raw) as Partial<GameState>
    if (!parsed || !Array.isArray(parsed.players)) return emptyGame
    const log = Array.isArray(parsed.log) ? parsed.log.map(migrateEntry) : []
    return {
      players: parsed.players.map(migratePlayer),
      log,
      started: Boolean(parsed.started),
      // Saves predating the expansion config had every feature available, so
      // default a missing config to all-on to preserve that game's UI.
      //
      // The Tower is the exception, and the reason is the difference between
      // the two kinds of missing key. A pre-picker save is missing EVERY key,
      // and all-on is what that game actually looked like. A save written last
      // week is missing only `tower`, because the expansion did not exist yet —
      // and defaulting that to on would switch a feature on in a game whose
      // players never chose it, silently, on their next reload.
      expansions: normalizeConfig(parsed.expansions, { ...ALL_ON, tower: false }),
      // The 📜 badge set predates older saves; default to none pending.
      pendingMessages: Array.isArray(parsed.pendingMessages) ? parsed.pendingMessages : [],
      // The endgame flag predates older saves; default to off.
      endgame: Boolean(parsed.endgame),
      gameId: parsed.gameId,
      clubCode: parsed.clubCode,
      finishedAt: parsed.finishedAt,
    }
  } catch {
    return emptyGame
  }
}

export function saveGame(state: GameState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore quota / unavailable storage errors — the app still works in-memory.
  }
}

// --- Room mode storage -----------------------------------------------------
// The code of the room we're currently in (so a reload rejoins it), plus a
// per-room cache of the last displayed state for an instant paint on rejoin.
// Solo play keeps using STORAGE_KEY above and never touches these.

const ACTIVE_ROOM_KEY = 'carcassonne-companion:active-room'
const roomKey = (code: string) => `carcassonne-companion:room:${code}`
const hostKey = (code: string) => `carcassonne-companion:host:${code}`

export function loadActiveRoom(): string | null {
  try { return localStorage.getItem(ACTIVE_ROOM_KEY) } catch { return null }
}

export function saveActiveRoom(code: string | null): void {
  try {
    if (code) localStorage.setItem(ACTIVE_ROOM_KEY, code)
    else localStorage.removeItem(ACTIVE_ROOM_KEY)
  } catch { /* ignore */ }
}

export function loadRoomCache(code: string): GameState | null {
  try {
    const raw = localStorage.getItem(roomKey(code))
    return raw ? (JSON.parse(raw) as GameState) : null
  } catch { return null }
}

export function saveRoomCache(code: string, state: GameState): void {
  try { localStorage.setItem(roomKey(code), JSON.stringify(state)) } catch { /* ignore */ }
}

export function clearRoomCache(code: string): void {
  try { localStorage.removeItem(roomKey(code)) } catch { /* ignore */ }
}

// The creator's host token for a room. Kept per-room (never cleared on leave)
// so a returning creator who rejoins regains host. The absence of a token is
// how a fresh joiner is identified as a non-host.

export function loadHostToken(code: string): string | null {
  try { return localStorage.getItem(hostKey(code)) } catch { return null }
}

export function saveHostToken(code: string, token: string): void {
  try { localStorage.setItem(hostKey(code), token) } catch { /* ignore */ }
}

// --- Club storage ----------------------------------------------------------
// The device's active club (code + name + write token + cached roster/history)
// so it stays unlocked across reloads and paints instantly.

const CLUB_KEY = 'carcassonne-companion:club'

export function loadClub<T>(): T | null {
  try {
    const raw = localStorage.getItem(CLUB_KEY)
    return raw ? (JSON.parse(raw) as T) : null
  } catch { return null }
}

export function saveClub(value: unknown): void {
  try { localStorage.setItem(CLUB_KEY, JSON.stringify(value)) } catch { /* ignore */ }
}

export function clearClub(): void {
  try { localStorage.removeItem(CLUB_KEY) } catch { /* ignore */ }
}

/**
 * Bring a stored log entry up to the current shape. Earlier versions stored a
 * pre-rendered `label` string instead of a structured `desc`; fall back to a
 * manual descriptor so old saves keep working. Field descriptors gained a
 * `castles` count and later a `mode` (Abbey & Mayor: farmer / barn / barnCut) —
 * backfill `castles` to 0 and derive `mode` (mapping any interim `barn` flag) so
 * old labels don't render `undefined`. Road/city descriptors gained a `magic`
 * figure (Mage & Witch) — backfill 'none' so old labels don't render `undefined'.
 */
function migrateEntry(entry: ScoreEntry): ScoreEntry {
  if (!entry.desc) {
    return { ...entry, desc: { kind: 'manual', amount: entry.amount } }
  }
  if (entry.desc.kind === 'field') {
    const d = entry.desc as {
      kind: 'field'
      cities: number
      pig?: boolean
      castles?: number
      barn?: boolean
      mode?: FieldMode
    }
    if (d.castles == null || d.mode == null) {
      const mode: FieldMode = d.mode ?? (d.barn ? 'barn' : 'farmer')
      return {
        ...entry,
        desc: {
          kind: 'field',
          cities: d.cities,
          pig: mode === 'barn' ? false : Boolean(d.pig),
          castles: d.castles ?? 0,
          mode,
        },
      }
    }
  }
  if (
    (entry.desc.kind === 'road' || entry.desc.kind === 'city') &&
    entry.desc.magic == null
  ) {
    return { ...entry, desc: { ...entry.desc, magic: 'none' } }
  }
  return entry
}

/** Ensure players from older saves have trade-goods and gold tallies. Merges
 *  over the defaults rather than only filling in a wholly-absent `goods`, so a
 *  save whose `goods` is present but missing an individual key (an older
 *  partial shape) still gets a number for every good — otherwise a later
 *  `undefined + n` reaches the score log as `NaN`. */
function migratePlayer(player: Player): Player {
  return {
    ...player,
    goods: { ...emptyGoods(), ...player.goods },
    gold: player.gold ?? 0,
  }
}

/** Small, dependency-free unique id generator. */
export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}
