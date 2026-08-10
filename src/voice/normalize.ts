import type { GameState, ScoreDescriptor, TokenDelta } from '../types'
import { SURROUNDING_FULL } from '../scoring'
import { amountOf } from '../game/amount'
import { COMPLETED_FROM_SURROUNDING, VOICE_KINDS, type VoiceKind } from './fields'
import { activeExpansions, playerRefs } from './context'
import { activeFields, activeKinds } from './schema'

export type NormalizedCommand =
  | { action: 'score'; playerIds: string[]; desc: ScoreDescriptor; amount: number }
  /** No `amount` — tokens move a counter, they do not score. */
  | { action: 'tokens'; playerIds: string[]; delta: TokenDelta }

export type RejectReason =
  | 'unknown-player'  // a players[] ref that does not resolve to a real player
  | 'no-player'       // players[] present but empty
  | 'too-many-players' // several refs on a kind that scores one player per command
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
    // A per-player magnitude carries no way to say who had how many, so a
    // command naming two players cannot be repaired here: splitting it would
    // hand BOTH players the one number, which is the very error this catches.
    // Rejected rather than guessed, like every other unresolvable command.
    // The schema already forbids it (`maxItems: 1`); this is the backstop for
    // when the decoder does not honour it.
    if (VOICE_KINDS[kind].singlePlayer && playerIds.length > 1) {
      reject('too-many-players'); continue
    }

    // Fields: read the active ones, range-check, default the rest. Resolved
    // once up front (see the doc comment above) so the loop can use it the
    // moment it reaches `surrounding`, which precedes `completed` in the
    // field list for both kinds it applies to.
    const values: Record<string, string | number | boolean> = {}
    let badReason: RejectReason | null = null
    for (const f of activeFields(kind, expansions)) {
      const v = c[f.key]
      if (v === undefined || v === null) {
        if (f.key === 'completed') { values[f.key] = !state.endgame; continue }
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

    // `completed` on a monastery-like feature is not something the speaker
    // states independently — it IS "all eight neighbours are placed", which is
    // how CloisterForm/AbbeyForm derive it in ScoreModal.tsx. Deriving it here
    // keeps voice from minting a descriptor the scoring sheet cannot produce
    // (`{ surrounding: 3, completed: true }` scoring a flat 9) and stops a
    // missing value falling back to the endgame flag instead of to the tile
    // count the speaker actually gave.
    if (COMPLETED_FROM_SURROUNDING.has(kind)) {
      values.completed = Number(values.surrounding) >= SURROUNDING_FULL
    }

    // The pig never applies to the barn owner (`scoreField` ignores it there),
    // so the scoring sheet hides the toggle the moment barn is picked and can
    // never produce `{ mode: 'barn', pig: true }`. Left standing, that pairing
    // would print a 🐷 in the log on a score that does not include it.
    if (kind === 'field' && values.mode === 'barn') values.pig = false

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
