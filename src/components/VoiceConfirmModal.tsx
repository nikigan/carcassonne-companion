import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { GoodType, Player } from '../types'
import type { ExpansionId } from '../expansions'
import type { NormalizedCommand } from '../voice/normalize'
import type { VoiceProposal } from '../useVoice'
import { amountOf } from '../voice/normalize'
import { activeFields } from '../voice/schema'
import type { VoiceKind } from '../voice/fields'
import { formatDescriptor, useI18n, type Strings } from '../i18n'
import { GOODS_EMOJI } from '../scoring'
import { contrastText } from '../colors'

interface Props {
  proposal: VoiceProposal
  players: Player[]
  /** Which expansions are on in this game — the editors must show exactly the
   *  fields the schema offered the model, never more. */
  expansions: ExpansionId[]
  onApply: (rows: NormalizedCommand[]) => void
  onCancel: () => void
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
    'city.tiles': t.tiles,
    'city.pennants': t.pennants,
    'city.completed': t.completed,
    'city.cathedral': t.cathedral,
    'cloister.surrounding': t.surroundingTiles,
    'cloister.completed': t.completed,
    'garden.surrounding': t.surroundingTiles,
    'abbey.surrounding': t.surroundingTiles,
    'abbey.completed': t.completed,
    'field.cities': t.completedCities,
    'field.pig': t.pig,
    'field.castles': t.featureNames.castle,
    'castle.value': t.castleValue,
    'message.points': t.points,
    'circus.meeples': t.meeples,
    'acrobats.count': t.acrobatsCount,
    'ringmaster.tiles': t.ringmasterTiles,
    'manual.amount': t.points,
  }
  return table[`${kind}.${key}`] ?? key
}

/** Localized label for one enum field's value — the values that aren't
 *  self-evident from the field alone (`magic`, `field.mode`, `circus.animal`,
 *  `fairy.bonus`) each get their own case; everything else falls back to the
 *  raw value so an unhandled future enum still renders something. */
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
  return String(value)
}

/** Localized label for a token-row good — `gold` isn't a `GoodType` (it's not
 *  a trade good), so it's handled separately from `t.goodNames`. */
function tokenLabel(key: string, t: Strings): string {
  if (key === 'gold') return t.goldIngots
  return t.goodNames[key as GoodType] ?? key
}

