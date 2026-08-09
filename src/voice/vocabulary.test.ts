import { describe, expect, it } from 'vitest'
import { buildVocabulary, estimateTokens, PROMPT_BUDGET } from './vocabulary'
import type { VoiceContext } from './context'

const ctx = (over: Partial<VoiceContext> = {}): VoiceContext => ({
  lang: 'ru', endgame: false,
  players: [{ ref: 'p1', name: 'Настя', color: 'pink' }],
  expansions: [], ...over,
})

describe('estimateTokens', () => {
  it('counts Cyrillic more expensively than Latin', () => {
    expect(estimateTokens('абвгдеёжзи')).toBeGreaterThan(estimateTokens('abcdefghij'))
  })
  it('is zero for the empty string', () => {
    expect(estimateTokens('')).toBe(0)
  })
})

describe('buildVocabulary', () => {
  it('puts player names first in terms — they are the most fragile', () => {
    expect(buildVocabulary(ctx()).terms[0]).toBe('Настя')
  })

  it('includes the color words of colors actually in play', () => {
    expect(buildVocabulary(ctx()).terms).toContain('розовый')
  })

  it('omits expansion terms when the expansion is off', () => {
    expect(buildVocabulary(ctx()).terms).not.toContain('трактир')
  })

  it('includes expansion terms and their synonyms when it is on', () => {
    const t = buildVocabulary(ctx({ expansions: ['innsCathedrals'] })).terms
    expect(t).toContain('трактир')
    expect(t).toContain('таверна')
  })

  it('includes token nouns only for the expansion that provides them', () => {
    expect(buildVocabulary(ctx({ expansions: ['goldMines'] })).terms).toContain('слиток')
    expect(buildVocabulary(ctx({ expansions: ['goldMines'] })).terms).not.toContain('бочка')
    expect(buildVocabulary(ctx({ expansions: ['tradersBuilders'] })).terms).toContain('бочка')
  })

  it('always includes the base-game feature nouns', () => {
    expect(buildVocabulary(ctx()).terms).toContain('дорога')
  })

  it('switches language wholesale', () => {
    const t = buildVocabulary(ctx({ lang: 'en', players: [{ ref: 'p1', name: 'Alice', color: 'pink' }] })).terms
    expect(t).toContain('pink')
    expect(t).toContain('road')
    expect(t).not.toContain('дорога')
  })

  it('drops the LOWEST-priority terms when over the keyterm budget', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      ref: `p${i + 1}`, name: `Игрок${i}`, color: null,
    }))
    const v = buildVocabulary(ctx({ players: many }))
    expect(v.terms).toContain('Игрок0')       // highest priority survives
    expect(v.terms).not.toContain('дорога')   // lowest priority dropped
  })

  it('trims the prompt from the FRONT, because Whisper keeps only the tail', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      ref: `p${i + 1}`, name: `Игрок${i}`, color: null,
    }))
    const v = buildVocabulary(ctx({ players: many }))
    expect(estimateTokens(v.prompt)).toBeLessThanOrEqual(PROMPT_BUDGET)
    // Highest-priority items are emitted last so the surviving tail holds them.
    expect(v.prompt).toContain('Игрок0')
  })

  it('produces a prompt that reads as a sentence, not a comma list', () => {
    expect(buildVocabulary(ctx()).prompt.trimEnd().endsWith('.')).toBe(true)
  })
})
