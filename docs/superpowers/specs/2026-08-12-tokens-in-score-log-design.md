# Trade goods & gold ingots in the score log

**Date:** 2026-08-12
**Status:** approved, not implemented

## Problem

Collecting a trade good or a gold ingot is the one game action that leaves no
trace. `recordTokens` mutates `player.goods` / `player.gold` and writes nothing
to `state.log`, so a token award cannot be reviewed, attributed, or taken back.
The Goods steppers clamp at `min = 0`, which means there is no way to subtract
one either: the only undo is `resetScores`, which throws the whole game away.

Voice makes this sharper. With **Apply voice instantly** on, a misheard "Насте
бочка вина" lands silently — no log row, no toast, nothing to tap. `CLAUDE.md`
already records the gap: *"an auto-applied one produces no row, no other
feedback, and — since the Goods steppers clamp at `min = 0` — no undo short of a
reset."*

Cash-in has a matching hole in the other direction. `scoreGoldIngots` logs a
`gold` entry and clears the tally; cancelling that entry refunds the points but
not the ingots, so the score can never be recomputed. `scoreTradeGoods` is worse
— it clears **every** player's goods, but only majority holders get an entry, so
a non-winner's tokens disappear with no record at all.

## Approach

Make a token tally a **ledger over the log**, exactly like the score already is.
Every event that moves a tally — collecting tokens and cashing them in — writes
an entry, and cancelling that entry reverses precisely what it did.

The invariant, asserted by a reducer test:

```
player.<tally> === Σ(active token rows) − Σ(active cash-in rows)
```

Two decisions shape everything below, both settled during brainstorming:

- **One row per token type.** A `TokenDelta` carrying 2 wine and 1 gold fans out
  into two entries, mirroring how `scoreTradeGoods` already fans out. Cancel
  granularity follows the token, not the gesture.
- **The cash-in carries its spend.** Rather than freezing old rows or clamping a
  refund at zero, the entry that consumes a tally records how much it consumed.
  Nothing can desync, and a cash-in becomes revertible — which it is not today.

## Data model (`src/types.ts`)

```ts
export type TokenType = GoodType | 'gold'
```

A new `ScoreDescriptor` variant. The name matches what `src/voice/` already calls
this shape (`{ kind: 'token', token: 'gold', count: 1 }` in the LLM reply), so
the two vocabularies stay one word:

```ts
| { kind: 'token'; token: TokenType; count: number }
```

`goodsBonus` gains the spend it consumed:

```ts
| { kind: 'goodsBonus'; good: GoodType; tokens: number }
```

`gold` is unchanged — its existing `ingots: number` already *is* the spend.

`amountOf({ kind: 'token' })` returns `0`. A token is worth no points at the
moment it is collected; its value arrives later, through the cash-in row.

## Reducer (`src/game/reducer.ts`)

### `recordTokens`

Gains `id` and `timestamp`, becoming
`{ type: 'recordTokens'; id; playerId; delta; timestamp }` — impure values travel
in the payload, as every other entry-producing action here does. It fans the
delta into one `amount: 0` entry per non-zero token type, with child ids
`${id}-${i}`.

### `setEntryCancelled`

Branches on the descriptor kind. Today it only ever moves `score`:

| kind | cancel does |
|---|---|
| `token` | `goods[token] −= count` (or `gold −= count`); score untouched |
| `gold` | `score −= amount` **and** `gold += ingots` |
| `goodsBonus` | `score −= amount` **and** `goods[good] += tokens` |
| everything else | `score −= amount`, exactly as today |

Restoring a cancelled entry applies the inverse. The existing no-op guard
(`Boolean(entry.cancelled) === action.cancelled`) already makes double
application impossible.

### `scoreTradeGoods`

Emits one entry per **(player, good) that held tokens** — not only majority
holders. Majority holders get `amount: GOODS_MAJORITY_BONUS`, everyone else
`amount: 0`. Ties still share the bonus, as today.

That 0-point row is what carries a non-winner's spend into the ledger. Without
it, `scoreTradeGoods` clears their tally with nothing in the log to account for
it, and the invariant breaks the moment a non-winner holds a token.

### `scoreGoldIngots`

