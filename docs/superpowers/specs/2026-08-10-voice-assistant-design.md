# Voice assistant — speak a scoring event, confirm, apply

**Date:** 2026-08-10
**Status:** shipped 2026-08-11 — deployed dark (the `VOICE_CLUBS`
allow-list is unset, so no club has voice). See `docs/voice.md`.

## Goal

Let a player *say* what just happened at the table — "розовый закрыл город на 6
клеток со щитом", "красный и зелёный закрыли дорогу на 8 клеток с таверной",
"Насте бочка вина" — and have the companion show a pre-filled, editable card
that, on one tap, applies it.

Voice covers the two things that happen dozens of times per game: **scoring a
feature** and **handing a player trade goods or gold ingots**. The chain ends at
the existing `game.addScore(...)` and `game.recordTokens(...)` actions. The
reducer, the room protocol and the club API do not change, so voice works in solo
play and in rooms on day one.

Background and provider cost comparison: [`docs/voice-assistant-plan.html`](../../voice-assistant-plan.html).

## Domain language

- **Command** — one intent extracted from one utterance. A single utterance can
  yield several ("красный и зелёный закрыли дорогу" → two commands).
- **Scoring command** — awards points and writes a score-log entry.
- **Token command** — hands a player trade goods or gold ingots. Changes a
  counter, awards nothing and writes nothing to the log. The two behave
  differently all the way through the card.
- **Voice context** — the slice of `GameState` the pipeline needs in order to
  build a vocabulary and a response schema: players, their colors, the active
  expansions, the language and the endgame flag.
- **Vocabulary** — the domain terms handed to the STT model so it spells them
  right. Two shapes for two providers (see below).
- **Row** — one line in the confirmation card. One row is exactly one dispatched
  action, so a two-player command renders as two rows.

## Non-goals for v1

- **Correcting or undoing by voice.** The confirmation card catches mistakes
  before they land; `setEntryCancelled` already handles them after.
- **Questions about state** ("сколько у Насти") — no TTS, no read-back.
- **Hands-free / continuous listening.** Push-to-talk only. `@cf/deepgram/flux`
  and its WebSocket streaming stay out; see *Future work*.
- **Player setup by voice.** The mic only exists once the game has started.
- **Game lifecycle by voice** — `startGame`, `newGame`, `resetScores`,
  `setEndgame`, `finishGame`. Destructive or club-writing, and all are one tap
  from the menu already.
- **Cashing in trade goods and gold** (`scoreTradeGoods`, `scoreGoldIngots`) —
  the end-of-game majority and ingot-rate payouts stay menu actions. Voice
  *hands out* the tokens (see below); converting them to points does not need a
  spoken form, since it is one tap and happens once per game.

## Researched constraints

Verified 2026-08-10 against the Cloudflare model catalog, the Deepgram docs and
the generated runtime schemas in `worker-configuration.d.ts` (the most accurate
source — those types come from the runtime itself).

| Model | Vocabulary mechanism | RU | $/audio-min | Neurons/min |
|---|---|---|---|---|
| `@cf/openai/whisper` | none | yes | 0.0005 | 41.14 |
| `@cf/openai/whisper-large-v3-turbo` | `initial_prompt`, `prefix` | yes (`language`) | 0.0005 | 46.63 |
| `@cf/deepgram/nova-3` | `keyterm`, legacy `keywords` | yes (`ru` + multilingual) | 0.0052 | 472.73 |
| `@cf/deepgram/flux` | `keyterm`, realtime/WS only | multilingual incl. RU | 0.0077 | 700 |

The two vocabulary mechanisms are **not equivalent**:

- **Whisper `initial_prompt`** is soft decoder conditioning. Hard limit **224
  tokens**, and on overflow only the **trailing** 224 survive — silently.
  Whisper imitates the *style* of the prompt; it does not read it as
  instructions. No guarantee a term is honored.
