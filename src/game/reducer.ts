import type {
  GameState, GoodType, Player, ScoreDescriptor, ScoreEntry, TokenDelta, TokenType,
} from '../types'
import { emptyGoods } from '../types'
import type { ExpansionId } from '../expansions'
import { BASE_ONLY } from '../expansions'
import { GOODS_MAJORITY_BONUS, RANSOM_COST, scoreGold } from '../scoring'
import { tokenEntries, tokenSpend } from './tokens'

/** Fresh empty game (base game only). Lives here so the pure reducer and the
 *  browser-only storage layer can both use it without a circular import. */
export const emptyGame: GameState = {
  players: [], log: [], started: false, expansions: BASE_ONLY, pendingMessages: [], endgame: false,
}

const GOOD_TYPES: GoodType[] = ['wine', 'grain', 'cloth']

/** Rapid manual changes within this window coalesce into one log entry. */
export const MANUAL_MERGE_WINDOW = 3000

/**
 * Every game mutation, as a serializable action. Impure values (new ids,
 * timestamps) travel in the payload so the reducer stays pure and deterministic
 * on both client and server. Multi-entry actions derive child ids as `${id}-${i}`.
 */
export type GameAction =
  | { type: 'addPlayer'; id: string; name: string; color: string; rosterId?: string }
  | { type: 'updatePlayer'; id: string; patch: Partial<Pick<Player, 'name' | 'color'>> }
  | { type: 'removePlayer'; id: string }
  | { type: 'startGame'; gameId: string; clubCode?: string }
  | { type: 'finishGame'; at: number }
  | { type: 'editPlayers' }
  | { type: 'setExpansion'; expansion: ExpansionId; on: boolean }
  | { type: 'setEndgame'; on: boolean }
  | { type: 'addScore'; id: string; playerId: string; amount: number; desc: ScoreDescriptor; timestamp: number }
  | { type: 'recordTokens'; id: string; playerId: string; delta: TokenDelta; timestamp: number }
  | { type: 'scoreTradeGoods'; id: string; timestamp: number }
  // The Tower: buying a captured follower back. One action rather than two
  // `addScore`s, so the debit and the credit can never be applied by halves —
  // and so the two entries can be written with the shared `groupId` that makes
  // cancelling them atomic.
  | { type: 'ransom'; id: string; payerId: string; captorId: string; timestamp: number }
  | { type: 'scoreGoldIngots'; id: string; timestamp: number }
  | { type: 'setEntryCancelled'; entryId: string; cancelled: boolean }
  | { type: 'copyEntry'; id: string; entryId: string; targetIds: string[]; timestamp: number }
  | { type: 'resetScores' }
  | { type: 'newGame' }
  // The Messengers (📜). The badge set is synced state; these mutate it.
  // `earnMessage` is dispatched by every client that detects an in-play
  // message, so it's idempotent. `resolveMessages` fires when a player draws
  // the tile (clears all); `dismissMessage` removes one player's badge.
  | { type: 'earnMessage'; playerId: string }
  | { type: 'dismissMessage'; playerId: string }
  | { type: 'resolveMessages' }

/**
 * Move one of a player's tallies. The single place a `TokenType` is turned into
 * a field, so the goods/gold split lives here and nowhere else.
 */
function moveToken(p: Player, token: TokenType, by: number): Player {
  return token === 'gold'
    ? { ...p, gold: p.gold + by }
    : { ...p, goods: { ...p.goods, [token]: p.goods[token] + by } }
}

/**
 * The tally move an entry's `desc` implies when applied with the given sign
 * (+1 to apply/restore, -1 to reverse/cancel) — `null` for a kind that never
 * touches a tally (an ordinary score, a manual entry, …). Shared by
 * `setEntryCancelled`'s refusal check and the mutation it guards, so the two
 * can never drift apart.
 */
function tallyMove(d: ScoreDescriptor, sign: number): [TokenType, number] | null {
  if (d.kind === 'token') return [d.token, sign * d.count]
  // A payout moves the tally the other way: it consumed those tokens, so
  // reversing it hands them back. `tokenSpend` is shared with the log row that
  // renders the same debit, so the two can never disagree about what an entry
  // took. It answers `null` for a payout that consumed nothing — a pre-ledger
  // `goodsBonus` — which is no move at all rather than a move of zero.
  const spend = tokenSpend(d)
  return spend ? [spend.token, -sign * spend.count] : null
}

