# Endgame Phase — progress

**Status:** Implementation complete, all tasks reviewed clean, browser-verified.
**Branch:** `endgame-phase` (base `c0cb076`).

## What shipped

A host-toggled **endgame phase** (`state.endgame`, synced like `started`) that
retunes the score sheet for end-of-game scoring, without changing scoring math:

- Cities & roads default to **incomplete** (`completed` off) in endgame.
- The 📜 **Messages** feature is hidden from the Features grid; The Messengers'
  chime/toast/badge detection is suppressed; pending badges clear on entry.
- The **fairy** sheet drops its +1 "turn" bonus, keeping only +3.
- A host-only menu toggle (**🏁 Endgame phase**, with a ✓ when active) and an
  always-visible header **🏁 Endgame** pill. Host-gating enforced server-side
  via `HOST_ONLY_ACTIONS`.

## Docs

- Spec: `docs/superpowers/specs/2026-07-11-endgame-phase-design.md`
- Plan: `docs/superpowers/plans/2026-07-11-endgame-phase.md`

## Commits (task → commit)

- Task 1 reducer state — `030267b` (also did the build-necessary `storage.ts`
  `loadGame` default, which was the plan's Task 3 Step 1)
- Task 2 host-gating — `50aae42`
- Task 3 `useGame.setEndgame` — `3902c43`
- Task 4 i18n (en + ru) — `567b7b4`
- Task 5 message suppression — `7ce6c1e`
- Task 6 menu toggle + pill — `4f4f6fd`
- Task 7 score-form defaults — `25146a3`

## Verification

- `npm run build` clean; `npm run test:run` 46/46 (5 files) green at HEAD.
- Reducer tests cover: `setEndgame` on clears pending badges, off leaves them,
  `resetScores`/`newGame` reset the flag. Protocol test asserts `setEndgame`
  is host-only.
- Browser-verified end-to-end (light theme, all expansions on):
  - Menu toggle placement + ✓ indicator; header pill appears/disappears.
  - City "Completed" default flips on→off; road symmetric.
  - Message feature hidden in endgame, restored on toggle-off.
  - Fairy shows both bonuses in play, only +3 in endgame.
  - Qualifying score at 15 (endgame on) fired **no** 📜 badge; at 20 (endgame
    off) the badge appeared — confirming suppression is driven by the flag.

## Minor findings deferred to final review

- `types.ts` `endgame` doc comment describes forward-looking effects owned by
  later tasks — harmless, could be trimmed.
- `reducer.test.ts` doesn't cover `setEndgame{on:false}` from an already-false
  state (the 4th cell of the boolean matrix; trivial one-line spread).