- **Deepgram `keyterm`** is a real term boost, up to **500 tokens**, supported
  on Nova-3 in both monolingual and multilingual mode — and Nova-3 multilingual
  covers Russian (en, es, fr, de, hi, **ru**, pt, ja, it, nl). Nova-3 also gives
  `numerals: true` ("шесть" → `6`), `smart_format` and **per-word `confidence`**.

`@cf/qwen/qwen3-30b-a3b-fp8` accepts
`response_format: { type: 'json_schema', json_schema: … }` at $0.051 / $0.335 per
M input/output tokens.

Workers AI free tier: **10,000 neurons/day**, then $0.011 per 1,000 neurons.

## Architecture

```
VoiceButton (press & hold)
  │  MediaRecorder → Blob (audio/webm;codecs=opus, or audio/mp4 on iOS)
  │
  ├─► POST /api/voice   multipart: audio + context
  │      Worker (src/server/voice.ts):
  │        1. rate limit by client IP
  │        2. SttProvider.transcribe(audio, vocabulary)   ← vocabulary from context
  │        3. AI.run(qwen3-30b, { response_format: schema })  ← schema from context
  │      ◄── { transcript, commands[], meta }
  │
  ├─► normalizeCommands(raw, state)      PURE — resolves refs, clamps,
  │                                       computes points via scoring.ts
  ├─► VoiceConfirmModal — one card, N editable rows
  └─► Apply → game.addScore(…) / game.recordTokens(…)   ← existing dispatch
```

`src/voice/` sits alongside `src/game/`: a pure core shared verbatim between the
React client and the Worker, with the effectful shell (`useVoice`, the Worker
handler) kept thin around it.

**The LLM never computes points.** It returns a descriptor only; the amount is
computed by the existing `scoring.ts` inside `normalize.ts`. Scoring math keeps a
single source of truth.

## The field-spec table — one table, three jobs

`src/voice/fields.ts` declares, per descriptor kind, the fields it carries:

```ts
export type VoiceKind =
  // Scoring kinds. `gold` and `goodsBonus` are excluded: those descriptors exist
  // in the log but are produced by the reducer's end-of-game payouts, never
  // named by a speaker.
  | Exclude<ScoreDescriptor['kind'], 'gold' | 'goodsBonus'>
  // Token kind — hands out goods / ingots. → recordTokens
  | 'token'

export type VoiceField =
  | { key: string; type: 'int'; min: number; max: number }
  | { key: string; type: 'bool' }
  /** `options` may itself be expansion-gated — see `token` below. */
  | { key: string; type: 'enum'; options: readonly { value: string; requires?: ExpansionId }[] }

export interface VoiceKindSpec {
  /** Absent = a scoring kind. `token` marks the counter-only kind. */
  effect?: 'token'
  /** Which expansion must be on for this kind to be offered. Absent = base game. */
  requires?: ExpansionId
  fields: VoiceField[]
}

export const VOICE_KINDS: Record<VoiceKind, VoiceKindSpec>
```

Gating is two-level: a whole kind can require an expansion (`castle` needs
Bridges, Castles & Bazaars), and an individual enum *value* can require one
(`token` is always offered, but its `wine`/`grain`/`cloth` values need Traders &
Builders and its `gold` value needs Gold Mines). Both levels are applied when the
schema is generated, so a kind whose every enum value is gated off is dropped
entirely.

### The `token` kind — handing out goods and ingots

Trade goods and gold ingots are *collected* during play and only converted to
points at the end. Voice covers the collection, which is the part that happens
dozens of times per game: "Насте бочка вина", "жёлтому два золота", "красному
зерно и ткань", "give the pink player a cloth".

```ts
token: {
  effect: 'token',
  fields: [
    { key: 'token', type: 'enum', options: [
      { value: 'wine',  requires: 'tradersBuilders' },
      { value: 'grain', requires: 'tradersBuilders' },
      { value: 'cloth', requires: 'tradersBuilders' },
      { value: 'gold',  requires: 'goldMines' },
    ] },
    { key: 'count', type: 'int', min: 1, max: 20 },
  ],
}
```

