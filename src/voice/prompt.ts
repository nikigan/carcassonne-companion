import type { VoiceContext } from './context'
import { COLOR_TERMS } from './terms'
import { VOICE_KINDS, type VoiceField, type VoiceKind } from './fields'
import { activeFields, activeKinds } from './schema'

/**
 * `completed` has no `default` but is never required of the model — it derives
 * from the endgame flag, exactly as `normalize.ts` resolves it. Every OTHER
 * field without a `default` is a magnitude: omitting it means we do not know
 * what was scored, and the command is rejected rather than invented.
 */
const derivedNotRequired = 'completed'

/**
 * A field's name alone is not enough. `magic` is an enum
 * (`"none" | "mage" | "witch"`) sitting among genuine booleans (`inn`,
 * `cathedral`, `completed`), and asked for by name only the model emitted
 * `magic: false` — which `normalize.ts` rejected as `out-of-range`. The
 * schema does declare every type, but `strict` is off, so a type is a hint
 * there and only prose makes it binding. Enum values are rendered as JSON so
 * the quoting is unambiguous: `"none"`, not `none`.
 */
function describeField(f: VoiceField): string {
  const req = f.default === undefined && f.key !== derivedNotRequired ? ', required' : ''
  // `${min} to ${max}`, not `${min}-${max}`: `manual` has min -100, which
  // renders as the unreadable "integer -100-100".
  if (f.type === 'int') return `${f.key} (integer ${f.min} to ${f.max}${req})`
  if (f.type === 'bool') return `${f.key} (true or false${req})`
  return `${f.key} (${f.options.map((o) => JSON.stringify(o.value)).join(' | ')}${req})`
}

/**
 * Which fields each kind actually takes. This exists because the generated
 * schema CANNOT express it: it is deliberately flat — one shared property set
 * across every kind, since small models decode a flat schema far more
 * reliably than a nested oneOf — so every kind's fields are structurally legal
 * on every command. Observed consequence: for "Никита закрыл город на 4
 * клетки" the model emitted `count: 4` (a field belonging to `acrobats` and
 * `token`) instead of `tiles: 4`, which the schema accepted happily and
 * `normalize.ts` then rejected as `missing-field`.
 *
 * Built from `activeKinds`/`activeFields` — the very functions that build the
 * schema — so this list cannot drift from what the schema actually permits,
 * and a gated-off expansion drops out of both at once.
 *
 * See `describeField` for why each field carries its type, not just its name.
 */
function fieldsByKind(ctx: VoiceContext): string {
  return activeKinds(ctx.expansions)
    .map((kind) => `- ${kind}: ${activeFields(kind, ctx.expansions).map(describeField).join(', ')}`)
    .join('\n')
}

/** The upper bound `fields.ts` puts on a kind's `surrounding` — 8, one per
 *  neighbouring tile. Read from the table rather than written out, so the
 *  prompt cannot drift from what the schema will actually accept. */
function surroundingMax(kind: VoiceKind): number | null {
  const f = VOICE_KINDS[kind].fields.find((x) => x.key === 'surrounding')
  return f && f.type === 'int' ? f.max : null
}

/**
 * "Closed", with no number. A speaker who says «Синий закрыл монастырь» has
 * already stated everything the score needs — a completed monastery is 9
 * points however many tiles surround it — but WHICH field carries that
 * differs by kind, and the model cannot infer the difference:
 *
 *   - `cloister` and `abbey` have `completed`. Setting it true makes the tile
 *     count irrelevant (`scoreCloister` returns 9 outright), which is exactly
 *     why the schema lets those two omit `surrounding`.
 *   - `garden` has NO `completed` field — a garden is scored at its current
 *     size, see `GardenForm` — so "closed" can only be said as `surrounding`
 *     at its maximum. Left unstated, a fully-closed garden gets an invented
 *     tile count or no command at all.
 *
 * The scoring sheet's own forms already default `surrounding` to 8 for all
 * three, so this only teaches voice what the manual path has always assumed.
 */
function closedRules(ctx: VoiceContext): string[] {
  const kinds = new Set(activeKinds(ctx.expansions))
  const out: string[] = []
  const withCompleted = (['cloister', 'abbey'] as const).filter((k) => kinds.has(k))
  if (withCompleted.length > 0) {
    out.push(
      `- A feature said to be closed or finished with NO number is fully closed. For ${withCompleted.join(' and ')}, `
      + 'set completed true and leave surrounding out — a closed one scores the same whatever surrounds it.',
    )
  }
  const gardenMax = kinds.has('garden') ? surroundingMax('garden') : null
  if (gardenMax !== null) {
    out.push(`- A garden has no completed field, so a garden said to be closed is surrounding: ${gardenMax}.`)
  }
  return out
}

/**
 * The system prompt. It carries what the schema cannot express: who the
 * players are, which fields belong to which kind, how to read the endgame
 * default, and the arity rules. Which kinds exist and which players may be
 * named DO live in the generated schema, where constrained decoding makes
 * them a guarantee rather than a request — but the field-to-kind mapping is
 * not among them (see `fieldsByKind`).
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
    // `players` and `kind` are named here, not just in the per-kind list
    // below, because that list is introduced with "use ONLY these" — and
    // `players` is a top-level property belonging to no kind, so an earlier
    // wording that omitted it got the model to drop `players` altogether and
    // every command was rejected as `no-player`. The schema marks both
    // `required`, but `strict` is off, so that is a hint and not a rule.
    'Every command object ALWAYS carries `players` (one or more of the refs',
    'above) and `kind`, plus the fields listed below for that kind. Use ONLY the',
    'fields listed for the kind you chose; a field belonging to another kind is',
    'invalid, a field marked (required) must always be given, and every value',
    'must match the type shown in brackets:',
    fieldsByKind(ctx),
    '',
    'Rules:',
    // Nova-3 did this server-side with `numerals: true`. Whisper has no
    // equivalent, so with it as the default STT the transcript now reads
    // "на четыре клетки" rather than "на 4 клетки" and the conversion has
    // to be asked for here instead.
    '- A number may be spoken as a word ("четыре", "four"). Always emit it as an integer.',
    ...closedRules(ctx),
    '- One utterance may contain several commands. Emit one array entry per command.',
    '- A feature scored by several players at once is ONE command listing all of them.',
    '- A command carries one token type only. "grain and cloth" is two commands.',
    ctx.endgame
      ? '- This is scoring at the end of the game: assume a feature is NOT completed unless the speaker says it is.'
      : '- This is mid-game scoring: assume a feature IS completed unless the speaker says otherwise.',
    '- If the utterance names nothing scoreable, return an empty commands array.',
  ].join('\n')
}
