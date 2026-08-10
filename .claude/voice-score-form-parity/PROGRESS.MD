# Voice confirmation card ↔ scoring sheet: field parity

**Status: done.** `npm run build` clean, 273 tests green, verified in a browser
with a stubbed mic and a stubbed `/api/voice` (no Workers AI spend).

## The ask

1. Audit every voice field for consistency with the original scoring form.
2. Make the two visually identical (hints excepted). Circus and goods called out.

## Audit result

Per kind, `VOICE_KINDS` + the card's editors vs. `ScoreModal`'s form:

| kind | verdict |
| --- | --- |
| road | ✗ card showed `completed` with no inn; the sheet hides it (a plain road scores its length either way) |
| city | ✗ card split tiles/coats of arms with Mage & Witch off; the sheet collapses them |
| cloister / garden / abbey | ✓ (fixed in the previous round — `completed` derived) |
| field | ✗ pig offered on a barn; ✗ field order (pig before castles/mode) |
| castle | ✓ (min differs: schema 1, form 0 — deliberate, see below) |
| message | ✓ (same min difference) |
| circus | ✗ six animals in a text `SegmentedField`; the sheet has a 3-col emoji grid with each animal's payout |
| acrobats | ✓ |
| ringmaster | ✓ (same min difference) |
| fairy | ✗ text strip vs. the sheet's two big +N buttons; ✗ the +1 turn bonus not gated out at endgame |
| manual | ✗ bare stepper; the sheet has quick chips above it |
| token / goods | ✗ radio + count; the sheet has one stepper per good with a divider before gold |

Four of those were not cosmetic. A control the sheet hides is a value the sheet
cannot produce, so voice could mint descriptors outside the reachable set:

- `{ mode: 'barn', pig: true }` — `scoreField` ignores the pig on a barn, so the
  total is right and the **log** is wrong (a 🐷 on an entry that never counted
  one). Invisible to any score-based check.
- a road's `completed` and a city's split pennants are score-neutral but let the
  card offer edits the sheet never would.

## What changed

- **`src/components/ScoreForms.tsx` (new)** — one controlled field body per
  scoring kind, over the `ScoreDescriptor` it edits, plus `GoodsFields` and an
  exhaustive `DescriptorFields` dispatcher (a new kind without an editor fails
  `tsc -b`).
- **`ScoreModal.tsx`** 891 → 505 lines. Eleven per-feature forms collapsed into
  one `FeatureForm` wrapper + `initialDesc`/`hintFor`. The fairy keeps its own
  wrapper (one-tap actions, no Apply bar).
- **`VoiceConfirmModal.tsx`** — dropped the `VOICE_KINDS`-driven field loop and
  its label/enum-label tables; renders `DescriptorFields` / `GoodsFields`.
  `tokenEntry`/`tokenDelta` → `tokenEntries`/`tokenSummary` (a goods row can now
  carry several goods). `hasZeroRow` extended to an emptied goods row.
- **`ScoreFields.tsx`** — added `EmojiGridField` (circus animals) and
  `BigChoiceField` (fairy; `value` omitted ⇒ every option drawn as chosen, which
  is how the sheet uses it as an action pair).
- **`src/game/amount.ts` (new)** — `amountOf` moved out of `voice/normalize.ts`;
  both scoring UIs need it and a component reaching into `voice/` was backwards.
  `gold`/`goodsBonus` now price properly instead of falling to a `default: 0`.
