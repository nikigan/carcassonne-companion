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

/**
 * Whether the model may omit this field, expressed under strict mode as a
 * nullable type — strict requires EVERY property in `required`, so nullability
 * is the only way to say "optional".
 *
 * A magnitude (no `default`) must NOT be nullable: that is precisely the
 * guarantee worth having, since omitting it means we do not know what was
 * scored. `completed` is the one exception, and mirrors `normalize.ts`
 * exactly, so the model is never forced to invent a value the validator would
 * have excused — it derives from the endgame flag on a road or city, and from
 * the tile count on a monastery-like feature, which carries no `completed`
 * field at all.
 */
const optional = (_kind: VoiceKind, f: VoiceField): boolean =>
  f.default !== undefined || f.key === 'completed'

const jsonType = (f: VoiceField, nullable: boolean, ctx: VoiceContext): object => {
  const t = (base: string) => (nullable ? [base, 'null'] : base)
  // `minimum`/`maximum` are supported under strict mode, so the bounds in
  // fields.ts become structural rather than something normalize.ts has to
  // catch after the fact.
  if (f.type === 'int') return { type: t('integer'), minimum: f.min, maximum: f.max }
  if (f.type === 'bool') return { type: t('boolean') }
  // A second player, in its own role. Its value set is the same ref enum
  // `players` gets, so an invented opponent is structurally impossible rather
  // than something normalize.ts has to catch — the guarantee the whole
  // context-generated schema exists for.
  if (f.type === 'player') {
    const refs = ctx.players.map((p) => p.ref)
    return { type: t('string'), enum: nullable ? [...refs, null] : refs }
  }
  const values = f.options.map((o) => o.value)
  // `enum` constrains the value set independently of `type`, so a nullable
  // enum has to list null as well or null would be excluded right back out.
  return {
    type: t(typeof values[0] === 'number' ? 'integer' : 'string'),
    enum: nullable ? [...values, null] : values,
  }
}

/**
 * One strict-mode branch: exactly the fields THIS kind carries, nothing else.
 * `kind` is a single-value enum, which is what lets the decoder pick a branch
 * and then constrain the rest of the object to that branch's properties.
 */
function commandSchema(kind: VoiceKind, ctx: VoiceContext): object {
  const properties: Record<string, object> = {
    kind: { type: 'string', enum: [kind] },
    players: {
      type: 'array',
      minItems: 1,
      // `maxItems` IS supported under strict mode (checked against the
      // Structured Outputs keyword list), so "one player per command" is a
      // decoding constraint rather than another line of prose the model may
      // weigh against the neighbouring "several players is one command" rule —
      // which is exactly how a per-player count came back summed. See
      // `singlePlayer` in fields.ts.
      ...(VOICE_KINDS[kind].singlePlayer ? { maxItems: 1 } : {}),
      items: { type: 'string', enum: ctx.players.map((p) => p.ref) },
    },
  }
  for (const f of activeFields(kind, ctx.expansions)) {
    properties[f.key] = jsonType(f, optional(kind, f), ctx)
  }
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    // Strict mode requires every property listed. Optionality is carried by
    // the nullable types above, not by absence from this list.
    required: Object.keys(properties),
  }
}

/**
 * The response schema, as a per-kind `anyOf` under strict mode.
 *
 * This was a single FLAT object — one shape carrying the union of every active
 * field — on the reasoning that small models under constrained decoding handle
 * a flat schema more reliably than a nested `oneOf`. That reasoning predates
 * both the move to `@cf/openai/gpt-oss-20b` and `strict: true`, and flatness
 * cost four live failures in a row, each one something the schema *declared*
 * but could not *enforce*:
 *
 *   - the model wrapped nothing: a bare array instead of `{commands: […]}`
 *   - `players` went missing, though the schema marked it required
 *   - `count: 4` on a `city` — legal, because every kind's fields were legal
 *     on every command
 *   - `magic: false` on an enum of "none" | "mage" | "witch"
 *
 * Under strict mode each of those becomes structurally impossible rather than
 * merely discouraged. Flat + strict would NOT have achieved that: strict
 * demands every property appear in `required`, so a shared `tiles` would have
 * to be nullable for the sake of `cloister`, and the model could still answer
 * `tiles: null` on a city. Per-kind branches are what make a magnitude
 * genuinely mandatory.
 *
 * The root stays an object with `commands` — strict forbids `anyOf` at the
 * root — and the branch list collapses to a single schema when only one kind
 * is active, since an `anyOf` of one is noise for the decoder.
 *
 * `normalize.ts` still validates everything independently: `strict` is a
 * request to Workers AI, and nothing here has yet confirmed it is honoured.
 */
export function buildResponseSchema(ctx: VoiceContext): object {
  const kinds = activeKinds(ctx.expansions)
  const items = kinds.length === 1
    ? commandSchema(kinds[0], ctx)
    : { anyOf: kinds.map((k) => commandSchema(k, ctx)) }
  return {
    type: 'object',
    additionalProperties: false,
    properties: { commands: { type: 'array', items } },
    required: ['commands'],
  }
}
