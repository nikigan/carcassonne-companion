import { readFile, readdir, writeFile } from 'node:fs/promises'
import { loadFixtures, stateFor, type Fixture } from '../fixtures/voice/load'
import { normalizeCommands, type NormalizedCommand } from '../src/voice/normalize'

// Compares the EXTRACTION step — the model that turns a transcript into
// commands — over the fixtures in `fixtures/voice/expected.json`.
//
//   npm run dev                                                # terminal 1
//   VOICE_BENCH_URL=http://localhost:5173 \
//     VOICE_BENCH_CLUB=TEST-CLUB VOICE_BENCH_TOKEN=<token> \
//     npm run voice:bench                                      # terminal 2
//
// Two phases, because STT and parsing are separate questions and mixing them
// makes both answers worse:
//
//   1. Each clip is transcribed ONCE with `?stt=whisper&llm=off` and the
//      transcript is cached next to the audio. Nothing here re-runs unless the
//      recording changes. SKIPPED entirely while `VOICE_BENCH_INPUT` resolves
//      to `said`, which is the default until every fixture has a recording —
//      the arms are then compared over each fixture's written line, and the
//      banner says so, because that line is the easy half of the problem.
//   2. Every arm parses that same text. Identical input across arms, so a
//      difference in the results is the model and not a coin flip in STT — and
//      a prompt change costs only the parsing leg to re-measure.
//
// STT provider choice is deliberately NOT an arm any more. Deepgram refuses
// `keyterm` for `language=ru`, which leaves nova-3 running this app's second
// language with no vocabulary biasing at all, so the three-way STT comparison
// the design planned has already been settled by a refusal: Whisper.
//
// `env.AI.run` has no local emulation — it reaches the real account from
// `wrangler dev` exactly as it does in production — so a local run still costs
// real neurons. What it does NOT need is a deploy, which matters while
// `/api/voice` lives on a branch: the default base below is the deployed
// production Worker, and it will 404 until the branch ships. Deliberately not
// wired into `test:run`.
const BASE = process.env.VOICE_BENCH_URL ?? 'https://carcassonne.gankin.xyz'

// /api/voice is gated on a club entitlement, so the bench needs a credential
// like any other caller. Checked here rather than at the first request: an
// unauthenticated run would report fourteen misses and read as a model
// regression, which is the most expensive way to learn you forgot an env var.
const CLUB = (process.env.VOICE_BENCH_CLUB ?? '').trim().toUpperCase()
const TOKEN = (process.env.VOICE_BENCH_TOKEN ?? '').trim()
if (!CLUB || !TOKEN) {
  console.error(
    'VOICE_BENCH_CLUB and VOICE_BENCH_TOKEN are required.\n\n' +
    '  VOICE_BENCH_CLUB   a club code listed in the VOICE_CLUBS secret\n' +
    '                     (.dev.vars for a local run)\n' +
    "  VOICE_BENCH_TOKEN  that club's write token — read it in the app's\n" +
    "                     devtools with:\n" +
    "                       JSON.parse(localStorage['carcassonne-companion:club']).token\n",
  )
  process.exit(1)
}

// Arm keys, resolved server-side by `LLM_ARMS` in `src/server/voice.ts` — an
// allow-list there, so a typo comes back as a 400 listing the real ones rather
// than silently running production settings and reporting a tie.
//
// `20b-low` is production and belongs in every run as the baseline.
// `glm-flash` runs with thinking OFF — the bet being that this task no longer
// needs reasoning, since the prompt now carries every kind's definition, every
// field's meaning and the spoken vocabulary. If a non-reasoning pass matches
// the baseline, the reasoning budget gpt-oss spends is buying latency.
//
// Two models were benched and dropped, both with numbers — see `LLM_ARMS`.
// Gemma-4-26b: 4/14 with two 504s and degenerate failures, eight identical
// `cloister` rows for a road utterance. Qwen3: 4/14 then 0/3, and its
// cheapest-input-price advantage evaporated into 524–965 output tokens of
// unbounded reasoning, landing it dearer than production.
//
// Others in the allow-list, for `VOICE_BENCH_ARMS=a,b,c`: `20b-low-t0`,
// `20b-medium`, `20b-high`, `120b-low`, `120b-medium`, and `glm-flash-think`,
// the same GLM with thinking left on so "off" is measured rather than asserted.
const ARMS = (process.env.VOICE_BENCH_ARMS ?? '20b-low,glm-flash')
  .split(',').map((a) => a.trim()).filter(Boolean)

