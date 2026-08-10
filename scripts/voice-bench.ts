import { readFile, readdir, writeFile } from 'node:fs/promises'

// Compares the EXTRACTION step — the model that turns a transcript into
// commands — over the fixtures in `fixtures/voice/expected.json`.
//
//   npm run dev                                                # terminal 1
//   VOICE_BENCH_URL=http://localhost:5173 npm run voice:bench  # terminal 2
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

// Arm keys, resolved server-side by `LLM_ARMS` in `src/server/voice.ts` — an
// allow-list there, so a typo comes back as a 400 listing the real ones rather
// than silently running production settings and reporting a tie.
//
// `20b-low` is production and belongs in every run as the baseline; the other
// two are one question, not two. GLM-4.7-Flash and Gemma both run with thinking
// OFF — the bet being that this task no longer needs reasoning, since the
// prompt now carries every kind's definition, every field's meaning and the
// spoken vocabulary. If a non-reasoning pass matches the baseline, the
// reasoning budget gpt-oss spends is buying latency and nothing else.
//
// Others in the allow-list, for `VOICE_BENCH_ARMS=a,b,c`: `20b-low-t0`,
// `20b-medium`, `20b-high`, `120b-low`, `120b-medium`, and `glm-flash-think` /
// `gemma-26b-think` — the same two with thinking left on, so "off" is measured
// against something rather than asserted.
const ARMS = (process.env.VOICE_BENCH_ARMS ?? '20b-low,glm-flash,gemma-26b')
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

interface Fixture {
  clip: string
  lang: string
  /** Why this fixture exists — printed beside a MISS, so a failure names the
   *  regression it belongs to instead of just a clip number. */
  guards: string
  said: string
  context: { endgame?: boolean }
  expect: Record<string, unknown>[]
}

/**
 * Under strict-mode Structured Outputs an optional field is a NULLABLE one —
 * strict requires every property in `required`, so `null` is the only way the
 * model can say "not given" (see `isOptional` in `src/voice/schema.ts`).
 * `normalize.ts` reads it that way too, treating `null` and `undefined`
 * identically. Comparing raw would fail a correct reply purely on how it
 * spelled an absence.
 */
const dropNulls = (c: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(c).filter(([, v]) => v !== null))

/**
 * `completed` is the one field with no constant default: `normalize.ts`
 * resolves an omitted one from the game's endgame flag, and the prompt tells
 * the model the same convention, so "closed" mid-game is equally correctly
 * expressed as `true` or as silence. Resolving it on BOTH sides is what stops
 * that being a coin flip — the alternative is a fixture that MISSes half the
 * time for a reply that would have scored exactly right in the app.
 *
 * This is the only rule duplicated from `normalize.ts`; the bench cannot
 * import it (`node --experimental-strip-types` will not resolve the app's
 * extensionless specifiers), so it is kept to the single line it mirrors.
 */
const resolveCompleted = (c: Record<string, unknown>, endgame: boolean): Record<string, unknown> =>
  'completed' in c ? c : { ...c, completed: !endgame }

/**
 * Order-insensitive structural match — insensitive on two axes, not one:
 * which order the model lists several commands in (the model may emit them
 * in any order — see `src/server/voice.ts`, which never sorts `commands`),
 * AND which order it lists several players named in the SAME command ("red
 * and green completed the road" carries no ranking between red and green,
 * so `players: ['p2','p1']` must match `players: ['p1','p2']`). Sorting only
 * the top-level command list and leaving `players` order-sensitive would
 * quietly fail a correct multi-player transcription and bias the bench
 * against whichever arm happens to reorder names.
 */
const matches = (got: unknown, want: Record<string, unknown>[], endgame: boolean): boolean => {
  if (!Array.isArray(got) || got.length !== want.length) return false
  const key = (c: unknown): string => {
    const clean = resolveCompleted(dropNulls(c as Record<string, unknown>), endgame)
    const entries = Object.entries(clean).map(
      ([k, v]) => [k, Array.isArray(v) ? [...v].sort() : v] as [string, unknown],
    )
    entries.sort(([a], [b]) => a.localeCompare(b))
    return JSON.stringify(entries)
  }
  return got.map(key).sort().join('|') === want.map(key).sort().join('|')
}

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

const fixtures = JSON.parse(await readFile('fixtures/voice/expected.json', 'utf8')) as Fixture[]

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
    const res = await fetch(`${BASE}/api/voice${query}`, { method: 'POST', body })
    const d = await res.json().catch(() => ({})) as {
      error?: string
      transcript?: string
      commands?: unknown
      meta?: { sttMs: number; llmMs: number; stt: string; llm: string }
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
const totals = new Map(ARMS.map((a) => [a, { hit: 0, fail: 0, ms: [] as number[] }]))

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
      const ok = matches(d.commands, fx.expect, Boolean(fx.context.endgame))
      const ms = d.meta?.llmMs ?? 0
      if (ok) t.hit += 1
      t.ms.push(ms)
      console.log(`${fx.clip}\t${arm}\t${ok ? 'OK ' : 'MISS'}\t${ms}ms`)
      // A MISS is only actionable next to what was expected and why the
      // fixture exists — otherwise it is a clip number and a shrug.
      if (!ok) {
        console.log(`  ↳ guards: ${fx.guards}`)
        console.log(`  ↳ want:   ${JSON.stringify(fx.expect)}`)
        console.log(`  ↳ got:    ${JSON.stringify(d.commands)}`)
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
  console.log(`${name}\tmatch=${t.hit}/${runnable.length}\tfail=${t.fail}/${runnable.length}\t`
    + `median=${median(t.ms)}ms (n=${t.ms.length}/${runnable.length})\tinput=${INPUT}`)
}
