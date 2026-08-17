import type {
  CircusAnimal,
  FieldMode,
  GoodType,
  MagicFigure,
  Player,
  ScoreDescriptor,
  TokenDelta,
} from '../types'
import type { ExpansionConfig } from '../expansions'
import { useI18n, type Strings } from '../i18n'
import {
  ANIMAL_EMOJI,
  ANIMAL_VALUE,
  BARN_EMOJI,
  CATHEDRAL_EMOJI,
  FAIRY_FEATURE_BONUS,
  FAIRY_TURN_BONUS,
  FEATURE_EMOJI,
  GOODS_EMOJI,
  INN_EMOJI,
  MAGE_EMOJI,
  PIG_EMOJI,
  SURROUNDING_FULL,
  WITCH_EMOJI,
} from '../scoring'
import {
  BigChoiceField, EmojiGridField, NumberField, PlayerPicker, SegmentedField, Toggle,
} from './ScoreFields'

/**
 * The input rows for every scoring kind, as CONTROLLED components over the
 * `ScoreDescriptor` they edit.
 *
 * There are two ways into scoring: tapping a player card (`ScoreModal`) and
 * speaking (`VoiceConfirmModal`). Both were laying out their own controls, and
 * they had drifted — the voice card offered a `completed` toggle on a road that
 * has no inn, split tiles from coats of arms with the Mage & Witch off, showed
 * a pig on a barn, squeezed six circus animals into a text strip where the
 * sheet has an emoji grid, and reduced the goods sheet's four steppers to a
 * radio plus a count. Drift like that is not a styling problem: a control the
 * sheet deliberately hides is one whose value the sheet can never produce, so
 * every divergence was also a way for voice to mint a descriptor no human
 * could.
 *
 * Sharing the bodies removes the whole class. `ScoreModal` wraps one in local
 * state plus a hint and an Apply bar; `VoiceConfirmModal` drives one straight
 * from a normalized row. Neither owns a layout the other can drift from.
 *
 * Each body renders FIELDS ONLY — no hint text, no submit button, no outer
 * element — so a caller controls its own spacing.
 */

type Desc<K extends ScoreDescriptor['kind']> = Extract<ScoreDescriptor, { kind: K }>

interface FieldsProps<K extends ScoreDescriptor['kind']> {
  value: Desc<K>
  onChange: (next: Desc<K>) => void
  expansions: ExpansionConfig
  /** End-of-game scoring: hides in-play-only choices (the fairy's +1). */
  endgame: boolean
}

/** 3-way None / Mage / Witch selector for road & city (Mage & Witch). */
function MagicControl({
  value,
  onChange,
}: {
  value: MagicFigure
  onChange: (m: MagicFigure) => void
}) {
  const { t } = useI18n()
  return (
    <SegmentedField
      label={t.magicLabel}
      value={value}
      onChange={onChange}
      options={[
        { value: 'none', label: t.magicNone },
        { value: 'mage', label: `${MAGE_EMOJI} ${t.mage}` },
        { value: 'witch', label: `${WITCH_EMOJI} ${t.witch}` },
      ]}
    />
  )
}

/**
 * Abbey & Mayor gives a field three ways to be scored: a normal farmer, the
 * barn owner (flat 4/city), or a farmer whose field was joined to a barn
 * (reduced 1/city). The pig is an independent modifier for the two farmer modes
 * only — it never applies to the barn.
 */
function FieldModeControl({
  value,
  onChange,
}: {
  value: FieldMode
  onChange: (m: FieldMode) => void
}) {
  const { t } = useI18n()
  return (
    <SegmentedField
      label={t.fieldModeLabel}
      value={value}
      onChange={onChange}
      options={[
        { value: 'farmer', label: `${FEATURE_EMOJI.field} ${t.featureNames.field}` },
        { value: 'barn', label: `${BARN_EMOJI} ${t.barn}` },
        { value: 'barnCut', label: `${BARN_EMOJI} ${t.barnCutShort}` },
      ]}
    />
  )
}

export function RoadFields({ value, onChange, expansions }: FieldsProps<'road'>) {
  const { t } = useI18n()
  const set = (patch: Partial<Desc<'road'>>) => onChange({ ...value, ...patch })
  return (
    <>
      <NumberField label={t.tiles} value={value.tiles} onChange={(tiles) => set({ tiles })} min={1} />
      {expansions.innsCathedrals && (
        <Toggle label={`${INN_EMOJI} ${t.inn}`} checked={value.inn} onChange={(inn) => set({ inn })} />
      )}
      {/* A plain road scores its length whether or not it is finished, so
          `completed` only becomes a question once an inn is on it — an
          unfinished road WITH an inn scores nothing. */}
      {expansions.innsCathedrals && value.inn && (
        <Toggle label={t.completed} checked={value.completed} onChange={(completed) => set({ completed })} />
      )}
      {expansions.mageWitch && <MagicControl value={value.magic} onChange={(magic) => set({ magic })} />}
    </>
  )
}

