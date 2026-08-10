# Voice assistant — progress

Speak a scoring event or a token award → confirm on an editable card → apply
through the existing `addScore` / `recordTokens` actions.

- **Spec:** `docs/superpowers/specs/2026-08-10-voice-assistant-design.md`
- **Plan:** `docs/superpowers/plans/2026-08-10-voice-assistant.md` (14 tasks)
- **Branch:** `nikigan/voice-assistant`
- **Execution ledger** (per-task commits, review verdicts, parked findings):
  `.superpowers/sdd/2026-08-10-voice-assistant/progress.md`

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
4. **No live verification has happened.** Nothing has been deployed; `/api/voice`
   has never served a request.

## Status

| # | Task | State |
|---|---|---|
| 1 | Workers AI + rate-limit bindings | done — spike probes deferred |
| 2 | `src/voice/fields.ts` — `VOICE_KINDS` | done |
| 3 | `src/voice/context.ts` | done |
| 4 | `terms.ts` + `vocabulary.ts` | done |
| 5 | `src/voice/schema.ts` | done |
| 6 | `src/voice/normalize.ts` | fix round 2 — see below |
| 7 | `src/voice/prompt.ts` | done |
| 8 | `src/server/voice.ts` + route | done |
| 9 | i18n strings | pending |
| 10 | `src/useVoice.ts` | pending |
| 11 | `VoiceButton` + App wiring | pending |
| 12 | `VoiceConfirmModal` | pending |
| 13 | bench script (code only) | pending |
| 14 | `docs/voice.md` + CLAUDE.md | pending |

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
