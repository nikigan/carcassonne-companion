# Voice bench fixtures

`expected.json` is the answer key for `npm run voice:bench`. Thirteen Russian
utterances, each one a **regression we actually hit** — the failures are named
in each fixture's `guards` field, and printed beside a MISS so a red line says
what broke rather than which clip number it was.

`fixtures/audio/` holds the recordings and is **gitignored**: these are real
people's voices and never get committed. The arms can be compared *before* any
of them exist — see **Input mode** below — but that comparison is only half the
problem until they do.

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

```bash
npm run dev                                                # terminal 1
VOICE_BENCH_URL=http://localhost:5173 npm run voice:bench  # terminal 2
```

**Use the local dev server while voice lives on a branch.** The default base is
the deployed production Worker, where `/api/voice` does not exist yet — every
clip would fail identically. `env.AI.run` has no local emulation either way: it
reaches the real account from `wrangler dev` exactly as it does in production,
so a local run still costs real neurons. What it saves is the deploy.

### What it compares

**The extraction step** — the model that turns a transcript into commands. STT
is held fixed at Whisper and is no longer an arm: Deepgram refuses `keyterm` for
`language=ru`, which leaves nova-3 running this app's second language with no
vocabulary biasing at all, so that comparison was settled by a refusal.

Two phases, because mixing STT and parsing makes both answers worse:

1. **Transcribe once.** Each clip goes through `?stt=whisper&llm=off` — which
   returns the transcript and skips the parsing leg — and the result is cached
   in `fixtures/audio/.transcripts.json`. Re-runs cost nothing here unless a
   recording changes (the cache is keyed on filename and byte length;
   `VOICE_BENCH_RETRANSCRIBE=1` forces it).
2. **Every arm parses that same text**, posted as `text=` instead of audio. So a
   difference between arms is the model, not a coin flip in STT — and a prompt
   change costs only the parsing leg to re-measure.

### Input mode

`VOICE_BENCH_INPUT` decides where the text the arms parse comes from:

| | |
| --- | --- |
| `said` | each fixture's written line. Phase 1 is skipped entirely — no STT calls, no cache, no WER. |
| `audio` | whisper transcripts of the recordings. |
| *(unset)* | `audio` once every fixture has a clip, `said` otherwise. |

**A `said` result is not a finished comparison.** That line is the sentence as
intended — punctuated, correctly spelled, every word present — where a real
transcript brings mishearings, dropped endings and its own number forms. An arm
that reads `said` perfectly has been shown to handle the easy half. The mode is
printed on the banner and on every totals line (`input=said`) so a number
quoted later carries its own caveat.

What `said` *does* settle, and settles cheaply: whether an arm can follow the
schema at all, whether it fences or leaks a think block, and how the three
compare on latency — none of which needs a microphone.

Default arms, overridable with `VOICE_BENCH_ARMS=a,b,c`:

| arm | model | |
| --- | --- | --- |
| `20b-low` | `@cf/openai/gpt-oss-20b` | **production** — `reasoning_effort: low` |
| `glm-flash` | `@cf/zai-org/glm-4.7-flash` | thinking **off** (`chat_template_kwargs.enable_thinking: false`) |
| `gemma-26b` | `@cf/google/gemma-4-26b-a4b-it` | thinking **off** |

Two of the three are one bet, not two: **that this task no longer needs
reasoning.** The prompt now carries every kind's definition, every field's
meaning and the spoken vocabulary, so extraction may be lookup rather than
deduction. If a non-reasoning pass matches the baseline, the reasoning budget
gpt-oss spends is buying latency and nothing else.

Also allow-listed: `20b-low-t0` (`temperature: 0`), `20b-medium`, `20b-high`,
`120b-low`, `120b-medium`, and `glm-flash-think` / `gemma-26b-think` — the same
two with thinking left on, so "off" is measured against something.

The list lives in `LLM_ARMS` in `src/server/voice.ts`, and an unknown key comes
back as a 400 naming the real ones — a typo must never silently run production
settings and report a tie. Every model there takes the *same* request shape:
the generated `worker-configuration.d.ts` defines GLM's and Gemma's
`ChatCompletionsInput` as exactly gpt-oss's `ChatCompletionsMessagesInput`, so
an arm stays a parameter set rather than a second code path. Qwen3 has its own
legacy input type — and was already rejected at 9701ms live.

Each family's reasoning switch is sent only by the arms that set it:
`reasoning_effort` is gpt-oss's, `chat_template_kwargs.enable_thinking` covers
GLM and Gemma. It defaults to **true**, so an arm that means "no thinking" has
to say so. Sending the wrong family's switch risks a rejected parameter that
would read as the model failing the task.

### Cost and pacing

In `said` mode: 13 × 3 = **39 calls**, every run. In `audio` mode: 13 STT + 39
on the first run, 39 after, since the transcripts are cached. Missing or
unrecognised clips are reported *before* the first call — and only in `audio`
mode, so `said` needs no recordings at all.

`VOICE_LIMITER` allows 30 requests per 60s per IP, so a run trips its own
guardrail around call 31. The bench backs off and retries on a 429 rather than
counting it as a failure — expect a run to pause a few times.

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
