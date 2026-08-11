# Voice Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a player speak a scoring event or a token award — "розовый закрыл город на 6 клеток со щитом", "Насте бочка вина" — and get a pre-filled, editable confirmation card that applies through the existing `addScore` / `recordTokens` actions.

**Architecture:** A pure core in `src/voice/` (shared verbatim by the React client and the Worker, exactly like `src/game/`) surrounded by a thin effectful shell. The Worker transcribes with a Cloudflare Workers AI STT model using a **vocabulary derived from the live `GameState`**, then extracts commands with `@cf/qwen/qwen3-30b-a3b-fp8` under a **JSON Schema also derived from that state** — so an invented player or a disabled expansion is structurally impossible, not merely discouraged. The LLM never computes points; `scoring.ts` does.

**Tech Stack:** React 19, TypeScript, Vite 6, Tailwind v4, Vitest, Cloudflare Workers (Workers AI binding, Rate Limiting binding).

**Spec:** [`docs/superpowers/specs/2026-08-10-voice-assistant-design.md`](../specs/2026-08-10-voice-assistant-design.md)

## Global Constraints

- The gate before every commit is `npm run build` (strict `tsc -b` + build) **and** `npm run test:run` green. No linter is configured.
- No hard-coded user-facing strings. Every one gets a key in the `Strings` interface in `src/i18n.ts` with **both** `en` and `ru` values — TypeScript enforces completeness.
- Russian uses the official Hobby World 2019 rulebook terms (Дорога, Город, Монастырь, Поле, щит, тайл, Трактир, Собор, Свинья, Замок, Золото, Послание), with `pluralRu` 3-form pluralization.
- Neutral colors use the semantic tokens from `src/index.css` (`bg-canvas`, `bg-surface`, `text-fg`, `bg-overlay/N`, `border-line/N`, `ring-line/N`, `bg-scrim/N`, `bg-field`). Never raw `bg-gray-*` / `text-white` / `white|black/N` for neutrals. Saturated-accent buttons keep literal `text-white`.
- **`src/voice/*` must never import `src/i18n.ts` as a value.** `i18n.ts` imports React, and the Worker cannot load React. `import type { Lang } from '../i18n'` is fine — type imports are fully erased.
- Score log entries store a structured `ScoreDescriptor`, never a pre-rendered string.
- Commit only when verified. Do not create PRs.
- Everything lands on the current branch `nikigan/voice-assistant`.

## File Structure

The spec describes `src/voice/` as one pure core; this is the concrete split. The vocabulary and prompt concerns get their own files rather than crowding `context.ts`, so each stays small enough to hold in view while editing.

| File | Responsibility |
|---|---|
| `src/voice/fields.ts` | `VoiceKind`, `VOICE_KINDS` — the one table driving schema, validation and editors |
| `src/voice/context.ts` | `VoiceContext`, `buildVoiceContext`, `playerRefs` |
| `src/voice/terms.ts` | Bilingual spoken-term tables (synonyms), independent of `i18n.ts` |
| `src/voice/vocabulary.ts` | `estimateTokens`, `buildVocabulary` — the two STT shapes and their budgets |
| `src/voice/schema.ts` | `activeKinds`, `activeFields`, `buildResponseSchema` |
| `src/voice/prompt.ts` | `buildSystemPrompt` |
| `src/voice/normalize.ts` | `normalizeCommands` — model output → safe, scored commands |
| `src/server/voice.ts` | `SttProvider` (nova-3 + whisper-turbo), `handleVoice` |
| `src/server/index.ts` | Route `/api/voice` |
| `src/useVoice.ts` | Mic permission, `MediaRecorder`, upload, state machine |
| `src/components/VoiceButton.tsx` | Press-and-hold FAB |
| `src/components/VoiceConfirmModal.tsx` | The confirmation card |
| `src/i18n.ts` | New `Strings` keys |
| `wrangler.jsonc` | `ai`, `ratelimits`, `vars` |
| `scripts/voice-bench.ts` | Manual provider bench |

---

### Task 1: Bindings and the three blocking spikes

The spec names three questions the documentation does not answer. Each can invalidate part of the design, so they run first, against real infrastructure. **Workers AI has no local emulation — every call here bills the real account.**

**Files:**
- Modify: `wrangler.jsonc`
- Modify: `worker-configuration.d.ts` (regenerated, not hand-edited)
- Create: `src/server/spike.ts` (temporary, deleted in step 8)
- Modify: `src/server/index.ts`
- Create: `docs/superpowers/specs/2026-08-10-voice-assistant-spike-findings.md`

**Interfaces:**
- Consumes: nothing
- Produces: a findings doc that later tasks read for the keyterm delimiter, the accepted audio content types, and the confirmed LLM model id.

- [ ] **Step 1: Add the bindings to `wrangler.jsonc`**

Add these three top-level keys alongside the existing `durable_objects` / `assets` blocks:

```jsonc
  // Workers AI: speech-to-text and the command-extraction LLM for the voice
  // assistant. Inference has no local emulation — `wrangler dev` bills the
  // real account.
  "ai": { "binding": "AI" },

  // Cost guardrail on /api/voice, which spends GPU time on an open endpoint.
  // Limits are per-colo and eventually consistent — permissive by design.
  "ratelimits": [
    { "name": "VOICE_LIMITER", "namespace_id": "1001", "simple": { "limit": 30, "period": 60 } }
  ],

  // Which STT provider /api/voice uses by default. Overridable per request
  // with ?stt= so the bench can force either.
  "vars": { "VOICE_STT": "nova3" },
```

`period` must be exactly `10` or `60`; other values are rejected at deploy.

- [ ] **Step 2: Regenerate the Worker types**

Run: `npm run cf-typegen`
Expected: `worker-configuration.d.ts` changes so `Env` now carries `AI: Ai`, `VOICE_LIMITER`, and `VOICE_STT: string`.

- [ ] **Step 3: Add the temporary spike route**

Create `src/server/spike.ts`:

```ts
/** TEMPORARY — deleted at the end of Task 1. Probes the three unknowns in the
 *  voice-assistant spec against real Workers AI. */
export async function handleSpike(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const probe = url.searchParams.get('probe')
  const form = await request.formData()
  const audio = form.get('audio')
  if (!(audio instanceof Blob)) return Response.json({ error: 'no audio' }, { status: 400 })

  const out: Record<string, unknown> = { contentType: audio.type, bytes: audio.size }

  if (probe === 'keyterm') {
    // Probe 1: can a list of keyterms travel through the single-string param?
    const delimiter = url.searchParams.get('delimiter') ?? ' '
    const keyterm = ['Настя', 'щит', 'трактир'].join(delimiter)
    out.result = await env.AI.run('@cf/deepgram/nova-3', {
      audio: { body: await audio.arrayBuffer(), contentType: audio.type },
      language: 'ru', numerals: true, smart_format: true, keyterm,
    })
  }
  if (probe === 'audio') {
    // Probe 2: do both providers accept this container as-is?
    out.nova = await env.AI.run('@cf/deepgram/nova-3', {
      audio: { body: await audio.arrayBuffer(), contentType: audio.type }, language: 'ru',
    })
    out.whisper = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
      audio: { body: await audio.arrayBuffer(), contentType: audio.type },
      language: 'ru', initial_prompt: 'Настя закрыла город со щитом.',
    })
  }
  if (probe === 'llm') {
    // Probe 3: does a reasoning model leak <think> past response_format?
    out.result = await env.AI.run('@cf/qwen/qwen3-30b-a3b-fp8', {
      messages: [
        { role: 'system', content: 'Extract scoring commands. Reply with JSON only.' },
        { role: 'user', content: 'розовый закрыл город на 6 клеток со щитом' },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          type: 'object',
          properties: {
            commands: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  players: { type: 'array', minItems: 1, items: { type: 'string', enum: ['p1', 'p2'] } },
                  kind: { type: 'string', enum: ['city', 'road'] },
                  tiles: { type: 'integer' },
                  pennants: { type: 'integer' },
                  completed: { type: 'boolean' },
                },
                required: ['players', 'kind'],
              },
            },
          },
          required: ['commands'],
        },
      },
    })
  }
  return Response.json(out)
}
```

In `src/server/index.ts`, add above the `env.ASSETS.fetch(request)` fallback:

```ts
    if (url.pathname === '/api/spike') return handleSpike(request, env)
```

and `import { handleSpike } from './spike'` at the top.

- [ ] **Step 4: Record the audio clips**

Record ~20 short phrases (RU and EN, mixing single-command, multi-player, and token utterances) on **both** an iPhone and an Android/Chrome device, using this page served over HTTPS or `localhost`:

```html
<button id="r">hold</button><a id="d">download</a>
<script>
let mr, chunks = []
r.onpointerdown = async () => {
  const s = await navigator.mediaDevices.getUserMedia({ audio: true })
  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : ''
  mr = new MediaRecorder(s, mime ? { mimeType: mime } : undefined)
  chunks = []
  mr.ondataavailable = (e) => chunks.push(e.data)
  mr.onstop = () => {
    const b = new Blob(chunks, { type: mr.mimeType })
    d.href = URL.createObjectURL(b); d.download = 'clip.' + (mr.mimeType.includes('mp4') ? 'm4a' : 'webm')
    d.textContent = mr.mimeType + ' — ' + b.size + 'B'
  }
  mr.start()
}
r.onpointerup = () => mr.stop()
</script>
```

Record in a **realistic setting** — several people at a table, phone lying flat. Quiet-room clips will overstate accuracy for both providers. Save them to `fixtures/audio/`.

- [ ] **Step 5: Deploy and run probe 1 — the keyterm delimiter**

```bash
npm run deploy
for d in '%20' ',' '%0A' '|'; do
  echo "--- delimiter: $d"
  curl -s -F "audio=@fixtures/audio/ru-01.webm" \
    "https://carcassonne.gankin.xyz/api/spike?probe=keyterm&delimiter=$d"
done
```

Record which delimiter (if any) makes all three terms take effect. If none does, retry with the legacy `keywords` parameter (comma-separated, `term:weight` intensifiers) by swapping `keyterm` for `keywords` in `spike.ts`. **If neither carries a list, Nova-3 loses its only advantage — record that, and Task 4's `terms` output becomes Whisper-only.**

- [ ] **Step 6: Run probe 2 — iOS audio containers**

```bash
curl -s -F "audio=@fixtures/audio/ios-01.m4a" "https://carcassonne.gankin.xyz/api/spike?probe=audio"
curl -s -F "audio=@fixtures/audio/ru-01.webm" "https://carcassonne.gankin.xyz/api/spike?probe=audio"
```

Record, per provider and per container, whether a transcript comes back or an error. If `audio/mp4` fails, Task 10 must transcode to `linear16` PCM in the browser before upload — note that in the findings.

- [ ] **Step 7: Run probe 3 — the LLM under `response_format`**

```bash
curl -s -F "audio=@fixtures/audio/ru-01.webm" "https://carcassonne.gankin.xyz/api/spike?probe=llm"
```

Record whether the response parses as clean JSON or carries a `<think>` block. If it leaks, re-run with `@cf/openai/gpt-oss-20b` and record which model Task 8 should use.

- [ ] **Step 8: Write the findings, remove the spike, commit**

Create `docs/superpowers/specs/2026-08-10-voice-assistant-spike-findings.md` recording, for each probe: the exact command run, the raw result, and the decision it locks in. Then delete `src/server/spike.ts` and its route and import from `src/server/index.ts`.

```bash
npm run build && npm run test:run
git add wrangler.jsonc worker-configuration.d.ts src/server/index.ts docs/superpowers/specs/ fixtures/audio
git commit -m "Add Workers AI + rate-limit bindings; record voice spike findings"
```

---

### Task 2: `src/voice/fields.ts` — the table that drives everything

**Files:**
- Create: `src/voice/fields.ts`
- Test: `src/voice/fields.test.ts`