export function CityFields({ value, onChange, expansions }: FieldsProps<'city'>) {
  const { t } = useI18n()
  const set = (patch: Partial<Desc<'city'>>) => onChange({ ...value, ...patch })
  return (
    <>
      {/* Tiles and coats of arms score identically; only the mage (+1 per tile,
          pennants excluded) cares about the split. With Mage & Witch off they
          collapse into one combined stepper. A spoken city can still arrive
          split — the schema always offers both, since "on four tiles with two
          shields" is one utterance — so the stepper SHOWS the sum and folds it
          into `tiles` if it is touched. The score is identical either way. */}
      {expansions.mageWitch ? (
        <>
          <NumberField label={t.tiles} value={value.tiles} onChange={(tiles) => set({ tiles })} min={1} />
          <NumberField label={t.pennants} value={value.pennants} onChange={(pennants) => set({ pennants })} />
        </>
      ) : (
        <NumberField
          label={t.tilesAndPennants}
          value={value.tiles + value.pennants}
          onChange={(n) => set({ tiles: n, pennants: 0 })}
          min={1}
        />
      )}
      <Toggle label={t.completed} checked={value.completed} onChange={(completed) => set({ completed })} />
      {expansions.innsCathedrals && (
        <Toggle
          label={`${CATHEDRAL_EMOJI} ${t.cathedral}`}
          checked={value.cathedral}
          onChange={(cathedral) => set({ cathedral })}
        />
      )}
      {expansions.mageWitch && <MagicControl value={value.magic} onChange={(magic) => set({ magic })} />}
    </>
  )
}

/**
 * The tile count around a monastery-like feature. `completed` is never an input
 * here: a monastery is finished exactly when all eight neighbours are placed,
 * so it is derived from the same number — the invariant `normalize.ts` applies
 * to a spoken monastery, applied to an edited one.
 */
