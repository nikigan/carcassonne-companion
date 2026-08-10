import { readFile, readdir } from 'node:fs/promises'

// Posts each clip in `fixtures/voice/expected.json` to `/api/voice` three ways
// and prints a per-clip and per-arm comparison. This is the evidence the design
// deferred the STT choice to — see Task 13 of the plan.
//
// Runs against ANY host serving the Worker, including a local one:
//
//   npm run dev                                            # terminal 1
//   VOICE_BENCH_URL=http://localhost:5173 npm run voice:bench   # terminal 2
//
// `env.AI.run` has no local emulation — it reaches the real account from
// `wrangler dev` exactly as it does in production — so a local run still costs
// real neurons. What it does NOT need is a deploy, which matters while
// `/api/voice` lives on a branch: the default base below is the deployed
// production Worker, and it will 404 until the branch ships. Deliberately not
// wired into `test:run`.
const BASE = process.env.VOICE_BENCH_URL ?? 'https://carcassonne.gankin.xyz'
const ARMS = [
  { name: 'nova-3 +vocab', q: '?stt=nova3' },
  { name: 'nova-3 -vocab', q: '?stt=nova3&vocab=off' },
  { name: 'whisper +vocab', q: '?stt=whisper' },
]

const AUDIO_DIR = 'fixtures/audio'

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

/** Lowercases and strips punctuation before tokenizing. Nova-3's
 *  `smart_format` capitalizes and punctuates its transcript; `said` in the
 *  fixture is plain text. Comparing them without normalizing would charge an
 *  arm word-error for punctuation and casing it never actually got wrong —
 *  e.g. a trailing period turns a perfectly-heard last word into a
 *  substitution. `filter(Boolean)` also drops punctuation-only tokens
 *  (`'...'.split(/\s+/)` keeps `'...'` as one "word"), which matters for a
 *  provider that hallucinates filler onto silence instead of returning
 *  nothing. */
/**
 * Spelled-out numbers folded to digits, because the ARMS DISAGREE ABOUT THIS BY
 * DESIGN: nova-3 runs with `numerals: true` and hands back «4», Whisper has no
 * equivalent and hands back «четыре». Whichever way `said` is written, one arm
 * would be charged a substitution on nearly every fixture for a transcription
 * that was perfectly correct — and WER is one of the two numbers this bench
 * exists to compare the arms on.
 *
 * Only the forms these fixtures actually use, oblique cases included. A word
 * that is missing simply compares as itself, exactly as before, so the failure
 * mode of an incomplete table is the old behaviour rather than a wrong one.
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

// Preflight, BEFORE the first paid call. `expected.json` names clips by
// basename only, so whatever container the recording device produced drops in
// as `<clip>.<ext>` without editing the answer key. A missing or unreadable
// clip discovered mid-run costs real money on every fixture before it and
// teaches nothing, so every problem is collected and reported at once.
const recorded = await readdir(AUDIO_DIR).catch(() => [] as string[])
const clipFor = (clip: string) => recorded.find((f) => baseOf(f) === clip)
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

// Named up front: every arm below bills real Workers AI, and `BASE` silently
// defaulting to a host where `/api/voice` does not exist yet is the one way to
// get a full run of identical failures.
console.log(`${fixtures.length} clips × ${ARMS.length} arms → ${BASE}/api/voice\n`)

const totals = new Map(ARMS.map((a) => [a.name, { hit: 0, fail: 0, wer: [] as number[], ms: [] as number[] }]))

for (const fx of fixtures) {
  for (const arm of ARMS) {
    const t = totals.get(arm.name)!
    // Everything below — reading the clip, the request, and the response —
    // can fail independently (a missing/renamed clip, a dropped connection,
    // a non-2xx status, a malformed body) and none of it should crash the
    // process: a run's whole point is the calls already paid for on earlier
    // clips, and losing that to one bad clip near the end is worse than a
    // recorded failure. `fail` is counted and printed per arm rather than
    // swallowed, precisely because a silent skip would make an arm look
    // healthier than it was.
    try {
      const file = clipFor(fx.clip)!
      const form = new FormData()
      form.append(
        'audio',
        new Blob([await readFile(`${AUDIO_DIR}/${file}`)], { type: MIME[extOf(file)] }),
        file,
      )
      form.append('context', JSON.stringify(fx.context))
      const res = await fetch(`${BASE}/api/voice${arm.q}`, { method: 'POST', body: form })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const d = await res.json() as {
        transcript: string; commands: unknown; meta: { sttMs: number; llmMs: number }
      }
      const ok = matches(d.commands, fx.expect, Boolean(fx.context.endgame))
      const e = wer(fx.said, d.transcript)
      const ms = d.meta.sttMs + d.meta.llmMs
      if (ok) t.hit += 1
      t.wer.push(e); t.ms.push(ms)
      console.log(`${fx.clip}\t${arm.name}\t${ok ? 'OK ' : 'MISS'}\twer=${e.toFixed(2)}\t${ms}ms\t«${d.transcript}»`)
      // A MISS is only actionable next to what was expected and why the
      // fixture exists — otherwise it is a clip number and a shrug.
      if (!ok) {
        console.log(`  ↳ guards: ${fx.guards}`)
        console.log(`  ↳ want:   ${JSON.stringify(fx.expect)}`)
        console.log(`  ↳ got:    ${JSON.stringify(d.commands)}`)
      }
    } catch (err) {
      // A failed call cannot report a WER or a latency — there is no
      // transcript and no `meta` to measure — so it is counted here and
      // left out of `t.wer`/`t.ms` rather than recorded as a 0, which would
      // silently flatter whichever arm fails the most. It DOES still count
      // against `match`, below: a call that never returned a usable answer
      // did not get this clip right, and folding failures into "not a
      // match" (same denominator as everything else, `fixtures.length`) is
      // the reading that can't be gamed by an arm that fails on its hardest
      // clips instead of attempting and missing them.
      t.fail += 1
      console.log(`${fx.clip}\t${arm.name}\tFAIL\t${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

console.log('\n=== totals ===')
for (const [name, t] of totals) {
  const avgWer = t.wer.reduce((a, b) => a + b, 0) / Math.max(1, t.wer.length)
  // `match` and `fail` share the fixture count as their denominator — every
  // attempted clip counts against one or the other. `wer` and `median` can
  // only be computed from calls that actually returned a transcript, so
  // each states its own (possibly smaller) denominator rather than implying
  // it covers every clip the way a bare number would.
  console.log(`${name}\tmatch=${t.hit}/${fixtures.length}\tfail=${t.fail}/${fixtures.length}\t` +
    `wer=${avgWer.toFixed(3)} (n=${t.wer.length}/${fixtures.length})\t` +
    `median=${median(t.ms)}ms (n=${t.ms.length}/${fixtures.length})`)
}
