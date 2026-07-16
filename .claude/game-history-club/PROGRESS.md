# Clubs (roster, game history, leaderboard) — Progress

**Spec:** `docs/superpowers/specs/2026-07-11-game-history-club-design.md`
**Plan:** `docs/superpowers/plans/2026-07-11-game-history-club.md`
**Branch:** `game-history`

Executing the plan via subagent-driven development (fresh implementer + task review per task).

## Task status

| # | Task | Status |
|---|------|--------|
| 1 | Domain types | ✅ e38a806 |
| 2 | Pure standings & leaderboard math | ✅ a75916f |
| 3 | Reducer: gameId / finishGame / clubCode / rosterId + storage | ✅ cfdb8be |
| 4 | Server password hashing (PBKDF2) | ✅ ef9b25d |
| 5 | Server roster merge | ✅ 6d9956b |
| 6 | Club Durable Object + routing + wrangler | ✅ c91d75c |
| 7 | i18n strings (en/ru) | ✅ bf930be |
| 8 | useClub hook + client storage | ✅ 5671c34 |
| 9 | Compose useClub into useGame + finish wiring | ✅ bd2d9e5 |
| 10 | PlayerSetup club affordance + roster picker | ✅ 4f046e0 |
| 11 | ClubModal (create/join, leaderboard, history, roster) | ✅ 7b1e429 |
| 12 | ResultsModal + finish menu + read-only board | ✅ 9880865 |
| 13 | docs (multi-device manual check pending) | ✅ 577b88e |

All 13 tasks implemented + task-reviewed clean.

## Final review + fixes
- Whole-branch review (opus): Ready-to-merge WITH FIXES. Minors 1–7 acceptable.
- Fix commit `113565d`: `startGame`/`resetScores` clear `finishedAt` (Important #1);
  📜 message badge gated behind `readOnly` (#8); index-qualified list keys.
  RED→GREEN 2 new reducer tests; 57/57 suite; build clean. Fix re-review: PASS.

## Live smoke test (browser, solo) — PASS
Create club → setup club banner + roster picker → Start (binds club) → Finish
(menu gating + confirm) → results modal "Saved to Smoke Test Club" → read-only
board (action buttons AND 📜 badge gated) → roster auto-created (Alice/Bob) →
leaderboard (Alice 1W/100%/20avg, Bob 0W/8avg) → history (date, winner, colors).

## Final state
- 57/57 Vitest green; `npm run build` clean. 16 commits on `game-history`.
- Still pending (human): two-device ROOM finish over `npm run dev:lan` (solo path
  fully verified; room-host gating verified by tests + review, not yet on 2 devices).
- Note: the local dev browser's `localStorage`/local Club DO now hold the
  "Smoke Test Club" test data (local dev only — no production impact).

## Notes

- Gate per task: `npm run test:run` green **and** `npm run build` clean.
- Visual/interaction verification (bottom sheets, two-device room finish) is
  deferred to a final manual pass — subagents enforce the build + unit-test gate.