Consequences that run through the rest of the design:

- **One token type per command.** The flat command object carries a single
  `token` + `count`, so "зерно и ткань" yields *two* commands. The system prompt
  states this explicitly — it is exactly what the `commands` array is for.
- **`recordTokens` takes one `playerId`, not an array.** A command naming
  several players expands into one dispatch each, the same way scoring rows do.
- **No points, no log entry.** The reducer only bumps counters. So a token row
  in the confirmation card shows a counter delta, never a `+N`, and
  `NormalizedCommand` for tokens carries no `amount`.
- **Additive only.** `count` is bounded at 1–20; taking tokens *away* by voice is
  out of scope, since the token tally in the `Scoreboard` already adjusts them
  directly.
- **The reducer does not clamp.** `recordTokens` is a plain addition, so nothing
  stops a counter going negative. Voice never emits a negative `count`, and
  `normalize.ts` rejects one as `out-of-range` rather than trusting the schema
  alone — a corrupted tally would silently distort the end-game majority payout.

If neither Traders & Builders nor Gold Mines is active, every option is gated
off, the kind is dropped from the schema entirely, and its vocabulary terms are
not emitted.

This one table drives all three of:

1. the **JSON Schema** properties and the `kind` enum handed to the LLM,
2. the **clamps** applied in `normalize.ts`,
3. the **inline editors** rendered on each row of the confirmation card.

Adding a future expansion to voice becomes one entry here plus its i18n strings —
matching how `EXPANSIONS` already drives the picker, the defaults and the gating.

Field ranges (rejected outside, not silently clamped — see *Normalization*):

| Field | Range |
|---|---|
| `tiles` | 1–50 |
| `pennants` | 0–`tiles` |
| `surrounding` | 0–8 |
| `cities` | 0–30 |
| `castles` | 0–10 |
| `meeples`, `count` | 1–20 |
| `value` (castle) | 1–50 |
| `points` (message), `amount` (manual) | −100–100 |
| token `count` | 1–20 |

## Voice context

Built client-side by a pure function and posted with the audio:

```ts
export interface VoiceContext {
  lang: 'en' | 'ru'
  endgame: boolean
  /** Short synthetic refs — NOT the real player uids. Cheaper as schema enum
   *  values, and nothing local leaks into the request. */
  players: { ref: `p${number}`; name: string; color: ColorKey | null }[]
  expansions: ExpansionId[]
}

export function buildVoiceContext(state: GameState, lang: Lang): VoiceContext
```

`color` is `null` when a player picked a custom hex outside `DEFAULT_COLORS` — 
that player then has no color word in the vocabulary and can only be addressed by
name. `endgame` is forwarded so the LLM defaults `completed` to `false` during
end-of-game scoring, matching what the `ScoreModal` forms already do.

The context carries player names to the server. Rooms and clubs already send
names, so this introduces no new class of data leaving the device.

## Vocabulary — the part that decides accuracy

```ts
export interface Vocabulary {
  /** Discrete terms, most valuable first. Feeds Deepgram `keyterm`. */
  terms: string[]
  /** One natural sentence, most valuable tokens LAST. Feeds Whisper
   *  `initial_prompt`, which keeps only the trailing 224 tokens. */
  prompt: string
}

export function buildVocabulary(ctx: VoiceContext): Vocabulary
```

Same content, two shapes, because the two mechanisms consume text differently.
Content, in descending priority:

1. **Player names**, verbatim — arbitrary proper nouns, the most likely to be
   misheard and the most damaging to get wrong.
2. **Expansion-specific nouns of active expansions only** — щит, трактир, собор,
   свинья, амбар, аббатство, шапито, канатоходцы / coat of arms, inn, cathedral,
   pig, barn, abbey. Rare words the models have weak priors for. **Token nouns
   belong here** — вино, бочка, зерно, пшеница, ткань, сукно, слиток, золото /
   wine, barrel, grain, wheat, cloth, ingot, gold — gated by Traders & Builders
   and Gold Mines respectively.
