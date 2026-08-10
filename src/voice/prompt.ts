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
 * "Closed", with no number. «Синий закрыл монастырь» already states the whole
 * score — a finished monastery is 9 points — but none of the monastery-like
 * kinds carries a "completed" field for the model to set. A monastery is
 * finished exactly when all eight neighbours are placed, so `normalize.ts`
 * derives completion from the tile count (and a garden, always taken at its
 * current size, has no completion at all). "Closed" therefore has exactly one
 * expression for all of them: `surrounding` at its maximum.
 *
 * The bound is read from the table rather than written out, so the prompt
 * cannot drift from what the strict schema will accept, and the sentence lists
 * only the kinds actually in play.
 */
function closedRule(ctx: VoiceContext): string[] {
  const kinds = activeKinds(ctx.expansions).filter((k) => surroundingMax(k) !== null)
  if (kinds.length === 0) return []
  const max = surroundingMax(kinds[0])
  return [
    `- ${kinds.join(', ')}: a feature said to be closed or finished with NO number is fully `
    + `surrounded — emit surrounding: ${max}. Only give a smaller number if the speaker states one.`,
  ]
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
    ...closedRule(ctx),
    '- One utterance may contain several commands. Emit one array entry per command.',
    '- A feature scored by several players at once is ONE command listing all of them.',
    '- A command carries one token type only. "grain and cloth" is two commands.',
    ctx.endgame
      ? '- This is scoring at the end of the game: assume a feature is NOT completed unless the speaker says it is.'
      : '- This is mid-game scoring: assume a feature IS completed unless the speaker says otherwise.',
    '- If the utterance names nothing scoreable, return an empty commands array.',
  ].join('\n')
}
