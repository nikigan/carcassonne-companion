import { afterEach, describe, expect, it, vi } from 'vitest'
import { HAPTIC_PATTERNS, haptic } from './haptics'

/** Install a stub `navigator.vibrate` and hand back the spy. */
function stubVibrate(impl: (pattern: number | number[]) => boolean = () => true) {
  const spy = vi.fn(impl)
  vi.stubGlobal('navigator', { ...globalThis.navigator, vibrate: spy })
  return spy
}

afterEach(() => vi.unstubAllGlobals())

describe('haptic', () => {
  // The property that carries the risk. This runs from inside the voice
  // button's pointer handlers, which own a press-and-hold gesture — a throw
  // escaping here aborts the gesture and costs the player their recording.
  // iOS Safari has no `vibrate` at all, so the absent case is the normal one.
  it('does nothing and does not throw when the device has no vibrate', () => {
    vi.stubGlobal('navigator', {})
    expect(() => haptic('start')).not.toThrow()
  })

  it('does not throw when there is no navigator at all', () => {
    vi.stubGlobal('navigator', undefined)
    expect(() => haptic('threshold')).not.toThrow()
  })

  it('does not throw when vibrate itself throws', () => {
    stubVibrate(() => { throw new Error('not allowed in this context') })
    expect(() => haptic('error')).not.toThrow()
  })

  it('passes the pattern through when the device has vibrate', () => {
    const spy = stubVibrate()
    haptic('error')
    expect(spy).toHaveBeenCalledWith([12, 60, 12])
  })

  it('sends a fresh array, never the shared frozen constant', () => {
    // `vibrate` takes a mutable number[]; handing it the `as const` tuple would
    // both mistype and let a caller mutate the table.
    const spy = stubVibrate()
    haptic('start')
    const sent = spy.mock.calls[0][0]
    expect(sent).toEqual([...HAPTIC_PATTERNS.start])
    expect(sent).not.toBe(HAPTIC_PATTERNS.start)
  })

  it('keeps every pattern short enough to read as a tick', () => {
    // A gesture-time buzz longer than this reads as a fault, not a confirmation.
    for (const [kind, pattern] of Object.entries(HAPTIC_PATTERNS)) {
      const total = pattern.reduce((n, ms) => n + ms, 0)
      expect(total, `${kind} is too long`).toBeLessThanOrEqual(100)
      expect(pattern.every((ms) => ms > 0), `${kind} has a zero step`).toBe(true)
    }
  })
})