const AUDIO_DIR = 'fixtures/audio'
// Inside the gitignored audio directory on purpose: it is derived from those
// recordings and is just as much a copy of someone's voice.
const CACHE = `${AUDIO_DIR}/.transcripts.json`

/**
 * The container each extension declares. `new Blob([bytes])` has an EMPTY
 * `type`, and `src/server/voice.ts` forwards `audio.type` to the model as
 * `contentType` unchecked — so without this every clip reaches the provider
 * claiming no format at all. Broad on purpose: the phone that records these
 * decides the container, and iOS Safari cannot emit Opus, so `.m4a` is the
 * likely one and is also the still-unverified `audio/mp4` path.
 */
const MIME: Record<string, string> = {
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
}

const extOf = (f: string) => f.slice(f.lastIndexOf('.')).toLowerCase()
const baseOf = (f: string) => (f.includes('.') ? f.slice(0, f.lastIndexOf('.')) : f)

/**
 * Both sides go through the app's OWN `normalizeCommands`, and are compared as
 * what the app would actually do — the score it would apply to whom — rather
 * than as the JSON the model happened to type.
 *
 * The first run of this bench proved why. gpt-oss answered ru-06 with
 * `{…, inn: true, magic: "none"}` where the key said `{…, inn: true}`: the same
 * command, with one defaulted field written out instead of left off. That was
 * scored a MISS. Six of the thirteen "failures" in that run were this, and
 * three of the four arms' totals were wrong because of it.
 *
 * Patching in a defaults table would have re-created `VOICE_KINDS` here, by
 * hand, in a file nothing type-checks. Instead the bench is now bundled with
 * esbuild (see `voice:bench` in package.json), which resolves the app's
 * extensionless imports where `node --experimental-strip-types` could not — so
 * every equivalence `normalize.ts` already knows about comes for free and
 * cannot drift: defaulted fields, `null` as "not given", `completed` from the
 * endgame flag, a monastery's derived completion, the pig cleared off a barn,
 * a repeated player ref.
 *
 * It also means a command the app would REJECT counts as one the model did not
 * produce, which is the honest reading: an unscoreable row is not a partial
 * answer, it is nothing.
 */
const canon = (c: NormalizedCommand): string => {
  const ids = [...c.playerIds].sort().join(',')
  const body = c.action === 'score'
    ? JSON.stringify(Object.entries(c.desc).sort(([a], [b]) => a.localeCompare(b)))
    : JSON.stringify(Object.entries(c.delta).sort(([a], [b]) => a.localeCompare(b)))
  return `${c.action}|${ids}|${body}|${c.action === 'score' ? c.amount : ''}`
}

/**
 * Order-insensitive on two axes, not one: which order the model lists several
 * commands in (`src/server/voice.ts` never sorts them), AND which order it
 * names several players inside ONE command — "red and green completed the
 * road" carries no ranking between them, so `['p2','p1']` must match
 * `['p1','p2']`. Sorting only the outer list would fail a correct multi-player
 * answer and bias the bench against whichever arm reorders names.
 */
const sameCommands = (a: NormalizedCommand[], b: NormalizedCommand[]): boolean =>
  a.length === b.length && a.map(canon).sort().join('|') === b.map(canon).sort().join('|')

/** One line per command, in the terms the app thinks in — who scores, what, how
 *  much — so a MISS is read at a glance instead of decoded from raw JSON. */
