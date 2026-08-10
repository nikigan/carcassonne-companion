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
  | 'unknown-player'  // a players[] ref that does not resolve to a real player
  | 'no-player'       // players[] present but empty
  | 'bad-shape'       // not an object, or `kind` is missing/unknown/inactive, or
                       // (belt-and-braces) a computed amount that is non-finite
  | 'missing-field'   // a field with no VoiceField `default` (a magnitude) was omitted
  | 'out-of-range'    // a supplied value fails its type/bounds/enum check, a
                       // cross-field rule (e.g. pennants > tiles), or a computed
                       // amount that rounds to zero — `addScore` silently no-ops
                       // on zero, so an accepted zero row would look applied
                       // while doing nothing

export interface NormalizeResult {
  commands: NormalizedCommand[]
  rejected: { reason: RejectReason; raw: unknown }[]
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

/**
 * `cloister` and `abbey` list `surrounding` BEFORE `completed` in fields.ts,
 * so the field loop in `normalizeCommands` can't simply peek at `completed`'s
 * not-yet-resolved value the moment it reaches `surrounding` — this is a
 * targeted pre-pass, run once per command, that resolves `completed` the same
 * way the loop itself would (a supplied boolean value, else `!state.endgame`)
 * so the loop can consult the result up front. A completed cloister/abbey's
 * `surrounding` is provably irrelevant to its score (`scoreCloister` ignores
 * it whenever `completed` is true — see scoring.ts), so a speaker who says
 * "the monastery is closed" has stated everything the score needs and should
 * not be rejected for not also naming a tile count that would be thrown away.
 * `garden` is deliberately excluded: it carries no `completed` field at all
 * (see fields.ts), so there is nothing here to resolve and its `surrounding`
 * stays an unconditional magnitude.
 */
const SURROUNDING_OPTIONAL_WHEN_COMPLETE = new Set<VoiceKind>(['cloister', 'abbey'])

function resolvesCompletedTrue(
  kind: VoiceKind, c: Record<string, unknown>, state: GameState,
): boolean {
  if (!SURROUNDING_OPTIONAL_WHEN_COMPLETE.has(kind)) return false
  const v = c.completed
  if (typeof v === 'boolean') return v
  if (v === undefined || v === null) return !state.endgame
  // Malformed (present but not a boolean) — leave `surrounding` mandatory;
  // the field loop's own `completed` check rejects the command as
  // out-of-range regardless of what's decided here.
  return false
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
    const rawIds: string[] = []
    let unknownRef = false
    for (const ref of c.players) {
      const id = typeof ref === 'string' ? refs.get(ref) : undefined
      if (!id) { unknownRef = true; break }
      rawIds.push(id)
    }
    if (unknownRef) { reject('unknown-player'); continue }
    // A ref repeated in one command (e.g. ['p1', 'p1']) must still score its
    // player once — same precedent as copyEntry's target-id dedup.
    const playerIds = [...new Set(rawIds)]

    // Fields: read the active ones, range-check, default the rest. Resolved
    // once up front (see the doc comment above) so the loop can use it the
    // moment it reaches `surrounding`, which precedes `completed` in the
    // field list for both kinds it applies to.
    const completedTrue = resolvesCompletedTrue(kind, c, state)
    const values: Record<string, string | number | boolean> = {}
    let badReason: RejectReason | null = null
    for (const f of activeFields(kind, expansions)) {
      const v = c[f.key]
      if (v === undefined || v === null) {
        if (f.key === 'completed') { values[f.key] = !state.endgame; continue }
        // `surrounding` on a cloister/abbey that resolves `completed` is the
        // one magnitude field allowed to go unstated — its value can never
        // affect the score in that branch, so defaulting it invents nothing.
        if (f.key === 'surrounding' && completedTrue) { values[f.key] = 0; continue }
        // No `default` on the field spec means this is a magnitude — defaulting
        // it would invent a score the speaker never said, so the command is
        // incomplete rather than malformed-but-fixable.
        if (f.default === undefined) { badReason = 'missing-field'; break }
        values[f.key] = f.default
        continue
      }
      if (f.type === 'int') {
        if (typeof v !== 'number' || !Number.isInteger(v) || v < f.min || v > f.max) { badReason = 'out-of-range'; break }
        values[f.key] = v
      } else if (f.type === 'bool') {
        if (typeof v !== 'boolean') { badReason = 'out-of-range'; break }
        values[f.key] = v
      } else {
        if (!f.options.some((o) => o.value === v)) { badReason = 'out-of-range'; break }
        values[f.key] = v as string | number
      }
    }
    if (badReason) { reject(badReason); continue }
    // Every field the active set does not cover falls back to its default, so a
    // descriptor is always complete even when expansions are off. A magnitude
    // field (no `default`) can never be completed this way, so a kind whose
    // magnitude field is itself gated off is rejected rather than silently
    // scored as NaN.
    for (const f of VOICE_KINDS[kind].fields) {
      if (f.key in values) continue
      if (f.key === 'completed') { values[f.key] = !state.endgame; continue }
      if (f.default === undefined) { badReason = 'missing-field'; break }
      values[f.key] = f.default
    }
    if (badReason) { reject(badReason); continue }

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
    // Belt-and-braces: no path should ever produce a non-finite amount, but a
    // NaN reaching a player's score would poison every later total, so this is
    // checked directly rather than trusted to follow from the checks above.
    if (!Number.isFinite(amount)) { reject('bad-shape'); continue }
    // `addScore` ignores a zero amount, so an accepted zero row would do nothing.
    if (amount === 0) { reject('out-of-range'); continue }
    out.commands.push({ action: 'score', playerIds, desc, amount })
  }
  return out
}
