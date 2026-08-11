# Voice assistant — progress

Speak a scoring event or a token award → confirm on an editable card → apply
through the existing `addScore` / `recordTokens` actions.

- **Spec:** `docs/superpowers/specs/2026-08-10-voice-assistant-design.md`
- **Plan:** `docs/superpowers/plans/2026-08-10-voice-assistant.md` (14 tasks)
- **Branch:** `nikigan/voice-assistant`
- **Execution record:** the git history on this branch — 33 commits, each one
  task or one reviewed fix round, with the reasoning in its message.

## Deferred by the human — pick these up later

1. **The three blocking spikes** (plan Task 1, steps 3–8) were skipped. Until they
   run, three values in `src/server/voice.ts` are **assumptions, not measurements**:
   - `KEYTERM_DELIMITER` — the Workers AI binding types `keyterm` as a single
     string, while Deepgram's HTTP API repeats the parameter per term. Which
     delimiter carries a list is unknown. If none does, Nova-3 loses its only
     advantage over Whisper and the provider choice collapses.
   - **iOS `audio/mp4` (AAC)** — Safari's `MediaRecorder` cannot emit Opus.
     Whether the STT models accept the container as-is is unverified. If they
     do not, `useVoice` must transcode to PCM before upload.
   - **Qwen3 `<think>` leakage** — it is a reasoning model; whether
     `response_format` fully suppresses its thinking block is unverified.
     Fallback is `@cf/openai/gpt-oss-20b`.
2. **~20 audio clips** must be recorded on both an iPhone and an Android/Chrome
   device, at a real table with background chatter. Quiet-room clips overstate
   accuracy for every provider.
3. **The provider bench** (plan Task 13) ships as code but cannot run without
   those clips. It runs each clip three ways — nova-3 with vocabulary, nova-3
   without, whisper-turbo — so it answers both "which provider" and "is the
   vocabulary earning its keep". If the two nova-3 arms score the same on
   Russian, `terms.ts` / `vocabulary.ts` are unjustified complexity and should
   be deleted rather than quietly kept.