**Interfaces:**
- Consumes: `ScoreDescriptor` from `src/types.ts`, `ExpansionId` from `src/expansions.ts`
- Produces: `VoiceKind`, `EnumOption`, `VoiceField`, `VoiceKindSpec`, `VOICE_KINDS`

- [ ] **Step 1: Write the failing test**

Create `src/voice/fields.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { VOICE_KINDS, type VoiceKind } from './fields'
import { EXPANSIONS, type ExpansionId } from '../expansions'

const EXPANSION_IDS = new Set<ExpansionId>(EXPANSIONS.map((e) => e.id))

describe('VOICE_KINDS', () => {
  it('excludes the reducer-produced descriptors', () => {
    const kinds = Object.keys(VOICE_KINDS) as VoiceKind[]
    expect(kinds).not.toContain('gold')
    expect(kinds).not.toContain('goodsBonus')
  })

  it('offers every other descriptor kind plus token', () => {
    const kinds = Object.keys(VOICE_KINDS)
    for (const k of ['road', 'city', 'cloister', 'garden', 'abbey', 'field',
                     'castle', 'message', 'circus', 'acrobats', 'ringmaster',
                     'fairy', 'manual', 'token']) {
      expect(kinds).toContain(k)
    }
  })

  it('only ever gates on a real expansion id', () => {
    for (const spec of Object.values(VOICE_KINDS)) {
      if (spec.requires) expect(EXPANSION_IDS).toContain(spec.requires)
      for (const f of spec.fields) {
        if (f.requires) expect(EXPANSION_IDS).toContain(f.requires)
        if (f.type === 'enum') {
          for (const o of f.options) {
            if (o.requires) expect(EXPANSION_IDS).toContain(o.requires)
          }
        }
      }
    }
  })

  it('gives every int field a sane range', () => {
    for (const spec of Object.values(VOICE_KINDS)) {
      for (const f of spec.fields) {
        if (f.type === 'int') expect(f.min).toBeLessThanOrEqual(f.max)
      }
    }
  })

  it('marks token as the only counter-only kind', () => {
    const tokenish = Object.entries(VOICE_KINDS).filter(([, s]) => s.effect === 'token')
    expect(tokenish.map(([k]) => k)).toEqual(['token'])
  })

  it('gates each token type behind its own expansion', () => {
    const field = VOICE_KINDS.token.fields.find((f) => f.key === 'token')
    expect(field?.type).toBe('enum')
    if (field?.type !== 'enum') throw new Error('unreachable')
    expect(field.options).toEqual([
      { value: 'wine', requires: 'tradersBuilders' },
      { value: 'grain', requires: 'tradersBuilders' },
      { value: 'cloth', requires: 'tradersBuilders' },
      { value: 'gold', requires: 'goldMines' },
    ])
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/voice/fields.test.ts`
Expected: FAIL — `Failed to resolve import "./fields"`.

- [ ] **Step 3: Write the implementation**

Create `src/voice/fields.ts`:

```ts
import type { ScoreDescriptor } from '../types'
import type { ExpansionId } from '../expansions'

/**
 * Every intent the voice assistant can express, and the fields each one
 * carries. This single table drives three things — the JSON Schema handed to
 * the LLM, the validation in `normalize.ts`, and the inline editors on the
 * confirmation card — so a future expansion is one entry here plus its terms,
 * exactly as `EXPANSIONS` already drives the picker and the gating.
 */
export type VoiceKind =
  // `gold` and `goodsBonus` are excluded on purpose: those descriptors exist in
  // the log but are produced by the reducer's end-of-game payouts, never named
  // by a speaker.
  | Exclude<ScoreDescriptor['kind'], 'gold' | 'goodsBonus'>
  // Hands a player trade goods or ingots. Moves a counter, scores nothing.
  | 'token'

export interface EnumOption {
  value: string | number
  /** Gate this single option, independently of the field and the kind. */
  requires?: ExpansionId
}

interface FieldBase {
  key: string
  /** Gate this field. A gated-off field is absent from the schema and the
   *  editors, and `normalize.ts` supplies the descriptor's default. */
  requires?: ExpansionId
}

export type VoiceField =
  | (FieldBase & { type: 'int'; min: number; max: number })
  | (FieldBase & { type: 'bool' })
  | (FieldBase & { type: 'enum'; options: readonly EnumOption[] })

export interface VoiceKindSpec {
  /** Absent = a scoring kind. `token` marks the counter-only kind. */
  effect?: 'token'
  requires?: ExpansionId
  fields: readonly VoiceField[]
}

/** The mage/witch rides on roads and cities alike. */
const MAGIC: VoiceField = {
  key: 'magic', type: 'enum', requires: 'mageWitch',
  options: [{ value: 'none' }, { value: 'mage' }, { value: 'witch' }],
}

export const VOICE_KINDS: Record<VoiceKind, VoiceKindSpec> = {
  road: {
    fields: [
      { key: 'tiles', type: 'int', min: 1, max: 50 },
      { key: 'completed', type: 'bool' },
      { key: 'inn', type: 'bool', requires: 'innsCathedrals' },
      MAGIC,
    ],
  },
  city: {
    fields: [
      { key: 'tiles', type: 'int', min: 1, max: 50 },
      { key: 'pennants', type: 'int', min: 0, max: 50 },
      { key: 'completed', type: 'bool' },
      { key: 'cathedral', type: 'bool', requires: 'innsCathedrals' },
      MAGIC,
    ],
  },
  cloister: {
    fields: [
      { key: 'surrounding', type: 'int', min: 0, max: 8 },
      { key: 'completed', type: 'bool' },
    ],
  },
  garden: {
    requires: 'abbot',
    fields: [{ key: 'surrounding', type: 'int', min: 0, max: 8 }],
  },
  abbey: {
    requires: 'abbeyMayor',
    fields: [
      { key: 'surrounding', type: 'int', min: 0, max: 8 },
      { key: 'completed', type: 'bool' },
    ],
  },
  field: {
    fields: [
      { key: 'cities', type: 'int', min: 0, max: 30 },
      { key: 'pig', type: 'bool', requires: 'tradersBuilders' },
      { key: 'castles', type: 'int', min: 0, max: 10, requires: 'bridgesCastlesBazaars' },
      {
        key: 'mode', type: 'enum', requires: 'abbeyMayor',
        options: [{ value: 'farmer' }, { value: 'barn' }, { value: 'barnCut' }],
      },
    ],
  },
  castle: {
    requires: 'bridgesCastlesBazaars',
    fields: [{ key: 'value', type: 'int', min: 1, max: 50 }],
  },
  message: {
    requires: 'messages',
    fields: [{ key: 'points', type: 'int', min: 1, max: 100 }],
  },
  circus: {
    requires: 'circus',
    fields: [
      {
        key: 'animal', type: 'enum',
        options: [
          { value: 'elephant' }, { value: 'tiger' }, { value: 'bear' },
          { value: 'seal' }, { value: 'monkey' }, { value: 'flea' },
        ],
      },
      { key: 'meeples', type: 'int', min: 1, max: 20 },
    ],
  },
  acrobats: {
    requires: 'circus',
    fields: [{ key: 'count', type: 'int', min: 1, max: 20 }],
  },
  ringmaster: {
    requires: 'circus',
    fields: [{ key: 'tiles', type: 'int', min: 1, max: 20 }],
  },
  fairy: {
    requires: 'princessDragon',
    fields: [{ key: 'bonus', type: 'enum', options: [{ value: 1 }, { value: 3 }] }],
  },
  manual: {
    fields: [{ key: 'amount', type: 'int', min: -100, max: 100 }],
  },
  token: {
    effect: 'token',
    fields: [
      {
        key: 'token', type: 'enum',
        options: [
          { value: 'wine', requires: 'tradersBuilders' },
          { value: 'grain', requires: 'tradersBuilders' },
          { value: 'cloth', requires: 'tradersBuilders' },
          { value: 'gold', requires: 'goldMines' },
        ],
      },
      { key: 'count', type: 'int', min: 1, max: 20 },
    ],
  },
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/voice/fields.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
npm run build && npm run test:run
git add src/voice/fields.ts src/voice/fields.test.ts
git commit -m "Add VOICE_KINDS — the field table driving voice schema, validation and editors"
```

---

### Task 3: `src/voice/context.ts` — the state slice the pipeline needs

**Files:**
- Create: `src/voice/context.ts`
- Test: `src/voice/context.test.ts`

**Interfaces:**
- Consumes: `GameState` from `src/types.ts`, `DEFAULT_COLORS`/`ColorKey` from `src/colors.ts`, `EXPANSIONS`/`ExpansionId` from `src/expansions.ts`, `Lang` from `src/i18n.ts` (type-only)
- Produces: `VoicePlayerRef`, `VoiceContext`, `buildVoiceContext(state, lang)`, `playerRefs(state)`, `activeExpansions(state)`

- [ ] **Step 1: Write the failing test**

Create `src/voice/context.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { activeExpansions, buildVoiceContext, playerRefs } from './context'
import type { GameState, Player } from '../types'
import { emptyGoods } from '../types'
import { BASE_ONLY } from '../expansions'

const player = (id: string, name: string, color: string): Player => ({
  id, name, color, score: 0, goods: emptyGoods(), gold: 0,
})

const game = (players: Player[], over: Partial<GameState> = {}): GameState => ({
  players, log: [], started: true, endgame: false,
  expansions: { ...BASE_ONLY }, ...over,
} as GameState)

describe('buildVoiceContext', () => {
  it('assigns short sequential refs, not the real player ids', () => {
    const ctx = buildVoiceContext(game([
      player('a1b2c3', 'Настя', '#E86AA6'),
      player('d4e5f6', 'Женя', '#2C6FD3'),
    ]), 'ru')
    expect(ctx.players.map((p) => p.ref)).toEqual(['p1', 'p2'])
    expect(JSON.stringify(ctx)).not.toContain('a1b2c3')
  })

  it('resolves a palette hex to its color key, case-insensitively', () => {
    const ctx = buildVoiceContext(game([player('a', 'Настя', '#e86aa6')]), 'ru')
    expect(ctx.players[0].color).toBe('pink')
  })

  it('gives a custom hex no color key, so only the name can address them', () => {
    const ctx = buildVoiceContext(game([player('a', 'Настя', '#123456')]), 'ru')
    expect(ctx.players[0].color).toBeNull()
  })

  it('lists only the active expansions', () => {
    const ctx = buildVoiceContext(
      game([player('a', 'A', '#D33A2C')], {
        expansions: { ...BASE_ONLY, innsCathedrals: true, circus: true },
      }), 'en')
    expect(ctx.expansions).toEqual(['innsCathedrals', 'circus'])
  })

  it('carries lang and endgame through', () => {
    const ctx = buildVoiceContext(game([player('a', 'A', '#D33A2C')], { endgame: true }), 'ru')
    expect(ctx.lang).toBe('ru')
    expect(ctx.endgame).toBe(true)
  })
})

describe('playerRefs', () => {
  it('maps refs back to real ids in the same order buildVoiceContext used', () => {
    const state = game([player('a1', 'A', '#D33A2C'), player('b2', 'B', '#2C6FD3')])
    expect(playerRefs(state).get('p2')).toBe('b2')
  })
})

describe('activeExpansions', () => {
  it('agrees exactly with what buildVoiceContext puts in the context', () => {
    const state = game([player('a', 'A', '#D33A2C')], {
      expansions: { ...BASE_ONLY, circus: true, abbot: true },
    })
    expect(activeExpansions(state)).toEqual(buildVoiceContext(state, 'en').expansions)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/voice/context.test.ts`
Expected: FAIL — `Failed to resolve import "./context"`.

- [ ] **Step 3: Write the implementation**

Create `src/voice/context.ts`:

```ts
import type { GameState } from '../types'
import type { Lang } from '../i18n'
import { DEFAULT_COLORS, type ColorKey } from '../colors'
import { EXPANSIONS, type ExpansionId } from '../expansions'

export interface VoicePlayerRef {
  /** A short synthetic handle (`p1`…`pN`), not the real uid. Cheaper as a
   *  schema enum value, and nothing local leaks into the request. */
  ref: string
  name: string
  /** Null when the player picked a custom hex outside the palette — they can
   *  then only be addressed by name. */
  color: ColorKey | null
}

/** The slice of GameState the STT vocabulary and the response schema need. */
export interface VoiceContext {
  lang: Lang
  endgame: boolean
  players: VoicePlayerRef[]
  expansions: ExpansionId[]
}

const refFor = (index: number) => `p${index + 1}`

const colorKeyOf = (hex: string): ColorKey | null =>
  DEFAULT_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.key ?? null

/**
 * The active expansions, ordered by `EXPANSIONS` so the prompt and the schema
 * are byte-stable across requests. Shared with `normalize.ts` so the gating it
 * validates against can never drift from the gating the model was given.
 */
export function activeExpansions(state: GameState): ExpansionId[] {
  return EXPANSIONS.filter((e) => state.expansions[e.id]).map((e) => e.id)
}

export function buildVoiceContext(state: GameState, lang: Lang): VoiceContext {
  return {
    lang,
    endgame: Boolean(state.endgame),
    players: state.players.map((p, i) => ({
      ref: refFor(i), name: p.name, color: colorKeyOf(p.color),
    })),
    expansions: activeExpansions(state),
  }
}

/** The inverse of `buildVoiceContext`'s ref assignment. Kept here so the two
 *  can never drift apart. */
export function playerRefs(state: GameState): Map<string, string> {
  return new Map(state.players.map((p, i) => [refFor(i), p.id]))
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/voice/context.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
npm run build && npm run test:run
git add src/voice/context.ts src/voice/context.test.ts
git commit -m "Add VoiceContext — the state slice the vocabulary and schema derive from"
```

---

### Task 4: `src/voice/terms.ts` + `src/voice/vocabulary.ts` — the STT vocabulary

This is the task the whole design hangs on. Two output shapes because the two providers consume text differently: Deepgram `keyterm` takes a list of up to 500 tokens; Whisper `initial_prompt` takes prose, caps at **224 tokens, and on overflow keeps only the trailing 224 — silently**. Getting the trim direction backwards would discard exactly the terms that matter.

**Files:**
- Create: `src/voice/terms.ts`
- Create: `src/voice/vocabulary.ts`
- Test: `src/voice/vocabulary.test.ts`

**Interfaces:**
- Consumes: `VoiceContext` from Task 3, `VOICE_KINDS`/`VoiceKind` from Task 2
- Produces: `KIND_TERMS`, `FIELD_TERMS`, `TOKEN_TERMS`, `COLOR_TERMS`, `BASE_KINDS`; `Vocabulary`, `estimateTokens(s)`, `buildVocabulary(ctx)`, `KEYTERM_BUDGET`, `PROMPT_BUDGET`

- [ ] **Step 1: Write the failing test**

Create `src/voice/vocabulary.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { buildVocabulary, estimateTokens, PROMPT_BUDGET } from './vocabulary'
import type { VoiceContext } from './context'

const ctx = (over: Partial<VoiceContext> = {}): VoiceContext => ({
  lang: 'ru', endgame: false,
  players: [{ ref: 'p1', name: 'Настя', color: 'pink' }],
  expansions: [], ...over,
})

describe('estimateTokens', () => {
  it('counts Cyrillic more expensively than Latin', () => {
    expect(estimateTokens('абвгдеёжзи')).toBeGreaterThan(estimateTokens('abcdefghij'))
  })
  it('is zero for the empty string', () => {
    expect(estimateTokens('')).toBe(0)
  })
})

describe('buildVocabulary', () => {
  it('puts player names first in terms — they are the most fragile', () => {
    expect(buildVocabulary(ctx()).terms[0]).toBe('Настя')
  })

  it('includes the color words of colors actually in play', () => {
    expect(buildVocabulary(ctx()).terms).toContain('розовый')
  })

  it('omits expansion terms when the expansion is off', () => {
    expect(buildVocabulary(ctx()).terms).not.toContain('трактир')
  })

  it('includes expansion terms and their synonyms when it is on', () => {
    const t = buildVocabulary(ctx({ expansions: ['innsCathedrals'] })).terms
    expect(t).toContain('трактир')
    expect(t).toContain('таверна')
  })

  it('includes token nouns only for the expansion that provides them', () => {
    expect(buildVocabulary(ctx({ expansions: ['goldMines'] })).terms).toContain('слиток')
    expect(buildVocabulary(ctx({ expansions: ['goldMines'] })).terms).not.toContain('бочка')
    expect(buildVocabulary(ctx({ expansions: ['tradersBuilders'] })).terms).toContain('бочка')
  })

  it('always includes the base-game feature nouns', () => {
    expect(buildVocabulary(ctx()).terms).toContain('дорога')
  })

  it('switches language wholesale', () => {
    const t = buildVocabulary(ctx({ lang: 'en', players: [{ ref: 'p1', name: 'Alice', color: 'pink' }] })).terms
    expect(t).toContain('pink')
    expect(t).toContain('road')
    expect(t).not.toContain('дорога')
  })

  it('drops the LOWEST-priority terms when over the keyterm budget', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      ref: `p${i + 1}`, name: `Игрок${i}`, color: null,
    }))
    const v = buildVocabulary(ctx({ players: many }))
    expect(v.terms).toContain('Игрок0')       // highest priority survives
    expect(v.terms).not.toContain('дорога')   // lowest priority dropped
  })

  it('trims the prompt from the FRONT, because Whisper keeps only the tail', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      ref: `p${i + 1}`, name: `Игрок${i}`, color: null,
    }))
    const v = buildVocabulary(ctx({ players: many }))
    expect(estimateTokens(v.prompt)).toBeLessThanOrEqual(PROMPT_BUDGET)
    // Highest-priority items are emitted last so the surviving tail holds them.
    expect(v.prompt).toContain('Игрок0')
  })

  it('produces a prompt that reads as a sentence, not a comma list', () => {
    expect(buildVocabulary(ctx()).prompt.trimEnd().endsWith('.')).toBe(true)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/voice/vocabulary.test.ts`
Expected: FAIL — `Failed to resolve import "./vocabulary"`.

- [ ] **Step 3: Write the term tables**

Create `src/voice/terms.ts`:

```ts
import type { Lang } from '../i18n'
import type { ColorKey } from '../colors'
import type { VoiceKind } from './fields'

/**
 * Spoken terms for the STT vocabulary. Deliberately SEPARATE from the display
 * strings in `i18n.ts`: the UI needs exactly one canonical term per concept,
 * whereas speech needs every synonym a player might actually use ("таверна"
 * and "трактир", "герб" and "щит"). Reusing the display strings would quietly
 * narrow what the models can hear.
 *
 * This module must stay free of value imports from `i18n.ts` — that file pulls
 * in React, which the Worker cannot load.
 */

type Terms = Record<Lang, string[]>

/** Kinds that are always available — the base game. */
export const BASE_KINDS: VoiceKind[] = ['road', 'city', 'cloister', 'field', 'manual', 'token']

export const COLOR_TERMS: Record<ColorKey, Terms> = {
  red: { ru: ['красный'], en: ['red'] },
  blue: { ru: ['синий', 'голубой'], en: ['blue'] },
  yellow: { ru: ['жёлтый', 'желтый'], en: ['yellow'] },
  green: { ru: ['зелёный', 'зеленый'], en: ['green'] },
  black: { ru: ['чёрный', 'черный'], en: ['black'] },
  pink: { ru: ['розовый'], en: ['pink'] },
  gray: { ru: ['серый'], en: ['gray', 'grey'] },
}

export const KIND_TERMS: Partial<Record<VoiceKind, Terms>> = {
  road: { ru: ['дорога'], en: ['road'] },
  city: { ru: ['город'], en: ['city'] },
  cloister: { ru: ['монастырь'], en: ['monastery', 'cloister'] },
  field: { ru: ['поле', 'крестьянин', 'фермер'], en: ['field', 'farmer'] },
  garden: { ru: ['сад'], en: ['garden'] },
  abbey: { ru: ['аббатство'], en: ['abbey'] },
  castle: { ru: ['замок'], en: ['castle'] },
  message: { ru: ['послание', 'письмо'], en: ['message'] },
  circus: { ru: ['шапито', 'цирк'], en: ['big top', 'circus'] },
  acrobats: { ru: ['акробаты', 'канатоходцы'], en: ['acrobats'] },
  ringmaster: { ru: ['шпрехшталмейстер', 'конферансье'], en: ['ringmaster'] },
  fairy: { ru: ['фея'], en: ['fairy'] },
}

/** Terms for modifier FIELDS, keyed `<kind>.<field>` or `<field>` when shared. */
export const FIELD_TERMS: Record<string, Terms> = {
  'city.pennants': { ru: ['щит', 'герб'], en: ['coat of arms', 'pennant', 'shield'] },
  'road.inn': { ru: ['трактир', 'таверна'], en: ['inn', 'tavern'] },
  'city.cathedral': { ru: ['собор'], en: ['cathedral'] },
  'field.pig': { ru: ['свинья'], en: ['pig'] },
  'field.mode': { ru: ['амбар'], en: ['barn'] },
  magic: { ru: ['маг', 'волшебник', 'ведьма'], en: ['mage', 'witch'] },
  completed: { ru: ['закрыл', 'закрыт', 'достроил'], en: ['completed', 'finished', 'closed'] },
}

export const TOKEN_TERMS: Record<string, Terms> = {
  wine: { ru: ['вино', 'бочка'], en: ['wine', 'barrel'] },
  grain: { ru: ['зерно', 'пшеница'], en: ['grain', 'wheat'] },
  cloth: { ru: ['ткань', 'сукно'], en: ['cloth'] },
  gold: { ru: ['золото', 'слиток'], en: ['gold', 'ingot'] },
}
```

- [ ] **Step 4: Write the vocabulary builder**

Create `src/voice/vocabulary.ts`:

```ts
import type { VoiceContext } from './context'
import { VOICE_KINDS, type VoiceKind } from './fields'
import { BASE_KINDS, COLOR_TERMS, FIELD_TERMS, KIND_TERMS, TOKEN_TERMS } from './terms'

/** Deepgram `keyterm` accepts up to 500 tokens across all terms. */
export const KEYTERM_BUDGET = 500
/** Whisper's prompt window is 224 tokens — and on overflow it keeps the TAIL. */
export const PROMPT_BUDGET = 224

export interface Vocabulary {
  /** Discrete terms, most valuable FIRST. Feeds Deepgram `keyterm`. */
  terms: string[]
  /** One natural sentence, most valuable tokens LAST. Feeds Whisper
   *  `initial_prompt`, which keeps only the trailing 224 tokens. */
  prompt: string
}

/**
 * No tokenizer is available at the edge, so approximate: Cyrillic runs about
 * 2.5 characters per token, Latin about 4. Deliberately over-counts so the
 * cap is never breached.
 */
export function estimateTokens(s: string): number {
  let cyrillic = 0
  for (const ch of s) if (ch >= 'Ѐ' && ch <= 'ӿ') cyrillic += 1
  const latin = s.length - cyrillic
  return Math.ceil(cyrillic / 2.5 + latin / 4)
}

const active = (ctx: VoiceContext, requires?: string) =>
  !requires || ctx.expansions.includes(requires as never)

/**
 * Terms in DESCENDING priority. Player names lead because they are arbitrary
 * proper nouns — the most likely to be misheard and the most damaging to get
 * wrong. Base-game nouns trail because the models already have strong priors
 * for them, so they are the cheapest thing to lose.
 */
function orderedTerms(ctx: VoiceContext): string[] {
  const { lang } = ctx
  const out: string[] = []
  const push = (t?: { en: string[]; ru: string[] }) => { if (t) out.push(...t[lang]) }

  // 1. Player names, verbatim.
  for (const p of ctx.players) out.push(p.name)

  // 2. Expansion-specific nouns — kinds, fields and token types, each gated.
  for (const [kind, spec] of Object.entries(VOICE_KINDS) as [VoiceKind, typeof VOICE_KINDS[VoiceKind]][]) {
    if (BASE_KINDS.includes(kind)) continue
    if (!active(ctx, spec.requires)) continue
    push(KIND_TERMS[kind])
  }
  for (const [kind, spec] of Object.entries(VOICE_KINDS) as [VoiceKind, typeof VOICE_KINDS[VoiceKind]][]) {
    if (!active(ctx, spec.requires)) continue
    for (const f of spec.fields) {
      if (!active(ctx, f.requires)) continue
      push(FIELD_TERMS[`${kind}.${f.key}`] ?? FIELD_TERMS[f.key])
      if (f.type === 'enum' && kind === 'token') {
        for (const o of f.options) {
          if (active(ctx, o.requires)) push(TOKEN_TERMS[String(o.value)])
        }
      }
    }
  }

  // 3. Color words of the colors actually in play.
  for (const p of ctx.players) if (p.color) push(COLOR_TERMS[p.color])

  // 4. Base-game feature nouns — strong priors, dropped first.
  for (const kind of BASE_KINDS) push(KIND_TERMS[kind])

  return [...new Set(out)]
}

export function buildVocabulary(ctx: VoiceContext): Vocabulary {
  const ordered = orderedTerms(ctx)

  // `terms` keeps the head: drop the LOWEST-priority entries at the tail.
  const terms: string[] = []
  let used = 0
  for (const t of ordered) {
    const cost = estimateTokens(t) + 1
    if (used + cost > KEYTERM_BUDGET) break
    terms.push(t)
    used += cost
  }

  // `prompt` keeps the TAIL, because Whisper discards the head. So emit in
  // ASCENDING priority and trim from the front.
  const ascending = [...ordered].reverse()
  const sentence = (list: string[]) => `${list.join(', ')}.`
  let start = 0
  while (start < ascending.length && estimateTokens(sentence(ascending.slice(start))) > PROMPT_BUDGET) {
    start += 1
  }
  return { terms, prompt: sentence(ascending.slice(start)) }
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run src/voice/vocabulary.test.ts`
Expected: PASS, 12 tests.

- [ ] **Step 6: Commit**

```bash
npm run build && npm run test:run
git add src/voice/terms.ts src/voice/vocabulary.ts src/voice/vocabulary.test.ts
git commit -m "Build the STT vocabulary from game state, in both provider shapes"
```

---

### Task 5: `src/voice/schema.ts` — a JSON Schema generated from the live game

Constrained decoding turns the schema into a hard guarantee, so gating belongs here rather than in prose the model may ignore.

**Files:**
- Create: `src/voice/schema.ts`
- Test: `src/voice/schema.test.ts`

**Interfaces:**
- Consumes: `VoiceContext` (Task 3), `VOICE_KINDS`/`VoiceField`/`VoiceKind` (Task 2)
- Produces: `RawCommand`, `activeKinds(expansions)`, `activeFields(kind, expansions)`, `buildResponseSchema(ctx)`

- [ ] **Step 1: Write the failing test**

Create `src/voice/schema.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { activeFields, activeKinds, buildResponseSchema } from './schema'
import type { VoiceContext } from './context'

const ctx = (over: Partial<VoiceContext> = {}): VoiceContext => ({
  lang: 'ru', endgame: false,
  players: [
    { ref: 'p1', name: 'Настя', color: 'pink' },
    { ref: 'p2', name: 'Женя', color: 'blue' },
  ],
  expansions: [], ...over,
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const props = (s: object): any => (s as any).properties.commands.items.properties

describe('activeKinds', () => {
  it('offers the base kinds when no expansion is on', () => {
    expect(activeKinds([])).toEqual(['road', 'city', 'cloister', 'field', 'manual'])
  })
  it('adds a kind when its expansion turns on', () => {
    expect(activeKinds(['bridgesCastlesBazaars'])).toContain('castle')
  })
  it('drops token entirely when every token type is gated off', () => {
    expect(activeKinds([])).not.toContain('token')
  })
  it('keeps token when only one of its providers is on', () => {
    expect(activeKinds(['goldMines'])).toContain('token')
  })
})

describe('activeFields', () => {
  it('omits a gated-off field', () => {
    expect(activeFields('road', []).map((f) => f.key)).toEqual(['tiles', 'completed'])
  })
  it('includes it once the expansion is on', () => {
    expect(activeFields('road', ['innsCathedrals']).map((f) => f.key))
      .toEqual(['tiles', 'completed', 'inn'])
  })
})

describe('buildResponseSchema', () => {
  it('enumerates the actual roster refs', () => {
    expect(props(buildResponseSchema(ctx())).players.items.enum).toEqual(['p1', 'p2'])
  })

  it('requires at least one player', () => {
    expect(props(buildResponseSchema(ctx())).players.minItems).toBe(1)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((buildResponseSchema(ctx()) as any).properties.commands.items.required)
      .toEqual(['players', 'kind'])
  })

  it('omits a disabled expansion kind and its fields entirely', () => {
    const p = props(buildResponseSchema(ctx()))
    expect(p.kind.enum).not.toContain('castle')
    expect(p).not.toHaveProperty('cathedral')
  })

  it('includes them once enabled', () => {
    const p = props(buildResponseSchema(ctx({ expansions: ['innsCathedrals'] })))
    expect(p).toHaveProperty('cathedral')
    expect(p.cathedral).toEqual({ type: 'boolean' })
  })

  it('gates individual token enum values', () => {
    const p = props(buildResponseSchema(ctx({ expansions: ['goldMines'] })))
    expect(p.token.enum).toEqual(['gold'])
  })

  it('merges a field shared by two kinds without duplicating it', () => {
    const p = props(buildResponseSchema(ctx({ expansions: ['abbot'] })))
    expect(p.surrounding).toEqual({ type: 'integer' })
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/voice/schema.test.ts`
Expected: FAIL — `Failed to resolve import "./schema"`.

- [ ] **Step 3: Write the implementation**

Create `src/voice/schema.ts`:

```ts
import type { ExpansionId } from '../expansions'
import type { VoiceContext } from './context'
import { VOICE_KINDS, type VoiceField, type VoiceKind } from './fields'

/** One command exactly as the model emitted it — validated only by the schema. */
export interface RawCommand {
  players?: unknown
  kind?: unknown
  [field: string]: unknown
}

const on = (expansions: ExpansionId[], requires?: ExpansionId) =>
  !requires || expansions.includes(requires)

/** The fields of `kind` that survive the active expansion set. */
export function activeFields(kind: VoiceKind, expansions: ExpansionId[]): VoiceField[] {
  return VOICE_KINDS[kind].fields
    .filter((f) => on(expansions, f.requires))
    .map((f) => {
      if (f.type !== 'enum') return f
      return { ...f, options: f.options.filter((o) => on(expansions, o.requires)) }
    })
    // An enum whose every option is gated off carries no information.
    .filter((f) => f.type !== 'enum' || f.options.length > 0)
}

/**
 * The kinds that survive the active expansion set. A kind is dropped when its
 * own expansion is off, or when gating leaves one of its enum fields empty —
 * `token` with neither Traders & Builders nor Gold Mines has nothing to hand out.
 */
export function activeKinds(expansions: ExpansionId[]): VoiceKind[] {
  return (Object.keys(VOICE_KINDS) as VoiceKind[]).filter((kind) => {
    if (!on(expansions, VOICE_KINDS[kind].requires)) return false
    const kept = activeFields(kind, expansions)
    const enums = VOICE_KINDS[kind].fields.filter((f) => f.type === 'enum')
    return kept.filter((f) => f.type === 'enum').length === enums.filter(
      (f) => f.type === 'enum' && on(expansions, f.requires)).length
  })
}

const jsonType = (f: VoiceField): object => {
  if (f.type === 'int') return { type: 'integer' }
  if (f.type === 'bool') return { type: 'boolean' }
  return { type: typeof f.options[0].value === 'number' ? 'integer' : 'string',
           enum: f.options.map((o) => o.value) }
}

/**
 * A flat command object with a `kind` discriminator and the union of every
 * active field, rather than a nested oneOf/anyOf: small models under
 * constrained decoding handle a flat schema far more reliably. `normalize.ts`
 * narrows it back to the real ScoreDescriptor union.
 */
export function buildResponseSchema(ctx: VoiceContext): object {
  const kinds = activeKinds(ctx.expansions)
  const properties: Record<string, object> = {
    players: {
      type: 'array', minItems: 1,
      items: { type: 'string', enum: ctx.players.map((p) => p.ref) },
    },
    kind: { type: 'string', enum: kinds },
  }
  for (const kind of kinds) {
    for (const f of activeFields(kind, ctx.expansions)) {
      // Fields shared by several kinds (`tiles`, `completed`, `surrounding`)
      // collapse to one property — they always carry the same JSON type.
      properties[f.key] ??= jsonType(f)
    }
  }
  return {
    type: 'object',
    properties: {
      commands: {
        type: 'array',
        items: { type: 'object', properties, required: ['players', 'kind'] },
      },
    },
    required: ['commands'],
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/voice/schema.test.ts`
Expected: PASS, 12 tests.

- [ ] **Step 5: Commit**

```bash
npm run build && npm run test:run
git add src/voice/schema.ts src/voice/schema.test.ts
git commit -m "Generate the LLM response schema from live game state"
```

---

### Task 6: `src/voice/normalize.ts` — the safety net

Fed model output, so it treats every input as hostile: pure, total, never throws. Out-of-range integers are **rejected, not clamped** — a clamped "город на 500 клеток" would silently become a plausible-looking wrong score.

**Files:**
- Create: `src/voice/normalize.ts`
- Test: `src/voice/normalize.test.ts`

**Interfaces:**
- Consumes: `playerRefs`/`activeExpansions` (Task 3), `activeFields`/`activeKinds` (Task 5), `VOICE_KINDS` (Task 2), all of `src/scoring.ts`
- Produces: `NormalizedCommand`, `RejectReason`, `NormalizeResult`, `normalizeCommands(raw, state)`, `amountOf(desc)` (Task 12 reuses it to rescore an edited row)

- [ ] **Step 1: Write the failing test**

