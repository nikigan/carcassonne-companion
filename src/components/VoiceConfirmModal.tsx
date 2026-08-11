import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { GoodType, Player, ScoreDescriptor, TokenDelta } from '../types'
import type { ExpansionConfig } from '../expansions'
import type { NormalizedCommand } from '../voice/normalize'
import type { VoiceProposal } from '../useVoice'
import { amountOf } from '../game/amount'
import { formatDescriptor, useI18n, type Strings } from '../i18n'
import { GOODS_EMOJI } from '../scoring'
import { contrastText } from '../colors'
import { DescriptorFields, GoodsFields } from './ScoreForms'

interface Props {
  proposal: VoiceProposal
  players: Player[]
  /** Which expansions are on in this game — the editors show exactly the
   *  controls the scoring sheet would, never more. */
  expansions: ExpansionConfig
  /** End-of-game scoring, as `ScoreModal` uses it. */
  endgame: boolean
  onApply: (rows: NormalizedCommand[]) => void
  onCancel: () => void
}

type TokenGood = keyof TokenDelta

/** The goods a token row is actually handing out, zeroes dropped.
 *
 *  `normalize.ts` builds a spoken row as `{ [good]: count }` — a single good —
 *  but the row is edited with the scoring sheet's goods form, which offers a
 *  stepper per good, so an edited row can carry several. */
export function tokenEntries(delta: TokenDelta): { good: TokenGood; count: number }[] {
  return (Object.entries(delta) as [TokenGood, number | undefined][])
    .filter(([, n]) => typeof n === 'number' && n !== 0)
    .map(([good, n]) => ({ good, count: n as number }))
}

/** Localized label for a token-row good — `gold` isn't a `GoodType` (it's not
 *  a trade good), so it's handled separately from `t.goodNames`. */
function tokenLabel(key: string, t: Strings): string {
  if (key === 'gold') return t.goldIngots
  return t.goodNames[key as GoodType] ?? key
}

const goodEmoji = (key: string) => GOODS_EMOJI[key as GoodType] ?? '🟨'

/**
 * A row that would do nothing if applied.
 *
 * `addScore` ignores `amount === 0` and `recordTokens` an empty delta, so such
 * a row looks applied and isn't. Both are reachable by editing: a `manual` row
 * stepped down to 0, a `field` row set to `cities: 0`, or — now that a token
 * row is edited with the scoring sheet's goods form, whose steppers all reach
 * zero — a goods row emptied out. The row is flagged (an amber ring + caption,
 * the amber idiom already used here for rejected commands and low-confidence
 * words) and Apply stays disabled until it is fixed or deleted.
 *
 * Exported because the auto-apply path in App.tsx drops exactly these rows
 * before dispatching — the card is not rendered to catch them there.
 */
export function isZero(row: NormalizedCommand): boolean {
  return row.action === 'score' ? row.amount === 0 : tokenEntries(row.delta).length === 0
}

/** A token row's one-line summary: every good it hands out. */
export function tokenSummary(delta: TokenDelta, t: Strings): string {
  return tokenEntries(delta)
    .map(({ good, count }) => t.voiceTokenRow(`${goodEmoji(good)} ${tokenLabel(good, t)}`, count))
    .join(', ')
}

export function VoiceConfirmModal({ proposal, players, expansions, endgame, onApply, onCancel }: Props) {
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

  /** Replace a scoring row's descriptor after an edit, repricing through the
   *  SAME `amountOf` the scoring sheet uses so a row can never show a stale
   *  total. */
  const setDesc = (i: number, desc: ScoreDescriptor) =>
    setRows((r) => r.map((row, j) =>
      j === i && row.action === 'score' ? { ...row, desc, amount: amountOf(desc) } : row))

  const setDelta = (i: number, delta: TokenDelta) =>
    setRows((r) => r.map((row, j) => (j === i && row.action === 'tokens' ? { ...row, delta } : row)))

  /**
   * The editors for one row: literally the scoring sheet's own field bodies
   * (`ScoreForms.tsx`), driven by this row instead of by local form state.
   *
   * They used to be rebuilt here from `VOICE_KINDS` — the same data the schema
   * is built from, which sounded like the tighter guarantee but is not the one
   * that matters. What a player compares is this card against the sheet, and
   * two hand-written layouts over one field table had already drifted apart in
   * five places. Sharing the bodies makes the two identical by construction,
   * and a control the sheet hides (a road's `completed` without an inn, a pig
   * on a barn) can no longer be edited into a descriptor the sheet cannot
   * produce.
   */
  const editors = (row: NormalizedCommand, i: number) =>
    row.action === 'tokens' ? (
      <GoodsFields value={row.delta} onChange={(delta) => setDelta(i, delta)} expansions={expansions} />
    ) : (
      <DescriptorFields
        value={row.desc}
        onChange={(desc) => setDesc(i, desc)}
        expansions={expansions}
        endgame={endgame}
      />
    )

  const hasZeroRow = rows.some(isZero)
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
            const zero = isZero(row)
            const open = openRow === i
            const summary = row.action === 'score'
              ? formatDescriptor(row.desc, lang)
              : tokenSummary(row.delta, t)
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
                  {/* Tokens move a counter, so they show how many where a
                      scoring row shows +N. Showing "+0" would be a lie. A
                      manual entry's amount can go negative (down to -100), so
                      the sign is conditional rather than a hard-coded "+" —
                      same idiom as the score log in Scoreboard.tsx. */}
                  <span className="shrink-0 tabular-nums text-lg font-bold">
                    {row.action === 'score'
                      ? `${row.amount > 0 ? '+' : ''}${row.amount}`
                      : `×${tokenEntries(row.delta).reduce((n, e) => n + e.count, 0)}`}
                  </span>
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