Unchanged in shape. Its `gold` entries already carry `ingots`, and
`setEntryCancelled` now reads that as the refund.

## Distribute (`copyEntry`)

Tapping a log row copies it to other players.

- A `token` row copies as a **token grant** — the target gains the tokens. This
  is a genuine convenience: two players finishing the same city both take wine.
- `gold` and `goodsBonus` rows become **non-distributable**. They carry a spend,
  so copying one would award points while debiting tokens the target never held.
  `Scoreboard` hides the distribute affordance for those kinds.

## Display (`src/components/Scoreboard.tsx`, `src/i18n.ts`)

`formatDescriptor` gains a `token` case in both languages, reading
`🛢️ Wine ×2` / `🛢️ Вино ×2`, plus `🟨 Gold ×2` / `🟨 Золото ×2` for ingots.

`formatDescriptor` takes `lang`, not the `Strings` table, so it cannot reach
`t.goodNames`; its label text is inline per language, as every other case there
already is. The ru good names come from the same inline record the `goodsBonus`
case already declares — lift it to module scope so both cases share one copy.

`goodsBonus` keeps its label and appends the spend: `🛢️ Wine majority (3)` /
`🛢️ Большинство: вино (3)`.

The amount column renders **blank** when `amount === 0` rather than `+0`. A
Traders & Builders game now puts real token traffic in the log, and a column of
zeroes would make actual scores harder to scan.

Token rows are otherwise ordinary log rows: cancellable, FLIP-animated on
insert, capped by the existing 50-row visible slice.

## Compatibility

No `Player` or `GameState` field changes, so **no `storage.ts` migration**. Old
saves and live rooms keep working:

- Old `goodsBonus` entries have no `tokens`; read as `?? 0`, so cancelling one
  refunds nothing — the same behaviour those entries have today.
- A game already in progress has tallies with no backing token rows. The
  invariant holds going forward, not retroactively; nothing can be cancelled
  that was never logged.

`src/game/protocol.ts` passes `GameAction` through structurally with no
per-action validation, so the widened `recordTokens` payload needs no protocol
change. It stays off `HOST_ONLY_ACTIONS` — any player may record their own
tokens, as now.

Every exhaustive switch fails `tsc -b` if the new kind is missed:
`game/amount.ts`, `ScoreForms.tsx`'s `DescriptorFields`, both `formatDescriptor`
tables, and `voice/fields.ts`. `token` joins `gold` and `goodsBonus` in the
no-editor set and in `VoiceKind`'s exclusion list — it is produced by
`recordTokens`, never by the scoring sheet, so it needs no field body and must
not become a voice scoring kind. (Voice already reaches tokens through its own
`action: 'tokens'` path.)

## Voice

No API change. `applyVoiceRows` still calls `game.recordTokens`, which now
produces a log row as a side effect of the reducer change. This closes the
auto-apply feedback gap on its own — the score log becomes the feedback for a
token award exactly as it already is for a score.

`CLAUDE.md` and `docs/voice.md` both state the gap as current behaviour; both
need the claim retired.

## Testing

`src/game/reducer.test.ts`:

- `recordTokens` fans a multi-type delta into one entry per type, deterministic
  `${id}-${i}` ids, all `amount: 0`, tallies updated.
- Cancel → restore round-trip on a `token` row returns the tally to its starting
  value and never touches `score`.
- `scoreTradeGoods` emits a 0-point row for a holder who wins no majority.
- Cash-in → cancel refunds the tokens, leaving the tally re-scorable; the
  follow-up `scoreTradeGoods` / `scoreGoldIngots` produces the same points.
- The invariant holds after a mixed sequence of collect / cash-in / cancel /
  restore, checked for every token type.
- `copyEntry` on a `token` row grants the target tokens and no points.

No DOM test setup exists, so `Scoreboard` and `ScoreModal` changes are verified
by running the app (`npm run dev`).

## Out of scope

- Editing a token row's count in place. Cancel and re-record is the correction
  path; an editor would need a field body for a descriptor the scoring sheet
  deliberately does not produce.
- Negative steppers on the Goods tab. Cancel replaces the need.
- Any change to how tallies are *displayed* on player cards (`GoodsRow`).
