import { useRef, useState } from 'react'
import { useI18n } from '../i18n'
import type { VoiceError, VoiceStatus } from '../useVoice'

interface Props {
  status: VoiceStatus
  /** The reason `status === 'error'` fired — drives the announced message. */
  error: VoiceError | null
  disabled: boolean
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
export function VoiceButton({ status, error, disabled, onStart, onStop, onCancel }: Props) {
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
  /** The button's rect, read once per press, at `pointerdown` — before any
   *  re-render can apply the recording state's `scale-110` transform.
   *  `getBoundingClientRect()` DOES include CSS transforms, so once
   *  recording actually starts the button visually grows to 110% (56px →
   *  ~61.6px) but this cached rect stays the smaller, unscaled size — the
   *  hit-test below ends up ~2.8px stricter per side than what's on screen.
   *  Re-reading the rect on every `pointermove` would fix that at the cost of
   *  a layout read on every pointer event during a press; a few pixels at
   *  the very edge of a 56px button is a trade worth keeping the cache for. */
  const rect = useRef<DOMRect | null>(null)
  const [outside, setOutside] = useState(false)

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
          rect.current = e.currentTarget.getBoundingClientRect()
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
          if (wasInside) onStop()
          else onCancel()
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
          'pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl shadow-lg transition',
          'select-none touch-none disabled:opacity-40',
          recording
            ? outside
              ? 'scale-100 bg-overlay/20 text-fg ring-4 ring-line/30'
              : 'scale-110 bg-red-500 text-white ring-4 ring-red-500/30'
            : failed
              ? 'bg-surface text-fg ring-2 ring-amber-500/50'
              : 'bg-surface text-fg ring-1 ring-line/20',
        ].join(' ')}
      >
        {busy ? '…' : failed ? '⚠️' : recording && outside ? '✕' : '🎙'}
      </button>
    </div>
  )
}
