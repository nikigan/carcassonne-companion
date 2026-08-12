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
| 9 | Docs | (this commit) |

## Verified by hand

`npm run dev`, Traders & Builders + Gold Mines on — all six checks in Task 8
Step 5 pass, in both languages.

## Left undone on purpose

`useMessageAlerts`' `grew === prevLen + 1` detector still misses a score
applied in the same commit as another entry. Pre-existing; see the plan's
closing section.
