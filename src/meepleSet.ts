/**
 * Which physical pieces a table needs for the expansions currently switched on.
 *
 * Pure: no UI, no i18n — every row is an id plus a count, and the names live in
 * `i18n.ts` like every other user-facing string. Counts come from the Contents
 * and Preparation sections of the official rules (see `docs/meeple-set.md`).
 *
 * The one editorial decision this file makes is the reason it exists: a
 * Carcassonne set carries figures that only ever stand on the *scoreboard*, and
 * this app is the scoreboard. Those pieces are not part of a player's supply —
 * they should go back in the box, or they get played by mistake. `inTheBox`
 * names them so the modal can say so out loud rather than silently subtracting.
 */

import type { ExpansionConfig, ExpansionId } from './expansions'

/** Where a piece comes from: the always-in-play base game, or an expansion. */
export type PieceSource = 'base' | ExpansionId

export type PieceId =
  | 'meeple'
  | 'abbot'
  | 'largeMeeple'
  | 'builder'
  | 'pig'
  | 'mayor'
  | 'wagon'
  | 'barn'
  | 'abbeyTile'
  | 'ringmaster'
  | 'messenger'
  | 'bridge'
  | 'castle'
  | 'towerFloor'
  | 'dragon'
  | 'fairy'
  | 'mage'
  | 'witch'
  | 'bigTop'
  | 'animals'
  | 'gold'
  | 'wine'
  | 'grain'
  | 'cloth'
  | 'messageTile'

/** One line of the packing list: a piece and how many of it. */
export interface PieceRow {
  id: PieceId
  count: number
}

export interface MeepleSet {
  /** Handed to each player, in their own color unless noted. */
  perPlayer: PieceRow[]
  /** Scoreboard-only figures this app makes redundant. */
  inTheBox: PieceRow[]
  /** One shared pool for the whole table. */
  onTheTable: PieceRow[]
}

/**
 * Per-player pieces that are *not* in the player's color — they come from one
 * neutral pool, so "yours" is only a matter of which pile they sit in. Worth
 * saying on the card, since every other row is color-coded by owner.
 */
export const NEUTRAL_PIECES: ReadonlySet<PieceId> = new Set<PieceId>([
  'bridge',
  'castle',
  'towerFloor',
])

/**
 * How tall to draw a piece, as a share of its row's icon box.
 *
 * Every source image is normalized to the same height, which is wrong for the
 * one family where size *is* the distinguishing feature: a follower, an abbot
 * and a large follower are the same silhouette at three heights, and drawn to a
 * common box they become impossible to tell apart — exactly the question this
 * card exists to answer. Only that family is listed; everything else fills its
 * box, since nothing is standing next to it to be confused with.
 */
export const PIECE_SCALE: Partial<Record<PieceId, number>> = {
  largeMeeple: 1,
  abbot: 0.9,
  mayor: 0.9,
  meeple: 0.78,
  messenger: 0.78,
  builder: 0.72,
}

/** Applied to any piece `PIECE_SCALE` doesn't single out. */
export const DEFAULT_PIECE_SCALE = 0.86

/** A fixed count, or one the rules scale by the number of players. */
type Count = number | ((players: number) => number)

interface PieceSpec {
  id: PieceId
  source: PieceSource
  where: 'perPlayer' | 'onTheTable'
  count: Count
}

/**
 * Bridges and castle tokens: 12 of each in the box, dealt out ×3 at 2–4 players
 * and ×2 at 5–6. Unlike the figures these are a neutral color — a player's three
 * bridges look like everyone else's.
 */
const bridgesAndCastles = (players: number): number => (players <= 4 ? 3 : 2)

/**
 * Tower floors: 30 in the box, dealt from a table that shrinks as the table
 * grows (2p ×10 … 6p ×5), with the remainder returned to the box.
 */
const TOWER_FLOORS: Record<number, number> = { 2: 10, 3: 9, 4: 7, 5: 6, 6: 5 }
const towerFloors = (players: number): number => TOWER_FLOORS[clampPlayers(players)]