3. **Color words** of the colors actually in play, localized via the existing
   `Strings.colors` table.
4. **Base-game feature nouns** — дорога, город, монастырь, поле. Common words
   with strong priors; dropped first when the budget is tight.

Numbers are deliberately absent: Nova-3's `numerals: true` handles them, and
spelling out numerals would burn the budget for no gain.

Budget enforcement, with no tokenizer available at the edge:
`estimateTokens(s)` approximates at 2.5 chars/token for Cyrillic and 4 for
Latin, deliberately over-counting so the cap is never breached.

- `terms` — capped at **500** tokens by dropping from the **tail** (lowest
  priority first).
- `prompt` — capped at **224** tokens by trimming from the **front**, because
  Whisper discards the head. Highest-priority items are emitted last.

Both trimming directions are covered by tests; getting the Whisper direction
backwards would silently discard exactly the terms that matter.

## Response schema generated from state

`buildResponseSchema(ctx)` emits a JSON Schema whose enums are built at request
time from the live game:

- `players` items are an `enum` of the actual refs (`p1`…`pN`). Constrained
  decoding then makes an invented player **structurally impossible**.
- `kind` is an `enum` filtered by `ctx.expansions` through `VOICE_KINDS`. A
  disabled expansion's kinds are absent from the enum, and its fields absent
  from `properties` — expansion gating becomes a property of the schema rather
  than a request the model may ignore.

`players` is `required` with `minItems: 1` — every kind names at least one
player. `normalize.ts` re-checks it anyway: `required` and `minItems` are honored
by the decoder, not guaranteed by it.

The command object is intentionally **flat** — one object with the union of all
optional fields and a `kind` discriminator — because small models under
constrained decoding handle a flat schema far more reliably than nested
`oneOf`/`anyOf`. `normalize.ts` narrows it back to the real `ScoreDescriptor`
union and drops fields that do not belong to the emitted `kind`.

```jsonc
{
  "type": "object",
  "properties": {
    "commands": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "players": { "type": "array", "minItems": 1, "items": { "type": "string", "enum": ["p1", "p2"] } },
          "kind":    { "type": "string", "enum": ["road", "city", "cloister", "field", "manual", "token"] },
          "tiles":   { "type": "integer" },
          "completed": { "type": "boolean" },
          "token":   { "type": "string", "enum": ["wine", "grain", "cloth", "gold"] },
          "count":   { "type": "integer" }
          // …remaining fields emitted from VOICE_KINDS for active expansions
        },
        "required": ["players", "kind"]
      }
    }
  },
  "required": ["commands"]
}
```

The LLM system prompt states the task, lists the roster (`ref`, name, color
word), notes the endgame flag, and instructs that one utterance may contain
several commands and that a feature shared by several players yields one command
listing all of them.

## Normalization — the safety net

```ts
/** Discriminated on `action`, not `kind` — `kind` is already taken by the
 *  descriptor's own discriminator and nesting the two would read badly. */
export type NormalizedCommand =
  | { action: 'score'; playerIds: string[]; desc: ScoreDescriptor; amount: number }
  /** No `amount` — tokens move a counter, they do not score. */
  | { action: 'tokens'; playerIds: string[]; delta: TokenDelta }

export type RejectReason =
  | 'unknown-player'  // a ref not in the roster
  | 'no-player'       // a command naming nobody
  | 'bad-shape'       // not an object, missing kind, unknown kind
  | 'out-of-range'    // an integer outside its VOICE_KINDS bounds

export interface NormalizeResult {
  commands: NormalizedCommand[]
  rejected: { reason: RejectReason; raw: unknown }[]
}

export function normalizeCommands(raw: unknown, state: GameState): NormalizeResult
```

Pure, total, and never throws — it is fed model output, so it treats every input
as hostile. It:

- maps `p1`…`pN` back to real player ids, dropping the command if any ref is
  unknown (the schema should prevent this; the check is defense in depth),