const show = (c: NormalizedCommand): string =>
  c.action === 'score'
    ? `${c.playerIds.join('+')} ${JSON.stringify(c.desc)} = ${c.amount}`
    : `${c.playerIds.join('+')} tokens ${JSON.stringify(c.delta)}`

/**
 * Spelled-out numbers folded to digits. Whisper has no `numerals` equivalent
 * and returns «четыре» where Deepgram would have returned «4», so `said` can be
 * written either way without charging a substitution for a transcription that
 * was perfectly correct — and this stays right if an STT arm ever comes back.
 *
 * Only the forms these fixtures actually use, oblique cases included. A word
 * that is missing simply compares as itself, so an incomplete table degrades to
 * the old behaviour rather than a wrong one.
 */
const NUMERALS: Record<string, string> = {
  один: '1', одна: '1', одну: '1', одного: '1', one: '1',
  два: '2', две: '2', двух: '2', двумя: '2', two: '2',
  три: '3', трёх: '3', трех: '3', тремя: '3', three: '3',
  четыре: '4', четырёх: '4', четырех: '4', четырьмя: '4', four: '4',
  пять: '5', пяти: '5', пятью: '5', five: '5',
  шесть: '6', шести: '6', шестью: '6', six: '6',
  семь: '7', семи: '7', семью: '7', seven: '7',
  восемь: '8', восьми: '8', восемью: '8', eight: '8',
  девять: '9', девяти: '9', девятью: '9', nine: '9',
  десять: '10', десяти: '10', десятью: '10', ten: '10',
}

/** Lowercases and strips punctuation before tokenizing, so a transcript that
 *  capitalizes and punctuates is not charged word-error for either. `filter`
 *  also drops punctuation-only tokens (`'...'.split(/\s+/)` keeps `'...'` as
 *  one "word"), which matters for a provider that hallucinates filler onto
 *  silence instead of returning nothing. */
const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => NUMERALS[w] ?? w)

/** Word error rate against what was actually said — catches an arm that parses
 *  correctly by luck despite a bad transcript. */
