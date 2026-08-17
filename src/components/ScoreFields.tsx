import { contrastText } from '../colors'
import { useI18n } from '../i18n'

/**
 * The scoring control vocabulary, shared by the scoring sheet (`ScoreModal`)
 * and the voice confirmation card (`VoiceConfirmModal`).
 *
 * These lived inside `ScoreModal.tsx` while it was their only consumer. The
 * voice card had grown a second, miniature set of editors for the very same
 * concepts — 20px stepper chips against these full-width rows — so a player
 * met two different controls for "tiles" depending on how they got there.
 * Lifting them here makes one definition serve both.
 */

export function NumberField({
  label,
  value,
  onChange,
  min = 0,
}: {
  label: string
  value: number
  onChange: (n: number) => void
  min?: number
}) {
  const { t } = useI18n()
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-sm text-fg/80">{label}</span>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onChange(Math.max(min, value - 1))}
          className="h-9 w-9 rounded-lg bg-overlay/10 text-lg font-bold hover:bg-overlay/20 active:scale-95"
          aria-label={t.decreaseAria(label)}
        >
          −
        </button>
        <input
          type="number"
          inputMode="numeric"
          value={value}
          onChange={(e) => onChange(Math.max(min, Math.floor(Number(e.target.value) || 0)))}
          className="w-14 rounded-lg bg-field py-2 text-center text-base outline-none ring-1 ring-line/10 focus:ring-line/30"
        />
        <button
          onClick={() => onChange(value + 1)}
          className="h-9 w-9 rounded-lg bg-overlay/10 text-lg font-bold hover:bg-overlay/20 active:scale-95"
          aria-label={t.increaseAria(label)}
        >
          +
        </button>
      </div>
    </div>
  )
}

export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full cursor-pointer items-center justify-between py-1.5 text-left"
    >
      <span className="text-sm text-fg/80">{label}</span>
      <span
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${
          checked ? 'bg-emerald-500' : 'bg-overlay/20'
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${
            checked ? 'left-[1.375rem]' : 'left-0.5'
          }`}
        />
      </span>
    </button>
  )
}

/**
 * A labelled row of mutually exclusive choices. `MagicControl` (None / Mage /
 * Witch) and `FieldModeControl` (farmer / barn / linked) were byte-identical
 * apart from their label and their options, and the voice card needs the same
 * shape again for every other enum in `VOICE_KINDS` — the circus animal, the
 * fairy bonus, a token's good. One implementation, parameterised.
 *
 * The column count follows the option count so two or four options lay out as
 * evenly as the three both original controls happened to have.
 */
export function SegmentedField<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div className="py-1.5">
      <span className="mb-1 block text-sm text-fg/80">{label}</span>
      <div
        className="grid gap-1 rounded-lg bg-field p-0.5 text-xs font-medium"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            onClick={() => onChange(o.value)}
            className={`rounded-md px-2 py-1.5 transition ${
              value === o.value ? 'bg-overlay/15' : 'text-fg/50'
            }`}
            aria-pressed={value === o.value}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * A 3-column grid of emoji tiles with a caption under each — the circus animal
 * picker. Six six-letter animal names crammed into a `SegmentedField` was the
 * voice card's version of this control, which read nothing like the scoring
 * sheet and lost the payout number the sheet shows under each animal.
 *
 * The visible caption carries the value (an animal's payout), so the animal's
 * name goes on `aria-label` rather than into the tile.
 */
export function EmojiGridField<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; emoji: string; caption: string; name: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div className="mb-3 grid grid-cols-3 gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-label={o.name}
          aria-pressed={value === o.value}
          className={`flex flex-col items-center gap-0.5 rounded-lg py-2 text-xs font-bold transition ${
            value === o.value
              ? 'bg-amber-500 text-gray-900'
              : 'bg-overlay/5 text-fg/70 hover:bg-overlay/10'
          }`}
        >
          <span className="text-xl leading-none">{o.emoji}</span>
          {o.caption}
        </button>
      ))}
    </div>
  )
}

/** Just enough of a player to be picked. Structural rather than `Player`, so
 *  this control never depends on the rest of a player's state. */
interface PickablePlayer {
  id: string
  name: string
  color: string
}

/**
 * Pick one of the other players — the counterpart to a transfer.
 *
 * A `SegmentedField` cannot do this job: players are identified by their meeple
 * COLOR at the table ("I'm paying red"), which a text segment throws away, and
 * six names in equal columns truncate to nothing on a phone. Swatch plus name,
 * wrapping, is how the rest of the app names a player.
 *
 * Single-select on purpose: a buy-back is paid to exactly one captor.
 */
export function PlayerPicker({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly PickablePlayer[]
  value: string | null
  onChange: (id: string) => void
}) {
  return (
    <div className="py-1.5">
      <span className="mb-1 block text-sm text-fg/80">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((p) => {
          const chosen = p.id === value
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={chosen}
              onClick={() => onChange(p.id)}
              className={`flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-sm font-medium transition active:scale-[0.98] ${
                chosen
                  ? 'bg-overlay/15 ring-2 ring-emerald-500'
                  : 'bg-overlay/5 text-fg/70 hover:bg-overlay/10'
              }`}
            >
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                style={{ backgroundColor: p.color, color: contrastText(p.color) }}
              >
                {p.name.charAt(0).toUpperCase() || '?'}
              </span>
              <span className="max-w-[7rem] truncate">{p.name}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Large stacked choices — a headline over a caption — used for the fairy's two
 * bonuses.
 *
 * On the scoring sheet these are one-tap ACTIONS: there is no Apply bar, so
 * every button is drawn as chosen. On the voice card the same two buttons are a
 * SELECTION on a row that is applied later. `value` carries that difference:
 * omit it and every option renders in the chosen style, pass it and the rest
 * dim. Both places get the same control rather than one growing a lookalike.
 */
export function BigChoiceField<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; headline: string; label: string }[]
  value?: T
  onChange: (v: T) => void
}) {
  return (
    <div
      className="grid gap-2"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => {
        const chosen = value === undefined || value === o.value
        return (
          <button
            key={String(o.value)}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={value === undefined ? undefined : value === o.value}
            className={`flex flex-col items-center gap-1 rounded-xl py-4 transition active:scale-[0.98] ${
              chosen
                ? 'bg-emerald-500 text-white hover:bg-emerald-400'
                : 'bg-overlay/5 text-fg/70 hover:bg-overlay/10'
            }`}
          >
            <span className="text-2xl font-bold tabular-nums">{o.headline}</span>
            <span className="text-xs font-medium">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}
