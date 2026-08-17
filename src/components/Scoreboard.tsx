import { useEffect, useState } from 'react'
import type {
  GameState,
  Player,
  ScoreDescriptor,
  TokenDelta,
  TradeGoods,
} from '../types'
import { contrastText } from '../colors'
import { formatDescriptor, useI18n } from '../i18n'
import { FEATURE_EMOJI, GOODS_EMOJI, TOKEN_EMOJI, type FeatureType } from '../scoring'
import { tokenSpend } from '../game/tokens'
import { ScoreModal } from './ScoreModal'
import { DistributeModal } from './DistributeModal'
import { useFlipList } from './useFlipList'

interface Props {
  state: GameState
  onScore: (playerId: string, amount: number, desc: ScoreDescriptor) => void
  onRecordTokens: (playerId: string, delta: TokenDelta) => void
  /** The Tower: `payerId` buys a follower back from `captorId` for 3 points. */
  onRansom: (payerId: string, captorId: string) => void
  onCancel: (entryId: string, cancelled: boolean) => void
  onCopy: (entryId: string, targetIds: string[]) => void
  /** Player ids with an unresolved 📜 message (The Messengers). */
  messagePending?: Set<string>
  /** Resolve the message moment — clears every badge. */
  onClearMessages?: () => void
  /** Dismiss one player's badge (they earned no message — not their turn). */
  onDismissMessage?: (playerId: string) => void
  /** Hides mutating controls (score buttons, cancel/distribute) once the game is finished. */
  readOnly?: boolean
}

/** Delay (ms) before the leaderboard re-sorts after a score change. */
const RESORT_DELAY = 3000

/**
 * Score-log kinds a castle can take its value from: completed features, plus
 * another castle (a scored castle can itself trigger an adjacent one).
 */
const FEATURE_DESC_KINDS = new Set(['road', 'city', 'cloister', 'field', 'castle'])

/** Cash-in rows carry the tokens they consumed, so copying one would award
 *  points while debiting tokens the target never held. A ransom row is half of
 *  a transfer, so copying it would mint points nobody paid. Not distributable —
 *  `copyEntry` refuses all three, and this keeps the log from offering it. */
const SPEND_DESC_KINDS = new Set(['gold', 'goodsBonus', 'ransom'])

function sortedIds(players: Player[]): string[] {
  return [...players].sort((a, b) => b.score - a.score).map((p) => p.id)
}

