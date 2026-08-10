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
    case 'offline': return t.voiceOffline
    case 'rate': return t.voiceErrorRate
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
 * every move, not from `pointerleave` — and it is gated on our OWN "a press
 * is in flight" ref, never on `status`. Two separate reasons, both load-
 * bearing:
 *
 * 1. On a touchscreen, `pointerdown` implicitly captures the pointer to its
 *    target. While that capture holds, `pointerleave`/`pointerout` never fire
 *    as the finger drags off, and `pointerup` still targets THIS button no
 *    matter where the finger actually lifts — so a leave/up-based
 *    implementation would silently submit on the exact gesture this comment
 *    promises cancels. Capturing the pointer OURSELVES (so we keep receiving
 *    `pointermove`/`pointerup` once the finger leaves) and testing its
 *    coordinates against the button's rect on every move sidesteps that: the
 *    outcome is decided by where the pointer IS, which behaves identically
 *    for mouse and touch regardless of capture semantics. (`pointerleave` is
 *    deliberately NOT wired at all: per spec it keeps firing from real
 *    hit-testing even under capture, so keeping it would let it fire
 *    *alongside* this positional check — two independent paths deciding the
 *    same outcome. One source of truth, or none.)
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
  const [outside, setOutside] = useState(false)

  const label = disabled ? t.voiceOffline
    : failed ? errorLabel(error, t)
    : recording && outside ? t.voiceReleaseCancels
    : recording ? t.voiceListening
    : busy ? t.voiceThinking
    : t.voiceHold

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled || busy}
      onPointerDown={(e) => {
        e.preventDefault()
        // Best-effort: without capture we fall back to normal hit-testing,
        // which is still correct for a press that never leaves the button.
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* unsupported */ }
        pressing.current = true
        inside.current = true
        setOutside(false)
        onStart()
      }}
      onPointerMove={(e) => {
        if (!pressing.current) return
        const r = e.currentTarget.getBoundingClientRect()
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
      onContextMenu={(e) => e.preventDefault()}
      className={[
        'flex h-14 w-14 items-center justify-center rounded-full text-2xl shadow-lg transition',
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
  )
}