4. **Live verification is still almost entirely open.** Shipped 2026-08-11 (PR
   #5, `63a285f`) and deployed dark — `VOICE_CLUBS` unset, so `/api/voice`
   refuses everyone. Only the refusal path is production-verified (`401`
   without a credential, `401` on a bogus token, `405` on `GET`). Nothing
   behind the gate has run there, and nothing has been exercised in a browser.
   See `.claude/voice-club-entitlement/PROGRESS.md`.

## Status

| # | Task | State |
|---|---|---|
All 14 tasks are implemented and reviewed. Every task passed `npm run build` and
`npm run test:run` before commit; the suite is 233 tests across 16 files.

| 1 | Workers AI + rate-limit bindings | done — spike probes deferred |
| 2 | `src/voice/fields.ts` — `VOICE_KINDS` | done |
| 3 | `src/voice/context.ts` | done |
| 4 | `terms.ts` + `vocabulary.ts` | done |
| 5 | `src/voice/schema.ts` | done |
| 6 | `src/voice/normalize.ts` | done (2 fix rounds) |
| 7 | `src/voice/prompt.ts` | done |
| 8 | `src/server/voice.ts` + route | done |
| 9 | i18n strings | done |
| 10 | `src/useVoice.ts` | done |
| 11 | `VoiceButton` + App wiring | done (2 fix rounds) |
| 12 | `VoiceConfirmModal` | done |
| 13 | bench script (code only) | done |
| 14 | `docs/voice.md` + CLAUDE.md | done |

Six tasks needed a fix round after review; two needed two. What each round
changed is in the commit messages.

## Bugs the review process caught in the plan itself

The plan was written before any of this ran, and three of its defects only
surfaced under review. Recorded here because they are the kind of thing that
looks like settled design until someone executes it:

1. **`normalize.ts` scored `NaN`.** The generated JSON Schema marks only
   `players` and `kind` as required, so a fully schema-compliant model response
   could omit the field carrying the magnitude. It flowed through as `undefined`
   into `scoreRoad`, produced `NaN`, and sailed past the only guard
   (`amount === 0`, which `NaN` never satisfies) into the score log. The first
   fix — "a field with no default is mandatory" — was right in mechanism but
   missed that four field *names* (`count`, `surrounding`, `meeples`, `bonus`)
   are modifiers in one kind and the whole magnitude in another, so those kept
   inventing plausible scores instead. Optionality is now declared per
   `(kind, field)` on the field spec itself.
2. **A type-only import is not free.** `import type { Lang } from '../i18n'` is
   erased from the bundle, but `tsc` still pulls the whole target file into its
   program and type-checks it — dragging React and DOM globals into the Worker's
   DOM-free build. `Lang` now lives in `src/lang.ts` with zero dependencies.
3. **The request timeout was decorative.** The `AbortSignal` was only used to
   lose a `Promise.race`; it never reached `env.AI.run`, so a timed-out call kept
   running and billing. The LLM leg had no timeout at all.
4. **"Release outside to cancel" submitted on touch.** `pointerdown` implicitly
   captures the pointer, which suppresses `pointerleave` and makes `pointerup`
   target the button wherever the finger actually lifts — so the cancel gesture
   uploaded the clip instead. Mouse pointers get no implicit capture, so a
   desktop check passes cleanly; this is a mobile-first app. The decision is now
   made from pointer geometry, not boundary events.
5. **A cancelled recording could still reach the microphone.** `stop()` during
   the permission prompt was a no-op that set no flag, so the recorder armed
   anyway once permission resolved, ran the full 15s, and uploaded.
6. **The provider bench was rigged.** Its word-error-rate ignored punctuation
   differences while Nova-3's `smart_format` punctuates and Whisper's path does
   not — systematically inflating Nova-3's error rate in the very measurement
   meant to choose between them. Its per-arm averages also silently dropped
   failed calls, so an arm that failed outright could outscore one that answered
   badly.

## Final fix wave (whole-branch review, before offering for merge)

A last review of the whole branch (not a single task) found nine issues, all
fixed in this pass:

1. The mic FAB's fixed-position wrapper spanned the full viewport width with
   no `pointer-events-none`, silently swallowing taps across the bottom of
   the screen for the entire game. Fixed with the same
   `pointer-events-none`/`pointer-events-auto` idiom `MessageToast` and
   `UpdatePrompt` already use.
2. The confirmation card showed raw internal identifiers untranslated
   (`completed`, `barnCut`, bare enum values, a bare good key in the token
   row) and gave int steppers no visible label at all. Rebuilt on the same
   i18n keys `ScoreModal.tsx` already uses, plus unique per-row aria-labels.
3. A completed monastery/abbey had no way to be scored by voice — `surrounding`
   had no default and was mandatory even though `scoreCloister` ignores it
   once `completed` is true. `normalize.ts` now resolves `completed` in a
   pre-pass (it's listed after `surrounding` in fields.ts) and exempts
   `surrounding` only when that resolves true. `garden` has no `completed`
   field and is deliberately left alone.
4. The design spec promised a player-swatch editor for a mis-heard name; it
   didn't exist. Added: every player as a color swatch per row, tapping one
   toggles that player's membership (a row can name several jointly), never
   allowing a row to empty. Token rows get the picker too; their amount/good
   fields still have no editor — documented as a known limitation in
   `docs/voice.md` rather than left as a silent divergence.
5. `fixtures/audio/` was about to receive real voice recordings with nothing
   in `.gitignore` stopping them from being committed. Added.
6. Three comments were actively wrong (a stale-rect tradeoff description, a
   `RejectReason` doc that didn't match its code, and a `satisfies` comment
   claiming build-level enforcement it doesn't have — verified by
   deliberately introducing a typo: `npm run build` still exited 0, the
   runtime assertion in `fields.test.ts` is what failed). All three corrected.
7. A row edited to a zero score amount applied silently (the reducer no-ops
   on `amount === 0`). The card now flags a zero-amount row (amber ring +
   caption) and disables Apply while one is present.
8. `CLAUDE.md`'s expansion-scoring checklist didn't mention `src/voice/`.
   Added as step 6.
9. Aligned `emerald-600` → `emerald-500` (the rest of the app's convention)
   and removed an inert `contrastText` call on a color dot with no text
   child — moot anyway once the dot became an interactive swatch for fix 4.
