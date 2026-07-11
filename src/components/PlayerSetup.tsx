import { useLayoutEffect, useRef, useState } from 'react'
import type { Player } from '../types'
import type { ExpansionConfig, ExpansionId } from '../expansions'
import { contrastText, nextAvailableColor } from '../colors'
import { classifyTypedName, duplicateRosterName } from '../game/names'
import { useI18n } from '../i18n'
import { ColorPicker } from './ColorPicker'
import { ExpansionPicker } from './ExpansionPicker'
import { QrScanModal } from './QrScanModal'
import { useDragScroll } from './useDragScroll'

interface Props {
  players: Player[]
  expansions: ExpansionConfig
  /** The active club (roster picking is enabled when non-null). */
  club: import('../types').ClubView | null
  onAdd: (name: string, color: string, rosterId?: string) => void
  onUpdate: (id: string, patch: Partial<Pick<Player, 'name' | 'color'>>) => void
  onRemove: (id: string) => void
  onToggleExpansion: (id: ExpansionId, on: boolean) => void
  onStart: () => void
  /** Open the Club modal (create / join / manage). */
  onOpenClub: () => void
  onCreateRoom: () => void
  onJoinRoom: (code: string) => void
  /** Hide the create/join controls when this device is already in a room. */
  inRoom: boolean
}

