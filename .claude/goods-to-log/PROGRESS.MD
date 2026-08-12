# Tokens in the score log

Spec: `docs/superpowers/specs/2026-08-12-tokens-in-score-log-design.md`
Plan: `docs/superpowers/plans/2026-08-12-tokens-in-score-log.md`

Trade goods and gold ingots are now a ledger over the score log: collecting
writes one `amount: 0` entry per token type, the payouts record what they
consumed, and cancelling any of them reverses exactly what it did.
Invariant: `player.<tally> === Σ(active token rows) − Σ(active cash-in rows)`.

## Status: complete

| # | Task | Commit |
|---|------|--------|
| 1 | Pure token fan-out (`game/tokens.ts`) | `8fe496f` |
| 2 | The `token` descriptor | `8c724cd`, `286901a` |
| 3 | `recordTokens` writes to the log | `27a15bc`, `7dcf942`, `7099e39` |
| 4 | Cancelling reverses the tally | `c065f8b` |
| 5 | The goods payout records what it spent | `6a83d3f` |
| 6 | Distributing a token row | `be3d9da` |
| 7 | Localized labels | `638b8bc` |
| 8 | Log reads well with token traffic | `bccdfcd` |
| 9 | Docs | `cf8e767` |

## Post-review fix wave

A whole-branch review found the ledger was reversible into an inconsistent
state, and one of the two ways was a **regression** against `main`:

- `recordTokens {wine:3}` → score the goods (+10, tally cleared) → cancel that
  payout (−10, 3 wine refunded) → score the goods *again* (+10) → **restore the
  first payout** (+10 again, tally driven to −3). Twenty points for three wine.
  Before the ledger existed, that last step was harmless: there was no refund
  for the second payout to consume.
- Cancelling a token row whose tokens were already spent drove its tally
  negative, and any later payout then broke the invariant outright — the
  payouts skip writing a row when nobody holds the good (`max <= 0`) but still
  clear the tally, so the log lost the record while the state reset.

Both close with one guard in `setEntryCancelled`: **refuse, don't clamp.** If a
cancel or restore would drive a tally below zero, the action returns state
untouched. Those tokens were already consumed by a later payout, so the entry
can no longer be meaningfully reversed. This is the posture `copyEntry` already
takes toward payout rows, and it makes the invariant true by construction
rather than merely asserted by a test.

| Fix | Commit |
|---|---|
| The negative-tally guard, + 5 tests | `b3699cc` |
| `copyEntry` refusal test for `goodsBonus` | `64786d2` |
| `DistributeModal` hides the amount on zero-point rows | `e28025d` |
| Dropped the no-op `\| 'token'` arm from `VoiceKind` | `e3d0fb2` |
| `migratePlayer` backfills a partial `goods` object | `5ff216e` |

## Verified by hand

`npm run dev`, Traders & Builders + Gold Mines on — all six checks in Task 8
Step 5 pass, in both languages and both themes.

The guard was additionally verified by a random-walk probe: 300 trials × 25
random collect/payout/cancel/restore steps over two players, asserting both
`score === Σ active amounts` and `tally === Σ tokens − Σ cash-ins`, with every
tally non-negative. It fails against the pre-guard reducer and passes after.

## Known, left undone on purpose

- **A score batched with a token award skips its 📜 Messenger alert.**
  `useMessageAlerts` only judges a log that grew by exactly one entry. A voice
  proposal carrying both a score and a token row — or a two-type token award —
  grows it by two. This is **new**, not inherited: before this work
  `recordTokens` wrote nothing, so the case could not arise. It costs a missed
  notification, never a wrong score. Widening the detector to judge every
  newly-appeared entry is separate work.
- **A stale room client can mint `undefined-0` entry ids.** `recordTokens` now
  carries `id`/`timestamp`; a PWA client that declined the update prompt sends
  neither. Same exposure the earlier `scoreTradeGoods` id change already
  accepted.
- **The guard also refuses a zero-magnitude reversal on an already-negative
  tally**, blocking the score-only undo of a legacy row. Only reachable from a
  save written by the pre-fix reducer, i.e. a dev device on this branch.
  `if (by < 0 && current + by < 0)` would tighten it.
- **`src/storage.ts` has no test file**, so the `migratePlayer` fix is verified
  by inspection only.
- **The log's 50-row window fills faster** now that token traffic shares it.
