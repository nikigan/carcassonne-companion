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