/** Pre-game screen: add/edit/remove players and their colors, then start. */
export function PlayerSetup({
  players,
  expansions,
  club,
  onAdd,
  onUpdate,
  onRemove,
  onToggleExpansion,
  onStart,
  onOpenClub,
  onCreateRoom,
  onJoinRoom,
  inRoom,
}: Props) {
  const { t } = useI18n()
  const usedHexes = players.map((p) => p.color)
  const takenRosterIds = new Set(players.map((p) => p.rosterId).filter(Boolean))
  const pickable = (club?.roster ?? []).filter((r) => !r.deletedAt && !takenRosterIds.has(r.id))
  const [name, setName] = useState('')
  const [color, setColor] = useState(() => nextAvailableColor(usedHexes))
  const [joinCode, setJoinCode] = useState('')
  const [scanning, setScanning] = useState(false)

  // Club games forbid duplicate player names (they double-count in the
  // leaderboard when they resolve to one roster player). `clash` gates the Add
  // field for the currently-typed name; `dupName` gates Start (catches inline
  // renames that bypass the Add field). Both are inert when no club is active.
  const clash = club ? classifyTypedName(name, players, club.roster) : null
  const dupName = club ? duplicateRosterName(players, club.roster) : null
  const addBlocked = clash !== null
  const panRef = useDragScroll<HTMLDivElement>()

  // The action bar is fixed to the viewport bottom; reserve exactly its height
  // (it varies by language, wrapping, the safe-area inset, and whether the join
  // controls show) so the scrollable content — the last expansions — is never
  // hidden behind it.
  const barRef = useRef<HTMLDivElement>(null)
  const [barHeight, setBarHeight] = useState(0)
  useLayoutEffect(() => {
    const el = barRef.current
    if (!el) return
    const measure = () => setBarHeight(el.offsetHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [inRoom])

  const submit = () => {
    if (addBlocked) return
    onAdd(name.trim() || t.defaultPlayerName(players.length + 1), color)
    setName('')
    // Advance to the next free color so back-to-back adds don't collide.
    setColor(nextAvailableColor([...usedHexes, color]))
  }

  const pickRoster = (rp: { id: string; name: string }) => {
    const hex = nextAvailableColor([...usedHexes])
    onAdd(rp.name, hex, rp.id)
  }

  return (
    <div
      className="mx-auto w-full max-w-md px-4 pt-6 md:grid md:max-w-5xl md:grid-cols-2 md:items-start md:gap-6"
      style={{ paddingBottom: barHeight + 24 }}
    >
      {/* Players — left column on tablets+ */}
      <div>
        <button
          type="button"
          onClick={onOpenClub}
          className="mb-4 flex w-full items-center justify-between gap-3 rounded-2xl bg-overlay/5 px-4 py-3 text-left hover:bg-overlay/10"
        >
          <span className="min-w-0">
            {club ? (
              <>
                <span className="block truncate font-semibold">{t.playingInClub(club.name)}</span>
                <span className="block text-xs text-fg/50">{t.clubMenu}</span>
              </>
            ) : (
              <>
                <span className="block font-semibold">{t.clubMenu}</span>
                <span className="block text-xs text-fg/50">{t.notInClubHint}</span>
              </>
            )}
          </span>
          <span aria-hidden className="shrink-0 text-fg/40">›</span>
        </button>

        <h2 className="mb-1 text-2xl font-bold">{t.playersHeading}</h2>
        <p className="mb-5 text-sm text-fg/60">{t.playersHint}</p>

        <ul className="mb-5 space-y-2">
          {players.map((p) => (
            <li
              key={p.id}
              className="flex items-center gap-3 rounded-xl bg-overlay/5 p-2.5"
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold"
                style={{ backgroundColor: p.color, color: contrastText(p.color) }}
              >
                {p.name.charAt(0).toUpperCase() || '?'}
              </span>
              <input
                value={p.name}
                onChange={(e) => onUpdate(p.id, { name: e.target.value })}
                className="min-w-0 flex-1 bg-transparent text-base font-medium outline-none"
                aria-label={t.playerNameAria}
              />
              <details className="relative">
                <summary className="cursor-pointer list-none rounded-lg px-2 py-1 text-xs text-fg/60 hover:bg-overlay/10">
                  {t.colorLabel}
                </summary>
                <div className="absolute right-0 z-10 mt-2 w-64 rounded-xl border border-line/10 bg-surface p-3 shadow-xl">
                  <ColorPicker
                    value={p.color}
                    onChange={(hex) => onUpdate(p.id, { color: hex })}
                    usedHexes={usedHexes.filter((h) => h !== p.color)}
                  />
                </div>
              </details>
              <button
                type="button"
                onClick={() => onRemove(p.id)}
                className="rounded-lg px-2 py-1 text-fg/40 hover:bg-overlay/10 hover:text-red-400"
                aria-label={t.removePlayerAria(p.name)}
              >
                ✕
              </button>
            </li>
          ))}
          {players.length === 0 && (
            <li className="rounded-xl border border-dashed border-line/10 p-4 text-center text-sm text-fg/40">
              {t.noPlayers}
            </li>
          )}
        </ul>

        <div className="rounded-2xl bg-overlay/5 p-4">
          {club && (
            <div className="mb-3">
              <p className="mb-2 text-xs text-fg/50">{t.rosterPickHint}</p>
              {pickable.length === 0 ? (
                <p className="text-xs text-fg/40">{t.rosterEmpty}</p>
              ) : (
                <div
                  ref={panRef}
                  className="no-scrollbar -mx-1 flex cursor-grab gap-2 overflow-x-auto px-1 select-none"
                >
                  {pickable.map((rp) => (
                    <button
                      key={rp.id}
                      type="button"
                      onClick={() => pickRoster(rp)}
                      className="min-h-[44px] shrink-0 whitespace-nowrap rounded-full bg-overlay/10 px-4 text-sm font-medium hover:bg-overlay/15 active:scale-95"
                    >
                      + {rp.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="mb-3 flex gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={t.playerNamePlaceholder}
              className={`min-w-0 flex-1 rounded-lg bg-field px-3 py-2 text-base outline-none ring-1 focus:ring-line/30 ${clash?.kind === 'player' ? 'ring-red-500/50' : 'ring-line/10'}`}
            />
            <button
              type="button"
              onClick={submit}
              disabled={addBlocked}
              className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-white transition enabled:hover:bg-emerald-400 enabled:active:scale-95 disabled:opacity-40"
            >
              {t.add}
            </button>
          </div>
          {clash?.kind === 'player' && (
            <p className="mb-3 text-xs text-red-600 dark:text-red-400">
              {t.nameInGameError(name.trim())}
            </p>
          )}
          {clash?.kind === 'roster' && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-fg/60">
              <span>{t.nameInRosterHint(clash.player.name)}</span>
              <button
                type="button"
                onClick={() => { pickRoster(clash.player); setName('') }}
                className="min-h-[36px] shrink-0 rounded-full bg-overlay/10 px-3 font-medium hover:bg-overlay/15 active:scale-95"
              >
                + {clash.player.name}
              </button>
            </div>
          )}
          <ColorPicker value={color} onChange={setColor} usedHexes={usedHexes} />
        </div>
      </div>

      {/* Expansions — right column on tablets+ */}
      <div className="mt-6 md:mt-0">
        <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-fg/40">
          {t.expansionsTitle}
        </h3>
        <p className="mb-3 text-xs text-fg/50">{t.expansionsHint}</p>
        <ExpansionPicker config={expansions} onToggle={onToggleExpansion} />
      </div>

      <div
        ref={barRef}
        className="fixed inset-x-0 bottom-0 border-t border-line/10 bg-canvas/90 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur"
      >
        <div className="mx-auto w-full max-w-md space-y-2">
          {dupName && (
            <p className="text-center text-xs text-red-600 dark:text-red-400">
              {t.duplicateNamesError(dupName)}
            </p>
          )}
          <button
            type="button"
            onClick={onStart}
            disabled={players.length === 0 || dupName !== null}
            className="block w-full rounded-xl bg-amber-500 py-3 text-lg font-bold text-gray-900 transition enabled:hover:bg-amber-400 enabled:active:scale-[0.98] disabled:opacity-40"
          >
            {t.startGame}
          </button>
          {!inRoom && (
            <>
              <button
                type="button"
                onClick={onCreateRoom}
                className="block w-full rounded-xl bg-overlay/5 py-2.5 text-sm font-medium text-fg/70 hover:bg-overlay/10"
              >
                {t.playOnMultipleDevices}
              </button>
              <div className="pt-0.5 text-xs font-medium text-fg/40">{t.joinByCode}</div>
              <div className="flex gap-2">
                <input
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  onKeyDown={(e) => { if (e.key === 'Enter' && joinCode.length > 0) { onJoinRoom(joinCode); setJoinCode('') } }}
                  placeholder={t.enterCode}
                  maxLength={6}
                  className="min-w-0 flex-1 rounded-lg bg-field px-3 py-2 text-sm font-mono tracking-widest outline-none ring-1 ring-line/10 focus:ring-line/30 uppercase"
                />
                <button
                  type="button"
                  onClick={() => { if (joinCode.length > 0) { onJoinRoom(joinCode); setJoinCode('') } }}
                  className="shrink-0 rounded-lg bg-overlay/10 px-4 py-2 text-sm font-semibold text-fg hover:bg-overlay/15"
                >
                  {t.join}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setScanning(true)}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-overlay/10 py-2.5 text-sm font-semibold text-fg hover:bg-overlay/15"
              >
                <span aria-hidden>▣</span> {t.scanQr}
              </button>
              {scanning && (
                <QrScanModal
                  onResult={(code) => onJoinRoom(code)}
                  onClose={() => setScanning(false)}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