const wer = (said: string, heard: string): number => {
  const a = words(said), b = words(heard)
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

// `VOICE_BENCH_ONLY=ru-14,ru-03` narrows the run to those fixtures. Adding one
// case and wanting to know whether it passes should cost three calls, not
// forty-two — and a full run is the thing most likely to be skipped precisely
// when a quick answer would have been useful.
const only = (process.env.VOICE_BENCH_ONLY ?? '').split(',').map((c) => c.trim()).filter(Boolean)
const all: Fixture[] = loadFixtures()
const unknown = only.filter((c) => !all.some((f) => f.clip === c))
if (unknown.length) {
  console.error(`No such fixture: ${unknown.join(', ')}`)
  console.error(`Known: ${all.map((f) => f.clip).join(', ')}`)
  process.exit(1)
}
const fixtures = only.length ? all.filter((f) => only.includes(f.clip)) : all

const recorded = await readdir(AUDIO_DIR).catch(() => [] as string[])
const clipFor = (clip: string) => recorded.find((f) => baseOf(f) === clip)

/**
 * Where the text the arms parse comes from.
 *
 * `said` uses each fixture's written line directly and skips STT entirely, so
 * the arms can be compared before a single clip has been recorded. `audio`
 * transcribes the recordings. `auto` picks `audio` once every fixture has one.
 *
 * **`said` is not what the models will actually be handed.** It is the sentence
 * as intended — punctuated, correctly spelled, every word present — where a real
 * transcript brings mishearings, dropped endings and its own number forms. An
 * arm that reads `said` perfectly has only been shown to handle the easy half
 * of the problem, so the mode is printed on the banner and again on every
 * totals line, and the comparison is not settled until it is re-run on `audio`.
 */
type Input = 'said' | 'audio'
const requested = process.env.VOICE_BENCH_INPUT ?? 'auto'
const everyClipPresent = fixtures.every((f) => clipFor(f.clip))
const INPUT: Input = requested === 'said' || requested === 'audio'
  ? requested
  : everyClipPresent ? 'audio' : 'said'

// Preflight, BEFORE the first paid call. `expected.json` names clips by
// basename only, so whatever container the recording device produced drops in
// as `<clip>.<ext>` without editing the answer key. A missing or unreadable
// clip discovered mid-run costs real money on every fixture before it and
// teaches nothing, so every problem is collected and reported at once.
if (INPUT === 'audio') {
  const missing = fixtures.filter((f) => !clipFor(f.clip)).map((f) => f.clip)
  const unplayable = fixtures
    .map((f) => clipFor(f.clip))
    .filter((f): f is string => Boolean(f) && !(extOf(f!) in MIME))
  if (missing.length || unplayable.length) {
    if (missing.length) console.error(`No recording in ${AUDIO_DIR}/ for: ${missing.join(', ')}`)
    if (unplayable.length) console.error(`Unknown audio container: ${unplayable.join(', ')}`)
    console.error(`Save each clip as <name>${Object.keys(MIME).join('|')} — see fixtures/voice/README.md.`)
    process.exit(1)
  }
}

// Named up front: every call below bills real Workers AI, and `BASE` silently
// defaulting to a host where `/api/voice` does not exist yet is the one way to
// get a full run of identical failures.
const calls = fixtures.length * ARMS.length + (INPUT === 'audio' ? fixtures.length : 0)
console.log(`${fixtures.length} fixtures × ${ARMS.length} arms → ${BASE}/api/voice`)
console.log(`arms:  ${ARMS.join(', ')}`)
console.log(INPUT === 'said'
  ? 'input: said — the written line, NOT a transcript. Re-run on recordings before trusting a result.'
  : 'input: audio — whisper transcripts, cached per recording.')
console.log(`up to ${calls} calls\n`)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * A run is a burst — 13 transcripts plus one call per clip per arm — from a
 * single IP, straight into `VOICE_LIMITER`'s 30 requests per 60 seconds. That
 * guardrail exists to stop a stray script spending GPU, and the bench IS the
 * stray script; without backing off it would rate-limit itself somewhere in
 * the second arm and report the guardrail as a model failure.
 *
 * So a 429 waits and retries rather than counting against anything. Escalating,
 * because the window is 60 seconds wide and a fixed short delay would just
 * spend the retries without ever clearing it.
 */
const RETRY_MS = [2_000, 5_000, 10_000, 20_000, 40_000]

const post = async (query: string, body: FormData) => {
  for (let attempt = 0; ; attempt++) {
    const url = new URL(`${BASE}/api/voice${query}`)
    url.searchParams.set('club', CLUB)
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}` },
      body,
    })
    const d = await res.json().catch(() => ({})) as {
      error?: string
      transcript?: string
      commands?: unknown
      meta?: {
      sttMs: number; llmMs: number; stt: string; llm: string
      promptChars?: number
      usage?: { in: number; out: number; cached: number }
    }
    }
    if (res.status === 429 && attempt < RETRY_MS.length) {
      const wait = RETRY_MS[attempt]
      console.log(`  ↳ rate limited, waiting ${wait / 1000}s`)
      await sleep(wait)
      continue
    }
    // The body carries the Worker's own reason (`unknown llm`, `rate limited`,
    // `stt failed`); a bare status code would send you to the logs for
    // something already in your hand.
    if (!res.ok) throw new Error(`HTTP ${res.status}${d.error ? ` ${d.error}` : ''}`)
    return d
  }
}

/* ------------------------------------------------------------------ *
 * Phase 1 — transcribe once, cache, never again
 * ------------------------------------------------------------------ */

interface Cached { file: string; size: number; transcript: string; sttMs: number }

// Keyed by clip, invalidated by the recording's own filename and byte length:
// re-record a clip and it is transcribed again, leave it alone and it never
// costs a second call. `VOICE_BENCH_RETRANSCRIBE=1` forces the issue.
const cache = JSON.parse(await readFile(CACHE, 'utf8').catch(() => '{}')) as Record<string, Cached>
const force = process.env.VOICE_BENCH_RETRANSCRIBE === '1'

const transcripts = new Map<string, string>()

if (INPUT === 'said') {
  // Skipped entirely — no STT calls, no cache, no WER. There is nothing to
  // measure here: `said` compared against `said` is zero by construction, and
  // printing a perfect score for a step that did not run is exactly the kind
  // of number that gets quoted later.
  for (const fx of fixtures) transcripts.set(fx.clip, fx.said)
} else {
  console.log('=== transcripts (whisper) ===')
  for (const fx of fixtures) {
    const file = clipFor(fx.clip)!
    const bytes = await readFile(`${AUDIO_DIR}/${file}`)
    const hit = cache[fx.clip]
    let entry: Cached
    try {
      if (!force && hit && hit.file === file && hit.size === bytes.length) {
        entry = hit
      } else {
        const form = new FormData()
        form.append('audio', new Blob([bytes], { type: MIME[extOf(file)] }), file)
        form.append('context', JSON.stringify(fx.context))
        // `llm=off` returns the transcript and skips the parsing leg — the point
        // being to buy each clip's text exactly once.
        const d = await post('?stt=whisper&llm=off', form)
        entry = { file, size: bytes.length, transcript: d.transcript ?? '', sttMs: d.meta?.sttMs ?? 0 }
        cache[fx.clip] = entry
        // Written per clip, not once at the end: a run interrupted on clip 9
        // must not throw away the eight transcripts already paid for.
        await writeFile(CACHE, JSON.stringify(cache, null, 2))
      }
    } catch (err) {
      console.log(`${fx.clip}\tSTT FAIL\t${err instanceof Error ? err.message : String(err)}`)
      continue
    }
    // An empty transcript is NOT a clip that can be handed to the arms. Every
    // arm would parse "" and return [], which is a false OK for ru-11 (whose
    // expectation is an empty array) and a meaningless MISS for the rest.
    if (!entry.transcript.trim()) {
      console.log(`${fx.clip}\tEMPTY\tnothing transcribed — excluded from the arms`)
      continue
    }
    transcripts.set(fx.clip, entry.transcript)
    const e = wer(fx.said, entry.transcript)
    console.log(`${fx.clip}\twer=${e.toFixed(2)}\t${entry.sttMs}ms${hit && !force ? ' (cached)' : ''}\t«${entry.transcript}»`)
    // A transcript this wrong makes every arm's result meaningless for this clip
    // — they are all parsing the same wrong words. Said out loud rather than
    // left for someone to notice in the WER column.
    if (e > 0.4) console.log(`  ↳ said:   «${fx.said}»`)
  }

  const heard = fixtures.filter((f) => transcripts.has(f.clip))
  const wers = heard.map((f) => wer(f.said, transcripts.get(f.clip)!))
  console.log(`\n${heard.length}/${fixtures.length} clips transcribed`
    + `  median wer=${median(wers).toFixed(3)}  worst=${Math.max(...wers).toFixed(3)}\n`)
}

// Everything downstream is measured over the fixtures that actually have text,
// and says so — an arm scored out of 13 when only 9 were parseable would read
// as a much worse model than it is.
const runnable = fixtures.filter((f) => transcripts.has(f.clip))
if (runnable.length === 0) {
  console.error('\nNothing to compare. Check the base URL and the audio containers.')
  process.exit(1)
}

/* ------------------------------------------------------------------ *
 * Phase 2 — every arm parses the identical text
 * ------------------------------------------------------------------ */

console.log('=== extraction arms ===')
const totals = new Map(ARMS.map((a) => [a,
  { hit: 0, fail: 0, ms: [] as number[], tin: 0, tout: 0, tcached: 0 }]))
let promptChars: number | null = null

for (const fx of runnable) {
  for (const arm of ARMS) {
    const t = totals.get(arm)!
    // A dropped connection, a rate-limit, a 502 from upstream: none of it may
    // crash the process, because a run's whole point is the calls already paid
    // for on earlier clips. `fail` is counted and printed per arm rather than
    // swallowed — a silent skip would make an arm look healthier than it was.
    try {
      const form = new FormData()
      form.append('text', transcripts.get(fx.clip) ?? '')
      form.append('context', JSON.stringify(fx.context))
      const d = await post(`?llm=${encodeURIComponent(arm)}`, form)
      // Printed once, from the first reply. A prompt edit that has not reached
      // a long-running `npm run dev` looks exactly like a model that ignored
      // it, and this session has already spent calls on that ambiguity.
      if (promptChars === null && d.meta?.promptChars) {
        promptChars = d.meta.promptChars
        console.log(`(system prompt: ${promptChars} chars)`)
      }
      const state = stateFor(fx.context)
      const want = normalizeCommands({ commands: fx.expect }, state)
      const mine = normalizeCommands({ commands: d.commands }, state)
      const ok = sameCommands(mine.commands, want.commands)
      const ms = d.meta?.llmMs ?? 0
      if (ok) t.hit += 1
      t.ms.push(ms)
      // Measured, not estimated. This request is input-dominated — a ~1700
      // token system prompt against a two-command reply — so which arm is
      // cheaper depends on the split, and a reasoning model's thinking is
      // billed as output.
      if (d.meta?.usage) {
        t.tin += d.meta.usage.in
        t.tout += d.meta.usage.out
        t.tcached += d.meta.usage.cached
      }
      // Rejections are shown even on an OK: an arm that produced the right
      // commands PLUS an unscoreable one got the answer right and would still
      // put a ⚠️ on the player's confirmation card.
      const dropped = mine.rejected.length ? ` (+${mine.rejected.length} rejected)` : ''
      console.log(`${fx.clip}\t${arm}\t${ok ? 'OK ' : 'MISS'}\t${ms}ms${dropped}`)
      // A MISS is only actionable next to what was expected and why the
      // fixture exists — otherwise it is a clip number and a shrug. Shown as
      // the app would read it, with the raw reply last for when the two
      // disagree about something subtler than a score.
      if (!ok || dropped) {
        if (!ok) console.log(`  ↳ guards: ${fx.guards}`)
        for (const c of want.commands) console.log(`  ↳ want:   ${show(c)}`)
        for (const c of mine.commands) console.log(`  ↳ got:    ${show(c)}`)
        for (const r of mine.rejected) console.log(`  ↳ reject: ${r.reason} ${JSON.stringify(r.raw)}`)
        if (!mine.commands.length && !mine.rejected.length) console.log('  ↳ got:    (nothing)')
      }
    } catch (err) {
      // A failed call has no latency to report, so it is left out of `t.ms`
      // rather than recorded as a 0, which would flatter whichever arm fails
      // most. It still counts against `match`: a call that never returned a
      // usable answer did not get this clip right, and folding failures into
      // "not a match" over the same denominator is the reading that cannot be
      // gamed by an arm failing on its hardest clips instead of missing them.
      t.fail += 1
      console.log(`${fx.clip}\t${arm}\tFAIL\t${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

console.log('\n=== totals ===')
for (const [name, t] of totals) {
  // `match` and `fail` share the fixture count as their denominator — every
  // attempted clip counts against one or the other. `median` can only be
  // computed from calls that returned, so it states its own denominator rather
  // than implying it covers every clip.
  const n = Math.max(1, t.ms.length)
  // Per-call averages rather than run totals: a run narrowed with
  // VOICE_BENCH_ONLY would otherwise look cheap because it did less.
  const tok = t.tin
    ? `\tavg ${Math.round(t.tin / n)} in + ${Math.round(t.tout / n)} out`
      + (t.tcached ? ` (${Math.round(t.tcached / n)} cached)` : '')
    : ''
  console.log(`${name}\tmatch=${t.hit}/${runnable.length}\tfail=${t.fail}/${runnable.length}\t`
    + `median=${median(t.ms)}ms (n=${t.ms.length}/${runnable.length})${tok}\tinput=${INPUT}`)
}