function SurroundingField({
  value,
  onChange,
}: {
  value: number
  onChange: (surrounding: number, completed: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <NumberField
      label={t.surroundingTiles}
      value={value}
      onChange={(n) => {
        const surrounding = Math.min(SURROUNDING_FULL, n)
        onChange(surrounding, surrounding >= SURROUNDING_FULL)
      }}
    />
  )
}

export function CloisterFields({ value, onChange }: FieldsProps<'cloister'>) {
  return (
    <SurroundingField
      value={value.surrounding}
      onChange={(surrounding, completed) => onChange({ ...value, surrounding, completed })}
    />
  )
}

// The abbot's garden scores exactly like a monastery (1 + surrounding, max 9),
// but is always taken at its current size, so there's no separate "completed".
export function GardenFields({ value, onChange }: FieldsProps<'garden'>) {
  return (
    <SurroundingField
      value={value.surrounding}
      onChange={(surrounding) => onChange({ ...value, surrounding })}
    />
  )
}

// An abbey tile scores like a monastery, derived completion and all.
export function AbbeyFields({ value, onChange }: FieldsProps<'abbey'>) {
  return (
    <SurroundingField
      value={value.surrounding}
      onChange={(surrounding, completed) => onChange({ ...value, surrounding, completed })}
    />
  )
}

export function FieldFields({ value, onChange, expansions }: FieldsProps<'field'>) {
  const { t } = useI18n()
  const set = (patch: Partial<Desc<'field'>>) => onChange({ ...value, ...patch })
  // The barn owner's score ignores the pig, so the barn clears it rather than
  // carrying a 🐷 the score does not reflect but the log would still print.
  const pigApplies = value.mode !== 'barn'
  return (
    <>
      <NumberField label={t.completedCities} value={value.cities} onChange={(cities) => set({ cities })} />
      {expansions.bridgesCastlesBazaars && (
        <NumberField
          label={`${FEATURE_EMOJI.castle} ${t.featureNames.castle}`}
          value={value.castles}
          onChange={(castles) => set({ castles })}
          min={0}
        />
      )}
      {expansions.abbeyMayor && (
        <FieldModeControl
          value={value.mode}
          onChange={(mode) => set({ mode, pig: mode === 'barn' ? false : value.pig })}
        />
      )}
      {expansions.tradersBuilders && pigApplies && (
        <Toggle label={`${PIG_EMOJI} ${t.pig}`} checked={value.pig} onChange={(pig) => set({ pig })} />
      )}
    </>
  )
}

export function CastleFields({ value, onChange }: FieldsProps<'castle'>) {
  const { t } = useI18n()
  return (
    <NumberField
      label={t.castleValue}
      value={value.value}
      onChange={(v) => onChange({ ...value, value: v })}
      min={0}
    />
  )
}

export function MessageFields({ value, onChange }: FieldsProps<'message'>) {
  const { t } = useI18n()
  return (
    <NumberField
      label={t.points}
      value={value.points}
      onChange={(points) => onChange({ ...value, points })}
      min={0}
    />
  )
}

const ANIMALS: CircusAnimal[] = ['elephant', 'tiger', 'bear', 'seal', 'monkey', 'flea']

export function CircusFields({ value, onChange }: FieldsProps<'circus'>) {
  const { t } = useI18n()
  return (
    <>
      <EmojiGridField
        value={value.animal}
        onChange={(animal) => onChange({ ...value, animal })}
        options={ANIMALS.map((a) => ({
          value: a,
          emoji: ANIMAL_EMOJI[a],
          caption: String(ANIMAL_VALUE[a]),
          name: t.animalNames[a],
        }))}
      />
      <NumberField
        label={t.meeples}
        value={value.meeples}
        onChange={(meeples) => onChange({ ...value, meeples })}
        min={1}
      />
    </>
  )
}

export function AcrobatsFields({ value, onChange }: FieldsProps<'acrobats'>) {
  const { t } = useI18n()
  return (
    <NumberField
      label={t.acrobatsCount}
      value={value.count}
      onChange={(count) => onChange({ ...value, count })}
      min={1}
    />
  )
}

export function RingmasterFields({ value, onChange }: FieldsProps<'ringmaster'>) {
  const { t } = useI18n()
  return (
    <NumberField
      label={t.ringmasterTiles}
      value={value.tiles}
      onChange={(tiles) => onChange({ ...value, tiles })}
      min={0}
    />
  )
}

/**
 * The fairy's two bonuses. At game end there are no more turns, so the +1
 * "start of turn" bonus no longer applies — only the +3 "feature scores" bonus
 * can still fire.
 *
 * Shared with the scoring sheet, which uses it as a pair of one-tap actions and
 * so passes no `value` (see `BigChoiceField`).
 */
export function fairyBonuses(t: Strings, endgame: boolean) {
  const feature = { value: FAIRY_FEATURE_BONUS as 1 | 3, headline: `+${FAIRY_FEATURE_BONUS}`, label: t.fairyFeatureBonus }
  if (endgame) return [feature]
  return [
    { value: FAIRY_TURN_BONUS as 1 | 3, headline: `+${FAIRY_TURN_BONUS}`, label: t.fairyTurnBonus },
    feature,
  ]
}

export function FairyFields({ value, onChange, endgame }: FieldsProps<'fairy'>) {
  const { t } = useI18n()
  return (
    <BigChoiceField
      options={fairyBonuses(t, endgame)}
      value={value.bonus}
      onChange={(bonus) => onChange({ ...value, bonus })}
    />
  )
}

/**
 * The Tower's buy-back: the OTHER end of the transfer.
 *
 * Not a `DescriptorFields` case, because what is being edited is not in the
 * descriptor. A ransom's descriptor carries only which SIDE of the transfer a
 * log row is; the counterpart is a second player, and a player id has no place
 * in a descriptor that `formatDescriptor(desc, lang)` must render on its own.
 *
 * Deliberately role-NEUTRAL, because the two scoring surfaces enter the same
 * transfer from opposite ends. The sheet is opened on the player who RECEIVES
 * (that is what opening a player's sheet means everywhere else in this app), so
 * it picks the payer. A spoken command names the payer as its subject («Никита
 * выкупил мипла у Кристины»), so the voice card picks the captor. Same control,
 * same reachable set of ordered pairs — only the label and which player is held
 * fixed differ, so both are passed in.
 */
export function RansomFields({
  label,
  selfId,
  value,
  players,
  onChange,
}: {
  /** Names the role being picked — the caller knows which end it is holding. */
  label: string
  /** The player this surface is already about; excluded from the picker. */
  selfId: string
  value: string | null
  players: Player[]
  onChange: (id: string) => void
}) {
  const { t } = useI18n()
  const others = players.filter((p) => p.id !== selfId)
  if (others.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-line/10 p-4 text-center text-sm text-fg/40">
        {t.noOtherPlayers}
      </p>
    )
  }
  return <PlayerPicker label={label} options={others} value={value} onChange={onChange} />
}

