# Voice bench fixtures

`expected.json` is the answer key for `npm run voice:bench`. Thirteen Russian
utterances, each one a **regression we actually hit** — the failures are named
in each fixture's `guards` field, and printed beside a MISS so a red line says
what broke rather than which clip number it was.

`fixtures/audio/` holds the recordings and is **gitignored**: these are real
people's voices and never get committed. Nothing here can run until they exist.

## Recording

One clip per fixture, saved as `fixtures/audio/<clip>.<ext>` — the answer key
names clips by **basename only** (`ru-01`), so whatever container the recording
device produced drops in unedited. `.webm .m4a .mp4 .ogg .oga .wav .mp3 .flac`
are all recognised.

Say the `said` text. It does not have to be word-perfect — WER is measured
against `said`, so if the sentence comes out differently, **edit `said` to match
what was actually spoken** rather than re-recording. What must not drift is the
meaning: `expect` has to stay a correct reading of the words on the tape.

Two things worth doing deliberately:

- **Record on the phone the app is used on.** iOS Safari cannot emit Opus, so
  it produces `audio/mp4` — a path `docs/voice.md` still lists as unverified.
  Recording there tests it for free.
- **Speak at table volume, with table noise.** A clean desk recording measures
  the wrong thing.

## Running

The bench posts to `/api/voice` on whatever host `VOICE_BENCH_URL` names, three
ways per clip (nova-3 with and without vocabulary, whisper with). It prints the
base and the call count before the first request.

```bash
npm run dev                                                # terminal 1
VOICE_BENCH_URL=http://localhost:5173 npm run voice:bench  # terminal 2
```

**Use the local dev server while voice lives on a branch.** The default base is
the deployed production Worker, where `/api/voice` does not exist yet — every
clip would fail identically. `env.AI.run` has no local emulation either way: it
reaches the real account from `wrangler dev` exactly as it does in production,
so a local run still costs real neurons. What it saves is the deploy.

A run is 13 clips × 3 arms = **39 live calls**, each one an STT model plus an
LLM. Missing or unrecognised clips are reported *before* the first call.

## Writing a fixture

`expect` mirrors the flat, ungated shape the LLM step emits (see
`buildResponseSchema` in `src/voice/schema.ts`) — one object per command with
`players` + `kind` + whichever fields are active for that kind — not the nested
`ScoreDescriptor` union `normalize.ts` narrows to.

`src/voice/fixtures.test.ts` runs on every `npm run test:run` and pushes every
`expect` row through the real `normalizeCommands` under its own fixture's
context. An unknown kind, a magnitude outside its declared bounds, an enum value
that is not an option, or a field belonging to another kind fails there — not
three arms deep into a paid run. It also rejects a field the schema never
offered for that context, which the model could not have emitted and which
would therefore MISS forever.

What it cannot check is whether `said` actually *means* what `expect` claims.
That is a human's job, once.

### Omit a field the speaker did not mention

Fields with a `default` in `src/voice/fields.ts` are omitted by the model when
unstated, so stating one in `expect` turns a correct reply into a MISS. The test
pins the exceptions — `ru-06`'s inn, `ru-09`'s barn, `ru-10`'s witch — each
audible in its `said` text. Adding a fourth means updating that list, which is
the point: it should take a deliberate edit.

### `completed` and `null` are handled for you

Two absences that used to be scored as wrong answers, now resolved on **both**
sides before comparison:

- **`null` means "not given".** Strict-mode Structured Outputs express
  optionality as a nullable type, so the model says "no value" with `null`;
  `normalize.ts` reads `null` and `undefined` identically and the bench now
  drops nulls before matching.
- **`completed` has no constant default.** `normalize.ts` derives it from the
  endgame flag and the prompt states the same convention, so "closed" mid-game
  is equally correctly expressed as `true` or as silence. The bench fills an
  absent `completed` from the fixture's own `endgame` on both sides. This is the
  only rule duplicated out of `normalize.ts` — the bench cannot import it,
  because `node --experimental-strip-types` will not resolve the app's
  extensionless specifiers.

### Numbers spoken as words

`wer()` folds spelled-out numerals to digits before comparing. The arms disagree
about this by design: nova-3 runs with `numerals: true` and returns «4», Whisper
has no equivalent and returns «четыре». Without the fold, one arm eats a
substitution on nearly every fixture for a transcription that was correct — and
WER is half of what the bench exists to compare.

The table in `scripts/voice-bench.ts` covers only the forms these fixtures use,
oblique cases included. A missing word compares as itself, so an incomplete
table degrades to the old behaviour rather than a wrong one.

## What the thirteen cover

| clip | guards |
| --- | --- |
| ru-01 | a per-player count splits into one command per player (live: summed to 5, paid 15 each) |
| ru-02 | the ringmaster reaches the extraction model at all (live: perfect transcript, empty commands) |
| ru-03 | «циркач» — a synonym in no table — recognised by meaning, the tie broken by the rest of the sentence |
| ru-04 | a number spoken as a word, and the field-to-kind mapping (live: `count: 4` on a city) |
| ru-05 | "closed" with no number → `surrounding: 8` |
| ru-06 | the contrast to ru-01: one shared feature, two players, one command |
| ru-07 | two unrelated commands in one utterance |
| ru-08 | one token type per command, and «бочка» ≠ `"wine"` |
| ru-09 | the barn at endgame — the pig must not come along |
| ru-10 | an enum among booleans (live: `magic: false`) |
| ru-11 | table chatter stays empty — the counterweight to "prefer a best fit over nothing" |
| ru-12 | a gated-off expansion's field is dropped, not smuggled elsewhere |
| ru-13 | circus words do not all collapse onto the ringmaster |

ru-01 and ru-06 are a pair, as are ru-03 and ru-13: each guards the *opposite*
failure of its partner, and only both being green means anything.

There are no English fixtures yet. Russian is where the provider choice actually
bites — Deepgram refuses `keyterm` for `language=ru`, so nova-3 runs the second
language with no vocabulary biasing at all, which is why Whisper is the default.
