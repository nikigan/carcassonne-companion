import { useState } from 'react'
import type { ClubView, FinishedGame } from '../types'
import type { LeaderRow } from '../game/standings'
import { useI18n, type Strings } from '../i18n'

type Tab = 'leaderboard' | 'history' | 'roster'
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubRateLimited' | 'clubSessionExpired' | 'clubError'

// Shared by AuthForms and ClubContent so there is one Record<ErrKey, string>
// mapping, not two copies — the Record shape is what makes a key missed here
// a build error rather than a silent fallback everywhere.
function errText(t: Strings, key: string | null): string | null {
  if (!key) return null
  const map: Record<ErrKey, string> = {
    clubCodeTaken: t.clubCodeTaken, clubNotFound: t.clubNotFound, wrongPassword: t.wrongPassword,
    clubRateLimited: t.clubRateLimited, clubSessionExpired: t.clubSessionExpired, clubError: t.clubError,
  }
  return map[key as ErrKey] ?? t.clubError
}

/**
 * The rotate control is built and wired but deliberately not rendered yet. Two
 * things make it worse than nothing in front of a player:
 *
 *   1. A successful rotation is SILENT — the button un-busies and no message
 *      appears, so there is no way to tell it worked. Only failures surface,
 *      via the error line below.
 *   2. `rotateClubToken` reads "Sign out other devices", but the write token is
 *      club-wide, so it also signs out other PEOPLE in the club. The confirm
 *      text says so correctly; the label, which is what gets read first, does
 *      not.
 *
 * Everything behind it works and is exercised by `POST /api/club/<code>/rotate`
 * plus the `clubSessionExpired` recovery block below, so this is one flag to
 * flip once those two are fixed — not a feature to rebuild.
 */
const SHOW_ROTATE = false

interface Props {
  club: ClubView | null
  leaderboard: LeaderRow[]
  busy: boolean
  error: string | null
  onClearError: () => void
  onCreate: (code: string, name: string, password: string) => Promise<boolean>
  onJoin: (code: string, password: string) => Promise<boolean>
  onLeave: () => void
  onRename: (id: string, name: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onRotate: () => Promise<boolean>
  onClose: () => void
}

function suggestCode(): string {
  // Deterministic-free suggestion: an adjective-noun pair (no external deps).
  const A = ['RED', 'BLUE', 'GOLD', 'GREEN', 'GRAND', 'ROYAL', 'MERRY', 'SWIFT']
  const N = ['KNIGHTS', 'MEEPLES', 'FARMERS', 'ABBOTS', 'TILES', 'CASTLES', 'ROADS']
  const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)]
  return `${pick(A)}-${pick(N)}`
}

export function ClubModal(props: Props) {
  const { t, lang } = useI18n()
  const { club } = props

  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-scrim/60 sm:items-center"
      onClick={props.onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl md:max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-5">
          <h2 className="text-lg font-bold">{club ? club.name : t.clubMenu}</h2>
          <button onClick={props.onClose} className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10" aria-label={t.close}>✕</button>
        </div>
        {club ? (
          <ClubContent {...props} club={club} lang={lang} />
        ) : (
          <AuthForms {...props} />
        )}
      </div>
    </div>
  )

}

