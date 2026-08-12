import { useState } from 'react'
import type { Player, ScoreEntry } from '../types'
import { contrastText } from '../colors'
import { formatDescriptor, useI18n } from '../i18n'

interface DistributeModalProps {
  /** The log entry being distributed. */
  entry: ScoreEntry
  /** Every player in the game; the entry's owner is filtered out below. */
  players: Player[]
  onClose: () => void
  onCopy: (entryId: string, targetIds: string[]) => void
}

/** Popup: pick other players to each receive an independent copy of `entry`. */
export function DistributeModal({ entry, players, onClose, onCopy }: DistributeModalProps) {
  const { t, lang } = useI18n()
  const [selected, setSelected] = useState<string[]>([])
  const others = players.filter((p) => p.id !== entry.playerId)
  const owner = players.find((p) => p.id === entry.playerId)

  const toggle = (id: string) =>
    setSelected((sel) => (sel.includes(id) ? sel.filter((s) => s !== id) : [...sel, id]))

  const confirm = () => {
    if (selected.length === 0) return
    onCopy(entry.id, selected)
    onClose()
  }

  // A collected token is worth no points — an empty-string label (not `0`,
  // which React would render literally) keeps it out of the emerald column.
  const amountLabel = entry.amount === 0 ? '' : `${entry.amount > 0 ? '+' : ''}${entry.amount}`

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-scrim/60 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-lg font-bold">{t.distributeTitle}</div>
            <div className="text-sm text-fg/50">{t.distributeHint}</div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10"
            aria-label={t.close}
          >
            ✕
          </button>
        </div>

        <div className="mb-4 flex items-center gap-2.5 rounded-lg bg-overlay/5 px-3 py-2 text-sm">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: owner?.color ?? '#666' }}
          />
          <span className="font-medium">{owner?.name ?? '—'}</span>
          <span
            className={`min-w-0 flex-1 truncate ${
              entry.cancelled ? 'line-through text-fg/30' : 'text-fg/70'
            }`}
          >
            {formatDescriptor(entry.desc, lang)}
          </span>
          {amountLabel && (
            <span
              className={`shrink-0 font-bold tabular-nums ${
                entry.cancelled ? 'line-through text-fg/30' : 'text-emerald-400'
              }`}
            >
              {amountLabel}
            </span>
          )}
        </div>

        {others.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line/10 p-4 text-center text-sm text-fg/40">
            {t.noOtherPlayers}
          </p>
        ) : (
          <div className="mb-4 grid grid-cols-4 gap-2">
            {others.map((p) => {
              const on = selected.includes(p.id)
              return (
                <button
                  key={p.id}
                  onClick={() => toggle(p.id)}
                  aria-pressed={on}
                  className={`flex flex-col items-center gap-1 rounded-xl py-2 transition ${
                    on ? 'bg-overlay/15' : 'bg-overlay/5 hover:bg-overlay/10'
                  }`}
                >
                  <span
                    className={`flex h-10 w-10 items-center justify-center rounded-full text-base font-bold ring-2 transition ${
                      on ? 'ring-emerald-500' : 'ring-transparent'
                    }`}
                    style={{ backgroundColor: p.color, color: contrastText(p.color) }}
                  >
                    {p.name.charAt(0).toUpperCase() || '?'}
                  </span>
                  <span className="w-full truncate px-0.5 text-center text-xs text-fg/70">
                    {p.name}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        <button
          disabled={selected.length === 0}
          onClick={confirm}
          className="w-full rounded-xl bg-emerald-500 py-3 text-lg font-bold text-white transition enabled:hover:bg-emerald-400 enabled:active:scale-[0.98] disabled:opacity-40"
        >
          {t.copyToPlayers(selected.length)}
        </button>
      </div>
    </div>
  )
}
