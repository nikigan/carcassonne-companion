# Voice bench fixtures

`expected.json` is the answer key for `npm run voice:bench`. Fifteen Russian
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

`glm-flash` is the bet that **this task no longer needs reasoning.** The prompt
now carries every kind's definition, every field's meaning and the spoken
vocabulary, so extraction may be lookup rather than deduction. If a
non-reasoning pass matches the baseline, the reasoning budget gpt-oss spends is
buying latency and nothing else.

Also allow-listed: `20b-low-t0` (`temperature: 0`), `20b-medium`, `20b-high`,
`120b-low`, `120b-medium`, and `glm-flash-think` — the same GLM with thinking
left on, so "off" is measured against something.

**Benched and dropped, both with numbers — don't re-add either without new ones:**

- `@cf/google/gemma-4-26b-a4b-it` — 4/14 with two 504s, and its failures were
  *degenerate* rather than wrong: eight identical `cloister` rows for a road
  utterance, `message points: 100` for a circus one.
- `@cf/qwen/qwen3-30b-a3b-fp8` — 4/14, then 0/3 on a re-run. Cheapest model on
  the account by input price ($0.051/M against production's $0.200), and that
  was the illusion: with no way to bound its reasoning it spent 524 output
  tokens in one run and 965 in the next, against GLM's 63–95, putting it at
  $0.27–$0.42 per thousand calls — dearer than GLM throughout and dearer than
  production on the second run. Slow too (9701ms originally, 21808ms at worst),
  and it needed a second request shape: Workers AI's legacy JSON mode takes the
  **bare** schema rather than the `{name, strict, schema}` envelope.

The list lives in `LLM_ARMS` in `src/server/voice.ts`, and an unknown key comes
back as a 400 naming the real ones — a typo must never silently run production
settings and report a tie. Every model there takes the *same* request shape:
the generated `worker-configuration.d.ts` defines GLM's and Gemma's
`ChatCompletionsInput` as exactly gpt-oss's `ChatCompletionsMessagesInput`, so
an arm stays a parameter set rather than a second code path. Qwen3 has its own
legacy input type — and was already rejected at 9701ms live.

Each family's reasoning switch is sent only by the arms that set it:
`reasoning_effort` is gpt-oss's, `chat_template_kwargs.enable_thinking` is
GLM's. The latter defaults to **true**, so an arm that means "no thinking" has
to say so. Sending the wrong family's switch risks a rejected parameter that
would read as the model failing the task.

### Cost and pacing

`VOICE_BENCH_ONLY=ru-14,ru-03` narrows a run to those fixtures — adding one case
and wanting to know whether it passes should cost two calls, not thirty.

In `said` mode: 15 × 2 = **30 calls**, every run. In `audio` mode: 15 STT + 30
on the first run, 30 after, since the transcripts are cached. Missing or
unrecognised clips are reported *before* the first call — and only in `audio`
mode, so `said` needs no recordings at all.

`VOICE_LIMITER` allows 30 requests per 60s per IP, so a large run trips its own
guardrail around call 31. The bench backs off and retries on a 429 rather than
counting it as a failure — expect a run to pause a few times.

### Is the server running the prompt you just edited?

Nearly every fix in this feature is a prompt edit measured by re-running the
bench, and **a long-running `npm run dev` serving a prompt from before the edit
is indistinguishable from a model ignoring it** — the arm simply answers exactly
as it did last time. That has already burned calls here.

The bench prints `(system prompt: N chars)` from the first reply. Check it
against a fresh number for free, with no AI call at all:

```bash
curl -s -X POST 'http://localhost:5173/api/voice?llm=off' \
  -F 'text=x' -F 'context={"lang":"ru","endgame":false,"players":[{"ref":"p1","name":"A","color":"red"}],"expansions":[]}'
```

If it disagrees with what the bench printed, restart the dev server before
drawing any conclusion from a run.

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

### Both sides are normalized, so spelling does not count

The bench runs your `expect` rows and the model's reply through the app's own
`normalizeCommands` and compares the result — who gets scored what. So none of
this is a MISS any more: a defaulted field written out (`magic: "none"`), a
`null` where the field was simply not given, `completed` stated or left to the
endgame flag, a monastery's derived completion, a pig on a barn, a repeated
player ref. Every equivalence the app already treats as identical.

This is why `voice:bench` bundles through esbuild instead of running the script
directly: it is what lets the bench import `normalize.ts` rather than
re-implement a defaults table by hand.

The flip side: a row the app would **reject** counts as a row the model did not
produce, and the reject reason is printed. An unscoreable command is not a
partial answer.

### Numbers spoken as words

`wer()` folds spelled-out numerals to digits before comparing. The arms disagree
about this by design: nova-3 runs with `numerals: true` and returns «4», Whisper
has no equivalent and returns «четыре». Without the fold, one arm eats a
substitution on nearly every fixture for a transcription that was correct — and
WER is half of what the bench exists to compare.

The table in `scripts/voice-bench.ts` covers only the forms these fixtures use,
oblique cases included. A missing word compares as itself, so an incomplete
table degrades to the old behaviour rather than a wrong one.

## What the fifteen cover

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
| ru-14 | a shared feature with *different* values per player — one field, one pig |
| ru-15 | two players in *opposite* roles — the ransom's payer and captor, not two scorers |

ru-01, ru-06 and ru-14 are the three shapes a multi-player utterance can take,
and the prompt has to tell them apart: a count each (two commands), one shared
feature with identical values (one command, two refs), and one shared feature
whose values differ per player (two commands again — the tied field pays both
farmers, but only Nikita's pig turns 3/city into 4). ru-15 is the fourth and
the odd one out: its two players are not both scoring at all, they are the two
ends of a transfer, and the only thing marking which is which is the preposition
in «выкупил мипла **у** Кристины». ru-03 and ru-13 are a pair the same way: each
guards the *opposite* failure of its partner, and only both being green means
anything.

There are no English fixtures yet. Russian is where the provider choice actually
bites — Deepgram refuses `keyterm` for `language=ru`, so nova-3 runs the second
language with no vocabulary biasing at all, which is why Whisper is the default.
