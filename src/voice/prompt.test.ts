import { describe, expect, it } from 'vitest'
import { buildSystemPrompt } from './prompt'
import type { VoiceContext } from './context'

const ctx = (over: Partial<VoiceContext> = {}): VoiceContext => ({
  lang: 'ru', endgame: false,
  players: [
    { ref: 'p1', name: 'Настя', color: 'pink' },
    { ref: 'p2', name: 'Женя', color: null },
  ],
  expansions: [], ...over,
})

describe('buildSystemPrompt', () => {
  it('lists each player with their ref, name and color word', () => {
    const p = buildSystemPrompt(ctx())
    expect(p).toContain('p1 = Настя (розовый)')
  })

  it('lists a custom-color player by name only', () => {
    expect(buildSystemPrompt(ctx())).toContain('p2 = Женя')
    expect(buildSystemPrompt(ctx())).not.toContain('p2 = Женя (')
  })

  it('states the endgame default for completed', () => {
    expect(buildSystemPrompt(ctx({ endgame: true }))).toMatch(/end of the game/i)
  })

  it('tells the model one utterance may hold several commands', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/several commands/i)
  })

  it('tells the model one token type per command', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/one token type/i)
  })

  it('is stable for the same context, so the prompt stays cacheable', () => {
    expect(buildSystemPrompt(ctx())).toBe(buildSystemPrompt(ctx()))
  })
})
