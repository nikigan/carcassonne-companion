import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { useGame } from './useGame'
import { useVoice, type VoiceProposal } from './useVoice'
import { useVoiceAuto } from './voiceSettings'
import type { NormalizedCommand } from './voice/normalize'
import { LANGUAGES, useI18n } from './i18n'
import { useTheme, type ThemeChoice } from './theme'
import { PlayerSetup } from './components/PlayerSetup'
import { Scoreboard } from './components/Scoreboard'
import { ExpansionPicker } from './components/ExpansionPicker'
import { MeepleSetModal } from './components/MeepleSetModal'
import { RoomPanel } from './components/RoomPanel'
import { ClubModal } from './components/ClubModal'
import { ResultsModal } from './components/ResultsModal'
import { UpdatePrompt } from './components/UpdatePrompt'
import { VoiceButton } from './components/VoiceButton'
import { VoiceConfirmModal, isZero } from './components/VoiceConfirmModal'
import { useMessageAlerts } from './useMessageAlerts'

export default function App() {
  const { t, lang } = useI18n()
  const game = useGame()
  const { state, room } = game
  const voice = useVoice({ getState: () => game.state, lang, credential: game.voiceCredential })
  // navigator.onLine only reflects the value as of the last render — track it
  // live so the mic doesn't sit looking pressable for the whole time between
  // renders while the connection is actually down.
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const goOnline = () => setOnline(true)
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])
  const alerts = useMessageAlerts(state, game.syncEpoch, {
    earnMessage: game.earnMessage,
    dismissMessage: game.dismissMessage,
    resolveMessages: game.resolveMessages,
  })
  const [menuOpen, setMenuOpen] = useState(false)
  const [expansionsOpen, setExpansionsOpen] = useState(false)
  const [meepleSetOpen, setMeepleSetOpen] = useState(false)
  const [roomPanelOpen, setRoomPanelOpen] = useState(false)
  const [clubOpen, setClubOpen] = useState(false)
  const isOwner = !room || room.isHost
  const isFinished = Boolean(state.finishedAt)
  const [resultsDismissed, setResultsDismissed] = useState(false)

  const [voiceAuto, setVoiceAuto] = useVoiceAuto()

  /** The one place a vetted voice row becomes game state — shared by the
   *  confirmation card's Apply and by the auto-apply path below, so the two
   *  cannot dispatch differently. */
  const applyVoiceRows = useCallback((rows: NormalizedCommand[]) => {
    for (const r of rows) {
      if (r.action === 'score') for (const id of r.playerIds) game.addScore(id, r.amount, r.desc)
      // A ransom's `playerIds` is the single payer (the schema caps it at one),
      // so this loop dispatches exactly one buy-back per row.
      else if (r.action === 'ransom') for (const id of r.playerIds) game.ransom(id, r.captorId)
      else for (const id of r.playerIds) game.recordTokens(id, r.delta)
    }
    // The actions, not `game`: useGame returns a fresh object every render,
    // which would re-create this callback — and re-run the effect below — on
    // every render. All three are useCallbacks over the stable dispatch seam.
  }, [game.addScore, game.recordTokens, game.ransom])

  /** Auto-apply: dispatch a proposal the moment it lands, without the card.
   *
   *  Rows that would do nothing (`isZero`) and commands normalize.ts rejected
   *  are dropped silently — the score log is the feedback, and a new row there
   *  animates in. The ref makes double-application impossible even if this
   *  effect were re-entered with the same proposal object. */
  const appliedProposal = useRef<VoiceProposal | null>(null)
  useEffect(() => {
    const p = voice.proposal
    if (!p || !voiceAuto || appliedProposal.current === p) return
    appliedProposal.current = p
    applyVoiceRows(p.commands.filter((r) => !isZero(r)))
    voice.dismiss()
  }, [voice.proposal, voice.dismiss, voiceAuto, applyVoiceRows])

  // Reset the dismissal whenever a new game's finished flag flips, so the
  // results modal reappears the next time the game is finished.
  useEffect(() => { if (!isFinished) setResultsDismissed(false) }, [isFinished])

  // Close the header menu on an outside click or Escape. A plain overlay div
  // can't do this here: the header's `backdrop-blur` makes it a containing
  // block for `position: fixed`, so a `fixed inset-0` catcher would only cover
  // the header strip, not the body. A document-level listener sidesteps that.
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  // Measure the sticky header so the tablet two-column layout can offset the
  // sticky players column by exactly its height (it varies with the top
  // safe-area inset). Exposed as the CSS var `--app-header-h` on the root.
  const headerRef = useRef<HTMLElement>(null)
  const [headerHeight, setHeaderHeight] = useState(0)
  useLayoutEffect(() => {
    const el = headerRef.current
    if (!el) return
    const measure = () => setHeaderHeight(el.offsetHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const leader =
    state.started && state.players.length
      ? [...state.players].sort((a, b) => b.score - a.score)[0]
      : null

  return (
    <div
      className="min-h-dvh bg-canvas text-fg"
      style={{ '--app-header-h': `${headerHeight}px` } as CSSProperties}
    >
      <header
        ref={headerRef}
        className="sticky top-0 z-20 border-b border-line/10 bg-canvas/90 pt-[env(safe-area-inset-top)] backdrop-blur"
      >
        <div className="mx-auto flex w-full max-w-md items-center justify-between px-4 py-3 md:max-w-5xl">
          <div className="flex items-center gap-2">
            <span className="text-xl" aria-hidden>
              🏰
            </span>
            {/* The title shows on every size: moving the language + theme
                controls into the menu freed up the header strip, so the phone
                no longer needs to lean on the 🏰 alone for the brand. */}
            <h1 className="text-lg font-bold leading-tight">
              {t.appTitle}
              <span className="block text-xs font-normal text-fg/50">
                {t.appSubtitle}
              </span>
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {state.endgame && (
              <span className="flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-1 text-xs font-semibold text-amber-900 dark:text-amber-100">
                <span aria-hidden>🏁</span>
                {t.endgameBadge}
              </span>
            )}
            {room && (
              <button
                onClick={() => setRoomPanelOpen(true)}
                className="flex items-center gap-1.5 rounded-lg bg-overlay/5 px-2 py-1 text-xs font-mono"
                aria-label={`${room.code} — ${room.status === 'open' ? t.statusConnected : room.status === 'reconnecting' ? t.statusReconnecting : t.statusConnecting}`}
              >
                <span className={`h-2 w-2 rounded-full ${room.status === 'open' ? 'bg-green-400' : room.status === 'reconnecting' ? 'bg-amber-400' : 'bg-overlay/40'}`} />
                {room.code}
              </button>
            )}

            {/* The menu is always available. Before the game starts it carries
                only appearance settings (language + theme); once playing it also
                holds the game actions. */}
            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((o) => !o)}
                className="rounded-lg px-3 py-2 text-sm font-medium text-fg/80 hover:bg-overlay/10"
              >
                {t.menu} ▾
              </button>
              {menuOpen && (
                <div className="absolute right-0 z-20 mt-2 w-60 overflow-hidden rounded-xl border border-line/10 bg-surface shadow-xl">
                  {state.started && (
                    <>
                      {(!room || room.isHost) && (
                        <MenuItem
                          label={`🏁 ${t.endgamePhase}${state.endgame ? ' ✓' : ''}`}
                          onClick={() => {
                            game.setEndgame(!state.endgame)
                            setMenuOpen(false)
                          }}
                        />
                      )}
                      {!room ? (
                        <MenuItem
                          label={`${t.shareGame} 🔗`}
                          onClick={async () => {
                            await game.createRoom()
                            setRoomPanelOpen(true)
                            setMenuOpen(false)
                          }}
                        />
                      ) : (
                        <MenuItem
                          label={`${t.roomTitle} 🔗`}
                          onClick={() => {
                            setRoomPanelOpen(true)
                            setMenuOpen(false)
                          }}
                        />
                      )}
                      <MenuItem
                        label={t.editPlayers}
                        onClick={() => {
                          game.editPlayers()
                          setMenuOpen(false)
                        }}
                      />
                      <MenuItem
                        label={`${t.expansionsTitle} 🧩`}
                        onClick={() => {
                          setExpansionsOpen(true)
                          setMenuOpen(false)
                        }}
                      />
                      <MenuItem
                        label={`${alerts.soundOn ? '🔔' : '🔕'} ${t.soundLabel}`}
                        onClick={() => alerts.setSoundOn(!alerts.soundOn)}
                      />
                      {/* Only where the mic itself renders: a club without the
                          voice entitlement gets no switch for a capability it
                          does not have. Leaves the menu open, like the sound
                          toggle above, so several can be flipped at once. */}
                      {game.club?.voice && !isFinished && (
                        <MenuItem
                          label={`🎙 ${t.voiceAutoApply}${voiceAuto ? ' ✓' : ''}`}
                          onClick={() => setVoiceAuto(!voiceAuto)}
                        />
                      )}
                      {state.expansions.tradersBuilders && (
                        <MenuItem
                          label={`${t.scoreTradeGoods} 🛢️`}
                          onClick={() => {
                            game.scoreTradeGoods()
                            setMenuOpen(false)
                          }}
                        />
                      )}
                      {state.expansions.goldMines && (
                        <MenuItem
                          label={`${t.scoreGold} 🟨`}
                          onClick={() => {
                            game.scoreGoldIngots()
                            setMenuOpen(false)
                          }}
                        />
                      )}
                      {state.clubCode && isOwner && !isFinished && (
                        <MenuItem
                          label={t.finishGame}
                          onClick={() => { if (confirm(t.confirmFinish)) game.finishGame(); setMenuOpen(false) }}
                        />
                      )}
                      {/* Nuclear actions: solo always; in a room only the host. */}
                      {(!room || room.isHost) && (
                        <>
                          <MenuItem
                            label={t.resetScores}
                            onClick={() => {
                              // resetScores / newGame clear pendingMessages in
                              // the reducer (synced), so no local clear needed.
                              if (confirm(t.confirmReset)) game.resetScores()
                              setMenuOpen(false)
                            }}
                          />
                          <MenuItem
                            label={t.newGame}
                            danger
                            onClick={() => {
                              if (confirm(t.confirmNewGame)) game.newGame()
                              setMenuOpen(false)
                            }}
                          />
                        </>
                      )}
                      <div className="border-t border-line/10" />
                    </>
                  )}
                  {/* Outside the `started` block on purpose: handing out the
                      right pieces is a setup job, so it has to be reachable
                      before the game starts as well as during it. */}
                  <MenuItem
                    label={`${t.meepleSetMenu} 🪆`}
                    onClick={() => {
                      setMeepleSetOpen(true)
                      setMenuOpen(false)
                    }}
                  />
                  <MenuItem
                    label={t.clubMenu}
                    onClick={() => {
                      game.refreshClub()
                      setClubOpen(true)
                      setMenuOpen(false)
                    }}
                  />
                  <MenuAppearance />
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main>
        {state.started ? (
          <Scoreboard
            state={state}
            onScore={game.addScore}
            onRecordTokens={game.recordTokens}
            onRansom={game.ransom}
            onCancel={game.cancelEntry}
            onCopy={game.copyEntry}
            readOnly={isFinished}
            messagePending={alerts.pending}
            onClearMessages={alerts.clear}
            onDismissMessage={alerts.dismiss}
          />
        ) : (
          <PlayerSetup
            players={state.players}
            expansions={state.expansions}
            club={game.club}
            onAdd={game.addPlayer}
            onUpdate={game.updatePlayer}
            onRemove={game.removePlayer}
            onToggleExpansion={game.setExpansion}
            onStart={game.startGame}
            onOpenClub={() => setClubOpen(true)}
            onCreateRoom={async () => { await game.createRoom(); setRoomPanelOpen(true) }}
            onJoinRoom={game.joinRoom}
            inRoom={room !== null}
          />
        )}
      </main>

      {expansionsOpen && (
        <div
          className="fixed inset-0 z-30 flex items-end justify-center bg-scrim/60 sm:items-center"
          onClick={() => setExpansionsOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">{t.expansionsTitle}</h2>
              <button
                onClick={() => setExpansionsOpen(false)}
                className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10"
                aria-label={t.close}
              >
                ✕
              </button>
            </div>
            <p className="mb-3 text-xs text-fg/50">{t.expansionsHint}</p>
            <ExpansionPicker
              config={state.expansions}
              onToggle={game.setExpansion}
            />
          </div>
        </div>
      )}

      {meepleSetOpen && (
        <MeepleSetModal
          expansions={state.expansions}
          players={state.players.length}
          onClose={() => setMeepleSetOpen(false)}
        />
      )}

      {roomPanelOpen && room && (
        <RoomPanel
          code={room.code}
          onClose={() => setRoomPanelOpen(false)}
          onLeave={() => { game.leaveRoom(); setRoomPanelOpen(false) }}
        />
      )}

      {clubOpen && (
        <ClubModal
          club={game.club}
          leaderboard={game.leaderboard}
          busy={game.clubBusy}
          error={game.clubError}
          onClearError={game.clearClubError}
          onCreate={game.createClub}
          onJoin={game.joinClub}
          onLeave={game.leaveClub}
          onRename={game.renamePlayer}
          onDelete={game.deletePlayer}
          onRotate={game.rotateClubToken}
          onClose={() => setClubOpen(false)}
        />
      )}

      {isFinished && !resultsDismissed && (
        <ResultsModal
          state={state}
          clubName={state.clubCode ? (game.club?.name ?? state.clubCode) : null}
          saving={game.finishSaving}
          saveError={game.finishError}
          onRetry={game.retryFinish}
          canStartNew={isOwner}
          onNewGame={() => { game.newGame(); setResultsDismissed(true) }}
          onClose={() => setResultsDismissed(true)}
        />
      )}

      {isFinished && resultsDismissed && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => setResultsDismissed(false)}
            className="pointer-events-auto rounded-xl border border-line/10 bg-surface px-4 py-2.5 text-sm font-semibold shadow-xl"
          >
            {t.finishedBanner} · {t.viewResults}
          </button>
        </div>
      )}

      {state.started && !state.finishedAt && game.club?.voice && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-end px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <VoiceButton
            status={voice.status}
            error={voice.error}
            disabled={!online}
            getLevel={voice.getLevel}
            onStart={voice.start}
            onStop={voice.stop}
            onCancel={voice.cancel}
          />
        </div>
      )}

      {/* Not rendered at all when auto-apply is on — the guard and the effect
          above commit together, so the card cannot flash for a frame. */}
      {voice.proposal && !voiceAuto && (
        <VoiceConfirmModal
          proposal={voice.proposal}
          players={state.players}
          expansions={state.expansions}
          endgame={state.endgame}
          onApply={(rows) => {
            applyVoiceRows(rows)
            voice.dismiss()
          }}
          onCancel={voice.dismiss}
        />
      )}

      {state.started && leader && state.log.length > 0 && (
        <footer className="pb-8 text-center text-xs text-fg/30">
          {t.leads(leader.name, leader.score)}
        </footer>
      )}

      <MessageToast show={alerts.toast !== null} text={t.messageAvailable} />
      <UpdatePrompt />
    </div>
  )
}

/**
 * Small, generic attention toast for an earned message. Deliberately names no
 * player — who actually draws the tile isn't known yet. Sits just above the
 * update toast. Mounted at all times so screen readers announce content flips.
 */
function MessageToast({ show, text }: { show: boolean; text: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(5rem,calc(env(safe-area-inset-bottom)+5rem))]"
    >
      {show && (
        <div className="pointer-events-auto rounded-xl border border-amber-400/30 bg-amber-500/20 px-4 py-3 text-sm font-semibold text-amber-900 shadow-2xl backdrop-blur dark:text-amber-50">
          {text}
        </div>
      )}
    </div>
  )
}