Create `src/voice/normalize.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { normalizeCommands } from './normalize'
import type { GameState, Player } from '../types'
import { emptyGoods } from '../types'
import { BASE_ONLY } from '../expansions'

const player = (id: string, name: string): Player => ({
  id, name, color: '#E86AA6', score: 0, goods: emptyGoods(), gold: 0,
})

const game = (over: Partial<GameState> = {}): GameState => ({
  players: [player('a', 'Настя'), player('b', 'Женя')],
  log: [], started: true, endgame: false, expansions: { ...BASE_ONLY }, ...over,
} as GameState)

const run = (commands: unknown[], state = game()) =>
  normalizeCommands({ commands }, state)

describe('normalizeCommands', () => {
  it('resolves refs to real player ids and scores via scoring.ts', () => {
    const r = run([{ players: ['p1'], kind: 'city', tiles: 6, pennants: 1, completed: true }])
    expect(r.rejected).toEqual([])
    expect(r.commands).toEqual([
      { action: 'score', playerIds: ['a'],
        desc: { kind: 'city', tiles: 6, pennants: 1, completed: true, cathedral: false, magic: 'none' },
        amount: 14 },
    ])
  })

  it('keeps a multi-player command as one entry with both ids', () => {
    const r = run([{ players: ['p1', 'p2'], kind: 'road', tiles: 8, completed: true }])
    expect(r.commands[0]).toMatchObject({ playerIds: ['a', 'b'], amount: 8 })
  })

  it('defaults completed from the endgame flag', () => {
    expect(run([{ players: ['p1'], kind: 'road', tiles: 3 }]).commands[0])
      .toMatchObject({ desc: { completed: true } })
    expect(run([{ players: ['p1'], kind: 'road', tiles: 3 }], game({ endgame: true })).commands[0])
      .toMatchObject({ desc: { completed: false } })
  })

  it('supplies defaults for fields gated off by expansions', () => {
    expect(run([{ players: ['p1'], kind: 'field', cities: 2 }]).commands[0])
      .toMatchObject({ desc: { kind: 'field', cities: 2, pig: false, castles: 0, mode: 'farmer' }, amount: 6 })
  })

  it('drops a field the model volunteered for a disabled expansion', () => {
    const r = run([{ players: ['p1'], kind: 'road', tiles: 4, completed: true, inn: true }])
    expect(r.commands[0]).toMatchObject({ desc: { inn: false }, amount: 4 })
  })

  it('honours a field once its expansion is on', () => {
    const state = game({ expansions: { ...BASE_ONLY, innsCathedrals: true } })
    const r = run([{ players: ['p1'], kind: 'road', tiles: 4, completed: true, inn: true }], state)
    expect(r.commands[0]).toMatchObject({ amount: 8 })
  })

  it('builds a TokenDelta with no amount for the token kind', () => {
    const state = game({ expansions: { ...BASE_ONLY, tradersBuilders: true } })
    const r = run([{ players: ['p1', 'p2'], kind: 'token', token: 'wine', count: 2 }], state)
    expect(r.commands).toEqual([
      { action: 'tokens', playerIds: ['a', 'b'], delta: { wine: 2 } },
    ])
  })

  it('rejects a token type whose expansion is off', () => {
    const state = game({ expansions: { ...BASE_ONLY, tradersBuilders: true } })
    const r = run([{ players: ['p1'], kind: 'token', token: 'gold', count: 1 }], state)
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('out-of-range')
  })

  it('rejects an unknown player ref', () => {
    const r = run([{ players: ['p9'], kind: 'road', tiles: 3 }])
    expect(r.rejected[0].reason).toBe('unknown-player')
  })

  it('rejects a command naming nobody', () => {
    expect(run([{ players: [], kind: 'road', tiles: 3 }]).rejected[0].reason).toBe('no-player')
  })

  it.each([
    ['negative tiles', { players: ['p1'], kind: 'road', tiles: -2 }],
    ['tiles over the cap', { players: ['p1'], kind: 'road', tiles: 500 }],
    ['pennants over tiles', { players: ['p1'], kind: 'city', tiles: 2, pennants: 5 }],
    ['zero token count', { players: ['p1'], kind: 'token', token: 'wine', count: 0 }],
    ['negative token count', { players: ['p1'], kind: 'token', token: 'wine', count: -3 }],
    ['zero manual amount', { players: ['p1'], kind: 'manual', amount: 0 }],
    ['fractional tiles', { players: ['p1'], kind: 'road', tiles: 2.5 }],
  ])('rejects %s as out-of-range', (_label, cmd) => {
    const state = game({ expansions: { ...BASE_ONLY, tradersBuilders: true } })
    const r = run([cmd], state)
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('out-of-range')
  })

  it.each([
    ['a disabled kind', { players: ['p1'], kind: 'castle', value: 5 }],
    ['an unknown kind', { players: ['p1'], kind: 'dragon' }],
    ['a missing kind', { players: ['p1'] }],
    ['a non-object', 42],
    ['null', null],
  ])('rejects %s as bad-shape', (_label, cmd) => {
    const r = run([cmd])
    expect(r.commands).toEqual([])
    expect(r.rejected[0].reason).toBe('bad-shape')
  })

  it.each([
    ['a non-object root', 42],
    ['a missing commands array', {}],
    ['commands as a string', { commands: 'nope' }],
    ['null', null],
  ])('returns an empty result for %s', (_label, raw) => {
    expect(normalizeCommands(raw, game())).toEqual({ commands: [], rejected: [] })
  })

  it('keeps the good commands from a partly-bad batch', () => {
    const r = run([
      { players: ['p1'], kind: 'road', tiles: 4, completed: true },
      { players: ['p9'], kind: 'road', tiles: 4 },
    ])
    expect(r.commands).toHaveLength(1)
    expect(r.rejected).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/voice/normalize.test.ts`
Expected: FAIL — `Failed to resolve import "./normalize"`.

- [ ] **Step 3: Write the implementation**

Create `src/voice/normalize.ts`:

```ts
import type { GameState, ScoreDescriptor, TokenDelta } from '../types'
import {
  applyMagic, scoreAcrobats, scoreCastle, scoreCircus, scoreCity, scoreCloister,
  scoreField, scoreMessage, scoreRingmaster, scoreRoad, FAIRY_TURN_BONUS,
  FAIRY_FEATURE_BONUS,
} from '../scoring'
import { VOICE_KINDS, type VoiceKind } from './fields'
import { activeExpansions, playerRefs } from './context'
import { activeFields, activeKinds } from './schema'

export type NormalizedCommand =
  | { action: 'score'; playerIds: string[]; desc: ScoreDescriptor; amount: number }
  /** No `amount` — tokens move a counter, they do not score. */
  | { action: 'tokens'; playerIds: string[]; delta: TokenDelta }

export type RejectReason =
  | 'unknown-player'  // a ref not in the roster
  | 'no-player'       // a command naming nobody
  | 'bad-shape'       // not an object, missing kind, unknown or disabled kind
  | 'out-of-range'    // a value outside its VOICE_KINDS bounds

export interface NormalizeResult {
  commands: NormalizedCommand[]
  rejected: { reason: RejectReason; raw: unknown }[]
}

/** The value a gated-off or omitted field takes. `completed` is special-cased
 *  against the endgame flag, matching the ScoreModal form defaults. */
const DEFAULTS: Record<string, string | number | boolean> = {
  pennants: 0, surrounding: 0, cities: 0, castles: 0, meeples: 1, count: 1,
  inn: false, cathedral: false, pig: false, magic: 'none', mode: 'farmer', bonus: 3,
}

/** Exported so the confirmation card rescores an edited row through exactly
 *  this path — a row must never show a stale score. */
export function amountOf(d: ScoreDescriptor): number {
  switch (d.kind) {
    case 'road': return applyMagic(scoreRoad(d.tiles, d.completed, d.inn), d.tiles, d.magic)
    case 'city': return applyMagic(scoreCity(d.tiles, d.pennants, d.completed, d.cathedral), d.tiles, d.magic)
    case 'cloister': return scoreCloister(d.surrounding, d.completed)
    case 'garden': return scoreCloister(d.surrounding, false)
    case 'abbey': return scoreCloister(d.surrounding, d.completed)
    case 'field': return scoreField(d.cities, d.pig, d.castles, d.mode)
    case 'castle': return scoreCastle(d.value)
    case 'message': return scoreMessage(d.points)
    case 'circus': return scoreCircus(d.animal, d.meeples)
    case 'acrobats': return scoreAcrobats(d.count)
    case 'ringmaster': return scoreRingmaster(d.tiles)
    case 'fairy': return d.bonus === 1 ? FAIRY_TURN_BONUS : FAIRY_FEATURE_BONUS
    case 'manual': return d.amount
    default: return 0
  }
}

export function normalizeCommands(raw: unknown, state: GameState): NormalizeResult {
  const out: NormalizeResult = { commands: [], rejected: [] }
  const list = (raw as { commands?: unknown })?.commands
  if (!Array.isArray(list)) return out

  const refs = playerRefs(state)
  const expansions = activeExpansions(state)
  const kinds = new Set(activeKinds(expansions))

  for (const cmd of list) {
    const reject = (reason: RejectReason) => out.rejected.push({ reason, raw: cmd })

    if (typeof cmd !== 'object' || cmd === null || Array.isArray(cmd)) { reject('bad-shape'); continue }
    const c = cmd as Record<string, unknown>
    const kind = c.kind as VoiceKind
    if (typeof kind !== 'string' || !kinds.has(kind)) { reject('bad-shape'); continue }

    // Arity. `minItems` is honoured by the decoder, not guaranteed by it.
    if (!Array.isArray(c.players) || c.players.length === 0) { reject('no-player'); continue }
    const playerIds: string[] = []
    let unknown = false
    for (const ref of c.players) {
      const id = typeof ref === 'string' ? refs.get(ref) : undefined
      if (!id) { unknown = true; break }
      playerIds.push(id)
    }
    if (unknown) { reject('unknown-player'); continue }

    // Fields: read the active ones, range-check, default the rest.
    const values: Record<string, string | number | boolean> = {}
    let bad = false
    for (const f of activeFields(kind, expansions)) {
      const v = c[f.key]
      if (v === undefined || v === null) {
        values[f.key] = f.key === 'completed' ? !state.endgame : DEFAULTS[f.key]
        continue
      }
      if (f.type === 'int') {
        if (typeof v !== 'number' || !Number.isInteger(v) || v < f.min || v > f.max) { bad = true; break }
        values[f.key] = v
      } else if (f.type === 'bool') {
        if (typeof v !== 'boolean') { bad = true; break }
        values[f.key] = v
      } else {
        if (!f.options.some((o) => o.value === v)) { bad = true; break }
        values[f.key] = v as string | number
      }
    }
    if (bad) { reject('out-of-range'); continue }
    // Every field the active set does not cover falls back to its default, so a
    // descriptor is always complete even when expansions are off.
    for (const f of VOICE_KINDS[kind].fields) {
      if (!(f.key in values)) {
        values[f.key] = f.key === 'completed' ? !state.endgame : DEFAULTS[f.key]
      }
    }

    if (VOICE_KINDS[kind].effect === 'token') {
      const good = values.token
      const count = values.count
      if (typeof good !== 'string' || typeof count !== 'number') { reject('out-of-range'); continue }
      out.commands.push({ action: 'tokens', playerIds, delta: { [good]: count } as TokenDelta })
      continue
    }

    const desc = { kind, ...values } as unknown as ScoreDescriptor
    // Cross-field rule the schema cannot express.
    if (desc.kind === 'city' && desc.pennants > desc.tiles) { reject('out-of-range'); continue }
    const amount = amountOf(desc)
    // `addScore` ignores a zero amount, so an accepted zero row would do nothing.
    if (amount === 0) { reject('out-of-range'); continue }
    out.commands.push({ action: 'score', playerIds, desc, amount })
  }
  return out
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/voice/normalize.test.ts`
Expected: PASS, 30 tests.

- [ ] **Step 5: Commit**

```bash
npm run build && npm run test:run
git add src/voice/normalize.ts src/voice/normalize.test.ts
git commit -m "Normalize model output into safe, scored voice commands"
```

---

### Task 7: `src/voice/prompt.ts` — the system prompt

**Files:**
- Create: `src/voice/prompt.ts`
- Test: `src/voice/prompt.test.ts`

**Interfaces:**
- Consumes: `VoiceContext` (Task 3)
- Produces: `buildSystemPrompt(ctx)`

- [ ] **Step 1: Write the failing test**

Create `src/voice/prompt.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { buildSystemPrompt } from './prompt'
import type { VoiceContext } from './context'

const ctx = (over: Partial<VoiceContext> = {}): VoiceContext => ({
  lang: 'ru', endgame: false,
  players: [
    { ref: 'p1', name: 'Настя', color: 'pink' },
    { ref: 'p2', name: 'Женя', color: null },
  ],
  expansions: [], ...over,
})

describe('buildSystemPrompt', () => {
  it('lists each player with their ref, name and color word', () => {
    const p = buildSystemPrompt(ctx())
    expect(p).toContain('p1 = Настя (розовый)')
  })

  it('lists a custom-color player by name only', () => {
    expect(buildSystemPrompt(ctx())).toContain('p2 = Женя')
    expect(buildSystemPrompt(ctx())).not.toContain('p2 = Женя (')
  })

  it('states the endgame default for completed', () => {
    expect(buildSystemPrompt(ctx({ endgame: true }))).toMatch(/end of the game/i)
  })

  it('tells the model one utterance may hold several commands', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/several commands/i)
  })

  it('tells the model one token type per command', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/one token type/i)
  })

  it('is stable for the same context, so the prompt stays cacheable', () => {
    expect(buildSystemPrompt(ctx())).toBe(buildSystemPrompt(ctx()))
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/voice/prompt.test.ts`
Expected: FAIL — `Failed to resolve import "./prompt"`.

