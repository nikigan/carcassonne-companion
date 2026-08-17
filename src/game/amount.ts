import type { ScoreDescriptor } from '../types'
import {
  applyMagic, scoreAcrobats, scoreCastle, scoreCircus, scoreCity, scoreCloister,
  scoreField, scoreGold, scoreMessage, scoreRingmaster, scoreRoad,
  FAIRY_TURN_BONUS, FAIRY_FEATURE_BONUS, GOODS_MAJORITY_BONUS, RANSOM_COST,
} from '../scoring'

/**
 * The points a descriptor is worth — the one place that maps a `ScoreDescriptor`
 * onto `scoring.ts`.
 *
 * It lived in `voice/normalize.ts`, whose job is turning a model's reply into
 * vetted rows. That made it the voice pipeline's private helper, yet both
 * scoring UIs need exactly this function: the scoring sheet to price the form a
 * player is filling in, and the voice card to reprice a row after an edit. A
 * component reaching into `voice/` for it was the wrong direction, so it sits
 * beside the reducer instead — pure, DOM-free, and safe for the Worker's build.
 */
export function amountOf(d: ScoreDescriptor): number {
  switch (d.kind) {
    case 'road': return applyMagic(scoreRoad(d.tiles, d.completed, d.inn), d.tiles, d.magic)
    case 'city': return applyMagic(scoreCity(d.tiles, d.pennants, d.completed, d.cathedral), d.tiles, d.magic)
    case 'cloister': return scoreCloister(d.surrounding, d.completed)
    // A garden is always taken at its current size, so it never takes the
    // completed branch — at eight neighbours `1 + 8` already equals the flat 9.
    case 'garden': return scoreCloister(d.surrounding, false)
    case 'abbey': return scoreCloister(d.surrounding, d.completed)
    case 'field': return scoreField(d.cities, d.pig, d.castles, d.mode)
    case 'castle': return scoreCastle(d.value)
    case 'gold': return scoreGold(d.ingots)
    case 'message': return scoreMessage(d.points)
    case 'circus': return scoreCircus(d.animal, d.meeples)
    case 'acrobats': return scoreAcrobats(d.count)
    case 'ringmaster': return scoreRingmaster(d.tiles)
    case 'fairy': return d.bonus === 1 ? FAIRY_TURN_BONUS : FAIRY_FEATURE_BONUS
    // The two halves of a buy-back, priced from one constant so they can never
    // disagree about how much moved.
    case 'ransom': return d.role === 'paid' ? -RANSOM_COST : RANSOM_COST
    // Unconditionally the full majority bonus — never called on the
    // zero-point rows `scoreTradeGoods` writes for non-winning holders,
    // which exist only to account for the spend, not to be priced.
    case 'goodsBonus': return GOODS_MAJORITY_BONUS
    // Collected tokens score nothing here — they are paid out later by
    // `scoreTradeGoods` / `scoreGoldIngots`, which log their own entries.
    case 'token': return 0
    case 'manual': return d.amount
  }
}
