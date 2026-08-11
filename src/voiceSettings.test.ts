import { describe, expect, it } from 'vitest'
import { parseVoiceAuto } from './voiceSettings'

describe('parseVoiceAuto', () => {
  // This flag removes the last human gate before a spoken sentence changes
  // scores. Every reading that isn't an explicit opt-in must stay off.
  it('is off when nothing is stored', () => {
    expect(parseVoiceAuto(null)).toBe(false)
  })

  it('is off for anything that is not the literal "on"', () => {
    expect(parseVoiceAuto('')).toBe(false)
    expect(parseVoiceAuto('off')).toBe(false)
    expect(parseVoiceAuto('true')).toBe(false)
    expect(parseVoiceAuto('ON')).toBe(false)
    expect(parseVoiceAuto(' on ')).toBe(false)
  })

  it('is on only for "on"', () => {
    expect(parseVoiceAuto('on')).toBe(true)
  })
})