/** The in-game view: ranked player cards + quick actions + score log. */
export function Scoreboard({
  state,
  onScore,
  onRecordTokens,
  onRansom,
  onCancel,
  onCopy,
  messagePending,
  onClearMessages,
  onDismissMessage,
  readOnly = false,
}: Props) {
  const { t, lang } = useI18n()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [initialFeature, setInitialFeature] = useState<FeatureType | undefined>(
    undefined,
  )
  const active = state.players.find((p) => p.id === activeId) ?? null

  const [distributeId, setDistributeId] = useState<string | null>(null)
  const distributeEntry = state.log.find((e) => e.id === distributeId) ?? null

  const openScore = (id: string) => {
    setInitialFeature(undefined)
    setActiveId(id)
  }
  // Badge tap = "this player receives it": open their Messages form, clear all.
  const openMessage = (id: string) => {
    setInitialFeature('message')
    setActiveId(id)
    onClearMessages?.()
  }

  // Display order lags behind the true ranking: it re-sorts only after scores
  // have been quiet for RESORT_DELAY, so the list doesn't jump on every tap.
  const [orderIds, setOrderIds] = useState<string[]>(() => sortedIds(state.players))

  useEffect(() => {
    const target = sortedIds(state.players)
    const currentSet = new Set(orderIds)
    const targetSet = new Set(target)
    const membershipChanged =
      orderIds.length !== target.length ||
      target.some((id) => !currentSet.has(id))

    // Players added/removed (e.g. via "Edit players") — reconcile immediately.
    if (membershipChanged || orderIds.some((id) => !targetSet.has(id))) {
      setOrderIds(target)
      return
    }

    // Same players, but a score may have changed: debounce the re-sort.
    if (orderIds.every((id, i) => id === target[i])) return
    const timer = setTimeout(() => setOrderIds(target), RESORT_DELAY)
    return () => clearTimeout(timer)
  }, [state.players, orderIds])

  const orderedPlayers = orderIds
    .map((id) => state.players.find((p) => p.id === id))
    .filter((p): p is Player => Boolean(p))

  // Crown the current leader by actual score, even before the list settles.
  const leadScore = state.players.reduce((m, p) => Math.max(m, p.score), 0)

  const cards = useFlipList(orderIds)

  const nameById = (id: string) =>
    state.players.find((p) => p.id === id)?.name ?? 'Unknown'
  const colorById = (id: string) =>
    state.players.find((p) => p.id === id)?.color ?? '#666'

  // Recent feature scores a castle can borrow its value from: completed
  // road/city/monastery/field entries (positive points), newest 5.
  const recentFeatures = state.log
    .filter((e) => FEATURE_DESC_KINDS.has(e.desc.kind) && e.amount > 0 && !e.cancelled)
    .slice(0, 5)
    .map((e) => ({
      id: e.id,
      amount: e.amount,
      desc: e.desc,
      playerName: nameById(e.playerId),
      playerColor: colorById(e.playerId),
    }))

  // The log is rendered newest-first and capped; the same slice drives both the
  // rows and their FLIP keys, so the two can never disagree.
  const visibleLog = state.log.slice(0, 50)

  const logRows = useFlipList(visibleLog.map((e) => e.id))

  return (
    <div className="mx-auto w-full max-w-md px-4 pb-10 pt-4 md:max-w-5xl md:grid md:grid-cols-2 md:items-start md:gap-6">
      <div className="space-y-2.5 md:sticky md:top-[calc(var(--app-header-h,4.5rem)_+_1rem)]">
        {orderedPlayers.map((p, i) => {
          const isLeader = p.score === leadScore && leadScore > 0
          return (
            <div
              key={p.id}
              ref={cards.register(p.id)}
              className="flex items-center gap-3 rounded-2xl bg-overlay/5 p-3 will-change-transform"
            >
              <span className="w-5 text-center text-sm font-bold text-fg/40">
                {i + 1}
              </span>
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg font-bold"
                style={{ backgroundColor: p.color, color: contrastText(p.color) }}
              >
                {p.name.charAt(0).toUpperCase() || '?'}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 truncate font-semibold">
                  {p.name}
                  {isLeader && <span title={t.leadingTitle}>👑</span>}
                </div>
                <div className="text-3xl font-black tabular-nums leading-tight">
                  {p.score}
                </div>
                <GoodsRow goods={p.goods} gold={p.gold} />
                {!readOnly && messagePending?.has(p.id) && (
                  <div className="mt-1.5 inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 py-0.5 pl-2 pr-0.5 text-amber-900 motion-safe:animate-pulse dark:text-amber-200">
                    <button
                      type="button"
                      onClick={() => openMessage(p.id)}
                      aria-label={t.messageBadgeAria(p.name)}
                      className="flex items-center gap-1 text-xs font-semibold"
                    >
                      <span aria-hidden>{FEATURE_EMOJI.message}</span>
                      {t.featureNames.message}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDismissMessage?.(p.id)}
                      aria-label={t.messageDismissAria(p.name)}
                      className="ml-0.5 rounded-full px-1 text-xs text-amber-900/70 hover:bg-overlay/10 hover:text-fg dark:text-amber-200/70"
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>
              {!readOnly && (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => onScore(p.id, -1, { kind: 'manual', amount: -1 })}
                    className="h-10 w-10 rounded-xl bg-overlay/10 text-xl font-bold hover:bg-overlay/20 active:scale-95"
                    aria-label={t.subtractAria(p.name)}
                  >
                    −
                  </button>
                  <button
                    onClick={() => onScore(p.id, 1, { kind: 'manual', amount: 1 })}
                    className="h-10 w-10 rounded-xl bg-overlay/10 text-xl font-bold hover:bg-overlay/20 active:scale-95"
                    aria-label={t.addPointAria(p.name)}
                  >
                    +
                  </button>
                  <button
                    onClick={() => openScore(p.id)}
                    className="h-10 rounded-xl bg-amber-500 px-3 text-sm font-bold text-gray-900 hover:bg-amber-400 active:scale-95"
                  >
                    {t.scoreBtn}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="mt-8 md:mt-0">
        <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-fg/40">
          {t.scoreLog}
        </h3>
        {state.log.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line/10 p-4 text-center text-sm text-fg/30">
            {t.noPointsYet}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {visibleLog.map((e) => {
              const cancelled = Boolean(e.cancelled)
              const canDistribute =
                !readOnly && state.players.length > 1 && !SPEND_DESC_KINDS.has(e.desc.kind)
              // A collected token is worth no points, and a non-majority goods
              // spend pays none. A column of "+0" down a Traders & Builders log
              // would make the real scores harder to find, so it stays empty.
              const amountLabel = e.amount === 0 ? '' : `${e.amount > 0 ? '+' : ''}${e.amount}`
              // An end-of-game payout is an exchange: it consumed tokens to pay
              // those points, and cancelling it hands the tokens back. Shown as
              // the trade it is — `(3🛢️ → +10)` — which also explains a row that
              // paid nothing: a non-majority holder spent tokens for +0.
              const spend = tokenSpend(e.desc)
              // Only a goods majority is a contest someone wins — every holder
              // gets a row, and the ones that paid are the ones that took it.
              // (Gold is no contest: each player scores their own ingots.)
              const wonMajority = e.desc.kind === 'goodsBonus' && e.amount > 0
              const rowInner = (
                <>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: colorById(e.playerId) }}
                  />
                  <span className={`font-medium ${cancelled ? 'text-fg/40 line-through' : ''}`}>
                    {nameById(e.playerId)}
                  </span>
                  {/* Label and crown share the flexible cell so the crown sits
                      against the text rather than drifting to the points, and
                      stays visible when a long label truncates. */}
                  <span className="flex min-w-0 flex-1 items-center gap-1">
                    <span
                      className={`min-w-0 truncate ${
                        cancelled ? 'text-fg/30 line-through' : 'text-fg/70'
                      }`}
                    >
                      {formatDescriptor(e.desc, lang)}
                    </span>
                    {wonMajority && (
                      <span
                        className={`shrink-0 ${cancelled ? 'opacity-40' : ''}`}
                        title={t.majorityWonTitle}
                      >
                        👑
                      </span>
                    )}
                  </span>
                  {spend ? (
                    <span
                      className={`shrink-0 tabular-nums ${
                        cancelled ? 'text-fg/25 line-through' : 'text-fg/65'
                      }`}
                    >
                      {spend.count} {TOKEN_EMOJI[spend.token]} →{' '}
                      <span
                        className={
                          cancelled
                            ? ''
                            : e.amount > 0
                              ? 'font-bold text-emerald-400'
                              : 'font-bold text-fg/65'
                        }
                      >
                        {e.amount > 0 ? '+' : ''}
                        {e.amount}
                      </span>
                    </span>
                  ) : amountLabel && (
                    <span
                      className={`shrink-0 font-bold tabular-nums ${
                        cancelled
                          ? 'text-fg/30 line-through'
                          : e.amount > 0
                            ? 'text-emerald-400'
                            : 'text-red-400'
                      }`}
                    >
                      {amountLabel}
                    </span>
                  )}
                </>
              )
              return (
                <li
                  key={e.id}
                  ref={logRows.register(e.id)}
                  className="flex items-center gap-2.5 rounded-lg bg-overlay/5 px-1 text-sm"
                >
                  {canDistribute ? (
                    <button
                      onClick={() => setDistributeId(e.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-2 text-left transition hover:bg-overlay/10 active:scale-[0.99]"
                      aria-label={t.distributeAria(
                        `${nameById(e.playerId)} ${formatDescriptor(e.desc, lang)} ${amountLabel}`.trim(),
                      )}
                    >
                      {rowInner}
                    </button>
                  ) : (
                    <span className="flex flex-1 items-center gap-2.5 px-2 py-2">{rowInner}</span>
                  )}
                  {!readOnly && (
                    <button
                      onClick={() => onCancel(e.id, !cancelled)}
                      className="shrink-0 rounded px-1.5 py-0.5 text-xs text-fg/40 hover:bg-overlay/10 hover:text-fg/80"
                      aria-label={cancelled ? t.restoreAria : t.cancelAria}
                    >
                      {cancelled ? t.restoreEntry : t.cancelEntry}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* `onRansom` reads backwards until you see the sheet: it is opened on the
          player COLLECTING the ransom, so the id it hands back is the payer's. */}
      {active && (
        <ScoreModal
          player={active}
          players={state.players}
          recentFeatures={recentFeatures}
          expansions={state.expansions}
          endgame={state.endgame}
          initialFeature={initialFeature}
          onClose={() => setActiveId(null)}
          onScore={(amount, desc) => onScore(active.id, amount, desc)}
          onRecordTokens={(delta) => onRecordTokens(active.id, delta)}
          onRansom={(payerId) => onRansom(payerId, active.id)}
        />
      )}

      {distributeEntry && (
        <DistributeModal
          key={distributeEntry.id}
          entry={distributeEntry}
          players={state.players}
          onClose={() => setDistributeId(null)}
          onCopy={onCopy}
        />
      )}
    </div>
  )
}

/** Compact token tally (trade goods + gold) shown under a player's score. */
function GoodsRow({ goods, gold }: { goods: TradeGoods; gold: number }) {
  const hasGoods = goods.wine + goods.grain + goods.cloth > 0
  if (!hasGoods && gold === 0) return null
  return (
    <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-fg/70">
      {hasGoods && (
        <>
          <span>
            {GOODS_EMOJI.wine} {goods.wine}
          </span>
          <span>
            {GOODS_EMOJI.grain} {goods.grain}
          </span>
          <span>
            {GOODS_EMOJI.cloth} {goods.cloth}
          </span>
        </>
      )}
      {gold > 0 && (
        <span>
          {FEATURE_EMOJI.gold} {gold}
        </span>
      )}
    </div>
  )
}
