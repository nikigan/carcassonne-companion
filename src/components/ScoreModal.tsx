import { useState } from 'react'
import { BigChoiceField } from './ScoreFields'
import { DescriptorFields, GoodsFields, ManualFields, RansomFields, fairyBonuses } from './ScoreForms'
import type { Player, ScoreDescriptor, TokenDelta } from '../types'
import type { ExpansionConfig } from '../expansions'
import { contrastText } from '../colors'
import { formatDescriptor, useI18n, type Strings } from '../i18n'
import { amountOf } from '../game/amount'
import {
  FAIRY_FEATURE_BONUS,
  FEATURE_EMOJI,
  GOODS_EMOJI,
  RANSOM_COST,
  SURROUNDING_FULL,
  type FeatureType,
} from '../scoring'

/** A recent feature score offered as a one-tap castle value. */
export interface CastleEntry {
  id: string
  amount: number
  desc: ScoreDescriptor
  playerName: string
  playerColor: string
}

interface Props {
  player: Player
  /** Everyone in the game — the ransom pays one of the others. */
  players: Player[]
  /** Recent feature scores the castle can borrow its value from. */
  recentFeatures: CastleEntry[]
  /** Active expansions — gates which scoring inputs appear. */
  expansions: ExpansionConfig
  /** End-of-game scoring: incomplete defaults, hide in-play-only controls. */
  endgame: boolean
  /** Pre-select this feature in the Features grid (e.g. 'message' from a badge). */
  initialFeature?: FeatureType
  onClose: () => void
  onScore: (amount: number, desc: ScoreDescriptor) => void
  onRecordTokens: (delta: TokenDelta) => void
  /** The Tower: `payerId` buys a follower back from THIS player, who collects
   *  the three points. Its own action rather than an `onScore`, because it
   *  moves two players' scores. */
  onRansom: (payerId: string) => void
}

type Tab = 'preset' | 'goods' | 'manual' | 'recent'

/** Modal for adding points to a player via Carcassonne presets or manual entry. */
export function ScoreModal({
  player,
  players,
  recentFeatures,
  expansions,
  endgame,
  initialFeature,
  onClose,
  onScore,
  onRecordTokens,
  onRansom,
}: Props) {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('preset')

  const apply = (amount: number, desc: ScoreDescriptor) => {
    onScore(amount, desc)
    onClose()
  }

  const showGoodsTab = expansions.tradersBuilders || expansions.goldMines
  const showRecentTab = recentFeatures.length > 0
  const tabs: { key: Tab; label: string }[] = [
    { key: 'preset', label: t.featuresTab },
    ...(showGoodsTab
      ? [{ key: 'goods' as const, label: `${GOODS_EMOJI.wine} ${t.goodsTab}` }]
      : []),
    { key: 'manual', label: `${FEATURE_EMOJI.manual} ${t.manualTab}` },
    ...(showRecentTab ? [{ key: 'recent' as const, label: t.recentTab }] : []),
  ]

  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-scrim/60 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center gap-3">
          <span
            className="flex h-10 w-10 items-center justify-center rounded-full text-base font-bold"
            style={{ backgroundColor: player.color, color: contrastText(player.color) }}
          >
            {player.name.charAt(0).toUpperCase() || '?'}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-lg font-bold">{player.name}</div>
            <div className="text-sm text-fg/50">{t.currentScore(player.score)}</div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10"
            aria-label={t.close}
          >
            ✕
          </button>
        </div>

        <div
          className="mb-4 grid gap-1 rounded-xl bg-field p-1 text-sm font-medium"
          style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
        >
          {tabs.map((tb) => (
            <button
              key={tb.key}
              onClick={() => setTab(tb.key)}
              className={`rounded-lg py-2 transition ${
                tab === tb.key ? 'bg-overlay/15' : 'text-fg/50'
              }`}
            >
              {tb.label}
            </button>
          ))}
        </div>

        {tab === 'preset' && (
          <PresetForms
            onApply={apply}
            recentFeatures={recentFeatures}
            expansions={expansions}
            endgame={endgame}
            initialFeature={initialFeature}
            player={player}
            players={players}
            onRansom={(payerId) => {
              onRansom(payerId)
              onClose()
            }}
          />
        )}
        {tab === 'goods' && showGoodsTab && (
          <GoodsForm
            expansions={expansions}
            onRecord={(delta) => {
              onRecordTokens(delta)
              onClose()
            }}
          />
        )}
        {tab === 'manual' && <ManualForm onApply={apply} />}
        {tab === 'recent' && showRecentTab && (
          <RecentForm recentFeatures={recentFeatures} onApply={apply} />
        )}
      </div>
    </div>
  )
}