/**
 * Appearance settings rendered inside the header menu: a language picker and a
 * theme picker, each a small segmented control. Tapping a swatch deliberately
 * leaves the menu open (the outside-click closer ignores in-menu clicks) so a
 * player can flip both without reopening.
 */
function MenuAppearance() {
  const { t, lang, setLang } = useI18n()
  const { theme, setTheme } = useTheme()
  const themes: { value: ThemeChoice; icon: string; label: string }[] = [
    { value: 'light', icon: '☀️', label: t.themeLight },
    { value: 'dark', icon: '🌙', label: t.themeDark },
    { value: 'system', icon: '🖥️', label: t.themeSystem },
  ]
  return (
    <>
      <SettingRow label={t.languageLabel}>
        {LANGUAGES.map((l) => (
          <SegButton
            key={l.code}
            active={lang === l.code}
            onClick={() => setLang(l.code)}
          >
            {l.label}
          </SegButton>
        ))}
      </SettingRow>
      <SettingRow label={t.themeLabel}>
        {themes.map((o) => (
          <SegButton
            key={o.value}
            active={theme === o.value}
            onClick={() => setTheme(o.value)}
            ariaLabel={o.label}
            title={o.label}
          >
            <span aria-hidden>{o.icon}</span>
          </SegButton>
        ))}
      </SettingRow>
    </>
  )
}

function SettingRow({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
      <span className="text-sm text-fg/90">{label}</span>
      <div className="flex shrink-0 rounded-lg bg-overlay/5 p-0.5 text-xs font-semibold">
        {children}
      </div>
    </div>
  )
}

function SegButton({
  active,
  onClick,
  ariaLabel,
  title,
  children,
}: {
  active: boolean
  onClick: () => void
  ariaLabel?: string
  title?: string
  children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={ariaLabel}
      title={title}
      className={`rounded-md px-2 py-1 transition ${
        active ? 'bg-overlay/15 text-fg' : 'text-fg/50 hover:text-fg/80'
      }`}
    >
      {children}
    </button>
  )
}

function MenuItem({
  label,
  onClick,
  danger,
}: {
  label: string
  onClick: () => void
  danger?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className={`block w-full px-4 py-3 text-left text-sm hover:bg-overlay/10 ${
        danger ? 'text-red-400' : 'text-fg/90'
      }`}
    >
      {label}
    </button>
  )
}
