import type { ScoreDescriptor } from '../types'
import type { ExpansionId } from '../expansions'
import { SURROUNDING_FULL } from '../scoring'

/**
 * Every intent the voice assistant can express, and the fields each one
 * carries. This single table drives three things — the JSON Schema handed to
 * the LLM, the validation in `normalize.ts`, and the inline editors on the
 * confirmation card — so a future expansion is one entry here plus its terms,
 * exactly as `EXPANSIONS` already drives the picker and the gating.
 */
// `gold` and `goodsBonus` are excluded on purpose: those descriptors exist in
// the log but are produced by the reducer's end-of-game payouts, never named
// by a speaker. `token` — collected trade goods or ingots, moving a counter
// and scoring nothing — stays in: it *is* spoken, and reaches the game
// through `recordTokens` rather than `addScore`.
export type VoiceKind = Exclude<ScoreDescriptor['kind'], 'gold' | 'goodsBonus'>

export interface EnumOption {
  value: string | number
  /** Gate this single option, independently of the field and the kind. */
  requires?: ExpansionId
}

interface FieldBase {
  key: string
  /** Gate this field. A gated-off field is absent from the schema and the
   *  editors, and `normalize.ts` supplies the descriptor's default. */
  requires?: ExpansionId
  /**
   * The value to use when the speaker did not say this field (omitted, or
   * gated off by an inactive expansion). A field with NO `default` is the
   * command's magnitude, or one of them — omitting it means we do not know
   * what was scored, so `normalize.ts` rejects the command rather than
   * inventing a number. `completed` is the one exception: it is never given a
   * `default` here because it derives from the game's endgame flag, not from
   * a constant.
   */
  default?: string | number | boolean
  /**
   * This field describes ONE PLAYER, not the feature.
   *
   * Most modifiers belong to the feature and are therefore shared by everyone
   * scoring it: an inn is on the road, a cathedral is in the city, the witch
   * stands on the thing being scored. Two players tied on that feature score
   * identically, and one command naming both is right.
   *
   * A pig and a barn are not like that. They are that player's own piece on a
   * field two players can farm at once, so the same feature pays them
   * DIFFERENT amounts — which makes it two commands, each carrying only its
   * own player's modifiers.
   *
   * Live failure this came from: «У Никиты и Кристины поле с десятью городами,
   * но у Никиты в поле была свинья» produced ONE field command naming both
   * players with `pig: true`, paying each of them 40 where Кристина was owed
   * 30. Both of the good arms failed it the same way, so the prompt was
   * ambiguous rather than the model careless: the multi-player rule said a
   * shared feature is one command, and said nothing about a shared feature
   * that pays unequally. `prompt.ts` generates the distinction from this flag.
   */
  perPlayer?: true
}

export type VoiceField =
  | (FieldBase & { type: 'int'; min: number; max: number })
  | (FieldBase & { type: 'bool' })
  | (FieldBase & { type: 'enum'; options: readonly EnumOption[] })
  /**
   * A SECOND player, in a role of its own — distinct from the command's
   * `players`, which lists everyone the command scores identically.
   *
   * A ransom is the reason: it names two players on opposite sides of one
   * transfer, so neither can be folded into the other's list. Its value set is
   * the context's player refs, which are not knowable from this static table —
   * `schema.ts` fills them in, exactly as it already does for `players`.
   */
  | (FieldBase & { type: 'player' })

export interface VoiceKindSpec {
  /**
   * Absent = a scoring kind, whose fields become a `ScoreDescriptor`.
   *
   * The others do not produce a descriptor at all, and say so here rather than
   * being special-cased by name downstream: `token` moves a counter, `ransom`
   * moves points between two players. In both cases `normalize.ts` diverts the
   * validated fields into a command of their own.
   */
  effect?: 'token' | 'ransom'
  requires?: ExpansionId
  /**
   * This kind scores exactly ONE player per command.
   *
   * Most kinds may name several: a road two players tie for is one feature and
   * both score the same points, so one command with two refs is right. These
   * are different — the magnitude counts that player's OWN figures (your
   * meeples at the Big Top, your acrobats) or the figure belongs to one player
   * outright (the ringmaster, the fairy's follower). Two players each have
   * their own number, so it is two commands.
   *
   * Live failure this came from: «у розового три человека рядом, у зелёного
   * два» produced ONE circus command with `meeples: 5` and both players named,
   * scoring each of them 15 instead of 9 and 6. The prompt had told the model
   * that a feature scored by several players is one command, and the model
   * applied that to a per-player count by adding the two numbers together.
   */
  singlePlayer?: true
  fields: readonly VoiceField[]
}