- narrows the flat object to a `ScoreDescriptor`, discarding fields not listed
  in that kind's `VOICE_KINDS` entry,
- **rejects** out-of-range integers rather than clamping — a clamped "город на
  500 клеток" would silently become a plausible-looking wrong score, whereas a
  rejected row tells the user something went wrong,
- computes `amount` via `scoring.ts` (`scoreRoad`, `scoreCity`, `scoreCloister`,
  `scoreField`, `scoreCastle`, `applyMagic`, …),
- rejects a command naming nobody as `no-player`,
- builds a `TokenDelta` for `effect: 'token'` kinds instead of a descriptor, and
  computes no amount for them,
- returns `rejected` entries so the card can show what was dropped instead of
  quietly losing it.

A command naming N players expands into N rows. For a scoring command that is
correct Carcassonne — equal majority means each owner scores the feature in full.
For a token command it means each named player receives the tokens, which is what
"красному и синему по бочке вина" says.

## Confirmation card

`VoiceConfirmModal` renders through a `createPortal` to `<body>`, following
`QrScanModal` (the mic FAB sits in a `backdrop-blur` bar, which is a containing
block for `position: fixed`).

```
┌────────────────────────────────────────┐
│ «красный и зелёный закрыли дорогу      │
│  на 8 клеток с таверной, а Насте вино» │
├────────────────────────────────────────┤
│ 🔴 Красный · Дорога 8 🍺 · +9      ✎ ✕ │
│ 🟢 Зелёный  · Дорога 8 🍺 · +9      ✎ ✕ │
│ 🩷 Настя   · 🍷 вино ×1            ✎ ✕ │
│ ⚠️ одну команду не удалось разобрать    │
├────────────────────────────────────────┤
│              [ Отмена ]  [ Применить ] │
└────────────────────────────────────────┘
```

- The transcript is shown verbatim at the top — when a row looks wrong, the
  transcript tells you whether STT or the parse was at fault.
- Scoring rows reuse `formatDescriptor(desc, lang)`, so they re-localize like
  every other log entry. Token rows have no descriptor and get their own small
  formatter — `GOODS_EMOJI` plus the token noun and the count — and show a
  counter delta where a scoring row shows `+N`, because tokens award nothing.
- Editing is **inline**, driven by `VOICE_KINDS`: integers get a stepper,
  booleans a toggle chip, enums a chip row, and the player a swatch picker.
  Uniform across every kind and no duplication of `ScoreModal`'s 940 lines. A
  modal-on-modal edit flow was rejected as poor on mobile.
- Rejected commands render as a non-actionable warning line, never as a row.
- **Apply** dispatches each row in order through the existing actions. Nothing is
  ever committed without this tap.

When Nova-3 is the active provider, words whose per-word `confidence` falls below
0.6 are underlined in the transcript — a cheap, honest signal of where to look.

## Worker endpoint

`POST /api/voice`, routed in `src/server/index.ts` ahead of the asset fallback,
handled by `src/server/voice.ts`.

Request — `multipart/form-data` with `audio` (Blob) and `context` (JSON string).
Multipart rather than a header-encoded context, because Cyrillic names in a
header would need base64 and would bump against header size limits.

Response:

```jsonc
{
  "transcript": "красный и зелёный закрыли дорогу на 8 клеток с таверной",
  "commands": [ /* raw model output, validated only by the schema */ ],
  "meta": { "stt": "nova-3", "sttMs": 420, "llmMs": 610 }
}
```

Limits: audio **≤ 1 MB** and **≤ 15 s**. Duration is enforced client-side by the
recorder's auto-stop; size is enforced server-side, since the client cannot be
trusted.

| Status | Meaning |
|---|---|
| 400 | missing/malformed `audio` or `context` |
| 413 | audio over 1 MB |
| 429 | rate limited |
| 502 | STT or LLM call failed |
| 504 | upstream timed out (10 s budget) |