- [ ] **Step 3: Write the implementation**

Create `src/voice/prompt.ts`:

```ts
import type { VoiceContext } from './context'
import { COLOR_TERMS } from './terms'

/**
 * The system prompt. It carries only what the schema cannot express: who the
 * players are, how to read the endgame default, and the two arity rules. Every
 * structural constraint — which kinds exist, which fields they carry, which
 * players may be named — lives in the generated schema instead, where
 * constrained decoding makes it a guarantee rather than a request.
 */
export function buildSystemPrompt(ctx: VoiceContext): string {
  const roster = ctx.players
    .map((p) => (p.color ? `${p.ref} = ${p.name} (${COLOR_TERMS[p.color][ctx.lang][0]})` : `${p.ref} = ${p.name}`))
    .join('\n')

  return [
    'You turn a spoken Carcassonne scoring event into structured commands.',
    'Reply with JSON matching the provided schema. Do not compute points — the app does that.',
    '',
    'Players (refer to them only by these refs):',
    roster,
    '',
    'Rules:',
    '- One utterance may contain several commands. Emit one array entry per command.',
    '- A feature scored by several players at once is ONE command listing all of them.',
    '- A command carries one token type only. "grain and cloth" is two commands.',
    ctx.endgame
      ? '- This is scoring at the end of the game: assume a feature is NOT completed unless the speaker says it is.'
      : '- This is mid-game scoring: assume a feature IS completed unless the speaker says otherwise.',
    '- If the utterance names nothing scoreable, return an empty commands array.',
  ].join('\n')
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/voice/prompt.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
npm run build && npm run test:run
git add src/voice/prompt.ts src/voice/prompt.test.ts
git commit -m "Add the voice system prompt — only what the schema cannot express"
```

---

### Task 8: `src/server/voice.ts` — the Worker endpoint

**Files:**
- Create: `src/server/voice.ts`
- Modify: `src/server/index.ts`

**Interfaces:**
- Consumes: `buildVocabulary`/`Vocabulary` (Task 4), `buildResponseSchema` (Task 5), `buildSystemPrompt` (Task 7), `VoiceContext` (Task 3)
- Produces: `SttProvider`, `handleVoice(request, env)`, and the wire response `{ transcript, commands, meta }`

Before writing, **read the Task 1 findings doc** for the keyterm delimiter, the accepted audio content types, and the confirmed LLM model id, and use those values here.

- [ ] **Step 1: Write the handler**

Create `src/server/voice.ts`:

```ts
import type { VoiceContext } from '../voice/context'
import { buildVocabulary, type Vocabulary } from '../voice/vocabulary'
import { buildResponseSchema } from '../voice/schema'
import { buildSystemPrompt } from '../voice/prompt'

/** Audio over this is refused outright — the client caps duration at 15s, but
 *  the client is not trusted. */
const MAX_AUDIO_BYTES = 1_000_000
const UPSTREAM_TIMEOUT_MS = 10_000
/** Confirmed in the Task 1 spike; swap for '@cf/openai/gpt-oss-20b' if the
 *  reasoning model leaked a <think> block past response_format. */
const LLM_MODEL = '@cf/qwen/qwen3-30b-a3b-fp8'
/** The delimiter the Task 1 spike proved carries a keyterm list. */
const KEYTERM_DELIMITER = ' '

/** Words the model was unsure of, so the card can flag them. Nova-3 reports
 *  per-word confidence; Whisper does not, and returns an empty list. */
export interface Transcription {
  text: string
  unsure: string[]
}

const UNSURE_BELOW = 0.6

export interface SttProvider {
  readonly id: 'nova-3' | 'whisper-turbo'
  transcribe(env: Env, audio: Blob, ctx: VoiceContext, vocab: Vocabulary): Promise<Transcription>
}

const nova3: SttProvider = {
  id: 'nova-3',
  async transcribe(env, audio, ctx, vocab) {
    const r = await env.AI.run('@cf/deepgram/nova-3', {
      audio: { body: await audio.arrayBuffer(), contentType: audio.type },
      language: ctx.lang,
      // Turns "шесть" into 6 so the LLM never has to parse spelled-out numbers.
      numerals: true,
      smart_format: true,
      keyterm: vocab.terms.join(KEYTERM_DELIMITER),
    })
    const alt = r?.results?.channels?.[0]?.alternatives?.[0]
    return {
      text: alt?.transcript ?? '',
      unsure: (alt?.words ?? [])
        .filter((w) => (w.confidence ?? 1) < UNSURE_BELOW)
        .map((w) => w.word ?? '')
        .filter(Boolean),
    }
  },
}

const whisperTurbo: SttProvider = {
  id: 'whisper-turbo',
  async transcribe(env, audio, ctx, vocab) {
    const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
      audio: { body: await audio.arrayBuffer(), contentType: audio.type },
      language: ctx.lang,
      initial_prompt: vocab.prompt,
    })
    return { text: r?.text ?? '', unsure: [] }
  },
}

const providerFor = (name: string | null): SttProvider =>
  name === 'whisper' ? whisperTurbo : nova3

export async function handleVoice(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })

  // Cost guardrail. Per-colo and eventually consistent — permissive by design,
  // and not a security boundary.
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  const { success } = await env.VOICE_LIMITER.limit({ key: ip })
  if (!success) return Response.json({ error: 'rate limited' }, { status: 429 })

  let audio: Blob
  let ctx: VoiceContext
  try {
    const form = await request.formData()
    const file = form.get('audio')
    const raw = form.get('context')
    if (!(file instanceof Blob) || typeof raw !== 'string') {
      return Response.json({ error: 'bad request' }, { status: 400 })
    }
    audio = file
    ctx = JSON.parse(raw) as VoiceContext
    if (!Array.isArray(ctx?.players) || ctx.players.length === 0) {
      return Response.json({ error: 'bad request' }, { status: 400 })
    }
  } catch {
    return Response.json({ error: 'bad request' }, { status: 400 })
  }
  if (audio.size > MAX_AUDIO_BYTES) return Response.json({ error: 'too large' }, { status: 413 })

  const provider = providerFor(new URL(request.url).searchParams.get('stt') ?? env.VOICE_STT)
  const vocab = buildVocabulary(ctx)
  const deadline = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)

  const sttStart = Date.now()
  let heard: Transcription
  try {
    heard = await Promise.race([
      provider.transcribe(env, audio, ctx, vocab),
      new Promise<never>((_, rej) => deadline.addEventListener('abort', () => rej(new Error('timeout')))),
    ])
  } catch (e) {
    return Response.json({ error: 'stt failed' }, { status: e instanceof Error && e.message === 'timeout' ? 504 : 502 })
  }
  const sttMs = Date.now() - sttStart
  const transcript = heard.text
  if (!transcript.trim()) {
    return Response.json({
      transcript: '', unsure: [], commands: [], meta: { stt: provider.id, sttMs, llmMs: 0 },
    })
  }

  const llmStart = Date.now()
  let commands: unknown = []
  try {
    const r = await env.AI.run(LLM_MODEL, {
      messages: [
        { role: 'system', content: buildSystemPrompt(ctx) },
        { role: 'user', content: transcript },
      ],
      response_format: { type: 'json_schema', json_schema: buildResponseSchema(ctx) },
    })
    // JSON mode still returns the payload as a string in `response`.
    const text = typeof r?.response === 'string' ? r.response : JSON.stringify(r?.response ?? {})
    commands = (JSON.parse(text) as { commands?: unknown }).commands ?? []
  } catch {
    return Response.json({ error: 'parse failed', transcript }, { status: 502 })
  }

  return Response.json({
    transcript,
    unsure: heard.unsure,
    commands,
    meta: { stt: provider.id, sttMs, llmMs: Date.now() - llmStart },
  })
}
```

- [ ] **Step 2: Route it**

In `src/server/index.ts`, add the import and one line inside `fetch`, above the `env.ASSETS.fetch(request)` fallback:

```ts
import { handleVoice } from './voice'
```

```ts
    if (url.pathname === '/api/voice') return handleVoice(request, env)
```

- [ ] **Step 3: Verify the build type-checks**

Run: `npm run build`
Expected: PASS. If `env.AI.run` complains about the `audio` shape, compare against `Ai_Cf_Deepgram_Nova_3_Input` in `worker-configuration.d.ts` — the generated types are authoritative, the docs site is not.

- [ ] **Step 4: Smoke-test against real infrastructure**

```bash
npm run deploy
curl -s -F "audio=@fixtures/audio/ru-01.webm" \
  -F 'context={"lang":"ru","endgame":false,"players":[{"ref":"p1","name":"Настя","color":"pink"}],"expansions":[]}' \
  https://carcassonne.gankin.xyz/api/voice
```

Expected: JSON with a non-empty `transcript` and a `commands` array. Then confirm the guardrails:

```bash
# 400 — no context
curl -s -o /dev/null -w '%{http_code}\n' -F "audio=@fixtures/audio/ru-01.webm" https://carcassonne.gankin.xyz/api/voice
# 429 — after 30 in a minute
for i in $(seq 1 35); do curl -s -o /dev/null -w '%{http_code} ' -F "audio=@fixtures/audio/ru-01.webm" -F 'context={"lang":"ru","endgame":false,"players":[{"ref":"p1","name":"A","color":null}],"expansions":[]}' https://carcassonne.gankin.xyz/api/voice; done; echo
```

- [ ] **Step 5: Commit**

```bash
npm run build && npm run test:run
git add src/server/voice.ts src/server/index.ts
git commit -m "Add /api/voice — rate-limited STT + schema-constrained command extraction"
```

---

### Task 9: i18n strings

**Files:**
- Modify: `src/i18n.ts`

**Interfaces:**
- Produces: the `Strings` keys Tasks 11 and 12 consume.

- [ ] **Step 1: Add the keys to the `Strings` interface**

Add to the `Strings` interface (near the existing feature groups):

```ts
  // Voice assistant
  voiceHold: string
  voiceListening: string
  voiceThinking: string
  voiceOffline: string
  voiceMicDenied: string
  voiceHeard: string
  voiceApply: string
  voiceCancel: string
  voiceNothingHeard: string
  voiceLowConfidence: string
  voiceRejected: (n: number) => string
  voiceTokenRow: (token: string, count: number) => string
  voiceErrorRate: string
  voiceErrorUpstream: string
  voiceErrorGeneric: string
```

- [ ] **Step 2: Add the English values**

In the `en` table:

```ts
  voiceHold: 'Hold to speak',
  voiceListening: 'Listening…',
  voiceThinking: 'Working it out…',
  voiceOffline: 'Voice needs a connection',
  voiceMicDenied: 'Microphone access is blocked — enable it in your browser settings',
  voiceHeard: 'Heard',
  voiceApply: 'Apply',
  voiceCancel: 'Cancel',
  voiceNothingHeard: "Didn't catch anything to score",
  voiceLowConfidence: 'Underlined words were unclear — check them',
  voiceRejected: (n) => `${n} ${n === 1 ? 'command' : 'commands'} could not be read`,
  voiceTokenRow: (token, count) => `${token} ×${count}`,
  voiceErrorRate: 'Too many requests — wait a moment',
  voiceErrorUpstream: 'Speech service is unavailable',
  voiceErrorGeneric: 'Something went wrong — try again',
```

- [ ] **Step 3: Add the Russian values**

In the `ru` table. `pluralRu` already exists in this file — note its signature is `pluralRu(n, forms: [string, string, string])`, a **tuple**, not three arguments.