/** The mage/witch rides on roads and cities alike — a modifier, defaults off. */
const MAGIC: VoiceField = {
  key: 'magic', type: 'enum', requires: 'mageWitch', default: 'none',
  options: [{ value: 'none' }, { value: 'mage' }, { value: 'witch' }],
}

export const VOICE_KINDS: Record<VoiceKind, VoiceKindSpec> = {
  road: {
    fields: [
      // The road's length — its magnitude. No default.
      { key: 'tiles', type: 'int', min: 1, max: 50 },
      { key: 'completed', type: 'bool' },
      { key: 'inn', type: 'bool', requires: 'innsCathedrals', default: false },
      MAGIC,
    ],
  },
  city: {
    fields: [
      // The city's size — its magnitude. No default.
      { key: 'tiles', type: 'int', min: 1, max: 50 },
      // A modifier on top of `tiles`; unstated shields default to none.
      { key: 'pennants', type: 'int', min: 0, max: 50, default: 0 },
      { key: 'completed', type: 'bool' },
      { key: 'cathedral', type: 'bool', requires: 'innsCathedrals', default: false },
      MAGIC,
    ],
  },
  cloister: {
    // `completed` is deliberately NOT a field. It is not an independent fact:
    // a monastery is finished exactly when all eight neighbours are placed, so
    // it is `surrounding >= SURROUNDING_FULL` — which is precisely how
    // `CloisterForm` computes it in ScoreModal.tsx. Declaring it separately
    // let voice produce descriptors the scoring sheet cannot, such as
    // `{ surrounding: 3, completed: true }` scoring a flat 9, and made a
    // missing `completed` fall back to the endgame flag rather than to the
    // tile count the speaker actually gave. `normalize.ts` derives it.
    fields: [{ key: 'surrounding', type: 'int', min: 0, max: SURROUNDING_FULL }],
  },
  garden: {
    requires: 'abbot',
    // Scores exactly like a monastery — `surrounding` is its sole magnitude.
    // Unlike cloister/abbey, a garden has no `completed` field at all (see
    // `GardenForm` in ScoreModal.tsx: a garden is always scored at its
    // current, possibly-incomplete size), so there is no resolved value that
    // could make `surrounding` conditionally optional here — it stays a
    // plain, unconditional magnitude.
    fields: [{ key: 'surrounding', type: 'int', min: 0, max: SURROUNDING_FULL }],
  },
  abbey: {
    requires: 'abbeyMayor',
    // An abbey scores exactly like a monastery, so `completed` is derived
    // from `surrounding` here too — see the note on `cloister` above.
    fields: [{ key: 'surrounding', type: 'int', min: 0, max: SURROUNDING_FULL }],
  },
  field: {
    fields: [
      // How many completed cities the field touches — its magnitude. No
      // default: a farmer's field with an unstated city count is unscoreable,
      // not a field touching zero cities.
      { key: 'cities', type: 'int', min: 0, max: 30 },
      { key: 'pig', type: 'bool', requires: 'tradersBuilders', default: false, perPlayer: true },
      { key: 'castles', type: 'int', min: 0, max: 10, requires: 'bridgesCastlesBazaars', default: 0 },
      {
        // A barn is one player's piece; the farmer beside it scores reduced.
        // Same field, different amounts.
        key: 'mode', type: 'enum', requires: 'abbeyMayor', default: 'farmer',
        perPlayer: true,
        options: [{ value: 'farmer' }, { value: 'barn' }, { value: 'barnCut' }],
      },
    ],
  },
  castle: {
    requires: 'bridgesCastlesBazaars',
    // The whole score. No default.
    fields: [{ key: 'value', type: 'int', min: 1, max: 50 }],
  },
  message: {
    requires: 'messages',
    // The whole score. No default.
    fields: [{ key: 'points', type: 'int', min: 1, max: 100 }],
  },
  circus: {
    requires: 'circus',
    // `meeples` counts THIS player's followers near the Big Top, so two
    // players at the same Big Top are two commands.
    singlePlayer: true,
    // Both fields are magnitudes: the animal picks the per-meeple rate,
    // meeples is the multiplier — neither has a sane invented value.
    fields: [
      {
        key: 'animal', type: 'enum',
        options: [
          { value: 'elephant' }, { value: 'tiger' }, { value: 'bear' },
          { value: 'seal' }, { value: 'monkey' }, { value: 'flea' },
        ],
      },
      { key: 'meeples', type: 'int', min: 1, max: 20 },
    ],
  },
  acrobats: {
    requires: 'circus',
    // Each acrobat scores its OWNER, and one pyramid can hold acrobats
    // belonging to different players — so `count` is per-player.
    singlePlayer: true,
    // The whole score (times a fixed per-acrobat rate). No default.
    fields: [{ key: 'count', type: 'int', min: 1, max: 20 }],
  },
  ringmaster: {
    requires: 'circus',
    // One figure, one owner.
    singlePlayer: true,
    // The whole score (times a fixed per-tile rate). No default.
    fields: [{ key: 'tiles', type: 'int', min: 1, max: 20 }],
  },
  fairy: {
    requires: 'princessDragon',
    // The fairy stands beside a single follower, so it pays a single player.
    singlePlayer: true,
    // The whole score — picks the turn bonus or the feature bonus. No
    // default: defaulting to either legal value would invent which one the
    // speaker meant.
    fields: [{ key: 'bonus', type: 'enum', options: [{ value: 1 }, { value: 3 }] }],
  },
  manual: {
    // The whole score. No default.
    fields: [{ key: 'amount', type: 'int', min: -100, max: 100 }],
  },
  ransom: {
    requires: 'tower',
    // Not a descriptor: three points move BETWEEN two players, so the row
    // becomes a `ransom` command carrying both, and the reducer writes the
    // paid/received pair.
    effect: 'ransom',
    // `players` is the ONE player buying their follower back. The captor is
    // the `captor` field below, and giving them separate slots is the whole
    // point: they are the two sides of the transfer, not two players scoring
    // the same thing. Without the cap, "Никита выкупил мипла у Кристины" has
    // an obvious wrong reading — both names in `players` — which would charge
    // them both three points and pay nobody.
    singlePlayer: true,
    // No `default`: a buy-back with nobody to pay is not a buy-back. Omitting
    // it rejects the command rather than inventing an opponent, exactly as an
    // omitted magnitude does.
    fields: [{ key: 'captor', type: 'player' }],
  },
  token: {
    effect: 'token',
    // Both fields are magnitudes: which good, and how many. Neither has a
    // sane invented value.
    fields: [
      {
        key: 'token', type: 'enum',
        options: [
          { value: 'wine', requires: 'tradersBuilders' },
          { value: 'grain', requires: 'tradersBuilders' },
          { value: 'cloth', requires: 'tradersBuilders' },
          { value: 'gold', requires: 'goldMines' },
        ],
      },
      { key: 'count', type: 'int', min: 1, max: 20 },
    ],
  },
}

/**
 * Kinds whose `completed` is DERIVED from `surrounding` rather than stated:
 * finished exactly when all eight neighbours are placed. `CloisterForm` and
 * `AbbeyForm` in ScoreModal.tsx compute it the same way, so voice and the
 * scoring sheet can no longer disagree about what a monastery's descriptor
 * may look like.
 *
 * `garden` is absent because it has no `completed` at all — a garden is always
 * taken at its current size — so there is nothing to derive.
 */
export const COMPLETED_FROM_SURROUNDING = new Set<VoiceKind>(['cloister', 'abbey'])