function applyManual(
  s: GameState, playerId: string, amount: number, now: number, newId: string,
): GameState {
  const players = s.players.map((p) =>
    p.id === playerId ? { ...p, score: p.score + amount } : p,
  )
  const open = s.log.find((e) => e.playerId === playerId && e.desc.kind === 'manual')
  if (open && now - open.timestamp < MANUAL_MERGE_WINDOW) {
    const net = open.amount + amount
    if (net === 0) return { ...s, players, log: s.log.filter((e) => e.id !== open.id) }
    const merged: ScoreEntry = { ...open, amount: net, desc: { kind: 'manual', amount: net }, timestamp: now }
    return { ...s, players, log: s.log.map((e) => (e.id === open.id ? merged : e)) }
  }
  const entry: ScoreEntry = { id: newId, playerId, amount, desc: { kind: 'manual', amount }, timestamp: now }
  return { ...s, players, log: [entry, ...s.log] }
}

/** Pure, total reducer. Unknown actions return state unchanged. */
export function applyAction(s: GameState, action: GameAction): GameState {
  switch (action.type) {
    case 'addPlayer':
      return {
        ...s,
        players: [...s.players, {
          id: action.id,
          name: action.name.trim() || `#${s.players.length + 1}`,
          color: action.color, score: 0, goods: emptyGoods(), gold: 0,
          rosterId: action.rosterId,
        }],
      }
    case 'updatePlayer':
      return { ...s, players: s.players.map((p) => (p.id === action.id ? { ...p, ...action.patch } : p)) }
    case 'removePlayer':
      return {
        ...s,
        players: s.players.filter((p) => p.id !== action.id),
        log: s.log.filter((e) => e.playerId !== action.id),
        pendingMessages: (s.pendingMessages ?? []).filter((id) => id !== action.id),
      }
    case 'startGame':
      return s.players.length > 0
        ? { ...s, started: true, gameId: action.gameId, clubCode: action.clubCode, finishedAt: undefined }
        : s
    case 'finishGame':
      return s.started && !s.finishedAt ? { ...s, finishedAt: action.at } : s
    case 'editPlayers':
      return { ...s, started: false }
    case 'setExpansion': {
      const expansions = { ...s.expansions, [action.expansion]: action.on }
      // Turning The Messages off clears any unresolved 📜 badges.
      if (action.expansion === 'messages' && !action.on) {
        return { ...s, expansions, pendingMessages: [] }
      }
      return { ...s, expansions }
    }
    case 'setEndgame':
      // Entering endgame clears the 📜 badge set (meaningless in endgame, and
      // this propagates the clear to the whole room). Leaving it alone on exit.
      return action.on
        ? { ...s, endgame: true, pendingMessages: [] }
        : { ...s, endgame: false }
    case 'addScore': {
      if (!Number.isFinite(action.amount) || action.amount === 0) return s
      if (action.desc.kind === 'manual') {
        return applyManual(s, action.playerId, action.amount, action.timestamp, action.id)
      }
      const entry: ScoreEntry = {
        id: action.id, playerId: action.playerId, amount: action.amount,
        desc: action.desc, timestamp: action.timestamp,
      }
      return {
        ...s,
        players: s.players.map((p) => (p.id === action.playerId ? { ...p, score: p.score + action.amount } : p)),
        log: [entry, ...s.log],
      }
    }
    case 'recordTokens': {
      if (!s.players.some((p) => p.id === action.playerId)) return s
      const parts = tokenEntries(action.delta)
      if (parts.length === 0) return s
      const entries: ScoreEntry[] = parts.map(({ good, count }, i) => ({
        id: `${action.id}-${i}`,
        playerId: action.playerId,
        amount: 0,
        desc: { kind: 'token', token: good, count },
        timestamp: action.timestamp,
      }))
      return {
        ...s,
        players: s.players.map((p) => (
          p.id === action.playerId
            ? parts.reduce((acc, { good, count }) => moveToken(acc, good, count), p)
            : p
        )),
        log: [...entries, ...s.log],
      }
    }
    case 'scoreGoldIngots': {
      const entries: ScoreEntry[] = []
      s.players.forEach((p) => {
        if (p.gold <= 0) return
        entries.push({
          id: `${action.id}-${entries.length}`, playerId: p.id,
          amount: scoreGold(p.gold), desc: { kind: 'gold', ingots: p.gold }, timestamp: action.timestamp,
        })
      })
      if (entries.length === 0) return s
      const byPlayer = new Map(entries.map((e) => [e.playerId, e.amount]))
      return {
        ...s,
        players: s.players.map((p) => ({ ...p, score: p.score + (byPlayer.get(p.id) ?? 0), gold: 0 })),
        log: [...entries, ...s.log],
      }
    }
    case 'scoreTradeGoods': {
      const bonus: Record<string, number> = {}
      const entries: ScoreEntry[] = []
      for (const good of GOOD_TYPES) {
        const max = s.players.reduce((m, p) => Math.max(m, p.goods[good]), 0)
        if (max <= 0) continue
        for (const p of s.players) {
          // Every holder gets a row, not only the majority. The payout clears
          // all tallies, so a non-winner's tokens need an entry to be spent
          // into — without one they would vanish, and cancelling could never
          // hand them back.
          const held = p.goods[good]
          if (held <= 0) continue
          const amount = held === max ? GOODS_MAJORITY_BONUS : 0
          bonus[p.id] = (bonus[p.id] ?? 0) + amount
          entries.push({
            id: `${action.id}-${entries.length}`, playerId: p.id, amount,
            desc: { kind: 'goodsBonus', good, tokens: held }, timestamp: action.timestamp,
          })
        }
      }
      if (entries.length === 0) return s
      return {
        ...s,
        players: s.players.map((p) => ({ ...p, score: p.score + (bonus[p.id] ?? 0), goods: emptyGoods() })),
        log: [...entries, ...s.log],
      }
    }
    case 'ransom': {
      const payer = s.players.find((p) => p.id === action.payerId)
      const captor = s.players.find((p) => p.id === action.captorId)
      // A buy-back needs two DIFFERENT players, and the rulebook forbids it
      // outright below the price: "If you do not have at least 3 points, you
      // may not buy back a meeple (this would drop your score below 0, which
      // is not allowed)". Refused here rather than only in the sheet, because
      // an older client in a room can still send the action.
      if (!payer || !captor || payer.id === captor.id) return s
      if (payer.score < RANSOM_COST) return s
      const entries: ScoreEntry[] = [
        {
          id: `${action.id}-0`, playerId: payer.id, amount: -RANSOM_COST,
          desc: { kind: 'ransom', role: 'paid' },
          timestamp: action.timestamp, groupId: action.id,
        },
        {
          id: `${action.id}-1`, playerId: captor.id, amount: RANSOM_COST,
          desc: { kind: 'ransom', role: 'received' },
          timestamp: action.timestamp, groupId: action.id,
        },
      ]
      return {
        ...s,
        players: s.players.map((p) => {
          if (p.id === payer.id) return { ...p, score: p.score - RANSOM_COST }
          if (p.id === captor.id) return { ...p, score: p.score + RANSOM_COST }
          return p
        }),
        log: [...entries, ...s.log],
      }
    }
    case 'setEntryCancelled': {
      const entry = s.log.find((e) => e.id === action.entryId)
      if (!entry) return s
      if (Boolean(entry.cancelled) === action.cancelled) return s
      // Cancelling reverses whatever the entry did; restoring re-applies it.
      // A scoring entry moved `score`; a token entry moved a tally; a cash-in
      // entry moved both, in opposite directions.
      const sign = action.cancelled ? -1 : 1
      // Entries written as one indivisible move share a `groupId` and flip
      // together. A ransom is the case: its two halves moved three points
      // BETWEEN two players, so cancelling one alone would leave the other
      // half's points minted out of nothing. Members already in the target
      // state are skipped, so a group can never be double-applied.
      const group = entry.groupId
        ? s.log.filter((e) => e.groupId === entry.groupId
          && Boolean(e.cancelled) !== action.cancelled)
        : [entry]
      // Refuse rather than clamp: if reversing an entry would drive its
      // player's tally below zero, the tokens it once held were already
      // consumed by a later payout, and there is nothing left to give back —
      // the whole cancel/restore is refused, unchanged, rather than letting
      // the tally (and the ledger invariant it stands for) go negative.
      // (Grouped entries move no tallies today — only a ransom is grouped, and
      // it is pure score — so this loop is the single-entry check generalised,
      // not a new rule.)
      const moves = new Map<string, [TokenType, number]>()
      for (const e of group) {
        const move = tallyMove(e.desc, sign)
        if (!move) continue
        const [token, by] = move
        const player = s.players.find((p) => p.id === e.playerId)
        const current = player ? (token === 'gold' ? player.gold : player.goods[token]) : 0
        if (current + by < 0) return s
        moves.set(e.id, move)
      }
      const flipped = new Set(group.map((e) => e.id))
      return {
        ...s,
        players: s.players.map((p) => {
          let next = p
          for (const e of group) {
            if (e.playerId !== p.id) continue
            next = { ...next, score: next.score + sign * e.amount }
            const move = moves.get(e.id)
            if (move) next = moveToken(next, move[0], move[1])
          }
          return next
        }),
        log: s.log.map((e) =>
          flipped.has(e.id) ? { ...e, cancelled: action.cancelled } : e),
      }
    }
    case 'copyEntry': {
      const src = s.log.find((e) => e.id === action.entryId)
      if (!src) return s
      // A cash-in row carries the tokens it consumed. Copying one would award
      // points while debiting tokens the target never held, so it is not a
      // thing that can be distributed — refused here, not just hidden in the UI,
      // because an older client in a room can still send the action.
      // A ransom half is refused for a neighbouring reason: it is one side of a
      // transfer, so copying "+3 received" would mint three points nobody paid,
      // and the copy would carry no `groupId` to be cancelled back out with.
      if (src.desc.kind === 'gold' || src.desc.kind === 'goodsBonus') return s
      if (src.desc.kind === 'ransom') return s
      const targets = [...new Set(action.targetIds)].filter((id) => s.players.some((p) => p.id === id))
      if (targets.length === 0) return s
      const entries: ScoreEntry[] = targets.map((playerId, i) => ({
        id: `${action.id}-${i}`,
        playerId,
        amount: src.amount,
        desc: { ...src.desc },
        timestamp: action.timestamp,
      }))
      const token = src.desc.kind === 'token' ? src.desc : null
      const targetSet = new Set(targets)
      return {
        ...s,
        players: s.players.map((p) => {
          if (!targetSet.has(p.id)) return p
          const scored = { ...p, score: p.score + src.amount }
          return token ? moveToken(scored, token.token, token.count) : scored
        }),
        log: [...entries, ...s.log],
      }
    }
    case 'resetScores':
      return {
        ...s,
        players: s.players.map((p) => ({ ...p, score: 0, goods: emptyGoods(), gold: 0 })),
        log: [],
        pendingMessages: [],
        endgame: false,
        finishedAt: undefined,
      }
    case 'newGame':
      return { ...emptyGame, expansions: s.expansions }
    case 'earnMessage': {
      const pending = s.pendingMessages ?? []
      return pending.includes(action.playerId)
        ? s
        : { ...s, pendingMessages: [...pending, action.playerId] }
    }
    case 'dismissMessage': {
      const pending = s.pendingMessages ?? []
      return pending.includes(action.playerId)
        ? { ...s, pendingMessages: pending.filter((id) => id !== action.playerId) }
        : s
    }
    case 'resolveMessages':
      return (s.pendingMessages ?? []).length ? { ...s, pendingMessages: [] } : s
    default:
      // Exhaustiveness: adding a GameAction variant without a case makes
      // `action` non-`never` here and fails the build (no unused local, so
      // noUnusedLocals stays happy).
      action satisfies never
      return s
  }
}