export function VoiceConfirmModal({ proposal, players, expansions, onApply, onCancel }: Props) {
  const { t, lang } = useI18n()
  const [rows, setRows] = useState<NormalizedCommand[]>(proposal.commands)

  // Defend against a re-render with a fresh proposal without an unmount in
  // between: today `useVoice` only ever mounts this modal once per proposal,
  // but this card is the last gate before a spoken command changes a score —
  // it must not rely on another module's state machine to stay in sync.
  useEffect(() => setRows(proposal.commands), [proposal])

  const unsure = new Set(proposal.unsure.map((w) => w.toLowerCase()))
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? '?'
  const drop = (i: number) => setRows((r) => r.filter((_, j) => j !== i))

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

  /** Rebuild a row after an inline edit, rescoring through the SAME path
   *  `normalize.ts` used so the displayed total can never go stale. */
  const patch = (i: number, key: string, value: string | number | boolean) =>
    setRows((r) => r.map((row, j) => {
      if (j !== i) return row
      if (row.action !== 'score') return row
      const desc = { ...row.desc, [key]: value } as typeof row.desc
      return { ...row, desc, amount: amountOf(desc) }
    }))

  // `VOICE_KINDS` (and so `activeFields`) is keyed by `VoiceKind`, which
  // deliberately excludes the `gold`/`goodsBonus` descriptor kinds (those are
  // reducer-only, never spoken — see fields.ts). A scoring row's `desc.kind`
  // is still typed as the full `ScoreDescriptor['kind']` union, so indexing
  // needs a narrowing guard here rather than a blind cast, to keep the lookup
  // honest.
  const editors = (row: NormalizedCommand, i: number) => {
    if (row.action !== 'score') return null
    const kind = row.desc.kind
    // `gold`/`goodsBonus` are reducer-only descriptors — never spoken (see
    // fields.ts) — so `VOICE_KINDS` has no entry for them; guard before
    // indexing rather than casting past the gap.
    if (kind === 'gold' || kind === 'goodsBonus') return null
    const desc = row.desc as unknown as Record<string, string | number | boolean>
    // Filtered by the SAME `activeFields` the schema (and so the model) was
    // built from, so an expansion that is off here can never surface a chip
    // that lets a player apply that expansion's scoring anyway.
    return (
      <div className="mt-1 flex flex-wrap items-end gap-1.5">
        {activeFields(kind, expansions).map((f) => {
          const v = desc[f.key]
          if (f.type === 'int') {
            const label = fieldLabel(kind, f.key, t)
            return (
              <span key={f.key} className="inline-flex flex-col items-start gap-0.5">
                <span className="px-0.5 text-[10px] font-medium uppercase tracking-wide text-fg/40">
                  {label}
                </span>
                <span className="inline-flex items-center overflow-hidden rounded-lg ring-1 ring-line/20">
                  <button
                    type="button" aria-label={`${t.decreaseAria(label)} — ${i + 1}`}
                    disabled={Number(v) <= f.min}
                    onClick={() => patch(i, f.key, Number(v) - 1)}
                    className="px-2 py-0.5 disabled:opacity-30"
                  >−</button>
                  <span className="min-w-6 px-1 text-center text-sm tabular-nums">{String(v)}</span>
                  <button
                    type="button" aria-label={`${t.increaseAria(label)} — ${i + 1}`}
                    disabled={Number(v) >= f.max}
                    onClick={() => patch(i, f.key, Number(v) + 1)}
                    className="px-2 py-0.5 disabled:opacity-30"
                  >+</button>
                </span>
              </span>
            )
          }
          if (f.type === 'bool') {
            const label = fieldLabel(kind, f.key, t)
            return (
              <button
                key={f.key} type="button" aria-pressed={Boolean(v)}
                aria-label={`${label} — ${i + 1}`}
                onClick={() => patch(i, f.key, !v)}
                className={`rounded-lg px-2 py-0.5 text-xs ring-1 ${
                  v ? 'bg-emerald-500 text-white ring-transparent' : 'text-fg/60 ring-line/20'}`}
              >{label}</button>
            )
          }
          return f.options.map((o) => {
            const label = enumLabel(kind, f.key, o.value, t)
            return (
              <button
                key={`${f.key}-${o.value}`} type="button" aria-pressed={v === o.value}
                aria-label={`${label} — ${i + 1}`}
                onClick={() => patch(i, f.key, o.value)}
                className={`rounded-lg px-2 py-0.5 text-xs ring-1 ${
                  v === o.value ? 'bg-emerald-500 text-white ring-transparent' : 'text-fg/60 ring-line/20'}`}
              >{label}</button>
            )
          })
        })}
      </div>
    )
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

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim/60 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-line/20">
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
            return (
              <li
                key={i}
                className={`flex items-center gap-2 rounded-xl bg-field p-2 ${zero ? 'ring-1 ring-amber-500/40' : ''}`}
              >
                <div className="flex flex-1 flex-col gap-1.5">
                  {/* Player picker: every player in the game as a color
                      swatch (same idiom as ColorPicker/PlayerSetup), the ones
                      currently named on this row highlighted. Mis-heard names
                      are the highest-consequence voice failure mode (the
                      design spec calls this out explicitly) and deleting the
                      whole row was, until this fix, the only remedy. */}
                  <div role="group" aria-label={t.playersHeading} className="flex flex-wrap gap-1.5">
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
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition ${
                            selected
                              ? 'ring-2 ring-line/70 scale-105'
                              : 'opacity-40 ring-1 ring-line/10 hover:opacity-70'}`}
                        >
                          {p.name.charAt(0).toUpperCase() || '?'}
                        </button>
                      )
                    })}
                  </div>
                  <span className="text-sm font-medium">
                    {row.playerIds.map((id) => nameOf(id)).join(', ')}
                  </span>
                  <span className="text-sm text-fg/70">
                    {row.action === 'score'
                      ? formatDescriptor(row.desc, lang)
                      : Object.entries(row.delta).map(([k, v]) =>
                          t.voiceTokenRow(`${GOODS_EMOJI[k as GoodType] ?? '🟨'} ${tokenLabel(k, t)}`, v as number)).join(' ')}
                  </span>
                  {editors(row, i)}
                  {zero && <p className="text-xs text-amber-600 dark:text-amber-400">{t.voiceZeroRow}</p>}
                </div>
                {/* Tokens move a counter, so they show a delta where a scoring
                    row shows +N. Showing "+0" would be a lie. A manual entry's
                    amount can go negative (down to -100), so the sign is
                    conditional rather than a hard-coded "+" — same idiom as the
                    score log in Scoreboard.tsx. */}
                {row.action === 'score' && (
                  <span className="tabular-nums text-lg font-bold">
                    {row.amount > 0 ? '+' : ''}{row.amount}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`${t.deleteAction} — ${i + 1}`}
                  onClick={() => drop(i)}
                  className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10"
                >
                  ✕
                </button>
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
            {t.voiceApply}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
