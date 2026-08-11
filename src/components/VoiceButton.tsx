import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import type { VoiceError, VoiceStatus } from '../useVoice'
import { haptic } from '../haptics'
import { VoiceWave } from './VoiceWave'

/** How much the button grows while recording. Pinned by hand to the
 *  `scale-125` class below — Tailwind needs a static class name, so the two
 *  cannot be derived from one another. Change both or neither. */
const RECORDING_SCALE = 1.25

export interface Rect { left: number; top: number; right: number; bottom: number }

/**
 * The button's on-screen rectangle at a given transform scale.
 *
 * The rect is cached once per press at `pointerdown`, before the recording
 * transform applies, so the cached box is the UNSCALED one while the button
 * on screen is 25% bigger. Inflating about the centre — which is the
 * transform origin — recovers what the player actually sees, without a layout
 * read on every `pointermove`.
 *
 * While cancel is armed the button renders unscaled but is still tested
 * against the inflated box, so the region to re-enter is a little larger than
 * drawn. Both directions therefore err towards "stay inside", the forgiving
 * one.
 */
export function hitBox(rect: Rect, scale: number): Rect {
  const dx = ((rect.right - rect.left) * (scale - 1)) / 2
  const dy = ((rect.bottom - rect.top) * (scale - 1)) / 2
  return {
    left: rect.left - dx,
    top: rect.top - dy,
    right: rect.right + dx,
    bottom: rect.bottom + dy,
  }
}

interface Props {
  status: VoiceStatus
  /** The reason `status === 'error'` fired — drives the announced message. */
  error: VoiceError | null
  disabled: boolean
  /** Current microphone loudness, 0..1 — polled by the waveform. */
  getLevel: () => number
  onStart: () => void
  onStop: () => void
  onCancel: () => void
}

/** Maps a failed attempt to the specific string a player needs — "check your
 *  mic permission" reads very differently from "too many requests". */
function errorLabel(error: VoiceError | null, t: ReturnType<typeof useI18n>['t']): string {
  switch (error) {
    case 'mic': return t.voiceMicDenied
    case 'insecure': return t.voiceInsecure
    case 'offline': return t.voiceOffline
    case 'rate': return t.voiceErrorRate
    case 'unauthorized': return t.voiceErrorUnauthorized
    case 'locked': return t.voiceErrorLocked
    case 'upstream': return t.voiceErrorUpstream
    case 'generic':
    default: return t.voiceErrorGeneric
  }
}

/**
 * Press-and-hold microphone. Releasing OUTSIDE the button cancels — the
 * standard escape hatch for a hold gesture, and the one people reach for when
 * they realise mid-sentence they said the wrong thing.
 *
 * The inside/outside decision is made EXPLICITLY from pointer position on
 * every move, not implicitly from boundary events — and it is gated on our
 * OWN "a press is in flight" ref, never on `status`. Two separate reasons,
 * both load-bearing:
 *
 * 1. Pointer capture — implicit on touch the instant `pointerdown` fires, and
 *    taken explicitly here (`setPointerCapture`) for every pointer type —
 *    makes the pointer behave as though it never leaves the capturing
 *    element: `pointerover`/`pointerenter`/`pointerout`/`pointerleave` do NOT
 *    fire for it while captured, and `pointermove`/`pointerup` keep targeting
 *    THIS button no matter where the pointer actually is. That is exactly why
 *    the decision has to be made positionally on `pointermove` and read back
 *    on `pointerup` — there is no boundary event to lean on once capture is
 *    held. `onPointerLeave` below is NOT a second decision path competing
 *    with this one (it cannot even fire while capture succeeded); it exists
 *    solely as the fallback for the rare case `setPointerCapture` itself
 *    fails (see the `captured` ref) — without capture, normal hit-testing
 *    applies, `pointermove` stops arriving once the pointer leaves, and
 *    `pointerup` retargets elsewhere, so a boundary event is the ONLY signal
 *    left that the press exited the button.
 * 2. `status` lags a whole `getUserMedia` permission round-trip behind the
 *    real gesture — it is still `'idle'` for as long as the permission
 *    prompt is open, only becoming `'recording'` after the browser grants
 *    it. A press-active ref set on `pointerdown` has no such lag, so a
 *    drag-off-and-release DURING that prompt still reaches `onCancel`.
 *    `useVoice`'s `stop`/`cancel` are written to be safe to call at any time
 *    in that window (see its `stopRequested`/`cancelled` refs) specifically
 *    so this button can call them unconditionally.
 */
