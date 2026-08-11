import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'

/** Bars held in the pill — about two seconds of history at PERIOD. */
const BARS = 28
/** Sampling period (ms). ~14Hz reads as live speech without a per-frame loop
 *  and keeps the re-render cost of this component negligible. */
const PERIOD = 70
/** Bar heights (px) at silence and at full scale. The floor is deliberately
 *  non-zero: a row of dots says "the mic is open and hearing nothing", where
 *  zero-height bars say "nothing is running". */
const MIN_BAR = 3
const MAX_BAR = 22

interface Props {
  /** Current input loudness, 0..1. Polled, not subscribed to. */
  getLevel: () => number
  /** Recording is in progress: sample, and reset the history and clock on the
   *  transition into it. Going false leaves the last frame on screen so it can
   *  fade out with the pill instead of vanishing mid-collapse. */
  active: boolean
  /** The pointer has left the button, so the release will cancel. */
  cancelArmed: boolean
}

/**
 * The recording pill's contents: an elapsed clock and a scrolling bar history
 * of microphone loudness, newest bar nearest the microphone.
 *
 * Split out of VoiceButton deliberately. It re-renders ~14 times a second
 * while recording; the button, App, and the whole scoreboard must not.
 */
export function VoiceWave({ getLevel, active, cancelArmed }: Props) {
  const { t } = useI18n()
  const [levels, setLevels] = useState<number[]>(() => new Array(BARS).fill(0))
  const [elapsed, setElapsed] = useState(0)
  const startedAt = useRef(0)

  useEffect(() => {
    if (!active) return
    setLevels(new Array(BARS).fill(0))
    setElapsed(0)
    startedAt.current = Date.now()
    const id = window.setInterval(() => {
      const level = getLevel()
      setLevels((prev) => [...prev.slice(1), level])
      setElapsed(Date.now() - startedAt.current)
    }, PERIOD)
    return () => clearInterval(id)
  }, [active, getLevel])

  const seconds = Math.floor(elapsed / 1000)
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <div className="flex w-full items-center gap-3">
      <span className="shrink-0 text-xs font-semibold tabular-nums text-fg/60">{clock}</span>
      {/* Both states stay mounted and cross-fade: swapping the children
          outright would snap, which is exactly what this work removes. */}
      <div className="relative h-6 min-w-0 flex-1">
        <span
          aria-hidden
          className={`absolute inset-0 flex items-center justify-end gap-[3px] transition-opacity duration-200 motion-reduce:transition-none ${
            cancelArmed ? 'opacity-0' : 'opacity-100'
          }`}
        >
          {levels.map((v, i) => (
            <span
              key={i}
              className="w-[3px] shrink-0 rounded-full bg-red-500 transition-[height] duration-75 ease-out motion-reduce:transition-none"
              style={{ height: `${MIN_BAR + v * (MAX_BAR - MIN_BAR)}px` }}
            />
          ))}
        </span>
        <span
          className={`absolute inset-0 flex items-center truncate text-xs font-medium text-fg/70 transition-opacity duration-200 motion-reduce:transition-none ${
            cancelArmed ? 'opacity-100' : 'opacity-0'
          }`}
        >
          ← {t.voiceReleaseCancels}
        </span>
      </div>
    </div>
  )
}
