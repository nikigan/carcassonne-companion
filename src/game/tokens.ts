import type { ScoreDescriptor, TokenDelta, TokenType } from '../types'

/**
 * Canonical token order. Fixed rather than derived from a delta's own key
 * order, because the reducer numbers its fanned-out log entries `${id}-${i}`
 * from this list: two clients in a room reducing the same action must derive
 * the same ids, whatever order the keys survived JSON in.
 */
export const TOKEN_TYPES: readonly TokenType[] = ['wine', 'grain', 'cloth', 'gold']

/**
 * The tokens a delta actually hands out, zeroes and absences dropped.
 *
 * `voice/normalize.ts` builds a spoken row as `{ [good]: count }` — a single
 * token — but that row is edited with the scoring sheet's goods form, which
 * offers a stepper per good, so an edited row can carry several.
 */
export function tokenEntries(delta: TokenDelta): { good: TokenType; count: number }[] {
  return TOKEN_TYPES
    .map((good) => ({ good, count: delta[good] ?? 0 }))
    .filter(({ count }) => count !== 0)
}

/**
 * The tokens an end-of-game payout consumed — what cancelling it hands back,
 * and what its log row shows as a debit. `null` for every other kind, and for
 * a payout that consumed nothing: a `goodsBonus` entry written before the log
 * became a token ledger carries no `tokens` at all, and there is no debit to
 * show or refund for it.
 *
 * A `token` row is not a spend — it is the credit these are drawn against — so
 * it answers `null` here and is handled on its own terms.
 */
export function tokenSpend(d: ScoreDescriptor): { token: TokenType; count: number } | null {
  if (d.kind === 'gold') return d.ingots ? { token: 'gold', count: d.ingots } : null
  if (d.kind === 'goodsBonus') return d.tokens ? { token: d.good, count: d.tokens } : null
  return null
}