```ts
  voiceHold: 'Удерживайте, чтобы говорить',
  voiceListening: 'Слушаю…',
  voiceThinking: 'Разбираю…',
  voiceOffline: 'Голосу нужна сеть',
  voiceMicDenied: 'Доступ к микрофону заблокирован — разрешите его в настройках браузера',
  voiceHeard: 'Услышано',
  voiceApply: 'Применить',
  voiceCancel: 'Отмена',
  voiceNothingHeard: 'Не расслышал, что начислить',
  voiceLowConfidence: 'Подчёркнутые слова расслышаны неуверенно — проверьте',
  voiceRejected: (n) => `${n} ${pluralRu(n, ['команду', 'команды', 'команд'])} не удалось разобрать`,
  voiceTokenRow: (token, count) => `${token} ×${count}`,
  voiceErrorRate: 'Слишком много запросов — подождите немного',
  voiceErrorUpstream: 'Сервис распознавания недоступен',
  voiceErrorGeneric: 'Что-то пошло не так — попробуйте ещё раз',
```

- [ ] **Step 4: Verify and commit**

Run: `npm run build`
Expected: PASS. A missing key in either table is a type error — that is the completeness check.

```bash
npm run test:run
git add src/i18n.ts
git commit -m "Add voice assistant strings (en + ru)"
```

---

### Task 10: `src/useVoice.ts` — mic, recorder, upload

**Files:**
- Create: `src/useVoice.ts`

**Interfaces:**
- Consumes: `buildVoiceContext` (Task 3), `normalizeCommands`/`NormalizeResult` (Task 6)
- Produces: `VoiceStatus`, `VoiceProposal`, `useVoice({ getState })` returning `{ status, proposal, error, start, stop, cancel, dismiss }`

If the Task 1 findings said `audio/mp4` is rejected upstream, add a PCM transcode step here before upload; otherwise ship as written.

- [ ] **Step 1: Write the hook**

Create `src/useVoice.ts`:

```ts
import { useCallback, useRef, useState } from 'react'
import type { GameState } from './types'
import type { Lang } from './i18n'
import { buildVoiceContext } from './voice/context'
import { normalizeCommands, type NormalizeResult } from './voice/normalize'

export type VoiceStatus = 'idle' | 'recording' | 'uploading' | 'thinking' | 'confirming' | 'error'
export type VoiceError = 'mic' | 'offline' | 'rate' | 'upstream' | 'generic'

export interface VoiceProposal extends NormalizeResult {
  transcript: string
  /** Words the STT model was unsure of — the card underlines them. Empty for
   *  Whisper, which reports no per-word confidence. */
  unsure: string[]
}

/** Under this, a press is an accidental tap and no request is made. */
const MIN_MS = 400
/** Hard stop, matching the server's 1MB cap with room to spare. */
const MAX_MS = 15_000

const pickMime = (): string => {
  for (const m of ['audio/webm;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(m)) return m
  }
  return ''
}

/**
 * Owns the microphone and the /api/voice round-trip. Deliberately NOT composed
 * into useGame: it produces a proposal, it does not own game state. App.tsx
 * wires the accepted rows to game.addScore / game.recordTokens.
 */
export function useVoice({ getState, lang }: { getState: () => GameState; lang: Lang }) {
  const [status, setStatus] = useState<VoiceStatus>('idle')
  const [error, setError] = useState<VoiceError | null>(null)
  const [proposal, setProposal] = useState<VoiceProposal | null>(null)

  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const startedAt = useRef(0)
  const cancelled = useRef(false)
  const timer = useRef<number | null>(null)

  const cleanup = useCallback(() => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null }
    recorder.current?.stream.getTracks().forEach((t) => t.stop())
    recorder.current = null
    chunks.current = []
  }, [])

  const send = useCallback(async (blob: Blob) => {
    const state = getState()
    const form = new FormData()
    form.append('audio', blob)
    form.append('context', JSON.stringify(buildVoiceContext(state, lang)))
    setStatus('thinking')
    try {
      const res = await fetch('/api/voice', { method: 'POST', body: form })
      if (res.status === 429) { setError('rate'); setStatus('error'); return }
      if (!res.ok) { setError('upstream'); setStatus('error'); return }
      const data = (await res.json()) as { transcript: string; unsure?: string[]; commands: unknown }
      const result = normalizeCommands({ commands: data.commands }, state)
      setProposal({ transcript: data.transcript, unsure: data.unsure ?? [], ...result })
      setStatus('confirming')
    } catch {
      setError(navigator.onLine ? 'generic' : 'offline')
      setStatus('error')
    }
  }, [getState, lang])

  const start = useCallback(async () => {
    if (status !== 'idle' && status !== 'error') return
    if (!navigator.onLine) { setError('offline'); setStatus('error'); return }
    setError(null)
    cancelled.current = false
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mime = pickMime()
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
      chunks.current = []
      mr.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data) }
      mr.onstop = () => {
        const blob = new Blob(chunks.current, { type: mr.mimeType })
        const heldLongEnough = Date.now() - startedAt.current >= MIN_MS
        cleanup()
        if (cancelled.current || !heldLongEnough || blob.size === 0) { setStatus('idle'); return }
        setStatus('uploading')
        void send(blob)
      }
      recorder.current = mr
      startedAt.current = Date.now()
      mr.start()
      setStatus('recording')
      timer.current = window.setTimeout(() => { if (recorder.current?.state === 'recording') recorder.current.stop() }, MAX_MS)
    } catch {
      setError('mic'); setStatus('error')
    }
  }, [cleanup, send, status])

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }, [])

  const cancel = useCallback(() => {
    cancelled.current = true
    stop()
    setStatus('idle')
  }, [stop])

  const dismiss = useCallback(() => { setProposal(null); setError(null); setStatus('idle') }, [])

  return { status, error, proposal, start, stop, cancel, dismiss }
}
```

- [ ] **Step 2: Verify and commit**

Run: `npm run build`
Expected: PASS.

```bash
npm run test:run
git add src/useVoice.ts
git commit -m "Add useVoice — mic, recorder and the /api/voice round-trip"
```

---

### Task 11: `src/components/VoiceButton.tsx` and wiring

**Files:**
- Create: `src/components/VoiceButton.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `useVoice` (Task 10), `useI18n` from `src/i18n.ts`
- Produces: `<VoiceButton status disabled onStart onStop onCancel />`

- [ ] **Step 1: Write the button**

Create `src/components/VoiceButton.tsx`:

```tsx
import { useI18n } from '../i18n'
import type { VoiceStatus } from '../useVoice'

interface Props {
  status: VoiceStatus
  disabled: boolean
  onStart: () => void
  onStop: () => void
  onCancel: () => void
}

/**
 * Press-and-hold microphone. Releasing OUTSIDE the button cancels — the
 * standard escape hatch for a hold gesture, and the one people reach for when
 * they realise mid-sentence they said the wrong thing.
 */
export function VoiceButton({ status, disabled, onStart, onStop, onCancel }: Props) {
  const { t } = useI18n()
  const busy = status === 'uploading' || status === 'thinking'
  const recording = status === 'recording'

  const label = disabled ? t.voiceOffline
    : recording ? t.voiceListening
    : busy ? t.voiceThinking
    : t.voiceHold

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled || busy}
      onPointerDown={(e) => { e.preventDefault(); onStart() }}
      onPointerUp={onStop}
      onPointerLeave={() => { if (recording) onCancel() }}
      onContextMenu={(e) => e.preventDefault()}
      className={[
        'flex h-14 w-14 items-center justify-center rounded-full text-2xl shadow-lg transition',
        'select-none touch-none disabled:opacity-40',
        recording ? 'scale-110 bg-red-500 text-white ring-4 ring-red-500/30' : 'bg-surface text-fg ring-1 ring-line/20',
      ].join(' ')}
    >
      {busy ? '…' : '🎙'}
    </button>
  )
}
```

- [ ] **Step 2: Wire it into `App.tsx`**

Inside the component, alongside the existing `useGame()` call:

```tsx
  const { lang } = useI18n()
  const voice = useVoice({ getState: () => game.state, lang })
```

Render the FAB only while a live game is on — `state.started`, not finished — in the existing bottom action bar, and render the modal when there is a proposal:

```tsx
  {game.state.started && !game.state.finishedAt && (
    <VoiceButton
      status={voice.status}
      disabled={!navigator.onLine}
      onStart={voice.start}
      onStop={voice.stop}
      onCancel={voice.cancel}
    />
  )}
  {voice.proposal && (
    <VoiceConfirmModal
      proposal={voice.proposal}
      players={game.state.players}
      onApply={(rows) => {
        for (const r of rows) {
          if (r.action === 'score') for (const id of r.playerIds) game.addScore(id, r.amount, r.desc)
          else for (const id of r.playerIds) game.recordTokens(id, r.delta)
        }
        voice.dismiss()
      }}
      onCancel={voice.dismiss}
    />
  )}
```

- [ ] **Step 3: Verify and commit**

Run: `npm run build && npm run test:run`
Expected: PASS.

Then run the app (`npm run dev`), start a game, and confirm: the FAB appears only after starting; holding it turns it red; releasing outside it cancels with no request (check the Network tab); a short tap makes no request.

```bash
git add src/components/VoiceButton.tsx src/App.tsx
git commit -m "Add the press-and-hold voice button and wire it into App"
```

---

### Task 12: `src/components/VoiceConfirmModal.tsx` — the confirmation card

Nothing is ever committed without this tap. Rows are editable inline, driven by `VOICE_KINDS`, so no descriptor form from `ScoreModal` is duplicated.

**Files:**
- Create: `src/components/VoiceConfirmModal.tsx`

**Interfaces:**
- Consumes: `VoiceProposal` (Task 10), `NormalizedCommand` (Task 6), `VOICE_KINDS` (Task 2), `formatDescriptor`/`useI18n` from `src/i18n.ts`, `GOODS_EMOJI` from `src/scoring.ts`
- Produces: `<VoiceConfirmModal proposal players onApply onCancel />`

- [ ] **Step 1: Write the modal**

Create `src/components/VoiceConfirmModal.tsx`. It **must** render through `createPortal` to `<body>` — the FAB sits inside a `backdrop-blur` bar, which is a containing block for `position: fixed`, exactly the trap `QrScanModal` already works around.

```tsx
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { Player } from '../types'
import type { NormalizedCommand } from '../voice/normalize'
import type { VoiceProposal } from '../useVoice'
import { VOICE_KINDS } from '../voice/fields'
import { amountOf } from '../voice/normalize'
import { formatDescriptor, useI18n } from '../i18n'
import { GOODS_EMOJI } from '../scoring'
import { contrastText } from '../colors'

interface Props {
  proposal: VoiceProposal
  players: Player[]
  onApply: (rows: NormalizedCommand[]) => void
  onCancel: () => void
}