export function VoiceButton({ status, error, disabled, getLevel, onStart, onStop, onCancel }: Props) {
  const { t } = useI18n()
  const busy = status === 'uploading' || status === 'thinking'
  const recording = status === 'recording'
  const failed = status === 'error'

  // Refs, not state: pointermove fires at high frequency and must not drive a
  // re-render on every pixel. `outside` (state) only flips — and re-renders —
  // when the pointer actually crosses the button's edge.
  const pressing = useRef(false)
  const inside = useRef(true)
  /** Whether `setPointerCapture` actually succeeded for the current press —
   *  distinguishes "pointerleave can't fire" from "pointerleave is our only
   *  signal". Set inside the try/catch below, nowhere else. */
  const captured = useRef(false)
  /** The button's hit rectangle, read once per press at `pointerdown` and
   *  inflated to the size the recording transform will draw (see `hitBox`).
   *  Cached rather than re-read on every `pointermove` so a press costs one
   *  layout read, not one per pointer event. */
  const rect = useRef<Rect | null>(null)
  const [outside, setOutside] = useState(false)

  /**
   * Haptics for the two moments only `status` knows about.
   *
   * The start tick deliberately fires here rather than from `pointerdown`: the
   * press leads the microphone by a whole permission round-trip, and a buzz on
   * touch would promise a recording the browser may then refuse. Buzzing when
   * the mic actually opens is the only honest version. The error tick rides
   * along for the same reason — nothing in the gesture knows the request came
   * back at all.
   */
  const lastStatus = useRef(status)
  useEffect(() => {
    if (lastStatus.current === status) return
    lastStatus.current = status
    if (status === 'recording') haptic('start')
    else if (status === 'error') haptic('error')
  }, [status])

  const label = disabled ? t.voiceOffline
    : failed ? errorLabel(error, t)
    : recording && outside ? t.voiceReleaseCancels
    : recording ? t.voiceListening
    : busy ? t.voiceThinking
    : t.voiceHold

  return (
    <div className="flex flex-col items-end gap-2">
      {/* A failure has to be READABLE, not just announced. `title` never
          renders on a touch device (there is no hover) and `aria-label` only
          reaches a screen reader, so without this the whole error vocabulary
          collapsed into a bare ⚠️ with no way to tell "mic blocked" from
          "rate limited". aria-hidden because the button's own label already
          carries the same text — otherwise it is read out twice.
          pointer-events-none so the pill never eats a tap meant for the
          scoreboard underneath. Deliberately NOT shown for the offline
          (`disabled`) case: solo play is fully supported offline, and a
          permanent nag about an optional feature would be noise. */}
      {failed && (
        <p
          aria-hidden="true"
          className="pointer-events-none max-w-[15rem] rounded-2xl bg-surface px-3 py-2 text-right text-xs leading-snug text-fg shadow-lg ring-1 ring-line/20"
        >
          {errorLabel(error, t)}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        {/* Always mounted, at zero width: rendering it only while recording
            would leave it no exit animation, which is the snapping this is
            meant to remove. The inner box keeps its full width at all times so
            the contents never reflow mid-transition — the outer box is a mask
            that opens leftward from the microphone. */}
        <div
          aria-hidden
          className={[
            'pointer-events-none relative h-11 overflow-hidden rounded-full bg-surface shadow-lg ring-1 ring-line/20 md:h-14',
            'transition-[width,opacity] duration-300 ease-out motion-reduce:transition-none',
            recording ? 'w-[min(60vw,18rem)] opacity-100' : 'w-0 opacity-0',
          ].join(' ')}
        >
          <div className="absolute right-0 top-0 flex h-11 w-[min(60vw,18rem)] items-center px-4 md:h-14">
            <VoiceWave getLevel={getLevel} active={recording} cancelArmed={outside} />
          </div>
        </div>
        <button
          type="button"
          aria-label={label}
          title={label}
          disabled={disabled || busy}
          onPointerDown={(e) => {
            e.preventDefault()
            try {
              e.currentTarget.setPointerCapture(e.pointerId)
              captured.current = true
            } catch {
              // Unsupported or rejected — onPointerLeave below is the fallback.
              captured.current = false
            }
            pressing.current = true
            inside.current = true
            rect.current = hitBox(e.currentTarget.getBoundingClientRect(), RECORDING_SCALE)
            setOutside(false)
            onStart()
          }}
          onPointerMove={(e) => {
            if (!pressing.current || !rect.current) return
            const r = rect.current
            const now = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
            if (now === inside.current) return
            inside.current = now
            setOutside(!now)
            // Both directions: crossing out arms the cancel, crossing back
            // disarms it, and the point of the tick is to report the change
            // without the player having to look down at the button.
            haptic('threshold')
          }}
          onPointerUp={(e) => {
            // Gated on the press ref, NOT on `status`: `status` is still 'idle'
            // for the whole mic-permission round-trip, so a release that lands
            // in that window must still resolve to stop/cancel.
            if (!pressing.current) return
            pressing.current = false
            try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* already released */ }
            const wasInside = inside.current
            setOutside(false)
            if (wasInside) {
              // Gated on `recording`, not just on the release: a tap too short
              // to have opened the mic sends nothing, and a commit buzz for a
              // clip that was never recorded is a lie the player would only
              // discover from the missing score.
              if (recording) haptic('commit')
              onStop()
            } else onCancel()
          }}
          onPointerCancel={(e) => {
            // The browser itself aborted the gesture (e.g. a system edge-swipe) —
            // always a cancel, regardless of the last known position.
            if (!pressing.current) return
            pressing.current = false
            try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* already released */ }
            setOutside(false)
            onCancel()
          }}
          onPointerLeave={() => {
            // No-op whenever capture is held — it suppresses this event entirely,
            // so there is nothing to guard against. Fires only in the capture-
            // failure fallback, where it is the sole signal that the press left
            // the button; treat that exactly like a drag-off-and-release: cancel.
            if (!pressing.current || captured.current) return
            pressing.current = false
            setOutside(false)
            onCancel()
          }}
          onContextMenu={(e) => e.preventDefault()}
          className={[
            'relative pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl shadow-lg transition duration-200 ease-out motion-reduce:transition-none md:h-20 md:w-20 md:text-3xl',
            'select-none touch-none',
            // Dimming is conditional rather than a `disabled:` variant because
            // the button is disabled for two unrelated reasons. Offline means
            // "unavailable", and fading it says so. Busy means "working", and
            // fading it would take the spinner below with it — so busy keeps
            // full contrast and dims only the icon underneath the ring.
            disabled ? 'opacity-40' : '',
            recording
              ? outside
                ? 'scale-100 bg-overlay/20 text-fg ring-4 ring-line/30'
                : 'scale-125 bg-red-500 text-white ring-4 ring-red-500/30'
              : failed
                ? 'bg-surface text-fg ring-2 ring-amber-500/50'
                : 'bg-surface text-fg ring-1 ring-line/20',
          ].join(' ')}
        >
          {/* An arc tracing the rim, sized to the button by `inset-0` so it
              lands exactly on the edge at both breakpoints. The mic stays put
              underneath, dimmed — the button should still look like a
              microphone while it thinks, and a static `…` never read as
              activity at this size. `motion-safe:` because an endless spin is
              precisely what prefers-reduced-motion is about; the arc alone
              still marks the state, and `aria-label` carries it for anyone who
              cannot see either. */}
          {busy && (
            <span
              aria-hidden
              className="absolute inset-0 rounded-full border-2 border-transparent border-t-fg/70 motion-safe:animate-spin"
            />
          )}
          <span className={busy ? 'opacity-40' : undefined}>
            {failed ? '⚠️' : recording && outside ? '✕' : '🎙'}
          </span>
        </button>
      </div>
    </div>
  )
}
