import { describe, expect, it } from 'vitest'
import { rmsLevel } from './useVoice'

/** getByteTimeDomainData centres silence on 128. */
const buf = (fill: number, n = 512) => new Uint8Array(n).fill(fill)

describe('rmsLevel', () => {
  it('is zero for digital silence', () => {
    expect(rmsLevel(buf(128))).toBe(0)
  })

  it('is zero for an empty buffer rather than NaN', () => {
    expect(rmsLevel(new Uint8Array(0))).toBe(0)
  })

  it('saturates at 1 for a full-scale signal', () => {
    expect(rmsLevel(buf(255))).toBe(1)
    expect(rmsLevel(buf(0))).toBe(1)
  })

  it('reads a quiet signal as a small but non-zero level', () => {
    // ±4/128 ≈ 0.031 RMS — comfortably inside the range, well above zero.
    const level = rmsLevel(buf(132))
    expect(level).toBeGreaterThan(0)
    expect(level).toBeLessThan(0.2)
  })

  it('grows with amplitude', () => {
    expect(rmsLevel(buf(160))).toBeGreaterThan(rmsLevel(buf(140)))
  })
})