/** One-tap point amounts, offered above the stepper. */
export const QUICK_AMOUNTS = [1, 2, 3, 5, 10]

export function ManualFields({
  value,
  onChange,
  min = 1,
}: Omit<FieldsProps<'manual'>, 'expansions' | 'endgame'> & {
  /** The sheet edits a magnitude and picks the sign with its ± buttons; a
   *  spoken row carries the sign in the amount itself and may be negative. */
  min?: number
}) {
  const { t } = useI18n()
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        {QUICK_AMOUNTS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onChange({ ...value, amount: value.amount < 0 ? -q : q })}
            className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
              Math.abs(value.amount) === q ? 'bg-amber-500 text-gray-900' : 'bg-overlay/10 hover:bg-overlay/20'
            }`}
          >
            {q}
          </button>
        ))}
      </div>
      <NumberField
        label={t.points}
        value={value.amount}
        onChange={(amount) => onChange({ ...value, amount })}
        min={min}
      />
    </>
  )
}

/** Trade goods and gold ingots, one stepper each — a counter, not a score. */
export function GoodsFields({
  value,
  onChange,
  expansions,
}: {
  value: TokenDelta
  onChange: (next: TokenDelta) => void
  expansions: ExpansionConfig
}) {
  const { t } = useI18n()
  const set = (key: keyof TokenDelta, n: number) => onChange({ ...value, [key]: n })
  const goodField = (key: GoodType) => (
    <NumberField
      key={key}
      label={`${GOODS_EMOJI[key]} ${t.goodNames[key]}`}
      value={value[key] ?? 0}
      onChange={(n) => set(key, n)}
    />
  )
  return (
    <>
      {expansions.tradersBuilders && (['wine', 'grain', 'cloth'] as const).map(goodField)}
      {expansions.tradersBuilders && expansions.goldMines && (
        <div className="my-2 border-t border-line/10" />
      )}
      {expansions.goldMines && (
        <NumberField
          label={`${FEATURE_EMOJI.gold} ${t.goldIngots}`}
          value={value.gold ?? 0}
          onChange={(n) => set('gold', n)}
        />
      )}
    </>
  )
}

/** Widened to `null` for kinds with no editor rather than made unreachable —
 *  see the `gold` / `goodsBonus` case below. */
const noFields = (_: never): null => null

/**
 * Dispatches to the body for a descriptor's kind. The switch is exhaustive over
 * `ScoreDescriptor`, so adding a kind without an editor is a `tsc -b` failure
 * rather than a blank row discovered at the table.
 */
export function DescriptorFields({ value, onChange, expansions, endgame }: FieldsProps<ScoreDescriptor['kind']>) {
  const props = { expansions, endgame }
  switch (value.kind) {
    case 'road':
      return <RoadFields {...props} value={value} onChange={onChange} />
    case 'city':
      return <CityFields {...props} value={value} onChange={onChange} />
    case 'cloister':
      return <CloisterFields {...props} value={value} onChange={onChange} />
    case 'garden':
      return <GardenFields {...props} value={value} onChange={onChange} />
    case 'abbey':
      return <AbbeyFields {...props} value={value} onChange={onChange} />
    case 'field':
      return <FieldFields {...props} value={value} onChange={onChange} />
    case 'castle':
      return <CastleFields {...props} value={value} onChange={onChange} />
    case 'message':
      return <MessageFields {...props} value={value} onChange={onChange} />
    case 'circus':
      return <CircusFields {...props} value={value} onChange={onChange} />
    case 'acrobats':
      return <AcrobatsFields {...props} value={value} onChange={onChange} />
    case 'ringmaster':
      return <RingmasterFields {...props} value={value} onChange={onChange} />
    case 'fairy':
      return <FairyFields {...props} value={value} onChange={onChange} />
    case 'manual':
      // A spoken adjustment may be negative — the sheet's ± buttons do not
      // exist here, so the stepper itself has to reach below zero.
      return <ManualFields value={value} onChange={onChange} min={-100} />
    case 'gold':
    case 'goodsBonus':
    case 'token':
      // Reducer-written entries: end-of-game payouts and collected tokens.
      // Never spoken into this form, never tapped into it.
      return null
    case 'ransom':
      // A ransom's only editable value is its counterpart, which is a player
      // rather than a descriptor field — see `RansomFields` above, which both
      // scoring surfaces render instead. Nothing left for this switch to draw.
      return null
    default:
      return noFields(value)
  }
}
