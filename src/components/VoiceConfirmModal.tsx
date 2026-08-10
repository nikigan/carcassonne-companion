import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { GoodType, Player, TokenDelta } from '../types'
import type { ExpansionId } from '../expansions'
import type { NormalizedCommand } from '../voice/normalize'
import type { VoiceProposal } from '../useVoice'
import { amountOf } from '../voice/normalize'
import { activeFields } from '../voice/schema'
import type { VoiceKind } from '../voice/fields'
import { formatDescriptor, useI18n, type Strings } from '../i18n'
import { GOODS_EMOJI } from '../scoring'
import { contrastText } from '../colors'
import { NumberField, SegmentedField, Toggle } from './ScoreFields'

interface Props {
  proposal: VoiceProposal
  players: Player[]
  /** Which expansions are on in this game — the editors must show exactly the
   *  fields the schema offered the model, never more. */
  expansions: ExpansionId[]
  onApply: (rows: NormalizedCommand[]) => void
  onCancel: () => void
}

type TokenGood = keyof TokenDelta

/**
 * A token row carries a `TokenDelta` (`{ wine: 2 }`) rather than a descriptor,
 * but its editors are the ordinary `token`/`count` fields from `VOICE_KINDS` —
 * so the generic field loop can drive it like any other row once the two
 * shapes are bridged. Exactly one good is ever present: `normalize.ts` builds
 * the delta as `{ [good]: count }`, and the prompt requires one token type per
 * command.
 */
export function tokenEntry(delta: TokenDelta): { good: TokenGood; count: number } {
  const hit = (Object.entries(delta) as [TokenGood, number | undefined][])
    .find(([, n]) => typeof n === 'number' && n !== 0)
  return hit ? { good: hit[0], count: hit[1] as number } : { good: 'wine', count: 1 }
}

export function tokenDelta(good: TokenGood, count: number): TokenDelta {
  return { [good]: count }
}

/**
 * Localized label for a scoring field, keyed by `${kind}.${key}` — the same
 * naming ScoreModal.tsx already uses for the identical concept, so a player
 * sees "Tiles" here and "Tiles" there, never "tiles". Falls back to the raw
 * key so a future field added to fields.ts without a matching entry here
 * degrades to something visible (if ugly) rather than crashing.
 */
function fieldLabel(kind: VoiceKind, key: string, t: Strings): string {
  const table: Partial<Record<string, string>> = {
    'road.tiles': t.tiles,
    'road.completed': t.completed,
    'road.inn': t.inn,
    'road.magic': t.magicLabel,
    'city.tiles': t.tiles,
    'city.pennants': t.pennants,
    'city.completed': t.completed,
    'city.cathedral': t.cathedral,
    'city.magic': t.magicLabel,
    'cloister.surrounding': t.surroundingTiles,
    'cloister.completed': t.completed,
    'garden.surrounding': t.surroundingTiles,
    'abbey.surrounding': t.surroundingTiles,
    'abbey.completed': t.completed,
    'field.cities': t.completedCities,
    'field.pig': t.pig,
    'field.castles': t.featureNames.castle,
    'field.mode': t.fieldModeLabel,
    'castle.value': t.castleValue,
    'message.points': t.points,
    'circus.animal': t.circusAnimal,
    'circus.meeples': t.meeples,
    'acrobats.count': t.acrobatsCount,
    'ringmaster.tiles': t.ringmasterTiles,
    'fairy.bonus': t.featureNames.fairy,
    'manual.amount': t.points,
    'token.token': t.voiceTokenGood,
    'token.count': t.voiceTokenCount,
  }
  return table[`${kind}.${key}`] ?? key
}

/** Localized label for a token-row good — `gold` isn't a `GoodType` (it's not
 *  a trade good), so it's handled separately from `t.goodNames`. */
function tokenLabel(key: string, t: Strings): string {
  if (key === 'gold') return t.goldIngots
  return t.goodNames[key as GoodType] ?? key
}

const goodEmoji = (key: string) => GOODS_EMOJI[key as GoodType] ?? '🟨'

