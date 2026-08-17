import type { ExpansionConfig } from './expansions'

export type GoodType = 'wine' | 'grain' | 'cloth'

/** Mage & Witch: the magic figure sitting on a road/city when it scores. */
export type MagicFigure = 'none' | 'mage' | 'witch'

/**
 * Abbey & Mayor: how a field entry is scored.
 * - `farmer`  — a normal farmer: 3 points per completed city (4 with a pig).
 * - `barn`    — the barn owner's end-game score: a flat 4 per completed city
 *               (the pig never applies to the barn).
 * - `barnCut` — a farmer whose field was joined to a barn's field, scored at the
 *               reduced rate of 1 per completed city (2 with a pig).
 */
export type FieldMode = 'farmer' | 'barn' | 'barnCut'

/** Circus & Artists: the animal token revealed at the Big Top. */
export type CircusAnimal =
  | 'elephant'
  | 'tiger'
  | 'bear'
  | 'seal'
  | 'monkey'
  | 'flea'

/** Traders & Builders trade-goods tokens collected by a player. */
export interface TradeGoods {
  wine: number
  grain: number
  cloth: number
}

export const emptyGoods = (): TradeGoods => ({ wine: 0, grain: 0, cloth: 0 })

/** Collected tokens to add to a player: trade goods and/or gold ingots. */
export interface TokenDelta {
  wine?: number
  grain?: number
  cloth?: number
  gold?: number
}

/** Anything a player holds a tally of: the three trade goods, plus gold. */
export type TokenType = GoodType | 'gold'

export interface Player {
  id: string
  name: string
  /** Hex color string, e.g. "#D33A2C" */
  color: string
  score: number
  /** Trade goods collected (Traders & Builders). */
  goods: TradeGoods
  /** Gold ingots collected (Gold Mines). */
  gold: number
  /** Links this game player to a club RosterPlayer. Undefined = a typed-in
   *  player, created in the roster when the game is finished. */
  rosterId?: string
}

/**
 * Structured description of a single scoring action. Stored instead of a
 * pre-rendered string so the score log can be re-localized on the fly when the
 * language changes.
 */
export type ScoreDescriptor =
  | {
      kind: 'road'
      tiles: number
      completed: boolean
      inn: boolean
      magic: MagicFigure
    }
  | {
      kind: 'city'
      tiles: number
      pennants: number
      completed: boolean
      cathedral: boolean
      magic: MagicFigure
    }
  | { kind: 'cloister'; surrounding: number; completed: boolean }
  | { kind: 'garden'; surrounding: number }
  | { kind: 'abbey'; surrounding: number; completed: boolean }
  | { kind: 'field'; cities: number; pig: boolean; castles: number; mode: FieldMode }
  | { kind: 'castle'; value: number }
  | { kind: 'gold'; ingots: number }
  | { kind: 'message'; points: number }
  | { kind: 'circus'; animal: CircusAnimal; meeples: number }
  | { kind: 'acrobats'; count: number }
  | { kind: 'ringmaster'; tiles: number }
  | { kind: 'fairy'; bonus: 1 | 3 }
  /**
   * The Tower: one half of a buy-back. A ransom moves 3 points from the player
   * whose follower was captured to the player holding it, so it is written as
   * TWO entries — `paid` on one player, `received` on the other — linked by the
   * `groupId` below.
   *
   * The counterpart's id is deliberately NOT here. A descriptor is rendered by
   * `formatDescriptor(desc, lang)`, which has no way to resolve a player id
   * into a name, and the two rows already sit side by side in the log under
   * their own players. `role` is what the label needs, and all it needs.
   */
  | { kind: 'ransom'; role: 'paid' | 'received' }
  /** A cash-in entry: `tokens` is how many of that good it consumed, so
   *  cancelling it hands them back. Optional — entries written before the log
   *  became a token ledger have none, and read as 0. */
  | { kind: 'goodsBonus'; good: GoodType; tokens?: number }
  /** Tokens collected during play. Worth no points; moves a tally. */
  | { kind: 'token'; token: TokenType; count: number }
  | { kind: 'manual'; amount: number }

export interface ScoreEntry {
  id: string
  playerId: string
  amount: number
  /** What was scored. Formatted for display via the active language. */
  desc: ScoreDescriptor
  timestamp: number
  /** Crossed-out entry: kept in the log but excluded from the score. Absent =
   *  active. Reversible via the `setEntryCancelled` action. Optional so old
   *  saves/rooms read it as falsy — no migration needed. */
  cancelled?: boolean
  /**
   * Entries that must be cancelled and restored TOGETHER share a group id.
   *
   * A ransom is the case that needs it: it moves points between two players, so
   * cancelling one half alone would mint or destroy the three points the other
   * half still carries. `setEntryCancelled` therefore flips a whole group.
   *
   * The other multi-entry actions (`recordTokens`, the two payouts) deliberately
   * leave this unset — their rows are independent, and each one is reversible on
   * its own. Optional, so old saves and rooms read it as absent.
   */
  groupId?: string
}

export interface GameState {
  players: Player[]
  log: ScoreEntry[]
  /** Whether the game has started (players locked in and scoring begun). */
  started: boolean
  /**
   * Whether the game is in end-of-game scoring. Retunes scoring-form defaults
   * (cities/roads default to incomplete), hides in-play-only controls (the
   * Messages feature, the fairy's +1 turn bonus), and silences The Messengers.
   * Predates older saves / rooms, so read it as a plain boolean (falsy = off).
   */
  endgame: boolean
  /** Which expansions are active — gates the scoring UI. */
  expansions: ExpansionConfig
  /**
   * Player ids with an unresolved 📜 message (The Messengers). Part of the
   * synced state so badges stay consistent across a room — a late joiner sees
   * the currently-pending ones, and a dismiss/resolve propagates to everyone.
   * Pre-dates the field on old saves / rooms, so always read it as `?? []`.
   */
  pendingMessages: string[]
  /** Stable id stamped at startGame; the finish idempotency key. */
  gameId?: string
  /** The club this game is bound to (undefined = ordinary, non-club game). */
  clubCode?: string
  /** Set by the finishGame action → the board becomes a read-only results view. */
  finishedAt?: number
}

/* ------------------------------------------------------------------ *
 * Clubs — persistent roster, game history & leaderboard
 * ------------------------------------------------------------------ */

/** A persistent club player. No stored color — colors change every game. */
export interface RosterPlayer {
  id: string
  name: string
  createdAt: number
  /** Soft delete: hidden from the picker + leaderboard; history is untouched. */
  deletedAt?: number
}

/** One player's line in a finished game. `color` is the meeple used THAT game. */
export interface Standing {
  rosterId: string
  name: string
  color: string
  score: number
  /** 1-based; ties share a rank (1,1,3,…). */
  rank: number
}

/** An immutable history record of one finished game. */
export interface FinishedGame {
  id: string
  playedAt: number
  expansions: ExpansionConfig
  standings: Standing[]
}

/** The client-facing projection of a club (never carries hashes or the token). */
export interface ClubView {
  code: string
  name: string
  roster: RosterPlayer[]
  history: FinishedGame[]
  /** Whether this club may use /api/voice. Computed by the DO from the
   *  VOICE_CLUBS secret — the client renders the mic on this and nothing else. */
  voice: boolean
}
