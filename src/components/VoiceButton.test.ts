import { describe, expect, it } from 'vitest'
import { hitBox } from './VoiceButton'

/** A 56px button (h-14 w-14) at the bottom-right of a 390×844 phone. */
const button = { left: 318, top: 730, right: 374, bottom: 786 }

describe('hitBox', () => {
  it('is the rect itself at scale 1', () => {
    expect(hitBox(button, 1)).toEqual(button)
  })

  it('inflates about the centre by half the growth per side', () => {
    // 56 × 0.25 = 14px of growth, 7px per side.
    expect(hitBox(button, 1.25)).toEqual({
      left: 311,
      top: 723,
      right: 381,
      bottom: 793,
    })
  })

  it('keeps the centre fixed', () => {
    const scaled = hitBox(button, 1.25)
    expect((scaled.left + scaled.right) / 2).toBe((button.left + button.right) / 2)
    expect((scaled.top + scaled.bottom) / 2).toBe((button.top + button.bottom) / 2)
  })

  it('scales the larger md+ button by the same proportion', () => {
    // 80px (md:h-20) × 0.25 = 20px of growth, 10px per side.
    expect(hitBox({ left: 0, top: 0, right: 80, bottom: 80 }, 1.25)).toEqual({
      left: -10,
      top: -10,
      right: 90,
      bottom: 90,
    })
  })
})
