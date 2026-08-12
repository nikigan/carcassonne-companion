import type { TokenDelta, TokenType } from '../types'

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