export function VoiceConfirmModal({ proposal, players, onApply, onCancel }: Props) {
  const { t, lang } = useI18n()
  const [rows, setRows] = useState<NormalizedCommand[]>(proposal.commands)

  const unsure = new Set(proposal.unsure.map((w) => w.toLowerCase()))
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? '?'
  const colorOf = (id: string) => players.find((p) => p.id === id)?.color ?? '#888'
  const drop = (i: number) => setRows((r) => r.filter((_, j) => j !== i))

  /** Rebuild a row after an inline edit, rescoring through the SAME path
   *  `normalize.ts` used so the displayed total can never go stale. */
  const patch = (i: number, key: string, value: string | number | boolean) =>
    setRows((r) => r.map((row, j) => {
      if (j !== i) return row
      if (row.action !== 'score') return row
      const desc = { ...row.desc, [key]: value } as typeof row.desc
      return { ...row, desc, amount: amountOf(desc) }
    }))

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim/60 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-line/20">
        {/* The transcript, verbatim: when a row looks wrong it tells you whether
            STT or the parse was at fault. Words the model was unsure of are
            underlined — a cheap, honest signal of where to look. */}
        <p className="text-sm text-fg/60">{t.voiceHeard}</p>
        <p className="mb-1 text-base text-fg">
          «{proposal.transcript.split(/(\s+)/).map((word, i) =>
            unsure.has(word.toLowerCase().replace(/[.,!?]/g, ''))
              ? <u key={i} className="decoration-amber-500 decoration-wavy">{word}</u>
              : <span key={i}>{word}</span>)}»
        </p>
        {proposal.unsure.length > 0 && (
          <p className="mb-3 text-xs text-fg/50">{t.voiceLowConfidence}</p>
        )}

        {rows.length === 0 && <p className="py-4 text-center text-fg/60">{t.voiceNothingHeard}</p>}

        <ul className="flex flex-col gap-2">
          {rows.map((row, i) => (
            <li key={i} className="flex items-center gap-2 rounded-xl bg-field p-2">
              <div className="flex flex-1 flex-col gap-1">
                {row.playerIds.map((id) => (
                  <span key={id} className="inline-flex items-center gap-2 text-sm">
                    <span
                      className="inline-block h-4 w-4 rounded-full"
                      style={{ background: colorOf(id), color: contrastText(colorOf(id)) }}
                    />
                    <span className="font-medium">{nameOf(id)}</span>
                  </span>
                ))}
                <span className="text-sm text-fg/70">
                  {row.action === 'score'
                    ? formatDescriptor(row.desc, lang)
                    : Object.entries(row.delta).map(([k, v]) =>
                        t.voiceTokenRow(`${GOODS_EMOJI[k as 'wine'] ?? '🟨'} ${k}`, v as number)).join(' ')}
                </span>
              </div>
              {/* Tokens move a counter, so they show a delta where a scoring
                  row shows +N. Showing "+0" would be a lie. */}
              {row.action === 'score' && (
                <span className="tabular-nums text-lg font-bold">+{row.amount}</span>
              )}
              <button
                type="button"
                aria-label={`${t.voiceApply} — ${i + 1}`}
                onClick={() => drop(i)}
                className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>

        {proposal.rejected.length > 0 && (
          <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">
            ⚠️ {t.voiceRejected(proposal.rejected.length)}
          </p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-xl px-4 py-2 text-fg/70">
            {t.voiceCancel}
          </button>
          <button
            type="button"
            disabled={rows.length === 0}
            onClick={() => onApply(rows)}
            className="rounded-xl bg-emerald-600 px-4 py-2 font-medium text-white disabled:opacity-40"
          >
            {t.voiceApply}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
```

- [ ] **Step 2: Add the inline editors**

One generic renderer driven by `VOICE_KINDS`, so no descriptor form from `ScoreModal`'s 900 lines is duplicated and a future expansion needs no change here. Add above the `return`:

```tsx
  const editors = (row: NormalizedCommand, i: number) => {
    if (row.action !== 'score') return null
    const desc = row.desc as unknown as Record<string, string | number | boolean>
    return (
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {VOICE_KINDS[row.desc.kind].fields.map((f) => {
          const v = desc[f.key]
          if (f.type === 'int') {
            return (
              <span key={f.key} className="inline-flex items-center overflow-hidden rounded-lg ring-1 ring-line/20">
                <button
                  type="button" aria-label={`${f.key} −`}
                  disabled={Number(v) <= f.min}
                  onClick={() => patch(i, f.key, Number(v) - 1)}
                  className="px-2 py-0.5 disabled:opacity-30"
                >−</button>
                <span className="min-w-6 px-1 text-center text-sm tabular-nums">{String(v)}</span>
                <button
                  type="button" aria-label={`${f.key} +`}
                  disabled={Number(v) >= f.max}
                  onClick={() => patch(i, f.key, Number(v) + 1)}
                  className="px-2 py-0.5 disabled:opacity-30"
                >+</button>
              </span>
            )
          }
          if (f.type === 'bool') {
            return (
              <button
                key={f.key} type="button" aria-pressed={Boolean(v)}
                onClick={() => patch(i, f.key, !v)}
                className={`rounded-lg px-2 py-0.5 text-xs ring-1 ${
                  v ? 'bg-emerald-600 text-white ring-transparent' : 'text-fg/60 ring-line/20'}`}
              >{f.key}</button>
            )
          }
          return f.options.map((o) => (
            <button
              key={`${f.key}-${o.value}`} type="button" aria-pressed={v === o.value}
              onClick={() => patch(i, f.key, o.value)}
              className={`rounded-lg px-2 py-0.5 text-xs ring-1 ${
                v === o.value ? 'bg-emerald-600 text-white ring-transparent' : 'text-fg/60 ring-line/20'}`}
            >{String(o.value)}</button>
          ))
        })}
      </div>
    )
  }
```

Then render `{editors(row, i)}` inside the row's flex column, below the descriptor label. Field keys show verbatim (`tiles`, `inn`) rather than through i18n: they are diagnostic affordances next to an already-localized label, and adding 30 more string pairs to buy nothing is not worth it. Revisit if a player finds them confusing.

- [ ] **Step 3: Verify and commit**

Run: `npm run build && npm run test:run`
Expected: PASS.

Then run the app and confirm end to end: speak a two-player road, check both rows appear with the same descriptor and `+N`; speak a token award, check the row shows a count and no `+N`; edit a number and watch the score change; delete a row and apply; confirm the log entries and the token tallies match.

```bash
git add src/components/VoiceConfirmModal.tsx src/voice/normalize.ts
git commit -m "Add the voice confirmation card with inline row editing"
```

---

### Task 13: `scripts/voice-bench.ts` — choose the STT provider on evidence

The spec's STT choice is deliberately deferred to a measurement. **Each clip runs three ways: nova-3 with vocabulary, nova-3 without, and whisper-turbo.** If the vocabulary changes nothing on Russian, the whole vocabulary layer is unjustified complexity and should be dropped — this bench has to be able to say so.

**Files:**
- Create: `scripts/voice-bench.ts`
- Create: `fixtures/voice/expected.json`
- Modify: `package.json`

**Interfaces:**
- Consumes: the deployed `/api/voice`, the clips from Task 1
- Produces: a printed comparison table

- [ ] **Step 1: Record the expectations**

Create `fixtures/voice/expected.json`, one entry per clip from Task 1:

```json
[
  {
    "clip": "ru-01.webm",
    "lang": "ru",
    "said": "красный и зелёный закрыли дорогу на 8 клеток с таверной",
    "context": {
      "lang": "ru", "endgame": false,
      "players": [
        { "ref": "p1", "name": "Настя", "color": "red" },
        { "ref": "p2", "name": "Женя", "color": "green" }
      ],
      "expansions": ["innsCathedrals"]
    },
    "expect": [{ "players": ["p1", "p2"], "kind": "road", "tiles": 8, "completed": true, "inn": true }]
  }
]
```

- [ ] **Step 2: Add the no-vocabulary arm to the Worker**

In `src/server/voice.ts`, read one more query flag and pass an empty vocabulary when it is set — this is what makes the "is the vocabulary earning its keep?" question answerable:

```ts
  const vocab = new URL(request.url).searchParams.get('vocab') === 'off'
    ? { terms: [], prompt: '' }
    : buildVocabulary(ctx)
```

- [ ] **Step 3: Write the bench**

Create `scripts/voice-bench.ts`:

```ts
import { readFile } from 'node:fs/promises'

const BASE = process.env.VOICE_BENCH_URL ?? 'https://carcassonne.gankin.xyz'
const ARMS = [
  { name: 'nova-3 +vocab', q: '?stt=nova3' },
  { name: 'nova-3 -vocab', q: '?stt=nova3&vocab=off' },
  { name: 'whisper +vocab', q: '?stt=whisper' },
]

interface Fixture {
  clip: string
  lang: string
  said: string
  context: unknown
  expect: Record<string, unknown>[]
}

/** Order-insensitive structural match — the model may emit commands in any
 *  order, and that is not an error. */
const matches = (got: unknown, want: Record<string, unknown>[]): boolean => {
  if (!Array.isArray(got) || got.length !== want.length) return false
  const key = (c: unknown) => JSON.stringify(Object.entries(c as object).sort())
  return got.map(key).sort().join('|') === want.map(key).sort().join('|')
}

/** Word error rate against what was actually said — catches an arm that parses
 *  correctly by luck despite a bad transcript. */
const wer = (said: string, heard: string): number => {
  const a = said.toLowerCase().split(/\s+/), b = heard.toLowerCase().split(/\s+/)
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1]
        : 1 + Math.min(d[i - 1][j], d[i][j - 1], d[i - 1][j - 1])
    }
  }
  return d[a.length][b.length] / Math.max(1, a.length)
}

const median = (xs: number[]) =>
  xs.length ? [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)] : 0

const fixtures = JSON.parse(await readFile('fixtures/voice/expected.json', 'utf8')) as Fixture[]
const totals = new Map(ARMS.map((a) => [a.name, { hit: 0, wer: [] as number[], ms: [] as number[] }]))

for (const fx of fixtures) {
  for (const arm of ARMS) {
    const form = new FormData()
    form.append('audio', new Blob([await readFile(`fixtures/audio/${fx.clip}`)]), fx.clip)
    form.append('context', JSON.stringify(fx.context))
    const res = await fetch(`${BASE}/api/voice${arm.q}`, { method: 'POST', body: form })
    if (!res.ok) { console.log(`${fx.clip}\t${arm.name}\tHTTP ${res.status}`); continue }
    const d = await res.json() as {
      transcript: string; commands: unknown; meta: { sttMs: number; llmMs: number }
    }
    const ok = matches(d.commands, fx.expect)
    const e = wer(fx.said, d.transcript)
    const ms = d.meta.sttMs + d.meta.llmMs
    const t = totals.get(arm.name)!
    if (ok) t.hit += 1
    t.wer.push(e); t.ms.push(ms)
    console.log(`${fx.clip}\t${arm.name}\t${ok ? 'OK ' : 'MISS'}\twer=${e.toFixed(2)}\t${ms}ms\t«${d.transcript}»`)
  }
}

console.log('\n=== totals ===')
for (const [name, t] of totals) {
  console.log(`${name}\tmatch=${t.hit}/${fixtures.length}\t` +
    `wer=${(t.wer.reduce((a, b) => a + b, 0) / Math.max(1, t.wer.length)).toFixed(3)}\t` +
    `median=${median(t.ms)}ms`)
}
```

Add to `package.json` scripts — **not** to `test:run`, since it costs money and needs the network:

```json
    "voice:bench": "node --experimental-strip-types scripts/voice-bench.ts",
```

- [ ] **Step 4: Run it and decide**

```bash
npm run deploy && npm run voice:bench
```

Record the table in the Task 1 findings doc, then set `VOICE_STT` in `wrangler.jsonc` to the winner.

Then answer the question the spec asked the bench to be able to answer: **compare the two nova-3 arms.** If `+vocab` and `-vocab` score the same on Russian, the vocabulary layer is unjustified complexity — say so in the spec's *Risks* section and open the question of deleting `terms.ts`/`vocabulary.ts` rather than quietly keeping them.

- [ ] **Step 5: Commit**

```bash
npm run build && npm run test:run
git add scripts/voice-bench.ts fixtures/voice package.json wrangler.jsonc src/server/voice.ts docs/superpowers/specs/
git commit -m "Add the voice provider bench and lock in the measured STT default"
```

---

### Task 14: Documentation

**Files:**
- Create: `docs/voice.md`
- Modify: `CLAUDE.md`

- [ ] **Step 1: Write `docs/voice.md`**

Cover, in the style of `docs/multiplayer.md` and `docs/clubs.md`: why the pure core lives in `src/voice/`; why `VOICE_KINDS` drives schema, validation and editors together; why the vocabulary has two shapes and what each provider's budget is; why the LLM never computes points; what the bench measured and which provider won.

- [ ] **Step 2: Add a `## Voice assistant` section to `CLAUDE.md`**

Follow the existing `## Multiplayer` / `## Clubs` sections: a short paragraph on what it is and what is optional about it, the key files, the STT/LLM models in use, the rate-limit guardrail, the "AI has no local emulation and bills on `wrangler dev`" gotcha, and links to the spec and `docs/voice.md`. Add the new voice test files to the Vitest list under *Stack & commands*.

- [ ] **Step 3: Commit**

```bash
npm run build && npm run test:run
git add docs/voice.md CLAUDE.md
git commit -m "Document the voice assistant"
```
