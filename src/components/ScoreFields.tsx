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