/** The rules' distribution tables only run 2–6; read the ends for anything else. */
function clampPlayers(players: number): number {
  return Math.min(6, Math.max(2, players))
}

/**
 * Every piece this app knows about, in the order it should be read. The base
 * game's 7 followers lead, then the expansion figures in the order a player
 * would pick them out of the box.
 */
const PIECES: PieceSpec[] = [
  // Base game: 8 followers per color, and the 8th is the scoreboard marker.
  { id: 'meeple', source: 'base', where: 'perPlayer', count: 7 },
  { id: 'abbot', source: 'abbot', where: 'perPlayer', count: 1 },
  { id: 'largeMeeple', source: 'innsCathedrals', where: 'perPlayer', count: 1 },
  { id: 'builder', source: 'tradersBuilders', where: 'perPlayer', count: 1 },
  { id: 'pig', source: 'tradersBuilders', where: 'perPlayer', count: 1 },
  { id: 'mayor', source: 'abbeyMayor', where: 'perPlayer', count: 1 },
  { id: 'wagon', source: 'abbeyMayor', where: 'perPlayer', count: 1 },
  { id: 'barn', source: 'abbeyMayor', where: 'perPlayer', count: 1 },
  { id: 'abbeyTile', source: 'abbeyMayor', where: 'perPlayer', count: 1 },
  { id: 'ringmaster', source: 'circus', where: 'perPlayer', count: 1 },
  { id: 'towerFloor', source: 'tower', where: 'perPlayer', count: towerFloors },
  { id: 'bridge', source: 'bridgesCastlesBazaars', where: 'perPlayer', count: bridgesAndCastles },
  { id: 'castle', source: 'bridgesCastlesBazaars', where: 'perPlayer', count: bridgesAndCastles },

  // Shared pools.
  { id: 'wine', source: 'tradersBuilders', where: 'onTheTable', count: 9 },
  { id: 'grain', source: 'tradersBuilders', where: 'onTheTable', count: 6 },
  { id: 'cloth', source: 'tradersBuilders', where: 'onTheTable', count: 5 },
  { id: 'dragon', source: 'princessDragon', where: 'onTheTable', count: 1 },
  { id: 'fairy', source: 'princessDragon', where: 'onTheTable', count: 1 },
  { id: 'mage', source: 'mageWitch', where: 'onTheTable', count: 1 },
  { id: 'witch', source: 'mageWitch', where: 'onTheTable', count: 1 },
  { id: 'bigTop', source: 'circus', where: 'onTheTable', count: 1 },
  { id: 'animals', source: 'circus', where: 'onTheTable', count: 16 },
  { id: 'gold', source: 'goldMines', where: 'onTheTable', count: 16 },
  { id: 'messageTile', source: 'messages', where: 'onTheTable', count: 8 },
]

/**
 * The figures that belong on the scoreboard, which this app replaces. Each
 * player owns one of each, so they come out of the same per-player pile — the
 * base follower is why the row above reads 7 and not 8.
 */
const SCOREBOARD_PIECES: PieceSpec[] = [
  { id: 'meeple', source: 'base', where: 'perPlayer', count: 1 },
  { id: 'messenger', source: 'messages', where: 'perPlayer', count: 1 },
]

/** Whether a piece's expansion is switched on; the base game always is. */
function isActive(config: ExpansionConfig, source: PieceSource): boolean {
  return source === 'base' || config[source]
}

const rowsFor = (specs: PieceSpec[], config: ExpansionConfig, players: number, where: PieceSpec['where']) =>
  specs
    .filter((p) => p.where === where && isActive(config, p.source))
    .map(({ id, count }) => ({ id, count: typeof count === 'function' ? count(players) : count }))
    .filter((row) => row.count > 0)

/** The full packing list for a game of `players` people with `config` switched on. */
export function computeMeepleSet(config: ExpansionConfig, players: number): MeepleSet {
  return {
    perPlayer: rowsFor(PIECES, config, players, 'perPlayer'),
    inTheBox: rowsFor(SCOREBOARD_PIECES, config, players, 'perPlayer'),
    onTheTable: rowsFor(PIECES, config, players, 'onTheTable'),
  }
}
