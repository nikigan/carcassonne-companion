import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Player } from '../types'
import type { ExpansionId } from '../expansions'
import type { NormalizedCommand } from '../voice/normalize'
import type { VoiceProposal } from '../useVoice'
import { amountOf } from '../voice/normalize'
import { activeFields } from '../voice/schema'
import { formatDescriptor, useI18n } from '../i18n'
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
  const colorOf = (id: string) => players.find((p) => p.id === id)?.color ?? '#888'
  const drop = (i: number) => setRows((r) => r.filter((_, j) => j !== i))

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
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {activeFields(kind, expansions).map((f) => {
          const v = desc[f.key]
          if (f.type === 'int') {
            return (
              <span key={f.key} className="inline-flex items-center overflow-hidden rounded-lg ring-1 ring-line/20">
                <button
                  type="button" aria-label={`${f.key} −`}
                  disabled={Number(v) <= f.min}
                  onClick={() => patch(i, f.key, Number(v) - 1)}
                  className="px-2 py-0.5 disabled:opacity-30"
                >−</button>
                <span className="min-w-6 px-1 text-center text-sm tabular-nums">{String(v)}</span>
                <button
                  type="button" aria-label={`${f.key} +`}
                  disabled={Number(v) >= f.max}
                  onClick={() => patch(i, f.key, Number(v) + 1)}
                  className="px-2 py-0.5 disabled:opacity-30"
                >+</button>
              </span>
            )
          }
          if (f.type === 'bool') {
            return (
              <button
                key={f.key} type="button" aria-pressed={Boolean(v)}
                onClick={() => patch(i, f.key, !v)}
                className={`rounded-lg px-2 py-0.5 text-xs ring-1 ${
                  v ? 'bg-emerald-600 text-white ring-transparent' : 'text-fg/60 ring-line/20'}`}
              >{f.key}</button>
            )
          }
          return f.options.map((o) => (
            <button
              key={`${f.key}-${o.value}`} type="button" aria-pressed={v === o.value}
              onClick={() => patch(i, f.key, o.value)}
              className={`rounded-lg px-2 py-0.5 text-xs ring-1 ${
                v === o.value ? 'bg-emerald-600 text-white ring-transparent' : 'text-fg/60 ring-line/20'}`}
            >{String(o.value)}</button>
          ))
        })}
      </div>
    )
  }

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
          {rows.map((row, i) => (
            <li key={i} className="flex items-center gap-2 rounded-xl bg-field p-2">
              <div className="flex flex-1 flex-col gap-1">
                {row.playerIds.map((id) => (
                  <span key={id} className="inline-flex items-center gap-2 text-sm">
                    <span
                      className="inline-block h-4 w-4 rounded-full"
                      style={{ background: colorOf(id), color: contrastText(colorOf(id)) }}
                    />
                    <span className="font-medium">{nameOf(id)}</span>
                  </span>
                ))}
                <span className="text-sm text-fg/70">
                  {row.action === 'score'
                    ? formatDescriptor(row.desc, lang)
                    : Object.entries(row.delta).map(([k, v]) =>
                        t.voiceTokenRow(`${GOODS_EMOJI[k as 'wine'] ?? '🟨'} ${k}`, v as number)).join(' ')}
                </span>
                {editors(row, i)}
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
          ))}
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
            disabled={rows.length === 0}
            onClick={() => onApply(rows)}
            className="rounded-xl bg-emerald-600 px-4 py-2 font-medium text-white disabled:opacity-40"
          >
            {t.voiceApply}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