type ApplyFn = (amount: number, desc: ScoreDescriptor) => void

function PresetForms({
  onApply,
  recentFeatures,
  expansions,
  endgame,
  initialFeature,
  player,
  players,
  onRansom,
}: {
  onApply: ApplyFn
  recentFeatures: CastleEntry[]
  expansions: ExpansionConfig
  endgame: boolean
  initialFeature?: FeatureType
  player: Player
  players: Player[]
  onRansom: (payerId: string) => void
}) {
  const { t } = useI18n()
  const [feature, setFeature] = useState<FeatureType>(initialFeature ?? 'road')

  const features: FeatureType[] = [
    'road',
    'city',
    'cloister',
    ...(expansions.abbot ? (['garden'] as const) : []),
    ...(expansions.abbeyMayor ? (['abbey'] as const) : []),
    'field',
    ...(expansions.bridgesCastlesBazaars ? (['castle'] as const) : []),
    ...(expansions.messages && !endgame ? (['message'] as const) : []),
    ...(expansions.princessDragon ? (['fairy'] as const) : []),
    ...(expansions.circus
      ? (['circus', 'acrobats', 'ringmaster'] as const)
      : []),
    // A buy-back happens on your turn, so it is gone from end-of-game scoring —
    // the same reason The Messengers' tile is.
    ...(expansions.tower && !endgame ? (['ransom'] as const) : []),
  ]

  // The selected feature may have been hidden by an expansion toggle; fall back.
  const active = features.includes(feature) ? feature : 'road'

  return (
    <div>
      <div className="mb-4 grid grid-cols-3 gap-1.5">
        {features.map((key) => (
          <button
            key={key}
            onClick={() => setFeature(key)}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-2 text-xs font-medium transition ${
              active === key
                ? 'bg-amber-500 text-gray-900'
                : 'bg-overlay/5 text-fg/70 hover:bg-overlay/10'
            }`}
          >
            <span className="text-xl leading-none">{FEATURE_EMOJI[key]}</span>
            {t.featureNames[key]}
          </button>
        ))}
      </div>

      {/* The fairy is the one feature with no form: its two bonuses are fixed
          amounts, so each button applies directly instead of feeding an Apply
          bar. Everything else is the same wrapper around a shared field body,
          re-keyed so switching features starts from that feature's defaults. */}
      {active === 'fairy' ? (
        <FairyForm onApply={onApply} endgame={endgame} />
      ) : active === 'ransom' ? (
        <RansomForm player={player} players={players} onRansom={onRansom} />
      ) : (
        <FeatureForm
          key={active}
          feature={active}
          onApply={onApply}
          expansions={expansions}
          endgame={endgame}
        />
      )}

      {/* Offered under the castle's Apply bar: a castle scores whatever the
          feature that triggered it was worth, which is usually a score just
          entered. */}
      {active === 'castle' && recentFeatures.length > 0 && (
        <div className="mt-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg/40">
            {t.useRecentScore}
          </h4>
          <ul className="space-y-1.5">
            {recentFeatures.map((e) => (
              <li key={e.id}>
                <RecentScoreButton
                  entry={e}
                  onPick={(x) => onApply(x.amount, { kind: 'castle', value: x.amount })}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** The descriptor a feature's form opens on. */
function initialDesc(feature: FeatureType, endgame: boolean): ScoreDescriptor {
  switch (feature) {
    case 'road': return { kind: 'road', tiles: 2, completed: !endgame, inn: false, magic: 'none' }
    case 'city': return { kind: 'city', tiles: 2, pennants: 0, completed: !endgame, cathedral: false, magic: 'none' }
    case 'cloister': return { kind: 'cloister', surrounding: SURROUNDING_FULL, completed: true }
    case 'garden': return { kind: 'garden', surrounding: SURROUNDING_FULL }
    case 'abbey': return { kind: 'abbey', surrounding: SURROUNDING_FULL, completed: true }
    case 'field': return { kind: 'field', cities: 1, pig: false, castles: 0, mode: 'farmer' }
    case 'castle': return { kind: 'castle', value: 4 }
    case 'message': return { kind: 'message', points: 2 }
    case 'circus': return { kind: 'circus', animal: 'seal', meeples: 1 }
    case 'acrobats': return { kind: 'acrobats', count: 1 }
    case 'ringmaster': return { kind: 'ringmaster', tiles: 1 }
    case 'fairy': return { kind: 'fairy', bonus: FAIRY_FEATURE_BONUS }
    // Gold is paid out from the menu at game end, never through this grid.
    case 'gold': return { kind: 'gold', ingots: 0 }
    // A ransom has its own form (`RansomForm`) and its own action: what it
    // edits is a second player, not a field of this descriptor. Present only
    // to keep the switch exhaustive over `FeatureType`.
    case 'ransom': return { kind: 'ransom', role: 'paid' }
  }
}

/** The line under a form. The field's depends on how it is being scored. */
function hintFor(desc: ScoreDescriptor, t: Strings): string {
  switch (desc.kind) {
    case 'road': return t.roadHint
    case 'city': return t.cityHint
    case 'cloister': return t.cloisterHint
    case 'garden': return t.gardenHint
    case 'abbey': return t.abbeyHint
    case 'field':
      return desc.mode === 'barn' ? t.barnHint : desc.mode === 'barnCut' ? t.barnCutHint : t.fieldHint
    case 'castle': return t.castleHint
    case 'message': return t.messageHint
    case 'circus': return t.circusHint
    case 'acrobats': return t.acrobatsHint
    case 'ringmaster': return t.ringmasterHint
    default: return ''
  }
}

/** One feature's inputs, its hint, and the Apply bar priced from them. */
function FeatureForm({
  feature,
  onApply,
  expansions,
  endgame,
}: {
  feature: FeatureType
  onApply: ApplyFn
  expansions: ExpansionConfig
  endgame: boolean
}) {
  const { t } = useI18n()
  const [desc, setDesc] = useState<ScoreDescriptor>(() => initialDesc(feature, endgame))
  return (
    <div>
      <DescriptorFields value={desc} onChange={setDesc} expansions={expansions} endgame={endgame} />
      <p className="mt-1 text-xs text-fg/40">{hintFor(desc, t)}</p>
      <ApplyBar amount={amountOf(desc)} desc={desc} onApply={onApply} />
    </div>
  )
}

function ApplyBar({
  amount,
  desc,
  onApply,
}: {
  amount: number
  desc: ScoreDescriptor
  onApply: ApplyFn
}) {
  const { t } = useI18n()
  return (
    <button
      onClick={() => onApply(amount, desc)}
      className="mt-4 w-full rounded-xl bg-emerald-500 py-3 text-lg font-bold text-white transition hover:bg-emerald-400 active:scale-[0.98]"
    >
      {t.addPoints(amount)}
    </button>
  )
}

/** One tappable recent-score row: colored dot, player, descriptor, +amount.
 *  `onPick` receives the entry so each caller chooses the descriptor to apply. */
function RecentScoreButton({
  entry,
  onPick,
}: {
  entry: CastleEntry
  onPick: (entry: CastleEntry) => void
}) {
  const { lang } = useI18n()
  return (
    <button
      onClick={() => onPick(entry)}
      className="flex w-full items-center gap-2.5 rounded-lg bg-overlay/5 px-3 py-2 text-left text-sm transition hover:bg-overlay/10 active:scale-[0.99]"
    >
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: entry.playerColor }}
      />
      <span className="font-medium">{entry.playerName}</span>
      <span className="min-w-0 flex-1 truncate text-fg/50">
        {formatDescriptor(entry.desc, lang)}
      </span>
      <span className="shrink-0 font-bold tabular-nums text-emerald-400">
        +{entry.amount}
      </span>
    </button>
  )
}

function RecentForm({
  recentFeatures,
  onApply,
}: {
  recentFeatures: CastleEntry[]
  onApply: ApplyFn
}) {
  const { t } = useI18n()
  return (
    <div>
      <p className="mb-3 text-xs text-fg/40">{t.recentTabHint}</p>
      <ul className="space-y-1.5">
        {recentFeatures.map((e) => (
          <li key={e.id}>
            <RecentScoreButton
              entry={e}
              onPick={(x) => onApply(x.amount, { ...x.desc })}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The fairy's two bonuses, applied on tap — no Apply bar, so `BigChoiceField`
 *  gets no `value` and draws every option as chosen. */
function FairyForm({ onApply, endgame }: { onApply: ApplyFn; endgame: boolean }) {
  const { t } = useI18n()
  return (
    <div>
      <BigChoiceField
        options={fairyBonuses(t, endgame)}
        onChange={(bonus) => onApply(bonus, { kind: 'fairy', bonus })}
      />
      <p className="mt-3 text-xs text-fg/40">{t.fairyHint}</p>
    </div>
  )
}

/**
 * The Tower's buy-back, entered from the RECEIVING side.
 *
 * Everywhere else in this sheet, opening a player means giving that player
 * points, and a ransom is no exception here: the sheet's player is the captor
 * collecting the three points, and the picker chooses who is buying a follower
 * back from them. (A spoken command comes the other way round — it names the
 * payer as its subject — which is why `RansomFields` takes the role it is
 * picking as a parameter.)
 *
 * Not a `FeatureForm`: it produces no descriptor to price and it moves two
 * players' scores, so it carries its own submit rather than an Apply bar.
 *
 * The rulebook's floor applies to the PAYER, so it is checked against the
 * picked player rather than this one. The reducer refuses an unaffordable
 * buy-back too; refusing it here is what makes that legible instead of silent.
 */
function RansomForm({
  player,
  players,
  onRansom,
}: {
  player: Player
  players: Player[]
  onRansom: (payerId: string) => void
}) {
  const { t } = useI18n()
  const [payerId, setPayerId] = useState<string | null>(null)
  const payer = players.find((p) => p.id === payerId && p.id !== player.id)
  const affordable = !payer || payer.score >= RANSOM_COST

  return (
    <div>
      <RansomFields
        label={t.ransomPaidByLabel}
        selfId={player.id}
        value={payerId}
        players={players}
        onChange={setPayerId}
      />
      <p className="mt-1 text-xs text-fg/40">{t.ransomHint}</p>
      {affordable ? (
        <button
          disabled={!payer}
          onClick={() => payer && onRansom(payer.id)}
          className="mt-4 w-full rounded-xl bg-emerald-500 py-3 text-lg font-bold text-white transition enabled:hover:bg-emerald-400 enabled:active:scale-[0.98] disabled:opacity-40"
        >
          {payer ? t.takeRansom(RANSOM_COST, payer.name) : t.ransomNoPayer}
        </button>
      ) : (
        <p className="mt-4 rounded-xl bg-overlay/5 py-3 text-center text-sm text-amber-600 dark:text-amber-400">
          {t.ransomNeedsPoints(RANSOM_COST)}
        </p>
      )}
    </div>
  )
}

function GoodsForm({
  onRecord,
  expansions,
}: {
  onRecord: (delta: TokenDelta) => void
  expansions: ExpansionConfig
}) {
  const { t } = useI18n()
  const [delta, setDelta] = useState<TokenDelta>({})
  const total = Object.values(delta).reduce((n, v) => n + (v ?? 0), 0)

  return (
    <div>
      <GoodsFields value={delta} onChange={setDelta} expansions={expansions} />
      <p className="mt-1 text-xs text-fg/40">{t.goodsTabHint}</p>
      <button
        disabled={total === 0}
        onClick={() => onRecord(delta)}
        className="mt-4 w-full rounded-xl bg-emerald-500 py-3 text-lg font-bold text-white transition enabled:hover:bg-emerald-400 enabled:active:scale-[0.98] disabled:opacity-40"
      >
        {t.recordGoods}
      </button>
    </div>
  )
}

function ManualForm({ onApply }: { onApply: ApplyFn }) {
  const [desc, setDesc] = useState<Extract<ScoreDescriptor, { kind: 'manual' }>>({
    kind: 'manual',
    amount: 1,
  })

  // The stepper edits a magnitude; these two pick the sign and submit.
  const submit = (sign: 1 | -1) => {
    const amount = sign * Math.abs(desc.amount)
    if (amount === 0) return
    onApply(amount, { kind: 'manual', amount })
  }

  return (
    <div>
      <ManualFields value={desc} onChange={setDesc} />
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          onClick={() => submit(-1)}
          className="rounded-xl bg-red-500/80 py-3 text-lg font-bold text-white transition hover:bg-red-500 active:scale-[0.98]"
        >
          − {Math.abs(desc.amount)}
        </button>
        <button
          onClick={() => submit(1)}
          className="rounded-xl bg-emerald-500 py-3 text-lg font-bold text-white transition hover:bg-emerald-400 active:scale-[0.98]"
        >
          + {Math.abs(desc.amount)}
        </button>
      </div>
    </div>
  )
}
