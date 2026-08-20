import { describe, expect, it } from 'vitest'
import { FIELD_HINTS, KIND_HINTS, buildSystemPrompt } from './prompt'
import { VOICE_KINDS, type VoiceKind } from './fields'
import type { VoiceContext } from './context'

const ctx = (over: Partial<VoiceContext> = {}): VoiceContext => ({
  lang: 'ru', endgame: false,
  players: [
    { ref: 'p1', name: 'Настя', color: 'pink' },
    { ref: 'p2', name: 'Женя', color: null },
  ],
  expansions: [], ...over,
})

/** The prompt with its hard wrapping flattened away. A rule that reads as one
 *  sentence is written across several array entries, so asserting on the raw
 *  string makes every reflow a test failure. Only for prose — the generated
 *  per-kind lines are asserted line-anchored, where the layout IS the claim. */
const prose = (c: VoiceContext) => buildSystemPrompt(c).replace(/\s+/g, ' ')

describe('buildSystemPrompt', () => {
  it('lists each player with their ref, name and color word', () => {
    const p = buildSystemPrompt(ctx())
    expect(p).toContain('p1 = Настя (розовый)')
  })

  it('lists a player color cannot single out by name only', () => {
    expect(buildSystemPrompt(ctx())).toContain('p2 = Женя')
    expect(buildSystemPrompt(ctx())).not.toContain('p2 = Женя (')
  })

  /**
   * The whole point of sending the hex. A nearest-swatch rule would have to
   * call `#8000ff` "синий" — the word the palette-blue player owns — and the
   * two would be indistinguishable exactly when telling them apart matters.
   */
  it('lists a custom-color player by their hex, beside the swatch words', () => {
    const p = buildSystemPrompt(ctx({
      players: [
        { ref: 'p1', name: 'Женя', color: 'blue' },
        { ref: 'p2', name: 'Ваня', color: '#8000ff' },
      ],
    }))
    expect(p).toContain('p1 = Женя (синий)')
    expect(p).toContain('p2 = Ваня (#8000ff)')
  })

  it('tells the model to read a hex as a color, when one is on the table', () => {
    const p = prose(ctx({ players: [{ ref: 'p1', name: 'Ваня', color: '#8000ff' }] }))
    expect(p).toMatch(/#fc9803 is orange/)
    expect(p).toMatch(/#8000ff is purple/)
  })

  // Three lines of rule about a case that is not on the table is three lines
  // of distraction, on a prompt that already lost `players` once to wording.
  it('omits that rule entirely when every player is on a swatch', () => {
    const p = prose(ctx({
      players: [
        { ref: 'p1', name: 'Настя', color: 'pink' },
        { ref: 'p2', name: 'Женя', color: 'blue' },
      ],
    }))
    expect(p).not.toMatch(/hex/i)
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
    expect(prose(ctx())).toMatch(/scores THAT command AT THE SAME VALUES/)
    expect(prose(ctx())).toMatch(/only when one feature pays them all identically/)
  })

  /**
   * The rule above covers a feature that pays everyone equally and says nothing
   * about one that does not, so «У Никиты и Кристины поле с десятью городами,
   * но у Никиты в поле была свинья» came back from BOTH good arms as one field
   * command naming both players with `pig: true` — paying Кристина 40 where she
   * was owed 30. Two models failing identically is an ambiguous prompt.
   */
  it('separates a modifier owned by a player from one owned by the feature', () => {
    const p = prose(ctx({ expansions: ['tradersBuilders'] }))
    expect(p).toMatch(/field\.pig belong to ONE player, not to the feature/)
    expect(p).toMatch(/emit one command per player carrying only that player's own/)
    // The contrast is what makes it usable: without it the model has a rule
    // about pigs and no way to place the inn it already handles correctly.
    expect(p).toMatch(/A road's inn or a city's cathedral is the opposite/)
  })

  /**
   * Regression, and a warning. A rule reading "a player scores a given feature
   * in exactly ONE command" was added to stop GLM emitting a shared row plus a
   * personal top-up. GLM's output did not change by a byte; gpt-oss started
   * splitting ru-06 — a road two players tie for, which is one command by
   * definition — because that sentence also reads as an arity rule. It is gone,
   * and this keeps it gone.
   */
  it('has no rule that reads as one command per player', () => {
    expect(prose(ctx())).not.toMatch(/in exactly ONE command/)
  })

  it('names every per-player field in play, and none that is gated off', () => {
    expect(prose(ctx())).not.toMatch(/belong to ONE player/)
    expect(prose(ctx({ expansions: ['tradersBuilders'] }))).toMatch(/- field\.pig belong to ONE/)
    expect(prose(ctx({ expansions: ['tradersBuilders', 'abbeyMayor'] })))
      .toMatch(/- field\.pig, field\.mode belong to ONE/)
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
    expect(buildSystemPrompt(ctx())).toMatch(/^- city\b[\s\S]*?^ +tiles\b/m)
  })

  it('marks a magnitude field as required', () => {
    expect(buildSystemPrompt(ctx())).toMatch(/^ +tiles \(integer \d+ to \d+, required\)/m)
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
    expect(buildSystemPrompt(ctx())).not.toMatch(/^- castle\b/m)
    expect(buildSystemPrompt(ctx({ expansions: ['bridgesCastlesBazaars'] }))).toMatch(/^- castle\b/m)
  })

  it('omits a field gated off by an inactive expansion', () => {
    expect(buildSystemPrompt(ctx())).not.toMatch(/^ +cathedral\b/m)
    expect(buildSystemPrompt(ctx({ expansions: ['innsCathedrals'] }))).toMatch(/^ +cathedral\b/m)
  })
})

/**
 * The words a player actually says used to reach only the STT model, as the
 * `keyterm`/`initial_prompt` vocabulary. So «зелёный директор цирка стоял рядом
 * с тремя объектами из циркового набора» transcribed word-perfectly and then
 * extracted to NOTHING: the model that had to turn it into a command saw only
 * the identifier `ringmaster` and a field called `tiles`, which on every other
 * kind means the length of a feature.
 */
describe('buildSystemPrompt — the glossary the extraction model needs', () => {
  it('names each kind in the words a player says', () => {
    const p = buildSystemPrompt(ctx({ expansions: ['circus'] }))
    expect(p).toMatch(/^- ringmaster — .+; e\.g\. "директор", "шпрехшталмейстер", "конферансье"$/m)
    expect(p).toMatch(/^- cloister — .+; e\.g\. "монастырь"$/m)
  })

  it('follows the utterance language', () => {
    expect(buildSystemPrompt(ctx({ lang: 'en' }))).toMatch(/^- cloister — .+; e\.g\. "monastery", "cloister"$/m)
  })

  // The heart of the ringmaster failure: `tiles` means three different things.
  it('says what a field counts, not just what it is called', () => {
    const p = buildSystemPrompt(ctx({ expansions: ['circus'] }))
    expect(p).toMatch(/tiles \(integer 1 to 20, required\) — circus and acrobat tiles on or next to the ringmaster's own tile/)
    expect(p).toMatch(/tiles \(integer 1 to 50, required\) — how many tiles long the road is/)
  })

  it('carries a modifier field\'s spoken terms too', () => {
    const p = buildSystemPrompt(ctx({ expansions: ['innsCathedrals', 'tradersBuilders'] }))
    expect(p).toMatch(/inn \(true or false\) — an inn sits on the road; e\.g\. "трактир", "таверна"/)
    expect(p).toMatch(/pig \(true or false\) — a pig stands on the field; e\.g\. "свинья"/)
  })

  // The enum values are English while the speaker says «бочка», and nothing in
  // the value itself carries that mapping.
  it('maps each good to the words spoken for it', () => {
    const p = buildSystemPrompt(ctx({ expansions: ['tradersBuilders', 'goldMines'] }))
    expect(p).toMatch(/"вино"\/"бочка" = "wine" \| "зерно"\/"пшеница" = "grain"/)
    expect(p).toMatch(/"золото"\/"слиток" = "gold"/)
  })

  /**
   * The gate. `FIELD_HINTS` is keyed by a template string, so nothing in the
   * type system ties it to `VOICE_KINDS` — this walks the table and fails if a
   * field would reach the model with only its name, which is exactly the state
   * `ringmaster.tiles` was in. It also fails on a stale key, so a removed field
   * does not leave prose behind describing something the schema no longer has.
   */
  it('describes every field of every kind, and nothing else', () => {
    const declared = (Object.keys(VOICE_KINDS) as VoiceKind[])
      .flatMap((kind) => VOICE_KINDS[kind].fields.map((f) => `${kind}.${f.key}`))
    expect(Object.keys(FIELD_HINTS).sort()).toEqual(declared.sort())
  })
})

/**
 * A word list is never finished. «циркач» — an everyday Russian word for a
 * circus performer that nobody had written into `KIND_TERMS` — matched no entry
 * and the model returned NOTHING, exactly as an unheard clip does. The repair
 * is not more synonyms: it is saying what each kind is, and saying out loud
 * that the quoted words are samples of a language rather than the set of
 * accepted inputs.
 */
describe('buildSystemPrompt — matching an unlisted word', () => {
  it('defines every kind, not just the ones with a spoken-term entry', () => {
    // `KIND_HINTS` is keyed by VoiceKind, so tsc already forbids a missing
    // entry; only an empty one could slip through.
    for (const kind of Object.keys(VOICE_KINDS) as VoiceKind[]) {
      expect(KIND_HINTS[kind].length).toBeGreaterThan(10)
      // The rendered line is `- kind — hint; e.g. …`, so an em-dash inside the
      // hint reads as a second separator and a `;` as the start of the samples.
      expect(KIND_HINTS[kind]).not.toMatch(/[—;]/)
    }
  })

  it('leads each kind with what it IS, before any example word', () => {
    // `token` needs a goods expansion to have any enum options left, or
    // `activeKinds` drops it entirely.
    const p = buildSystemPrompt(ctx({ expansions: ['circus', 'tradersBuilders'] }))
    expect(p).toMatch(/^- ringmaster — the ringmaster figure, the circus performer who runs the show/m)
    // `manual` and `token` have no KIND_TERMS entry at all, so before this the
    // model saw a bare identifier and nothing else.
    expect(p).toMatch(/^- manual — a plain number of points/m)
    expect(p).toMatch(/^- token — trade goods or gold ingots/m)
  })

  it('says the quoted words are examples rather than the accepted set', () => {
    expect(prose(ctx())).toMatch(/EXAMPLES, not a closed list/)
    expect(prose(ctx())).toMatch(/DECIDE BY MEANING/)
    expect(prose(ctx())).toMatch(/not quoted anywhere but plainly names the same piece/)
  })

  // Three circus kinds are all plausibly "a circus person"; the noun cannot
  // settle it and the surrounding sentence has to.
  it('sends a near-tie between two kinds to the rest of the sentence', () => {
    expect(prose(ctx())).toMatch(/where two kinds are close the rest of the sentence decides/)
  })

  // The old rule read as "return nothing if you cannot name it", which is
  // indistinguishable from a failed recording — the most expensive answer here,
  // since the player has to notice and re-speak the whole utterance.
  it('makes silence the last resort, not the safe one', () => {
    expect(prose(ctx())).toMatch(/empty commands array ONLY if the utterance describes no scoring at all/)
    expect(prose(ctx())).toMatch(/choose the kind whose description fits best rather than returning nothing/)
    expect(prose(ctx())).toMatch(/shown to the player to confirm or edit before it counts/)
  })
})
