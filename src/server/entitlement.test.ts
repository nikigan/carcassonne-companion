import { describe, expect, it } from 'vitest'
import { voiceClubs } from './entitlement'

describe('voiceClubs', () => {
  // The invariant that matters: getting this backwards opens a paid endpoint
  // to everyone and looks exactly like working software.
  it('is empty when the secret is unset', () => {
    expect(voiceClubs(undefined).size).toBe(0)
  })

  it('is empty for an empty, whitespace, or comma-only secret', () => {
    expect(voiceClubs('').size).toBe(0)
    expect(voiceClubs('   ').size).toBe(0)
    expect(voiceClubs(',,').size).toBe(0)
  })

  it('trims and upper-cases every code', () => {
    expect(voiceClubs(' friday-knights , other ')).toEqual(
      new Set(['FRIDAY-KNIGHTS', 'OTHER']),
    )
  })

  it('drops empty entries between commas', () => {
    expect(voiceClubs('a,,b')).toEqual(new Set(['A', 'B']))
  })
})