**Provider selection.** `SttProvider` is an interface with `nova3` and
`whisperTurbo` implementations. The active one comes from the `VOICE_STT` var,
overridable per-request with `?stt=nova3|whisper` so the bench can force either
and so the default can flip without a code change.

**Rate limiting.** The Rate Limiting binding, keyed on `CF-Connecting-IP`:

```jsonc
"ratelimits": [
  { "name": "VOICE_LIMITER", "namespace_id": "1001", "simple": { "limit": 30, "period": 60 } }
]
```

`period` must be 10 or 60. Limits are **per Cloudflare location** and eventually
consistent — permissive by design. That is acceptable: this is a cost guardrail
against a stray script, not a security boundary.

## Client hook

`src/useVoice.ts` owns microphone permission, recording and the request. It is
**not** composed into `useGame` — it produces a proposal, it does not own game
state. `App.tsx` wires its result to `game.addScore` / `game.recordTokens`.

```
idle → requesting-permission → recording → uploading → thinking → confirming → idle
                                    └──────── cancelled ─────────┘
         any state ──► error ──► idle
```

- Press and hold to record; release to send. Releasing outside the button, or
  Esc, cancels without a request.
- Under 400 ms is treated as an accidental tap: no request.
- Auto-stop at 15 s.
- MIME picked by probing `MediaRecorder.isTypeSupported`:
  `audio/webm;codecs=opus` → `audio/mp4` → recorder default.
- `VoiceButton` is rendered only when `state.started && !state.finishedAt`, and
  is disabled with a localized hint when `navigator.onLine === false`.
- Denied mic permission surfaces a localized hint rather than a dead button.

PWA: the service worker's navigation fallback already denylists `/^\/api\//`, and
Workbox `generateSW` never caches POST. No PWA change is needed.

## i18n

New keys in the `Strings` interface with both `en` and `ru` values (TypeScript
enforces completeness). Roughly: the mic button label and its held/disabled
states, the card title, Apply / Cancel, the low-confidence hint, the rejected-row
warning, and one message per error status. Russian keeps the official rulebook
terms already used throughout the app.

The vocabulary's feature nouns are a **new, separate table** from the display
strings — voice needs *synonyms* ("таверна" and "трактир", "герб" and "щит")
where the UI needs exactly one canonical term. Reusing the display strings would
quietly narrow what the models can hear.

## Testing

Pure modules under Vitest, no network:

- `src/voice/context.test.ts` — short synthetic refs rather than real uids; a
  palette hex resolves to its color key case-insensitively while a custom hex
  yields none; only the active expansions are listed.
- `src/voice/vocabulary.test.ts` — expansion gating; `terms` drops from the tail
  at 500 tokens; `prompt` trims from the **front** at 224 and ends with the
  highest-priority items; both languages.
- `src/voice/prompt.test.ts` — the roster renders with refs and color words; the
  endgame default is stated; the prompt is stable for a given context.
- `src/voice/schema.test.ts` — the `players` enum matches the roster; a disabled
  expansion's kinds are absent from the `kind` enum and its fields absent from
  `properties`.
- `src/voice/normalize.test.ts` — a checked-in fixture set of ~20 recorded model
  outputs (RU + EN, including multi-command and multi-player utterances) mapped
  to expected commands; plus adversarial inputs: unknown ref, empty `players`,
  negative `tiles`, `pennants > tiles`, empty `commands`, extra properties,
  missing `required`, and non-object garbage.
- Token coverage specifically: one token type per command; "зерно и ткань"
  arriving as two commands; a multi-player token command expanding to one
  `recordTokens` dispatch per player; a negative or zero `count` rejected as
  `out-of-range`; a `gold` token rejected when Gold Mines is off; the `token`
  kind absent from the schema when both expansions are off.
- `src/voice/fields.test.ts` — every `VoiceKind` has a `VOICE_KINDS` entry and
  every entry maps onto a real `ScoreDescriptor` variant.

