import { useCallback, useState } from 'react'

export const VOICE_AUTO_KEY = 'carcassonne-companion:voice-auto'

/**
 * Whether a stored value means "apply spoken commands without confirmation".
 *
 * Pure, so the decision is testable without a DOM, and deliberately strict:
 * only the literal 'on' enables it. Absent, empty, or a value from some older
 * shape all read as off, because this flag removes the last human gate before
 * a spoken sentence changes scores — the safe reading of anything unexpected
 * is "keep asking".
 */
export function parseVoiceAuto(raw: string | null): boolean {
  return raw === 'on'
}

function load(): boolean {
  try {
    return parseVoiceAuto(localStorage.getItem(VOICE_AUTO_KEY))
  } catch {
    return false
  }
}

/**
 * The device-local "apply voice instantly" preference.
 *
 * Deliberately NOT part of GameState: it gates a microphone that is itself
 * per-device, and a synced flag would let one player in a room disarm every
 * other player's confirmation card. Mirrors the sound preference in
 * useMessageAlerts, which is per-device for the same reason.
 *
 * Default OFF — see parseVoiceAuto.
 */
export function useVoiceAuto(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(load)
  const set = useCallback((next: boolean) => {
    setOn(next)
    try {
      localStorage.setItem(VOICE_AUTO_KEY, next ? 'on' : 'off')
    } catch {
      // Private-mode Safari refuses the write; the in-memory choice still holds
      // for this session, which is better than throwing out of a menu tap.
    }
  }, [])
  return [on, set]
}
