# Voice bench fixtures — placeholders

`expected.json` in this directory is a **template**, not a recorded dataset.

Task 1 deferred recording the actual audio clips, so `fixtures/audio/` does not
exist yet in this checkout. The three entries in `expected.json` are
illustrative only — they show the fixture *shape* `scripts/voice-bench.ts`
expects (a multi-player command, a single-player token command, and an
endgame field command), and their `clip` filenames follow the naming
convention from the Task 1 brief (`<lang>-<NN>.<ext>`, e.g. `ru-01.webm`) so
real recordings can drop in with matching names. None of the referenced clips
have been recorded, so `npm run voice:bench` cannot run against this file as
committed — it will fail trying to read `fixtures/audio/*.webm`.

Once real clips are recorded per the Task 1 brief:

1. Save them to `fixtures/audio/<clip>`. These are recordings of real people's
   voices — do not commit them; add `fixtures/audio/` to `.gitignore` before
   the first clip lands.
2. Replace these placeholder entries with one entry per real clip: the exact
   words spoken (`said`), the game context at the time (`context`), and the
   command(s) a correct transcription should produce (`expect`).
3. Delete any placeholder entries that don't correspond to a real clip.

`expect` mirrors the flat, ungated shape the LLM step actually emits (see
`buildResponseSchema` in `src/voice/schema.ts`) — one object per command with
`players` + `kind` + whichever fields are active for that kind, not the
nested `ScoreDescriptor` union `normalize.ts` narrows to. Fields with a
`default` in `src/voice/fields.ts` may be omitted by the model when unstated;
only include them in `expect` when the fixture's `said` text actually states
them.

**A trap for `completed` specifically:** `voice-bench.ts` compares against
the raw pre-normalize commands coming straight out of the LLM step, not the
output of `normalize.ts`. `completed` has no constant `default` in
`fields.ts` — `normalize.ts` derives its default from the game's `endgame`
flag (defaults to completed when mid-game, NOT completed when at end-game;
see `buildSystemPrompt` in `src/voice/prompt.ts`), and the bench never
applies that derivation. So if a clip's speaker leaves an obviously-finished
feature's completion unstated (relying on the endgame convention rather than
saying "closed"/"completed" out loud), a model that correctly *also* omits
`completed` will score a false MISS against an `expect` entry that states
`"completed": true`. When writing `expect` for a real endgame clip, either
have the speaker state completion explicitly, or expect the field to be
absent (never invent `true`/`false` for it) and accept that the bench cannot
fully verify endgame completion inference until this comparison also runs
raw commands through `normalize.ts`.