- **`scoring.ts`** — `SURROUNDING_FULL` moved here from `voice/fields.ts` (it is
  a rule of the game, and the sheet's steppers need it).
- **`normalize.ts`** — clears `pig` on barn mode, beside the monastery
  `completed` derivation.
- **`i18n.ts`** — dropped `circusAnimal`, `voiceTokenGood`, `voiceTokenCount`
  (existed only for the card's old bespoke editors).
- **`App.tsx`** — passes `state.expansions` (config) + `state.endgame` to the
  card instead of `activeExpansions(state)`.

## Deliberate divergences (documented in docs/voice.md)

- **City pennants.** The schema always offers `pennants` — "on four tiles with
  two shields" is one utterance and dropping it would cost points — but with
  Mage & Witch off the card shows the sheet's single combined stepper, folding
  the sum into `tiles` if touched. Score identical either way.
- **Field bounds.** `VOICE_KINDS` mins constrain the model (`normalize.ts`
  enforces them); the forms use the sheet's looser mins. An edited row is never
  re-validated, so the card enforces the invariant that matters there: a row
  worth nothing blocks Apply.

## Tests

273 passing (was 262). New: `src/game/amount.test.ts` (7), rewritten
`VoiceConfirmModal.test.ts` for `tokenEntries`/`tokenSummary` (8), and a
`normalize.test.ts` block for the barn/pig rule (2).

## Verified in-browser (stubbed mic + stubbed /api/voice, no AI spend)

- circus row → emoji grid, 🐻 selected, matches the sheet
- goods row → four steppers + divider; two goods summarize as
  «🛢️ Вино ×1, 🌾 Зерно ×1» with a ×2 badge
- barn row → no pig control, log line carries no 🐷; farmer → pig → barn clears it
- city with Mage & Witch off → «Тайлы + щиты», descriptor still 4 tiles + 2 shields, +12
- road → «Завершён» appears only once the inn is switched on
- fairy → two big buttons, chosen one emerald

## Follow-up: per-player magnitudes were being summed (same session)

Live: «Мы закрыли цирк, там выпала обезьяна, у розового три человека рядом, у
зелёного два» → ONE circus command, `meeples: 5`, both players → +15 each
instead of +9 / +6.

Root cause was the prompt rule "a feature scored by several players at once is
ONE command listing all of them" — true for a shared road, false for a count of
a player's own figures. The model resolved the conflict by adding the numbers.

- `fields.ts`: `VoiceKindSpec.singlePlayer`, set on `circus`, `acrobats`,
  `ringmaster`, `fairy`.
- `schema.ts`: `maxItems: 1` on `players` for those kinds (verified supported
  under strict-mode Structured Outputs).
- `prompt.ts`: the multi-player rule now says *why* it applies (one shared
  feature, same values), plus a generated per-kind line naming the split as the
  intended answer. `one or more of the refs` → `at least one of the refs`.
- `normalize.ts`: new `too-many-players` reject reason; rejects rather than
  splitting, since the single number it holds is already wrong for both.

285 tests (was 273): 4 schema, 3 prompt, 5 normalize.

## Follow-up 2: ringmaster never extracted (same session)

Live: «Зелёный директор цирка стоял рядом с тремя объектами из циркового
набора» → transcript perfect, `commands: []`, card showed "Не расслышал, что
начислить" with no ⚠️ (so nothing was rejected — the model returned nothing).

Root cause: `terms.ts` fed only `vocabulary.ts` → STT. The extraction model saw
`- ringmaster: tiles (integer 1 to 20, required)` and had to guess both that
«директор» means ringmaster and that `tiles` here counts circus tiles beside a
figure rather than a feature's length.

- `prompt.ts`: per-kind spoken terms from `KIND_TERMS` in the utterance's
  language; `FIELD_HINTS` glossing what every field counts; token goods mapped
  to their spoken words (`"вино"/"бочка" = "wine"`); `FIELD_TERMS` appended to
  each field line. Rewrote the stale `fieldsByKind` comment (it still described
  the flat schema, replaced two rounds ago).
- `prompt.test.ts`: `FIELD_HINTS` must match `VOICE_KINDS` key for key in both
  directions — mutation-checked by removing one hint (fails as expected).

291 tests (was 285). Prompt grew ~450 → ~950 tokens; stable per context, so
still cacheable.

**Not verified live** — no `/api/voice` call was made (billing). The next real
utterance is the test.

## Follow-up 3: an unlisted synonym still extracted nothing (same session)

Live: «циркач» not recognised as the ringmaster. Same symptom as follow-up 2 —
empty `commands`, "Не расслышал", no ⚠️ — one layer further in. Follow-up 2 gave
the extraction model the term list; this is the term list *missing a word*.

The ask was explicitly to fix it **without** enumerating synonyms, which is the
right instinct: a word list is never finished, and every miss looks exactly like
a failed recording.

- `prompt.ts`: **`KIND_HINTS`** — one English sentence per kind saying what the
  piece IS. Keyed by `VoiceKind`, so a missing entry is a `tsc -b` failure, not
  a test (unlike `FIELD_HINTS`, which is keyed by template string).
- Every line reformatted to `what it IS; e.g. "…", "…"` — `spoken as` → `e.g.`
  at both levels, because the old wording read as the set of accepted inputs.
- The intro now says it outright: EXAMPLES not a closed list, DECIDE BY MEANING,
  and *where two kinds are close the rest of the sentence decides* — «циркач» is
  genuinely ambiguous across circus/acrobats/ringmaster, so the noun can't settle
  it and the definitions are what make the rest of the sentence usable.
- The empty-array rule was the other exit: "names nothing scoreable" was being
  read as "nothing I can name". Now it is ONLY for no-scoring utterances, and an
  unfamiliar word means best-fit — justified in the prompt by the fact that every
  command is confirmed on screen. `normalize.ts` is unchanged: inventing a
  *magnitude* is still rejected, since a fabricated number looks right and a
  guessed kind does not.

296 tests (was 291). Prompt 4582 chars for a 3-expansion Russian context.
Mutation-checked the `KIND_HINTS` guard by blanking `fairy` (fails as expected).

**Not verified live** — no `/api/voice` call was made (billing).

## Bench answer key: 13 Russian fixtures (same session)

`fixtures/voice/expected.json` replaced — was three illustrative placeholders,
now thirteen real fixtures, **one per regression this feature has hit**. Each
carries a `guards` line naming the live failure, printed beside a MISS.

ru-01 per-player split · ru-02 ringmaster reaches the LLM · ru-03 «циркач»
(unlisted synonym) · ru-04 number-as-word + field↔kind · ru-05 closed monastery
→ surrounding 8 · ru-06 shared feature = one command (ru-01's contrast) ·
ru-07 two commands in one utterance · ru-08 two goods = two commands ·
ru-09 barn without the pig · ru-10 enum among booleans · ru-11 chatter stays
empty (guards the new best-fit rule) · ru-12 gated-off cathedral dropped ·
ru-13 acrobats ≠ ringmaster (ru-03's contrast).

Audio still unrecorded — `fixtures/audio/` is gitignored and empty, so
`voice:bench` exits at its preflight. Recording is one pass down the `said`
column; ideally on the iPhone, which also exercises the unverified `audio/mp4`
path.

**`src/voice/fixtures.test.ts` (new, 7 tests)** — pushes every `expect` row
through the real `normalizeCommands` under its own fixture's context, and
rejects a field the schema would not have offered there. A typo in the answer
key otherwise survives a recording session and a paid run and then presents as
a model failure.

**Three bench bugs fixed while writing it**, all of the same class as the two
found in review earlier — ways for the instrument to lie:

- `new Blob([bytes])` has an EMPTY type, and the Worker forwards `audio.type`
  as `contentType` unchecked: every clip was declaring no format at all. Now
  derived from the extension, and clips resolve by **basename** so any
  container drops in.
- `wer()` charged one arm a substitution per number: nova-3 has
  `numerals: true` and returns «4», Whisper returns «четыре». Spelled-out
  numerals now fold to digits.
- `null` and an omitted `completed` counted as wrong answers. Strict-mode
  optionality IS nullable, and `completed` mid-game is equally correctly `true`
  or silent. Both resolved on both sides.

Plus a preflight that lists every missing clip and exits **before** the first
paid call.

**Correction on record:** the bench header claimed it needed a deployed Worker
"because Workers AI has no local emulation". The second half is true, the
inference is not — `VOICE_BENCH_URL=http://localhost:5173` runs it against
`npm run dev`, which bills the same but needs no deploy. That is currently the
only way to run it at all: `/api/voice` is on a branch, and the default base is
production.

303 tests (was 296).

## Bench re-aimed at the extraction step (same session)

"vocab is not working for nova-3, we already faced that / I want to compare llm
parsing step, I'm okay with whisper stt for now." The three STT arms were
measuring a decision already settled by Deepgram's `keyterm` refusal for
`language=ru`.

**`src/server/voice.ts`:**
- `LLM_ARMS` allow-list + `?llm=<arm>`. `20b-low` is production; also
  `20b-low-t0`, `20b-medium`, `20b-high`, `120b-low`, `120b-medium`. An
  allow-list, not a pass-through model name — the endpoint is open. Unknown key
  → 400 listing the real ones, so a typo can't silently run production and
  report a tie. Only `@cf/openai/gpt-oss-*`: confirmed against the generated
  `worker-configuration.d.ts` that they share `ChatCompletionsMessagesInput`
  (`reasoning_effort: "low"|"medium"|"high"|null`, `temperature`, `seed`), while
  Qwen3 has its own legacy input type.
- `?llm=off` — transcribe and stop.
- `text=` form field replaces `audio` (capped 1000 chars) — skips STT. `meta`
  reports `stt: 'given'` and `llm: <arm>`.
- `temperature` is an ARM, not a decision. Pinning it to 0 for extraction is the
  obvious guess, and the obvious guess is what a bench is for.

**`scripts/voice-bench.ts`:** two phases — transcribe once with
`?stt=whisper&llm=off`, cache to `fixtures/audio/.transcripts.json` (keyed on
filename + byte length, `VOICE_BENCH_RETRANSCRIBE=1` forces), then every arm
parses that identical text. A prompt change now costs only the parsing leg.
An empty transcript excludes the clip rather than being handed to the arms —
every arm would return `[]`, a **false OK for ru-11**. Totals are stated over
the clips that actually transcribed.

**Rate limiter would have broken the first run.** 65 calls from one IP vs.
`VOICE_LIMITER`'s 30/60s. Verified locally: 30× 200 then 429. Added escalating
backoff (2/5/10/20/40s) — a 429 is our own guardrail, not a model failure —
and verified it recovers (429 → 2s → 5s → 10s → 200).

**Verified end-to-end for free** (no `env.AI.run` at all): `?llm=off` + `text=`
returns `{"stt":"given","llmMs":0,"llm":"off"}`; `?llm=bogus` → 400 with the arm
list; neither audio nor text → 400; 1100-char text → 413.

Still unverified: the `text=` → LLM path itself (one billed call would settle
it), and everything the bench measures, since no clips are recorded.

## Arms: GLM-4.7-Flash, gpt-oss-20b, Gemma-4-26b (same session)

Asked for: GLM-4.7-Flash thinking off, gpt-oss-20b reasoning low, and
`@cf/google/gemma-4-26b-a4b-it` — then, follow-up, thinking off for Gemma too.

Both new models turned out to be a pure table edit. `worker-configuration.d.ts`
defines their `ChatCompletionsInput` as **exactly** gpt-oss's
`ChatCompletionsMessagesInput`, so `response_format`, `temperature` and
`chat_template_kwargs` all come from the one common options type and
`env.AI.run(arm.model, …)` type-checks against the 4-model union unchanged.

- `LLM_ARMS` += `glm-flash`, `glm-flash-think`, `gemma-26b`,
  `gemma-26b-think`. Defaults are now `20b-low,glm-flash,gemma-26b`.
- `enable_thinking` defaults to **true** (per the generated type's own doc
  comment), so "thinking off" is an explicit `false`. Both `-think` twins exist
  so that "off" is measured rather than asserted.
- Each family's switch is sent only by the arms that set it — a
  `reasoning_effort` on Gemma could be a rejected parameter, and a rejection
  would read as the model failing the task.

**`commandsFrom` now strips a leading `<think>` block and an outer ```json
fence.** Adding two non-gpt-oss arms made this necessary: a fenced but perfectly
correct command list would have been recorded as `parse failed` and read as
"this model cannot do the task". Deliberately narrow — no hunting for JSON
inside prose, since a reply that needs that ignored the schema, and that is a
real result. 4 new tests.

Correction on record: I first wrote that Gemma "does not reason at all" and
built the arm on it. Gemma 4 does have a thinking mode; the arm now disables it
like GLM's, and the claim is gone from voice.ts, the bench, both READMEs and
CLAUDE.md.

307 tests (was 303). Arm allow-list verified live for free via `?llm=bogus`
→ 400 listing all nine.

## Input mode: run the arms before any audio exists (same session)

"We already have text in expected.json, skip stt bench phase for now."

`VOICE_BENCH_INPUT` = `said` | `audio` | *(unset → auto)*. `said` feeds each
fixture's written line straight to the arms: phase 1, the audio preflight and
the cache are all skipped, so the bench needs no recordings and makes no STT
calls. Auto picks `audio` only once every fixture has a clip, so this flips by
itself the day they are recorded.

The one thing that had to be got right: **`said` is the sentence as intended** —
punctuated, correctly spelled, every word present — and a real transcript is
not. So the mode is printed on the banner *and* appended to every totals line
(`input=said`), and no WER is reported in that mode at all: `said` compared
against `said` is zero by construction, and printing a perfect score for a step
that did not run is exactly the number that gets quoted later.

What a `said` run does settle, cheaply: whether an arm follows the schema at
all, whether it fences its JSON or leaks a think block, and how the three
compare on latency.

Smoke-tested end to end against an unreachable host — 39 arm calls attempted,
no STT phase, totals labelled `input=said`. 307 tests unchanged.

## First live bench run — and the bug it found in the bench (same session)

39 calls, `input=said`, three arms. Reported totals were 9 / 6 / 4. **Three of
those were wrong**: the bench compared raw JSON, so a model that wrote a
defaulted field out (`magic: "none"`, `pig: false`, `pennants: 0`) instead of
omitting it scored a MISS. Six false failures.

Corrected by replaying every recorded reply through `normalizeCommands`:

| arm | reported | actual | median |
| --- | --- | --- | --- |
| 20b-low (production) | 9/13 | **12/13** | 1481ms |
| glm-flash | 6/13 | **11/13** | 1818ms |
| gemma-26b | 4/13 | **4/13**, +2 timeouts | 1756ms |

**The fix, and why it is not a defaults table.** Hand-patching defaults into the
bench would have re-created `VOICE_KINDS` in a file nothing type-checks. Instead
`voice:bench` now bundles through **esbuild** (already a Vite dependency)
instead of `node --experimental-strip-types`, which could not resolve the app's
extensionless imports. Both sides now go through the real `normalizeCommands`,
so every equivalence the app knows about comes free and cannot drift — and a
rejected row counts as nothing produced, with its reason printed.
New `fixtures/voice/load.ts` shares `Fixture`/`loadFixtures`/`stateFor` between
the bench and `fixtures.test.ts`.

**ru-07 was an ambiguous fixture, not a model failure.** «Кристина закрыла
дорогу…, а Никита монастырь на шесть тайлов» let «закрыла» carry over, and a
CLOSED monastery cannot have six neighbours — glm answering `surrounding: 8`
read the sentence more correctly than the answer key did. Reworded to «а у
Никиты вокруг монастыря шесть тайлов».

### Three real findings

1. **Workers AI does not enforce `strict`.** gpt-oss returned
   `{kind: "circus", tiles: 4}` — `tiles` is not a circus field, and the schema
   is a per-kind `anyOf` with `additionalProperties: false`. Structurally
   impossible under real constrained decoding. A long-standing unknown in
   `docs/voice.md`, now answered: the schema is a strong hint, and
   `normalize.ts` is what actually holds the line.
2. **«циркач» still fails on production.** The round-4 fix did not take for
   gpt-oss (answered `circus`, rejected as missing-field) or GLM (answered
   `acrobats`). Only Gemma got `ringmaster`. ru-03 is doing its job as a
   failing test — the fix needs another pass.
3. **Gemma-4-26b is not a candidate.** 4/13, two 504s, and its failures are
   degenerate rather than wrong — eight identical `cloister` rows for a road
   utterance, `message points: 100` for a circus one.

## ru-14: a shared feature with different values per player (same session)

«У Никиты и Кристины поле с десятью городами, но у Никиты в поле была свинья»
→ TWO commands: Никита 10 cities + pig = 40, Кристина 10 cities = 30.

The third shape a multi-player utterance can take, and the one the prompt does
not currently distinguish:

| | |
| --- | --- |
| ru-01 | a count each → two commands |
| ru-06 | one shared feature, identical values → one command, two refs |
| ru-14 | one shared feature, values DIFFER → two commands |

The rule reads "`players` lists everyone who scores THAT command, with the same
values. Use more than one ref only when a single feature is shared." Both halves
are true; together they do not say what to do when a shared feature pays two
players differently. `field` is not `singlePlayer`, so nothing structural stops
one command with both refs — which would pay Кристина 40 or Никита 30.

**Prompt deliberately NOT changed.** I expect this to fail, but a prediction
about model behaviour is worth less than one run — this session has shown that
repeatedly. ru-14 measures it first.

`VOICE_BENCH_ONLY=ru-14` added so checking one case costs 3 calls, not 42.
307 tests (the answer-key test picks the new fixture up automatically; only the
defaulted-field allow-list needed the new `ru-14: field.pig` entry).

### ru-14 measured, and fixed

All three arms MISS, and the two good ones failed **identically**:

```
want: id2 field cities:10 pig:true  = 40
      id1 field cities:10           = 30
got:  id1+id2 field cities:10 pig:true = 40      (20b-low AND glm-flash)
```

Кристина paid 40 for a pig she does not have. Two independent models failing
the same way is an ambiguous prompt, not a careless model — so the fix is
structural, not a nudge.

- `fields.ts`: `VoiceField.perPlayer`, set on `field.pig` and `field.mode`. A
  barn is one player's piece and the farmer beside it scores reduced, so `mode`
  is per-player for the same reason the pig is.
- `prompt.ts`: `perPlayerRule(ctx)` generated from the flag and gated by
  expansion. States the CONTRAST explicitly — an inn is on the road and a
  cathedral in the city, shared by everyone tied there — because a rule about
  pigs alone leaves the model nowhere to put the modifiers it already handles.
- The multi-player rule reworded from a description into a test: "everyone who
  scores THAT command AT THE SAME VALUES … Otherwise it is one command per
  player."
- `normalize.ts` deliberately untouched: one command with `pig: true` and two
  refs does not record whose pig it was, so splitting it would guess in exactly
  the case where guessing costs points.

Prompt 5566 chars for a 5-expansion Russian context. 309 tests (was 307).
**Fix unverified** — `VOICE_BENCH_ONLY=ru-14` re-checks it for 3 calls.

## Gemma dropped (same session)

Off the default arms AND off the `LLM_ARMS` allow-list — an allow-list is the
set of arms worth spending money on, and a dead entry is an invitation to spend
it again. `?llm=gemma-26b` now 400s.

Recorded in `src/server/voice.ts` beside the Qwen rejection so neither comes
back on a whim: 4/14 with two 504s, and the failures were **degenerate** rather
than wrong — eight identical `cloister` rows for a road utterance, `message
points: 100` for a circus one. It accepted the request shape fine; it could not
do the task.

Also corrected a now-stale claim in the same comment: "whether GLM and Gemma
honour `strict` is unknown and is exactly what the bench answers". The bench
answered it — gpt-oss returned `{kind: "circus", tiles: 4}`, and `tiles` is not
a circus property under a per-kind `anyOf` with `additionalProperties: false`.
`strict` is NOT enforced; `normalize.ts` is what holds the line, and it rejected
that row as `missing-field`.

Defaults now `20b-low,glm-flash` → 28 calls a run, 2 with `VOICE_BENCH_ONLY`.
309 tests unchanged; verified the arm list live for free via `?llm=bogus`.

### perPlayer fix verified, and the bug hiding behind it

`VOICE_BENCH_ONLY=ru-14,ru-06,ru-01`, 6 calls:

| | 20b-low | glm-flash |
| --- | --- | --- |
| ru-01 (count each) | OK | OK |
| ru-06 (shared, identical) | OK | OK |
| ru-14 (shared, differing) | **OK** | MISS |
| | **3/3** | 2/3 |

Production fixed, and the contrast cases the new rule could have broken both
stayed green on both arms — which is the whole reason ru-01/ru-06/ru-14 are a
set.

GLM's remaining miss is a **different** bug, one command short of right:

```
got: id1+id2 field cities:10 pig:false = 30     ← shared base
     id2     field cities:10 pig:true  = 40     ← Никита's pig version
```

Никита paid 70. It split, then treated the pig row as a TOP-UP on a shared
base — a defensible reading of «но у Никиты была свинья» as an extra fact.

`normalize.ts` cannot catch this: two field commands for one player are
indistinguishable from scoring two different fields. So the prompt now states
what the format always meant — "Every command is a COMPLETE score, never an
addition to another one. A player scores a given feature in exactly ONE
command — never a shared command for everyone plus a personal top-up." Static,
not generated: it is a property of the command format, not of any kind.

310 tests (was 309). Unverified — 2 calls on ru-14 settles it.

### ru-14 re-checked: production fixed, GLM unchanged

2 calls. `20b-low` **1/1**. `glm-flash` MISS with output **byte-identical** to
the run before the "complete score" rule was added:

```
id1+id2 field cities:10 pig:false = 30
id2     field cities:10 pig:true  = 40      → Никита paid 70
```

Identical output across a prompt change has two readings — the rule had no
effect, or the long-running `npm run dev` was serving the pre-edit prompt — and
nothing in the output could tell them apart. **That ambiguity is now closed:**
`meta.promptChars`, reported on the `?llm=off` path too, so checking what the
server is actually running costs one free request and no AI call. The bench
prints it once from the first reply. (Current prompt: 6658 chars for ru-14's
10-expansion context.)

**Stopping here on GLM.** The prompt is shared: every rule added for a
non-production arm also has to be weighed by the model that already passes.
`20b-low` now gets all three multi-player shapes right, which is what the set
exists to establish. GLM losing ru-14 is a fact about the arm — which is what
the bench is for — not a defect to keep chasing.

The "complete score" rule bought nothing measurable and is kept on its own
merits: it states a true property of the format, and the failure it guards is a
silent overpay. If prompt size ever needs trimming, it is the first line to cut.

310 tests.

## Two questions: Qwen, and collapsing the magnitude names

### Qwen — the premise does not hold, and the blocker is unchanged

Asked because nothing enforces `strict` anyway. But Qwen was never excluded for
schema strictness. Checked in `worker-configuration.d.ts` and on the model page:

- `Ai_Cf_Qwen_Qwen3_30B_A3B_Fp8_Messages` takes
  `response_format?: { type?: "json_object" | "json_schema"; json_schema?: unknown }`
  — the **bare** schema, not the `{name, strict, schema}` envelope. A second
  request shape.
- **No `reasoning_effort`, no `chat_template_kwargs`.** Cloudflare's model page
  documents no way to disable thinking. So the 9701ms measured live — 299ms
  inside `UPSTREAM_TIMEOUT_MS` — has no lever, unlike gpt-oss (`reasoning_effort`)
  and GLM (`enable_thinking`), which is exactly what made those two viable.

A coin flip away from a 504 on every request, with a second code path to get
there. Not added; recommendation is to leave it out unless the timeout budget
changes.

### The magnitude names stay per-kind, and the cost is paid off directly

The names are not chosen for the model — `normalize.ts` builds the descriptor as
`{ kind, ...values }`, so a voice field key **is** a `ScoreDescriptor` key, read
by `scoring.ts`, `amountOf`, `formatDescriptor` (both languages), `storage.ts`
migrations and both scoring UIs. Collapsing to one `value` is a rename across
all of that, and `{kind:'city', value:4, pennants:2}` is a worse log entry —
value of what?

Buys: redundancy. `surrounding: 6` requires having committed to a monastery-like
kind; `value: 6` gives a wrong `kind` no second chance to show itself.
Costs: the model reaching for the wrong word — measured, `{kind:"city",count:4}`.

**`withRecoveredMagnitude`** pays that cost off without the rename: a magnitude
wearing another kind's magnitude name is recovered when the kind is missing
exactly ONE int magnitude, exactly ONE stray key qualifies, and that key is a
magnitude word some kind actually uses (`INT_MAGNITUDES`, derived from
`VOICE_KINDS`). `{kind:"road", foo:5}` still rejects. Range checks still apply.
It repairs a LABEL, not a number — which is why it does not contradict "reject
rather than invent".

317 tests (was 310): 7 boundary tests, since this is the one place the pipeline
reinterprets rather than rejects.

## Cheaper models survey (same session)

**The request is input-dominated** — ~1714-token system prompt vs a two-command
reply — so the input rate decides the bill, and a reasoning model's thinking is
billed as output. `meta.usage` now reports `in`/`out`/`cached` from the provider
and the bench prints per-call averages per arm, so this stops being arithmetic.

Priced against production (`gpt-oss-20b`, $0.200/M in, $0.300/M out):

| model | in | out | verdict |
| --- | --- | --- | --- |
| granite-4.0-h-micro | 0.017 | 0.112 | legacy input shape, not on CF's JSON-mode list, micro-class, Russian undocumented |
| llama-3.2-1b | 0.027 | 0.201 | same, more so |
| llama-3.2-3b | 0.051 | 0.335 | same; Llama 3.2 does not list Russian |
| qwen3-30b-a3b | 0.051 | 0.335 | **4× cheaper input** — but 9701ms, no thinking switch |
| **glm-4.7-flash** | **0.060** | 0.400 | **already an arm**, 3.3× cheaper input |
| gemma-4-26b | 0.100 | 0.300 | benched 4/14, dropped |
| llama-3.1-8b-fp8 | 0.152 | 0.287 | legacy shape, Russian unofficial |
| scout / 3.3-70b / mistral-small / 120b / glm-5.2 | 0.27–1.40 | | dearer than production |

Three filters knock out everything below glm-flash: Russian, structured output
(CF's JSON-mode page lists 9 models, none of the cheap ones), and capacity —
1714 tokens of per-kind field tables plus 8 rules is not a 1–3B workload.

**Cheapest viable option is one we already have.** The bigger lever is the
prompt, billed on every command.

**Prompt caching won't help the bill.** Workers AI prefix-caches by default for
some models and `AiOptions.extraHeaders` could carry `x-session-affinity`, but
neither gpt-oss-20b nor glm-4.7-flash lists a discounted cached-input price
(glm-5.2 and Kimi do). Latency, not money.

Note for the earlier Qwen question: it is not only viable-if-slow, it is the
**cheapest** model that could plausibly do this. If `UPSTREAM_TIMEOUT_MS` ever
rises above ~12s it is worth re-testing, despite the bare-schema request shape.

## qwen3 added back as an arm (same session)

Cheapest model on the account that could plausibly do this ($0.051/M in vs
production's $0.200) and the slowest measured (9701ms, no thinking switch).

- `LlmArm` is now a **union on `family`**. Workers AI's legacy JSON mode takes
  the **bare** schema where the OpenAI-compatible models take the
  `{name, strict, schema}` envelope, so the request is switched rather than
  cast — `arm.family` narrows `arm.model` to the literals whose input type each
  branch actually builds, and passing the wrong shape is a type error.
- `LlmArm.timeoutMs` — qwen3 gets 25s. *Accurate but too slow* and *inaccurate*
  are different verdicts and a wall of 504s tells them apart for neither.
  Bench-only regardless: an arm needing 25s cannot serve a player.
- Its reply is the same `choices[0].message.content` shape and it keeps
  reasoning in a separate `reasoning_content` field, so the `<think>` leak it
  was flagged for may not arise (`commandsFrom` strips one anyway).

Two build errors worth remembering:
- Widening `role` to `string` matches no `ChatCompletionMessageParam` variant,
  and TS reports that as the **model** argument being `never`. `as const` fixes
  it; the error names the wrong parameter entirely.
- Three `usage` shapes across families (chat-completions required,
  Responses-API `input_tokens`, Qwen's all-optional with no details). Read with
  one cast and three fallbacks rather than a narrowing puzzle.

Defaults now `20b-low,glm-flash,qwen3` → 42 calls a run, 3 with
`VOICE_BENCH_ONLY`. Arm list verified live for free via `?llm=bogus`.
317 tests unchanged.

## Full run with qwen3 — three answers

42 calls, `input=said`, prompt 6644 chars.

| arm | match | median | avg in | avg out | **$/1000 calls** |
| --- | --- | --- | --- | --- | --- |
| 20b-low (production) | 12/14 | 1259ms | 1787 | 102 | **$0.388** |
| glm-flash | 12/14 | 2594ms | 1741 | 63 | **$0.130** |
| qwen3 | 4/14 (+1 fail) | 3926ms | 1776 | **524** | **$0.266** |

### 1. Qwen is out, and the price advantage was the illusion

$0.051/M in vs production's $0.200 — but **524 output tokens**, 5–8× the others,
because the reasoning has no off switch and is billed as output. Net $0.266 vs
glm's $0.130: cheaper than production, **twice** the price of the better arm,
at a third of its accuracy. Its misses are not near-misses — castle for circus,
message for tokens, abbey for acrobats, cloister for city — plus one 502 and a
14690ms outlier. Exactly the failure mode predicted before the run, now measured
rather than argued.

### 2. glm-flash ties production at a third of the cost

12/14 both. GLM is slower (2594 vs 1259ms median) but far inside budget, and
its 63 output tokens are the fewest of the three. **3× cheaper than production
for the same accuracy** — the strongest result of this session, and it needs
recordings before it decides anything.

### 3. ru-06 regressed on production, and the cause was mine

`git log 5b8dace..HEAD -- src/voice/prompt.ts` → exactly one commit: the
"complete score" rule. gpt-oss began splitting a road two players tie for into
two commands, because "a player scores a given feature in exactly ONE command"
reads as an arity rule. GLM's output had not changed by a byte when it was
added.

**Removed.** No measured benefit, a measured cost — not a close call. A
regression test now asserts no rule reads as "one command per player". The
top-up failure it aimed at is still open and needs wording that cannot be
mistaken for arity.

(The ru-06 miss costs no POINTS — both players get 16 either way — but the log
gains a row and the model has lost a distinction ru-14 depends on.)

### Also worth noting

ru-03 «циркач» now fails **worse** on production: `circus/elephant/4` = 28
points for an 8-point ringmaster, where it used to be rejected. The best-fit
rule turned a silent failure into a confident overpay. The card still catches
it, but 28-vs-8 is a lot to notice mid-game. qwen3 was the only arm to get it
right.

317 tests. Re-measure: `VOICE_BENCH_ONLY=ru-01,ru-06,ru-14` (9 calls).

### Removal confirmed (9 calls)

| arm | ru-01 | ru-06 | ru-14 | |
| --- | --- | --- | --- | --- |
| 20b-low | OK | **OK** | OK | **3/3** |
| glm-flash | OK | OK | MISS | 2/3 |
| qwen3 | MISS | MISS | MISS | 0/3 |

**ru-06 restored, ru-01 and ru-14 held.** Production now gets all three
multi-player shapes right, so removing the complete-score rule cost nothing and
recovered a case. Across the whole set that puts 20b-low at 13/14 (ru-03 alone)
against glm-flash's 12/14 (ru-03 + ru-14).

**GLM's ru-14 output was byte-identical in all three runs** — before the rule,
with it, and after its removal. The rule never touched the model it was written
for, which is as clean a confirmation as this instrument can give.

**qwen3: 0/3, and the price moved.** Output tokens 524 → 965 between runs
(GLM: 63 → 95), so cost per 1000 calls went $0.266 → **$0.416** — dearer than
production's $0.403 on the same run. An unbounded reasoning budget is not just
slow, it is a price that will not hold still. Also 21808ms on ru-14, and it now
answers `ringmaster` for almost everything. Left in the allow-list so the
evidence is reproducible; dropping it from the defaults is one word.

**Open:** GLM's ru-14 top-up. If chased, the wording belongs INSIDE the
per-player rule ("each player then appears exactly once for that feature"),
never as a new top-level rule — that is exactly what made the last attempt
readable as arity. Not attempted: the last two predictions about prompt wording
were wrong, and production passes.

## qwen3 removed — session end

Off the default arms and off the allow-list, like gemma. With it went the only
second request shape: `LlmArm` collapses back to a plain interface (no `family`
union), the `env.AI.run` call back to one branch, and `timeoutMs` with it —
nothing else needed a budget over `UPSTREAM_TIMEOUT_MS`.

Both rejections are recorded with numbers in `LLM_ARMS`, so re-adding either
takes new ones.

### Where this leaves the feature

**Arms.** `20b-low` (production) 13/14 · `glm-flash` 12/14 at ~1/3 the cost
($0.13 vs $0.39 per 1000 calls). Both miss ru-03; GLM also misses ru-14.
Defaults are `20b-low,glm-flash`, 28 calls a run.

**Prompt fixes this session, all measured:** terms are examples not a lookup
table (`KIND_HINTS` + "decide by meaning"); a modifier can belong to a player
(`perPlayer`, generated); and one rule added and then removed for having no
benefit and a real cost.

**Bench fixes this session, all of them things that made it lie:** raw-JSON
comparison (6 false failures), missing `contentType`, number-word WER bias,
self-inflicted rate limiting, false OK on an empty transcript, and no way to
tell a stale dev-server prompt from a model ignoring it.

**Open, in rough priority order:**
1. **Nothing is measured on real speech.** `fixtures/audio/` is still empty;
   every result above is on `said`, the idealised sentence.
2. **ru-03 «циркач» fails on both arms, and worse than before** —
   `circus/elephant/4` = 28 points for an 8-point ringmaster, where it used to
   be rejected. The best-fit rule turned silence into a confident overpay.
3. **GLM's ru-14 top-up.** Wording belongs inside the per-player rule, never as
   a new top-level one.
4. The prompt is 1700 input tokens on every command and nobody has measured
   which parts earn their keep — the bench could answer that the same way.