`scripts/voice-bench.ts` (manual, not part of `test:run`) posts recorded audio
clips at the deployed Worker and prints a per-clip table of transcript, extracted
commands, word error rate and latency. Each clip runs **three** ways — nova-3
with the vocabulary, nova-3 without it, and whisper-turbo — so the bench answers
both "which provider" and "is the vocabulary earning its keep". It needs ~20
clips recorded on both an iPhone and an Android/Chrome device; without real iOS
audio, spike 2 below is not genuinely tested.

Hooks and components are verified by running the app, as elsewhere in this repo.

## Blocking spikes

Three things the documentation does not answer. They are cheap — one throwaway
Worker route — and each can invalidate part of the design, so they run **before**
implementation.

1. **Multiple keyterms through `env.AI.run`.** The binding types `keyterm?:
   string` — a single string — while Deepgram's HTTP API repeats the parameter
   per term. Determine whether a delimiter works, or fall back to the legacy
   `keywords` syntax (comma-separated, with `term:weight` intensifiers).
   *If neither carries a list, Nova-3 loses its whole advantage and the choice
   collapses back to Whisper.*
2. **iOS `audio/mp4` (AAC).** Safari's `MediaRecorder` cannot produce Opus.
   Nova-3 takes `{ body, contentType }` and its `encoding` enum lists only raw
   codecs, so container handling is implicit. Confirm both providers accept a
   real iPhone clip. *If not, the client must transcode to PCM before upload — a
   material addition to `useVoice`.*
3. **Qwen3 thinking mode vs `response_format`.** Qwen3 is a reasoning model;
   confirm no `<think>` block leaks into the constrained output. Fallback:
   `@cf/openai/gpt-oss-20b` ($0.200 / $0.300 per M).

## Cost

Assumptions from the plan doc: ~50 commands per game, ~5 s per clip ≈ 4.2 audio
minutes, ~2,000 input / ~100 output tokens per LLM call (the generated schema and
roster make the prompt larger than the doc's 1,500 estimate).

| Stack | $/game | $/1000 games | Free games/day |
|---|---|---|---|
| whisper-turbo + qwen3-30b | ≈ 0.008 | ≈ 8 | ≈ 51 |
| nova-3 + qwen3-30b | ≈ 0.027 | ≈ 27 | ≈ 5 |

Nova-3 is ~10× the cost and still $27 per thousand games. Consistent with the
plan doc's conclusion, latency and Russian accuracy decide this, not price — and
the bench decides those.

## Configuration changes

`wrangler.jsonc` gains:

```jsonc
"ai": { "binding": "AI" },
"ratelimits": [
  { "name": "VOICE_LIMITER", "namespace_id": "1001", "simple": { "limit": 30, "period": 60 } }
],
"vars": { "VOICE_STT": "nova3" }
```

Then `npm run cf-typegen` to refresh `worker-configuration.d.ts`.

**Dev gotcha:** Workers AI has no local emulation — inference runs against the
real account and bills, including under `wrangler dev` and the vite plugin. The
bench and any manual voice testing spend real neurons.

## Risks

- **Russian on noisy table audio.** Several people talking, a phone lying flat.
  Neither provider's published numbers reflect that; the bench clips must be
  recorded in a realistic setting, not a quiet room.
- **Qwen3's Russian JSON quality.** Structured decoding guarantees the *shape*,
  not the *mapping* from utterance to fields. This is what the ~20-fixture set
  measures.
- **5 free games/day on Nova-3.** Comfortable for personal use, immediately
  out of free tier if the app gets any real traffic.
- **Nova-3 keyterm on multilingual mode** is documented as supported, but its
  effect on Russian specifically is unmeasured. The bench should run each clip
  with and without the vocabulary — if it changes nothing, the whole vocabulary
  layer is unjustified complexity and should be dropped.

## Future work

- Hands-free via `@cf/deepgram/flux` over WebSocket, once push-to-talk accuracy
  is known and if holding a button proves to be the real friction.
- Voice correction ("отмени", "там было 4") on top of `setEntryCancelled`.
- Spoken answers about state, which would pull in `@cf/deepgram/aura-2`.
