import { describe, expect, it } from 'vitest'
import { buildVocabulary, estimateTokens, PROMPT_BUDGET } from './vocabulary'
import type { VoiceContext } from './context'
import { en, ru } from '../i18n'
import type { FeatureType } from '../scoring'
import { KIND_TERMS } from './terms'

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

  // A custom color has no word in `COLOR_TERMS` to push — which word a player
  // would use for it is settled downstream, by the extraction model reading
  // the hex. The hex itself must not leak into the vocabulary: STT would be
  // primed to hear a string nobody says.
  it('pushes no term for a custom color, and never the hex itself', () => {
    const t = buildVocabulary(ctx({
      players: [{ ref: 'p1', name: 'Ваня', color: '#8000ff' }],
    })).terms
    expect(t).toContain('Ваня')
    expect(t).not.toContain('#8000ff')
    expect(t.some((term) => term.includes('#'))).toBe(false)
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
    // Highest-priority items are emitted last so the surviving tail holds
    // them. Pin POSITION, not just presence: a head-first accumulator (skip
    // the reverse, build in descending priority, stop at the budget) would
    // also satisfy a plain `toContain('Игрок0')`, because that scheme pushes
    // Игрок0 first. What it gets wrong is where the highest-priority item
    // lands — at the START, exactly where Whisper's own front-truncation
    // would destroy it.
    expect(v.prompt.trimEnd().endsWith('Игрок0.')).toBe(true)
    expect(v.prompt.indexOf('Игрок0')).toBeGreaterThan(v.prompt.indexOf('Игрок74'))
  })

  it('produces a prompt that reads as a sentence, not a comma list', () => {
    expect(buildVocabulary(ctx()).prompt.trimEnd().endsWith('.')).toBe(true)
  })
})

describe('term tables cover the i18n canonical labels', () => {
  // `terms.ts` is a deliberate SUPERSET of the i18n display strings — the
  // canonical term plus synonyms, never a divergent word list. This is the
  // regression guard for that invariant: it would have caught the missing
  // 'директор' (this app's own label for the ringmaster, i18n.ts:594) before
  // it shipped.
  //
  // The intersection below is the set of kinds that have BOTH a KIND_TERMS
  // entry and a featureNames label. 'gold' carries a featureNames label but
  // no VoiceKind/KIND_TERMS entry — its scoring is an end-game menu payout,
  // never spoken (see fields.ts). 'manual' and 'token' are VoiceKinds with a
  // KIND_TERMS-eligible slot but no featureNames label — they aren't board
  // features with a name on the scoreboard. All three are excluded by
  // construction rather than skipped by hand.
  type CoveredKind = (keyof typeof KIND_TERMS) & FeatureType
  const tables = { en, ru } as const

  for (const kind of Object.keys(KIND_TERMS) as CoveredKind[]) {
    it(`carries the canonical featureNames label for '${kind}' in both languages`, () => {
      for (const lang of ['en', 'ru'] as const) {
        const canonical = tables[lang].featureNames[kind].toLowerCase()
        expect(KIND_TERMS[kind]?.[lang]).toContain(canonical)
      }
    })
  }
})