/** Localized label for one enum field's value — the values that aren't
 *  self-evident from the field alone (`magic`, `field.mode`, `circus.animal`,
 *  `fairy.bonus`, a token's good) each get their own case; everything else
 *  falls back to the raw value so an unhandled future enum still renders
 *  something. */
function enumLabel(kind: VoiceKind, key: string, value: string | number, t: Strings): string {
  if (key === 'magic') {
    return value === 'mage' ? t.mage : value === 'witch' ? t.witch : t.magicNone
  }
  if (kind === 'field' && key === 'mode') {
    return value === 'barn' ? t.barn : value === 'barnCut' ? t.barnCutShort : t.featureNames.field
  }
  if (kind === 'circus' && key === 'animal') {
    return (t.animalNames as Record<string, string>)[String(value)] ?? String(value)
  }
  if (kind === 'fairy' && key === 'bonus') {
    return value === 1 ? t.fairyTurnBonus : t.fairyFeatureBonus
  }
  if (kind === 'token' && key === 'token') {
    return `${goodEmoji(String(value))} ${tokenLabel(String(value), t)}`
  }
  return String(value)
}

/** The kind whose fields this row is edited by — `token` for a counter row,
 *  the descriptor's own kind otherwise. `gold`/`goodsBonus` are reducer-only
 *  descriptors, never spoken (see fields.ts), so `VOICE_KINDS` has no entry
 *  for them: return null rather than casting past the gap. */
function rowKind(row: NormalizedCommand): VoiceKind | null {
  if (row.action === 'tokens') return 'token'
  const k = row.desc.kind
  return k === 'gold' || k === 'goodsBonus' ? null : k
}

/** The row's current field values, in the flat shape the field loop reads. */
function rowValues(row: NormalizedCommand): Record<string, string | number | boolean> {
  if (row.action === 'tokens') {
    const { good, count } = tokenEntry(row.delta)
    return { token: good, count }
  }
  return row.desc as unknown as Record<string, string | number | boolean>
}

