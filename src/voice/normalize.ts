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
  | 'unknown-player'  // a ref not in the roster
  | 'no-player'       // a command naming nobody
  | 'bad-shape'       // not an object, missing kind, unknown or disabled kind
  | 'out-of-range'    // a value outside its VOICE_KINDS bounds

export interface NormalizeResult {
  commands: NormalizedCommand[]
  rejected: { reason: RejectReason; raw: unknown }[]
}

/** The value a gated-off or omitted field takes. `completed` is special-cased
 *  against the endgame flag, matching the ScoreModal form defaults. */
const DEFAULTS: Record<string, string | number | boolean> = {
  pennants: 0, surrounding: 0, cities: 0, castles: 0, meeples: 1, count: 1,
  inn: false, cathedral: false, pig: false, magic: 'none', mode: 'farmer', bonus: 3,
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
    const playerIds: string[] = []
    let unknown = false
    for (const ref of c.players) {
      const id = typeof ref === 'string' ? refs.get(ref) : undefined
      if (!id) { unknown = true; break }
      playerIds.push(id)
    }
    if (unknown) { reject('unknown-player'); continue }

    // Fields: read the active ones, range-check, default the rest.
    const values: Record<string, string | number | boolean> = {}
    let bad = false
    for (const f of activeFields(kind, expansions)) {
      const v = c[f.key]
      if (v === undefined || v === null) {
        values[f.key] = f.key === 'completed' ? !state.endgame : DEFAULTS[f.key]
        continue
      }
      if (f.type === 'int') {
        if (typeof v !== 'number' || !Number.isInteger(v) || v < f.min || v > f.max) { bad = true; break }
        values[f.key] = v
      } else if (f.type === 'bool') {
        if (typeof v !== 'boolean') { bad = true; break }
        values[f.key] = v
      } else {
        if (!f.options.some((o) => o.value === v)) { bad = true; break }
        values[f.key] = v as string | number
      }
    }
    if (bad) { reject('out-of-range'); continue }
    // Every field the active set does not cover falls back to its default, so a
    // descriptor is always complete even when expansions are off.
    for (const f of VOICE_KINDS[kind].fields) {
      if (!(f.key in values)) {
        values[f.key] = f.key === 'completed' ? !state.endgame : DEFAULTS[f.key]
      }
    }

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
    // `addScore` ignores a zero amount, so an accepted zero row would do nothing.
    if (amount === 0) { reject('out-of-range'); continue }
    out.commands.push({ action: 'score', playerIds, desc, amount })
  }
  return out
}
