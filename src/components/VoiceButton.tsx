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
 * they realise mid-sentence they said the wrong thing. `onPointerCancel`
 * covers the same "must never get stuck recording" concern for a gesture the
 * browser itself interrupts (e.g. a system swipe) without ever firing a
 * pointerup or pointerleave.
 */
export function VoiceButton({ status, error, disabled, onStart, onStop, onCancel }: Props) {
  const { t } = useI18n()
  const busy = status === 'uploading' || status === 'thinking'
  const recording = status === 'recording'
  const failed = status === 'error'

  const label = disabled ? t.voiceOffline
    : failed ? errorLabel(error, t)
    : recording ? t.voiceListening
    : busy ? t.voiceThinking
    : t.voiceHold

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled || busy}
      onPointerDown={(e) => { e.preventDefault(); onStart() }}
      onPointerUp={onStop}
      onPointerLeave={() => { if (recording) onCancel() }}
      onPointerCancel={() => { if (recording) onCancel() }}
      onContextMenu={(e) => e.preventDefault()}
      className={[
        'flex h-14 w-14 items-center justify-center rounded-full text-2xl shadow-lg transition',
        'select-none touch-none disabled:opacity-40',
        recording
          ? 'scale-110 bg-red-500 text-white ring-4 ring-red-500/30'
          : failed
            ? 'bg-surface text-fg ring-2 ring-amber-500/50'
            : 'bg-surface text-fg ring-1 ring-line/20',
      ].join(' ')}
    >
      {busy ? '…' : failed ? '⚠️' : '🎙'}
    </button>
  )
}