export function VoiceConfirmModal({ proposal, players, expansions, onApply, onCancel }: Props) {
  const { t, lang } = useI18n()
  const [rows, setRows] = useState<NormalizedCommand[]>(proposal.commands)
  /** Accordion: one row's editors open at a time. The full-size controls are
   *  far taller than the chips they replace, so expanding every row at once
   *  would bury the Apply button on a multi-command utterance. The first row
   *  starts open — with a single command, the overwhelmingly common case, the
   *  card then reads exactly like the scoring sheet. */
  const [openRow, setOpenRow] = useState<number | null>(0)

  // Defend against a re-render with a fresh proposal without an unmount in
  // between: today `useVoice` only ever mounts this modal once per proposal,
  // but this card is the last gate before a spoken command changes a score —
  // it must not rely on another module's state machine to stay in sync.
  useEffect(() => {
    setRows(proposal.commands)
    setOpenRow(0)
  }, [proposal])

  const unsure = new Set(proposal.unsure.map((w) => w.toLowerCase()))
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? '?'

  const drop = (i: number) => setRows((r) => {
    // Keep the open row pointing at the same row, not the same index.
    setOpenRow((o) => (o === null || o < i ? o : o === i ? null : o - 1))
    return r.filter((_, j) => j !== i)
  })

  /** Toggle whether `playerId` is named on row `i`. A row can name several
   *  players at once (a feature scored jointly by more than one meeple), so
   *  tapping a swatch toggles membership rather than replacing the row's
   *  whole roster — but it never empties one: `normalize.ts` requires a
   *  non-empty `players[]` (an empty one is rejected as `no-player`), and
   *  `onApply` below iterates `playerIds` per row, so a row that reached zero
   *  players would silently score nobody — the same class of silent-no-op as
   *  the zero-amount row this file also guards against. */
  const togglePlayer = (i: number, playerId: string) =>
    setRows((r) => r.map((row, j) => {
      if (j !== i) return row
      const already = row.playerIds.includes(playerId)
      if (already && row.playerIds.length === 1) return row
      const playerIds = already
        ? row.playerIds.filter((id) => id !== playerId)
        : [...row.playerIds, playerId]
      return { ...row, playerIds }
    }))

  /** Rebuild a row after an edit, rescoring through the SAME path
   *  `normalize.ts` used so the displayed total can never go stale. */
  const patch = (i: number, key: string, value: string | number | boolean) =>
    setRows((r) => r.map((row, j) => {
      if (j !== i) return row
      if (row.action === 'tokens') {
        const cur = tokenEntry(row.delta)
        const good = key === 'token' ? (value as TokenGood) : cur.good
        const count = key === 'count' ? Number(value) : cur.count
        return { ...row, delta: tokenDelta(good, count) }
      }
      const desc = { ...row.desc, [key]: value } as typeof row.desc
      return { ...row, desc, amount: amountOf(desc) }
    }))

  /**
   * The editors for one row, rendered with the SAME controls as the scoring
   * sheet (`ScoreFields.tsx`) so "Tiles" looks and behaves identically however
   * a player reached it. Driven by the SAME `activeFields` the schema (and so
   * the model) was built from, so an expansion that is off here can never
   * surface a control that applies that expansion's scoring anyway — and a
   * token row needs no special case, since `VOICE_KINDS.token` already
   * declares exactly a good-selector and a count.
   */
  const editors = (row: NormalizedCommand, i: number) => {
    const kind = rowKind(row)
    if (!kind) return null
    const values = rowValues(row)
    return activeFields(kind, expansions).map((f) => {
      const v = values[f.key]
      const label = fieldLabel(kind, f.key, t)
      if (f.type === 'int') {
        return (
          <NumberField
            key={f.key}
            label={label}
            value={Number(v)}
            min={f.min}
            // NumberField has no upper bound of its own, but `normalize.ts`
            // rejects an out-of-range value — clamp so an edit can never
            // produce a row the pipeline would refuse.
            onChange={(n) => patch(i, f.key, Math.min(f.max, n))}
          />
        )
      }
      if (f.type === 'bool') {
        return (
          <Toggle key={f.key} label={label} checked={Boolean(v)} onChange={(b) => patch(i, f.key, b)} />
        )
      }
      return (
        <SegmentedField
          key={f.key}
          label={label}
          value={v as string | number}
          options={f.options.map((o) => ({ value: o.value, label: enumLabel(kind, f.key, o.value, t) }))}
          onChange={(val) => patch(i, f.key, val)}
        />
      )
    })
  }

  // A zero-amount score row (e.g. a `manual` row stepped down to 0, or a
  // `field` row edited to `cities: 0`) is one `reducer.ts` silently no-ops on
  // (`addScore` ignores `amount === 0`) — applying it would look like it did
  // something and do nothing. Rather than let that reach the reducer
  // unnoticed, the row is visibly flagged (an amber ring + caption, the same
  // amber idiom already used here for rejected commands and low-confidence
  // words) and the shared Apply button is disabled while any row is zero —
  // the player either edits the row back to a real value or deletes it (✕)
  // before anything can be applied.
  const hasZeroRow = rows.some((r) => r.action === 'score' && r.amount === 0)
  // Token rows move a counter and score nothing, so they contribute no points
  // to the total on the Apply button.
  const scoreRows = rows.filter((r) => r.action === 'score')
  const total = scoreRows.reduce((n, r) => n + (r.action === 'score' ? r.amount : 0), 0)

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim/60 p-3 sm:items-center">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-line/20">
        {/* The transcript, verbatim: when a row looks wrong it tells you whether
            STT or the parse was at fault. Words the model was unsure of are
            underlined — a cheap, honest signal of where to look. */}
        <p className="text-sm text-fg/60">{t.voiceHeard}</p>
        <p className="mb-1 text-base text-fg">
          «{proposal.transcript.split(/(\s+)/).map((word, i) =>
            unsure.has(word.toLowerCase().replace(/[.,!?]/g, ''))
              ? <u key={i} className="decoration-amber-500 decoration-wavy">{word}</u>
              : <span key={i}>{word}</span>)}»
        </p>
        {proposal.unsure.length > 0 && (
          <p className="mb-3 text-xs text-fg/50">{t.voiceLowConfidence}</p>
        )}

        {rows.length === 0 && <p className="py-4 text-center text-fg/60">{t.voiceNothingHeard}</p>}

        <ul className="flex flex-col gap-2">
          {rows.map((row, i) => {
            const zero = row.action === 'score' && row.amount === 0
            const open = openRow === i
            const summary = row.action === 'score'
              ? formatDescriptor(row.desc, lang)
              : (() => {
                  const { good, count } = tokenEntry(row.delta)
                  return t.voiceTokenRow(`${goodEmoji(good)} ${tokenLabel(good, t)}`, count)
                })()
            return (
              <li
                key={i}
                className={`rounded-xl bg-field p-2 ${zero ? 'ring-1 ring-amber-500/40' : ''}`}
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenRow(open ? null : i)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span aria-hidden className="text-fg/40">{open ? '▾' : '▸'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg/70">{summary}</span>
                      <span className="block truncate text-sm font-medium">
                        {row.playerIds.map((id) => nameOf(id)).join(', ')}
                      </span>
                    </span>
                  </button>
                  {/* Tokens move a counter, so they show a delta where a scoring
                      row shows +N. Showing "+0" would be a lie. A manual entry's
                      amount can go negative (down to -100), so the sign is
                      conditional rather than a hard-coded "+" — same idiom as the
                      score log in Scoreboard.tsx. */}
                  {row.action === 'score' ? (
                    <span className="shrink-0 tabular-nums text-lg font-bold">
                      {row.amount > 0 ? '+' : ''}{row.amount}
                    </span>
                  ) : (
                    <span className="shrink-0 tabular-nums text-lg font-bold">
                      ×{tokenEntry(row.delta).count}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`${t.deleteAction} — ${i + 1}`}
                    onClick={() => drop(i)}
                    className="shrink-0 rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10"
                  >
                    ✕
                  </button>
                </div>

                {open && (
                  <div className="mt-2 border-t border-line/10 pt-2">
                    {/* Player picker: every player in the game as a color
                        swatch (same idiom as ColorPicker/PlayerSetup), the ones
                        currently named on this row highlighted. Mis-heard names
                        are the highest-consequence voice failure mode (the
                        design spec calls this out explicitly) and deleting the
                        whole row was, until this fix, the only remedy. */}
                    <div role="group" aria-label={t.playersHeading} className="mb-1 flex flex-wrap gap-1.5">
                      {players.map((p) => {
                        const selected = row.playerIds.includes(p.id)
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={selected}
                            aria-label={`${t.voicePlayerAria(p.name)} — ${i + 1}`}
                            onClick={() => togglePlayer(i, p.id)}
                            style={{ backgroundColor: p.color, color: contrastText(p.color) }}
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold transition ${
                              selected
                                ? 'ring-2 ring-line/70 scale-105'
                                : 'opacity-40 ring-1 ring-line/10 hover:opacity-70'}`}
                          >
                            {p.name.charAt(0).toUpperCase() || '?'}
                          </button>
                        )
                      })}
                    </div>
                    {editors(row, i)}
                    {zero && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t.voiceZeroRow}</p>}
                  </div>
                )}
              </li>
            )
          })}
        </ul>

        {proposal.rejected.length > 0 && (
          <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">
            ⚠️ {t.voiceRejected(proposal.rejected.length)}
          </p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-xl px-4 py-2 text-fg/70">
            {t.voiceCancel}
          </button>
          <button
            type="button"
            disabled={rows.length === 0 || hasZeroRow}
            onClick={() => onApply(rows)}
            className="rounded-xl bg-emerald-500 px-4 py-2 font-medium text-white disabled:opacity-40"
          >
            {scoreRows.length > 0 ? t.voiceApplyTotal(total) : t.voiceApply}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
