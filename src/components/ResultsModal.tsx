import type { GameState } from '../types'
import { computeStandings } from '../game/standings'
import { contrastText } from '../colors'
import { useI18n } from '../i18n'

interface Props {
  state: GameState
  clubName: string | null
  saving: boolean
  saveError: boolean
  onRetry: () => void
  canStartNew: boolean
  onNewGame: () => void
  onClose: () => void
}

export function ResultsModal({ state, clubName, saving, saveError, onRetry, canStartNew, onNewGame, onClose }: Props) {
  const { t } = useI18n()
  const standings = computeStandings(state.players)
  const winners = standings.filter((s) => s.rank === 1)

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-scrim/70 sm:items-center" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-6 text-center">
          <div className="text-4xl" aria-hidden>🏆</div>
          <h2 className="mt-1 text-xl font-bold">{t.gameOver}</h2>
          <p className="mt-1 text-sm text-fg/60">
            {winners.length > 1 ? t.winnersLabel : t.winnerLabel}: <span className="font-semibold text-fg">{winners.map((w) => w.name).join(', ')}</span>
          </p>
        </div>

        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-5 py-4">
          {standings.map((s, i) => (
            <li key={`${s.rosterId}-${s.name}-${i}`} className="flex items-center gap-3 rounded-xl bg-overlay/5 p-2.5">
              <span className="w-5 text-center text-sm font-bold text-fg/40 tabular-nums">{s.rank}</span>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold" style={{ backgroundColor: s.color, color: contrastText(s.color) }}>
                {s.name.charAt(0).toUpperCase() || '?'}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
              <span className="text-2xl font-black tabular-nums">{s.score}</span>
            </li>
          ))}
        </ul>

        <div className="border-t border-line/10 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {clubName && (
            <p className="mb-2 text-center text-xs text-fg/50">
              {saving ? t.savingToClub : saveError ? (
                <span className="text-red-400">
                  {t.saveFailed}{' '}
                  <button onClick={onRetry} className="font-semibold underline">{t.retry}</button>
                </span>
              ) : t.savedToClub(clubName)}
            </p>
          )}
          {canStartNew ? (
            <button
              type="button"
              onClick={onNewGame}
              className="w-full rounded-xl bg-amber-500 py-3 text-lg font-bold text-gray-900 transition hover:bg-amber-400 active:scale-[0.98]"
            >
              {t.newGame}
            </button>
          ) : (
            <button type="button" onClick={onClose} className="w-full rounded-xl bg-overlay/10 py-3 font-semibold hover:bg-overlay/15">{t.close}</button>
          )}
        </div>
      </div>
    </div>
  )
}