function AuthForms(props: Props) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'join' | 'create'>('join')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [localErr, setLocalErr] = useState<string | null>(null)

  const submit = async () => {
    setLocalErr(null)
    props.onClearError()
    if (!code.trim()) { setLocalErr(t.codeRequired); return }
    if (!password) { setLocalErr(t.passwordRequired); return }
    if (mode === 'create') await props.onCreate(code, name, password)
    else await props.onJoin(code, password)
  }

  return (
    <div className="flex flex-col gap-3 px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <div className="flex rounded-lg bg-overlay/5 p-0.5 text-sm font-semibold">
        <button onClick={() => setMode('join')} aria-pressed={mode === 'join'} className={`flex-1 rounded-md py-2 ${mode === 'join' ? 'bg-overlay/15 text-fg' : 'text-fg/50'}`}>{t.joinClub}</button>
        <button onClick={() => setMode('create')} aria-pressed={mode === 'create'} className={`flex-1 rounded-md py-2 ${mode === 'create' ? 'bg-overlay/15 text-fg' : 'text-fg/50'}`}>{t.createClub}</button>
      </div>

      <label className="text-xs font-medium text-fg/60">{t.clubCodeLabel}</label>
      <div className="flex gap-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
          placeholder={t.clubCodePlaceholder}
          maxLength={64}
          className="min-w-0 flex-1 rounded-lg bg-field px-3 py-2 text-sm font-mono uppercase tracking-wide outline-none ring-1 ring-line/10 focus:ring-line/30"
        />
        {mode === 'create' && (
          <button type="button" onClick={() => setCode(suggestCode())} className="shrink-0 rounded-lg bg-overlay/10 px-3 text-sm font-semibold hover:bg-overlay/15">{t.suggestCode}</button>
        )}
      </div>

      {mode === 'create' && (
        <>
          <label className="text-xs font-medium text-fg/60">{t.clubNameLabel}</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.clubNamePlaceholder} className="rounded-lg bg-field px-3 py-2 text-sm outline-none ring-1 ring-line/10 focus:ring-line/30" />
        </>
      )}

      <label className="text-xs font-medium text-fg/60">{t.clubPasswordLabel}</label>
      <input
        type="password"
        autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void submit() }}
        className="rounded-lg bg-field px-3 py-2 text-sm outline-none ring-1 ring-line/10 focus:ring-line/30"
      />

      {(localErr || props.error) && (
        <p className="text-sm text-red-400">{localErr ?? errText(t, props.error)}</p>
      )}

      <button
        type="button"
        disabled={props.busy}
        onClick={() => void submit()}
        className="mt-1 rounded-xl bg-amber-500 py-3 font-bold text-gray-900 transition enabled:hover:bg-amber-400 enabled:active:scale-[0.98] disabled:opacity-40"
      >
        {mode === 'create' ? t.createClub : t.joinClub}
      </button>
    </div>
  )
}

