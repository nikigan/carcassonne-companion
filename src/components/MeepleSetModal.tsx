import type { ExpansionConfig } from '../expansions'
import {
  computeMeepleSet,
  DEFAULT_PIECE_SCALE,
  NEUTRAL_PIECES,
  PIECE_SCALE,
  type PieceRow,
} from '../meepleSet'
import { useI18n } from '../i18n'

interface Props {
  expansions: ExpansionConfig
  /** Drives the counts the rules scale by table size (bridges, tower floors). */
  players: number
  onClose: () => void
}

/**
 * The packing list for the expansions currently switched on: what each player
 * takes, what stays in the box because this app plays it, and what the table
 * shares. Purely presentational — `computeMeepleSet` decides every number.
 */
export function MeepleSetModal({ expansions, players, onClose }: Props) {
  const { t } = useI18n()
  const set = computeMeepleSet(expansions, players)

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-scrim/60 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">{t.meepleSetTitle}</h2>
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10"
            aria-label={t.close}
          >
            ✕
          </button>
        </div>
        <p className="mb-4 text-xs text-fg/50">{t.meepleSetHint(players)}</p>

        <Section title={t.meepleSetPerPlayer} rows={set.perPlayer} />

        {set.inTheBox.length > 0 && (
          <Section title={t.meepleSetInBox} rows={set.inTheBox} hint={t.meepleSetInBoxHint} muted />
        )}

        {set.onTheTable.length > 0 && (
          <Section title={t.meepleSetOnTable} rows={set.onTheTable} />
        )}
      </div>
    </div>
  )
}

function Section({
  title,
  rows,
  hint,
  muted,
}: {
  title: string
  rows: PieceRow[]
  hint?: string
  /** The "leave in the box" list: shown greyed, since it is what you *don't* take. */
  muted?: boolean
}) {
  const { t } = useI18n()
  return (
    <section className="mb-5 last:mb-0">
      <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-fg/40">
        {title}
      </h3>
      {hint && <p className="mb-2 text-xs text-fg/50">{hint}</p>}
      <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {rows.map((row) => (
          <li
            key={row.id}
            className={`flex items-center gap-3 rounded-xl bg-overlay/5 px-3 py-2 ${
              muted ? 'opacity-60' : ''
            }`}
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center">
              <img
                src={`/pieces/${row.id}.webp`}
                alt=""
                aria-hidden
                style={{
                  maxHeight: `${(PIECE_SCALE[row.id] ?? DEFAULT_PIECE_SCALE) * 100}%`,
                }}
                className={`max-w-full object-contain ${muted ? 'grayscale' : ''}`}
                loading="lazy"
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm">
                <span className="font-bold tabular-nums">×{row.count}</span>{' '}
                <span className="text-fg/80">{t.pieceNames[row.id](row.count)}</span>
              </span>
              {NEUTRAL_PIECES.has(row.id) && (
                <span className="block text-[0.6875rem] leading-tight text-fg/40">
                  {t.meepleSetNeutral}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
