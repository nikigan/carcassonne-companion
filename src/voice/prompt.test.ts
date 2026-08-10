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

  // Regression: the flat schema makes every kind's fields legal on every
  // command, so for "закрыл город на 4 клетки" the model emitted `count: 4`
  // (an `acrobats`/`token` field) instead of `tiles: 4`. normalize.ts then
  // rejected it as missing-field. The schema cannot express this mapping, so
  // the prompt must.
  // Whisper is the default STT and has no `numerals` equivalent, so the
  // transcript now says "четыре" where Nova-3 would have handed over "4".
  it('tells the model to emit spoken numbers as integers', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/spoken as a word.*integer/i)
  })

  // Regression: the per-kind list is introduced with "use ONLY these", and
  // `players` belongs to no kind — so an earlier wording made the model drop
  // it and every command was rejected as `no-player`. The schema marks it
  // required, but `strict` is off, so only the prompt actually says so.
  it('says every command always carries players and kind', () => {
    const p = buildSystemPrompt(ctx())
    expect(p).toMatch(/every command object always carries `players`/i)
    expect(p).toContain('`kind`')
  })

  // «Синий закрыл монастырь» states the whole score — a completed monastery
  // is 9 points however many tiles surround it — but which field carries
  // "closed" differs by kind, and a garden has no `completed` at all.
  it('says a closed monastery means a full tile count', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/closed or finished with NO number is fully surrounded — emit surrounding: 8/i)
  })

  it('names only the monastery-like kinds actually in play', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/^- cloister: a feature said to be closed/m)
    expect(buildSystemPrompt(ctx({ expansions: ['abbot', 'abbeyMayor'] })))
      .toMatch(/^- cloister, garden, abbey: a feature said to be closed/m)
  })

  // The rule this replaced said only "a feature scored by several players at
  // once is ONE command listing all of them", and the model applied it to a
  // per-player count: «у розового три человека рядом, у зелёного два» came
  // back as one circus command with meeples: 5.
  it('says a multi-player command means one shared feature, same values', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/scores THAT command, with the same values/)
    expect(buildSystemPrompt(ctx())).toMatch(/only when a single feature is shared/)
  })

  it('tells the model to split a per-player count rather than add it up', () => {
    const p = buildSystemPrompt(ctx({ expansions: ['circus'] }))
    expect(p).toMatch(/^- circus, acrobats, ringmaster: exactly ONE player per command/m)
    expect(p).toMatch(/Never add the numbers together/)
  })

  it('names only the per-player kinds actually in play', () => {
    // Circus off: nothing left to say, so the line is absent rather than
    // advertising kinds the schema does not offer.
    expect(buildSystemPrompt(ctx())).not.toMatch(/exactly ONE player per command/)
    expect(buildSystemPrompt(ctx({ expansions: ['princessDragon'] })))
      .toMatch(/^- fairy: exactly ONE player per command/m)
  })

  it('lists the fields each kind takes', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/^- city: .*\btiles\b/m)
  })

  it('marks a magnitude field as required', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/^- city: .*tiles \(integer \d+ to \d+, required\)/m)
  })

  it('does not mark completed required — it derives from the endgame flag', () => {
    expect(buildSystemPrompt(ctx())).not.toMatch(/completed \([^)]*required/)
  })

  // Regression: asked for by name alone, the model emitted `magic: false` for
  // an enum of "none" | "mage" | "witch", which normalize rejected as
  // out-of-range. strict is off, so the schema's types are only a hint.
  it('gives each field its type, not just its name', () => {
    const p = buildSystemPrompt(ctx({ expansions: ['innsCathedrals'] }))
    expect(p).toMatch(/tiles \(integer \d+ to \d+, required\)/)
    expect(p).toMatch(/cathedral \(true or false\)/)
  })

  it('spells out enum values as quoted JSON', () => {
    const p = buildSystemPrompt(ctx({ expansions: ['mageWitch'] }))
    expect(p).toMatch(/magic \("none" \| "mage" \| "witch"\)/)
  })

  it('does not offer a kind whose expansion is off', () => {
    expect(buildSystemPrompt(ctx())).not.toMatch(/^- castle:/m)
    expect(buildSystemPrompt(ctx({ expansions: ['bridgesCastlesBazaars'] }))).toMatch(/^- castle:/m)
  })

  it('omits a field gated off by an inactive expansion', () => {
    expect(buildSystemPrompt(ctx())).not.toMatch(/^- city: .*\bcathedral\b/m)
    expect(buildSystemPrompt(ctx({ expansions: ['innsCathedrals'] }))).toMatch(/^- city: .*\bcathedral\b/m)
  })
})