function ClubContent(props: Props & { club: ClubView; lang: 'en' | 'ru' }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('leaderboard')
  const [reauthPassword, setReauthPassword] = useState('')
  const { club, lang } = props
  // A device whose write token was rotated away still has this cached club —
  // it never falls back to AuthForms — so this is the only place it can be
  // told its session died and get a way back in, keyed off the code it
  // already has (no retyping it).
  const sessionExpired = props.error === 'clubSessionExpired'

  const reauth = async () => {
    if (!reauthPassword) return
    props.onClearError()
    const ok = await props.onJoin(club.code, reauthPassword)
    if (ok) setReauthPassword('')
  }

  return (
    <>
      <div className="mx-5 mt-3 flex rounded-lg bg-overlay/5 p-0.5 text-sm font-semibold">
        {(['leaderboard', 'history', 'roster'] as Tab[]).map((tb) => (
          <button key={tb} onClick={() => setTab(tb)} aria-pressed={tab === tb} className={`flex-1 rounded-md py-2 ${tab === tb ? 'bg-overlay/15 text-fg' : 'text-fg/50'}`}>
            {tb === 'leaderboard' ? t.leaderboardTab : tb === 'history' ? t.historyTab : t.rosterTab}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {tab === 'leaderboard' && <Leaderboard rows={props.leaderboard} />}
        {tab === 'history' && <History history={club.history} lang={lang} />}
        {tab === 'roster' && <Roster {...props} />}
      </div>

      {props.error && (
        <div className="flex flex-col gap-2 border-t border-line/10 px-5 pt-3">
          <p className="text-sm text-red-400">{errText(t, props.error)}</p>
          {/* Recovery affordance, not a permanent fixture: only shown for the
              one error it fixes, so it stays out of the way otherwise. */}
          {sessionExpired && (
            <>
              <label className="text-xs font-medium text-fg/60">{t.clubReauthHeading}</label>
              <input
                type="password"
                autoComplete="current-password"
                value={reauthPassword}
                onChange={(e) => setReauthPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void reauth() }}
                className="rounded-lg bg-field px-3 py-2 text-sm outline-none ring-1 ring-line/10 focus:ring-line/30"
              />
              <button
                type="button"
                disabled={props.busy || !reauthPassword}
                onClick={() => void reauth()}
                className="rounded-xl bg-amber-500 py-2.5 font-bold text-gray-900 transition enabled:hover:bg-amber-400 enabled:active:scale-[0.98] disabled:opacity-40"
              >
                {t.clubReauthButton}
              </button>
            </>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-line/10 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {SHOW_ROTATE && (
          <button
            type="button"
            disabled={props.busy}
            onClick={() => { if (confirm(t.rotateClubTokenConfirm)) void props.onRotate() }}
            className="w-full rounded-xl bg-overlay/5 py-2.5 text-sm font-semibold text-fg/70 hover:bg-overlay/10 disabled:opacity-40"
          >
            {t.rotateClubToken}
          </button>
        )}
        <button
          type="button"
          disabled={props.busy}
          onClick={() => { if (confirm(t.leaveClubConfirm)) { props.onLeave(); props.onClose() } }}
          className="w-full rounded-xl bg-overlay/5 py-2.5 text-sm font-semibold text-red-400 hover:bg-overlay/10 disabled:opacity-40"
        >
          {t.leaveClub}
        </button>
      </div>
    </>
  )
}

function Leaderboard({ rows }: { rows: LeaderRow[] }) {
  const { t } = useI18n()
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-fg/40">{t.leaderboardEmpty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="text-fg/50">
            {/* Single sticky left column: rank + name. Numeric columns scroll. */}
            <th className="sticky left-0 z-10 bg-surface py-1 pr-3 text-left font-semibold">#</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaWins}>{t.colWins}</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaPlayed}>{t.colPlayed}</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaWinRate}>{t.colWinRate}</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaAvg}>{t.colAvg}</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaBest}>{t.colBest}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.rosterId} className="border-t border-line/10">
              <td className="sticky left-0 z-10 whitespace-nowrap bg-surface py-2 pr-3">
                <span className="mr-2 tabular-nums text-fg/40">{i + 1}</span>
                <span className="font-medium">{r.name}</span>
              </td>
              <td className="px-2 py-2 text-right font-bold tabular-nums">{r.wins}</td>
              <td className="px-2 py-2 text-right tabular-nums text-fg/70">{r.played}</td>
              <td className="px-2 py-2 text-right tabular-nums text-fg/70">{Math.round(r.winRate * 100)}%</td>
              <td className="px-2 py-2 text-right tabular-nums text-fg/70">{r.avg.toFixed(1)}</td>
              <td className="px-2 py-2 text-right tabular-nums text-fg/70">{r.best}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function History({ history, lang }: { history: FinishedGame[]; lang: 'en' | 'ru' }) {
  const { t } = useI18n()
  if (history.length === 0) return <p className="py-6 text-center text-sm text-fg/40">{t.historyEmpty}</p>
  const fmt = (ts: number) => new Date(ts).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <ul className="space-y-2">
      {[...history].reverse().map((g) => {
        const ranked = [...g.standings].sort((a, b) => a.rank - b.rank)
        const winners = ranked.filter((s) => s.rank === 1)
        return (
          <li key={g.id} className="rounded-xl bg-overlay/5 p-3">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-fg/50">
              <span>{fmt(g.playedAt)}</span>
              <span className="font-semibold text-fg/70">
                🏆 {winners.map((w) => w.name).join(', ')}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
              {ranked.map((s, i) => (
                <span key={`${s.rosterId}-${s.name}-${i}`} className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                  <span className="text-fg/80">{s.name}</span>
                  <span className="font-bold tabular-nums">{s.score}</span>
                </span>
              ))}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function Roster(props: Props & { club: ClubView }) {
  const { t } = useI18n()
  const players = props.club.roster.filter((p) => !p.deletedAt)
  if (players.length === 0) return <p className="py-6 text-center text-sm text-fg/40">{t.rosterEmpty}</p>
  return (
    <ul className="space-y-2">
      {players.map((p) => (
        <li key={p.id} className="flex items-center gap-2 rounded-xl bg-overlay/5 p-2.5">
          <input
            defaultValue={p.name}
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== p.name) void props.onRename(p.id, v) }}
            className="min-w-0 flex-1 bg-transparent text-base font-medium outline-none"
            aria-label={t.renameAction}
          />
          <button
            type="button"
            onClick={() => { if (confirm(t.confirmDeletePlayer(p.name))) void props.onDelete(p.id) }}
            className="rounded-lg px-2 py-1 text-fg/40 hover:bg-overlay/10 hover:text-red-400"
            aria-label={t.deleteAction}
          >
            🗑
          </button>
        </li>
      ))}
    </ul>
  )
}
