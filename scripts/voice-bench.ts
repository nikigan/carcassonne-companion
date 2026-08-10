import { readFile } from 'node:fs/promises'

// Hits the deployed Worker (Workers AI has no local emulation, so there is no
// dev-server equivalent) with each clip in `fixtures/voice/expected.json`,
// three ways, and prints a per-clip and per-arm comparison. This is the
// evidence the design deferred the STT choice to — see Task 13 of the plan.
// Costs real money per run (`env.AI.run` on a live account) and needs the
// network: deliberately NOT wired into `test:run`.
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
const matches = (got: unknown, want: Record<string, unknown>[]): boolean => {
  if (!Array.isArray(got) || got.length !== want.length) return false
  const key = (c: unknown): string => {
    const entries = Object.entries(c as Record<string, unknown>).map(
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
const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)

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
