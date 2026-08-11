/**
 * Vibration patterns for the voice button's gesture, in milliseconds.
 *
 * All of them are arrays so `haptic` has one shape to hand to `vibrate`, and
 * all of them are short: this fires mid-gesture, several times per recording,
 * and anything longer than a tick reads as a fault rather than a confirmation.
 * `error` is the only multi-pulse one — a failure should feel different from a
 * success, not just longer.
 */
export const HAPTIC_PATTERNS = {
  /** The microphone actually opened. */
  start: [12],
  /** The finger crossed the button's edge, in either direction — the cue that
   *  says "releasing here discards" without having to look. */
  threshold: [8],
  /** Released inside: the clip is committed. */
  commit: [12],
  /** The attempt failed. */
  error: [12, 60, 12],
} as const

export type Haptic = keyof typeof HAPTIC_PATTERNS

/**
 * Fire a haptic tick, if this device has any.
 *
 * Deliberately silent about failure. `navigator.vibrate` is absent on iOS
 * Safari — the platform this app is most used on — so a no-op is the *normal*
 * path here, not an error worth reporting. It is also spec'd to throw in some
 * engines (a disallowed pattern, a document that isn't visible), and this runs
 * from inside pointer handlers that own a press-and-hold gesture: a throw
 * escaping here would abort the gesture and cost the player their recording.
 * Nothing about a missing buzz justifies that, so everything is swallowed.
 */
export function haptic(kind: Haptic): void {
  try {
    const nav = globalThis.navigator as Navigator | undefined
    if (typeof nav?.vibrate !== 'function') return
    nav.vibrate([...HAPTIC_PATTERNS[kind]])
  } catch {
    // No haptics here, and that is fine — see above.
  }
}
