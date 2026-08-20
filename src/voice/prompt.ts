import { isCustomColor, type VoiceContext, type VoicePlayerRef } from './context'
import type { Lang } from '../lang'
import { COLOR_TERMS, FIELD_TERMS, KIND_TERMS, TOKEN_TERMS } from './terms'
import { VOICE_KINDS, type VoiceField, type VoiceKind } from './fields'
import { activeFields, activeKinds } from './schema'

/**
 * `completed` has no `default` but is never required of the model — it derives
 * from the endgame flag, exactly as `normalize.ts` resolves it. Every OTHER
 * field without a `default` is a magnitude: omitting it means we do not know
 * what was scored, and the command is rejected rather than invented.
 */
const derivedNotRequired = 'completed'

/**
 * A field's name alone is not enough. `magic` is an enum
 * (`"none" | "mage" | "witch"`) sitting among genuine booleans (`inn`,
 * `cathedral`, `completed`), and asked for by name only the model emitted
 * `magic: false` — which `normalize.ts` rejected as `out-of-range`. The
 * schema does declare every type, but `strict` is off, so a type is a hint
 * there and only prose makes it binding. Enum values are rendered as JSON so
 * the quoting is unambiguous: `"none"`, not `none`.
 */
function describeField(f: VoiceField): string {
  const req = f.default === undefined && f.key !== derivedNotRequired ? ', required' : ''
  // `${min} to ${max}`, not `${min}-${max}`: `manual` has min -100, which
  // renders as the unreadable "integer -100-100".
  if (f.type === 'int') return `${f.key} (integer ${f.min} to ${f.max}${req})`
  if (f.type === 'bool') return `${f.key} (true or false${req})`
  // Spelled out as "one of the player refs" rather than listed again: the
  // roster is already at the top of the prompt, and repeating it beside a
  // field invites the model to read the two lists as different sets.
  if (f.type === 'player') return `${f.key} (one of the player refs above${req})`
  return `${f.key} (${f.options.map((o) => JSON.stringify(o.value)).join(' | ')}${req})`
}

/**
 * What each kind IS in the game, in English — a definition, not a translation.
 *
 * `KIND_TERMS` gives the words a player is likely to say, and no list of words
 * is ever finished: «циркач» is an ordinary Russian word for a circus performer
 * that nobody thought to write down, and asked to match it against
 * `ringmaster — spoken as "директор", …` the model found no entry and returned
 * an empty command list. Chasing that with more synonyms loses by construction;
 * one sentence saying what the piece is lets an unlisted word be recognised by
 * meaning, and lets the rest of the sentence break a tie between neighbours
 * («циркач» could be any of the three circus kinds — «стоял рядом с тремя
 * тайлами» is what says which).
 *
 * Keyed by `VoiceKind` rather than by string, so a new kind without a
 * description is a `tsc -b` failure.
 */
export const KIND_HINTS: Record<VoiceKind, string> = {
  road: 'a road running between two ends',
  city: 'a walled city',
  cloister: 'a monastery or cloister tile, scored by the tiles placed around it',
  garden: 'a garden tile, scored like a monastery',
  abbey: 'an abbey tile filling a hole in the map, scored like a monastery',
  field: 'a field or meadow with a farmer lying on it',
  castle: 'a castle built inside a small city, paid out by a nearby feature that scores',
  message: 'a message or mission tile that awards points by itself',
  circus: 'the Big Top circus tent and the animal token revealed under it',
  acrobats: 'an acrobat pyramid, followers stacked on top of each other on an acrobat tile',
  // No em-dashes inside a hint: the rendered line already uses one to separate
  // the kind from its description, and a second reads as a new clause.
  ringmaster: 'the ringmaster figure, the circus performer who runs the show, standing on his own tile',
  fairy: 'the fairy figure standing next to a follower',
  ransom: 'buying a follower captured by a tower back from the player holding it, for a fixed price',
  manual: 'a plain number of points, when the speaker names no feature at all',
  token: 'trade goods or gold ingots handed over to be counted, moving a counter rather than scoring',
}

/**
 * What each field actually counts, in English, keyed `${kind}.${key}`.
 *
 * A field NAME is not a definition, and `tiles` is the proof: on a road or a
 * city it is the feature's size, on a `ringmaster` it is the circus tiles
 * standing next to a figure. Given only the name, «зелёный директор цирка стоял
 * рядом с тремя объектами из циркового набора» — a perfectly clear ringmaster
 * score, transcribed perfectly — came back as an EMPTY command list: the model
 * had no way to know that sentence was describing `ringmaster.tiles`.
 *
 * Every active field must appear here; `prompt.test.ts` walks `VOICE_KINDS` and
 * fails if one is missing, so a new field cannot silently ship undescribed.
 */
export const FIELD_HINTS: Record<string, string> = {
  'road.tiles': 'how many tiles long the road is',
  'road.completed': 'the road is finished at both ends',
  'road.inn': 'an inn sits on the road',
  'road.magic': 'the mage or the witch stands on it',
  'city.tiles': 'how many tiles the city covers',
  'city.pennants': 'coats of arms inside the city',
  'city.completed': 'the city wall is closed',
  'city.cathedral': 'a cathedral stands in the city',
  'city.magic': 'the mage or the witch stands on it',
  'cloister.surrounding': 'neighbouring tiles already placed around it, 8 = finished',
  'garden.surrounding': 'neighbouring tiles already placed around it, 8 = finished',
  'abbey.surrounding': 'neighbouring tiles already placed around it, 8 = finished',
  'field.cities': 'completed cities the field touches',
  'field.pig': 'a pig stands on the field',
  'field.castles': 'castles next to the field',
  'field.mode': 'an ordinary farmer, the barn owner, or a farmer whose field was joined to a barn',
  'castle.value': 'points the feature that triggered the castle was worth',
  'message.points': 'points the message tile awards',
  'circus.animal': 'the animal token revealed at the Big Top',
  'circus.meeples': "this player's own followers standing near the Big Top",
  'acrobats.count': "this player's own acrobats in the pyramid",
  'ringmaster.tiles': "circus and acrobat tiles on or next to the ringmaster's own tile",
  'fairy.bonus': '1 at the start of the turn the fairy shares with a follower, '
    + '3 when a feature scores with that follower on the fairy tile',
  // The two players are NOT interchangeable here, and the sentence has to say
  // which is which: `players` pays, `captor` is paid. Everywhere else in this
  // prompt a second player means a second scorer, so the contrast is stated
  // rather than left to be inferred from the field name.
  'ransom.captor': 'the OTHER player — the one holding the captured follower, who receives the '
    + 'payment; the player in `players` is the one paying to get their follower back. '
    + 'A preposition usually marks this player: "у Кристины", "from Kristina"',
  'manual.amount': 'points to add, or negative to subtract',
  'token.token': 'which good was collected',
  'token.count': 'how many of that good',
}

/** The words a player might actually SAY for this field, in the utterance's
 *  language. Same tables the STT vocabulary is built from, so the two cannot
 *  disagree about what a concept is called. */
function spokenFor(kind: VoiceKind, key: string, lang: Lang): string[] {
  return (FIELD_TERMS[`${kind}.${key}`] ?? FIELD_TERMS[key])?.[lang] ?? []
}

/** `e.g.`, never "spoken as": these lists are samples of a language, not the
 *  set of accepted values, and the earlier wording read as the latter. */
const eg = (terms: string[]) => `e.g. ${terms.map((t) => `"${t}"`).join(', ')}`

/**
 * One field: its type and bounds, what it counts, and how it is spoken.
 *
 * `token.token` gets its enum values glossed individually — the values are
 * English (`"wine"`) while the speaker says «бочка», and that mapping lives in
 * `TOKEN_TERMS` rather than being guessable from the value.
 */
function describeFieldLine(kind: VoiceKind, f: VoiceField, ctx: VoiceContext): string {
  const parts = [FIELD_HINTS[`${kind}.${f.key}`]].filter(Boolean) as string[]
  const spoken = spokenFor(kind, f.key, ctx.lang)
  if (spoken.length) parts.push(eg(spoken))
  if (kind === 'token' && f.key === 'token' && f.type === 'enum') {
    const goods = f.options
      .map((o) => {
        const terms = TOKEN_TERMS[String(o.value)]?.[ctx.lang] ?? []
        // Synonyms joined with "/" and the pairs with " | ": both levels are
        // lists, so a comma at each would leave "вино, бочка = wine, зерно"
        // unreadable as to where one good ends.
        return terms.length
          ? `${terms.map((t) => `"${t}"`).join('/')} = ${JSON.stringify(o.value)}`
          : null
      })
      .filter(Boolean)
    if (goods.length) parts.push(goods.join(' | '))
  }
  return `    ${describeField(f)} — ${parts.join('; ')}`
}

/**
 * Which fields each kind takes, what each one means, and how each is spoken.
 *
 * The field list has always been here because the schema cannot express the
 * mapping in a form the model reads back reliably: asked for the fields by name
 * only, "Никита закрыл город на 4 клетки" came back as `count: 4`, a field
 * belonging to `acrobats`.
 *
 * The GLOSSES are newer, and answer a different failure: the model returning
 * nothing at all. Every line is therefore written the same way — *what the
 * thing is*, then `e.g.` and a sample of how it gets said — because the
 * definition is what an unlisted word can be matched against, and the sample
 * alone is what «циркач» and «зелёный директор цирка» both fell off the end of.
 *
 * Built from `activeKinds`/`activeFields` — the very functions that build the
 * schema — so this list cannot drift from what the schema actually permits,
 * and a gated-off expansion drops out of both at once.
 */
function fieldsByKind(ctx: VoiceContext): string {
  return activeKinds(ctx.expansions)
    .map((kind) => {
      const spoken = KIND_TERMS[kind]?.[ctx.lang] ?? []
      const head = `- ${kind} — ${KIND_HINTS[kind]}${spoken.length ? `; ${eg(spoken)}` : ''}`
      const fields = activeFields(kind, ctx.expansions)
        .map((f) => describeFieldLine(kind, f, ctx))
      return [head, ...fields].join('\n')
    })
    .join('\n')
}

/** The upper bound `fields.ts` puts on a kind's `surrounding` — 8, one per
 *  neighbouring tile. Read from the table rather than written out, so the
 *  prompt cannot drift from what the schema will actually accept. */
function surroundingMax(kind: VoiceKind): number | null {
  const f = VOICE_KINDS[kind].fields.find((x) => x.key === 'surrounding')
  return f && f.type === 'int' ? f.max : null
}

/**
 * "Closed", with no number. «Синий закрыл монастырь» already states the whole
 * score — a finished monastery is 9 points — but none of the monastery-like
 * kinds carries a "completed" field for the model to set. A monastery is
 * finished exactly when all eight neighbours are placed, so `normalize.ts`
 * derives completion from the tile count (and a garden, always taken at its
 * current size, has no completion at all). "Closed" therefore has exactly one
 * expression for all of them: `surrounding` at its maximum.
 *
 * The bound is read from the table rather than written out, so the prompt
 * cannot drift from what the strict schema will accept, and the sentence lists
 * only the kinds actually in play.
 */
function closedRule(ctx: VoiceContext): string[] {
  const kinds = activeKinds(ctx.expansions).filter((k) => surroundingMax(k) !== null)
  if (kinds.length === 0) return []
  const max = surroundingMax(kinds[0])
  return [
    `- ${kinds.join(', ')}: a feature said to be closed or finished with NO number is fully `
    + `surrounded — emit surrounding: ${max}. Only give a smaller number if the speaker states one.`,
  ]
}

/**
 * Which kinds take exactly one player, spelled out with the reason.
 *
 * The schema pins this with `maxItems: 1`, so this line is not what makes it
 * true — it is what stops the model reaching for the wrong repair when it has
 * two numbers and one slot. Left to itself under the old prompt it added them:
 * «у розового три человека рядом, у зелёного два» came back as one circus
 * command with `meeples: 5`. Naming the split as the intended answer is the
 * part prose has to carry.
 *
 * Generated from the table, so a kind that is off drops out of both at once.
 */
function singlePlayerRule(ctx: VoiceContext): string[] {
  const kinds = activeKinds(ctx.expansions).filter((k) => VOICE_KINDS[k].singlePlayer)
  if (kinds.length === 0) return []
  return [
    `- ${kinds.join(', ')}: exactly ONE player per command — the figures counted are that `
    + `player's own. If the speaker gives each player their own number, emit one command `
    + `per player with that player's number. Never add the numbers together.`,
  ]
}

/**
 * Which fields belong to a PLAYER rather than to the feature, and what that
 * means for arity.
 *
 * The multi-player rule immediately above it says a shared feature is one
 * command listing everyone. That is true when the feature pays them equally,
 * and it says nothing at all about the case where it does not — so «У Никиты и
 * Кристины поле с десятью городами, но у Никиты в поле была свинья» came back
 * from BOTH good arms as a single field command naming both players with
 * `pig: true`, paying Кристина 40 where she was owed 30. Two models failing the
 * same way is a prompt that is ambiguous, not a model that is careless.
 *
 * The contrast is the load-bearing part, so it is stated rather than implied:
 * an inn is ON the road and a cathedral IN the city, shared by everyone tied
 * there; a pig and a barn are that player's own piece on a field others farm
 * too. Generated from the `perPlayer` flag and gated by expansion, so a field
 * that is off drops out of the sentence with it.
 */
function perPlayerRule(ctx: VoiceContext): string[] {
  const owned = activeKinds(ctx.expansions).flatMap((kind) =>
    activeFields(kind, ctx.expansions)
      .filter((f) => f.perPlayer)
      .map((f) => `${kind}.${f.key}`))
  if (owned.length === 0) return []
  return [
    `- ${owned.join(', ')} belong to ONE player, not to the feature. Two players sharing `
    + `that feature can therefore score DIFFERENT amounts — when they do, emit one command `
    + `per player carrying only that player's own, never a single command naming both. `
    + `(A road's inn or a city's cathedral is the opposite: part of the feature itself, so `
    + `everyone tied on it scores the same.)`,
  ]
}

/**
 * Fields naming a SECOND player who is not a second scorer.
 *
 * Every other multi-player rule in this prompt is about people scoring the
 * same thing, so `players` has always meant "everyone this command is for". A
 * ransom breaks that: the two players it names are on opposite sides of one
 * transfer, and the obvious wrong reading — both names in `players` — would
 * charge them both and pay nobody. The schema pins the arity (`maxItems: 1`)
 * but cannot say which player belongs in which slot; that part is prose.
 *
 * Generated from the field type, so a future kind with a second role gets the
 * sentence without anyone remembering to write it.
 */
function rolePlayerRule(ctx: VoiceContext): string[] {
  const roles = activeKinds(ctx.expansions).flatMap((kind) =>
    activeFields(kind, ctx.expansions)
      .filter((f) => f.type === 'player')
      .map((f) => `${kind}.${f.key}`))
  if (roles.length === 0) return []
  return [
    `- ${roles.join(', ')} names the OTHER player, who is not scoring the same thing — the two `
    + `are opposite sides of one transfer. Never list both in \`players\`: \`players\` holds only `
    + `the player the command is for, and the other one goes in that field.`,
  ]
}

/**
 * The system prompt. It carries what the schema cannot express: who the
 * players are, which fields belong to which kind, how to read the endgame
 * default, and the arity rules. Which kinds exist and which players may be
 * named DO live in the generated schema, where constrained decoding makes
 * them a guarantee rather than a request — but the field-to-kind mapping is
 * not among them (see `fieldsByKind`).
 */
export function buildSystemPrompt(ctx: VoiceContext): string {
  const label = (p: VoicePlayerRef) => {
    if (!p.color) return `${p.ref} = ${p.name}`
    // A swatch prints as the word for it in the spoken language. A custom
    // color prints as its hex, for the rule below to read.
    const color = isCustomColor(p.color) ? p.color : COLOR_TERMS[p.color][ctx.lang][0]
    return `${p.ref} = ${p.name} (${color})`
  }
  const roster = ctx.players.map(label).join('\n')

  return [
    'You turn a spoken Carcassonne scoring event into structured commands.',
    'Reply with JSON matching the provided schema. Do not compute points — the app does that.',
    '',
    'Players (refer to them only by these refs):',
    roster,
    '',
    // Only when someone is actually on a custom color: three lines of rule
    // about a case that is not on the table is three lines of distraction.
    //
    // The naming is left to the model on purpose. Picking the nearest swatch
    // ourselves cannot express a color the palette does not have — a purple
    // would come out as the blue player's word — whereas "what color is
    // #8000ff" is something the model already knows cold. The examples are
    // deliberately a hue the palette HAS (orange sits between its red and its
    // yellow) and one it does not, so the rule reads as "read the hex", not as
    // "round it to a swatch".
    ...(ctx.players.some((p) => p.color && isCustomColor(p.color))
      ? [
        'A player shown with a hex code instead of a color word picked a custom',
        'color. Read the hex and match spoken color words against the color it',
        'actually is — #fc9803 is orange, #8000ff is purple. A color word means',
        'the player it describes BEST, and the words are exclusive: with a blue',
        'player and a #8000ff player at the table, "blue" is the blue one and',
        '"purple" is #8000ff — never both, and never the other way round.',
        '',
      ]
      : []),
    // `players` and `kind` are named here, not just in the per-kind list
    // below, because that list is introduced with "use ONLY these" — and
    // `players` is a top-level property belonging to no kind, so an earlier
    // wording that omitted it got the model to drop `players` altogether and
    // every command was rejected as `no-player`. The schema marks both
    // `required`, but `strict` is off, so that is a hint and not a rule.
    // "at least one", not "one or more": the latter reads as an invitation to
    // list several, which contradicts the per-kind cap further down — and a
    // model resolving two prompt rules against each other is what produced the
    // summed circus command in the first place.
    'Every command object ALWAYS carries `players` (at least one of the refs',
    'above) and `kind`, plus the fields listed below for that kind. Use ONLY the',
    'fields listed for the kind you chose; a field belonging to another kind is',
    'invalid, a field marked (required) must always be given, and every value',
    'must match the type shown in brackets. Each entry below says what the thing',
    // The point of the whole block. A quoted list reads as the set of accepted
    // inputs unless it is said outright that it is not: «циркач» — an ordinary
    // word for a circus performer, simply never written into `KIND_TERMS` —
    // matched no entry and the model returned nothing at all rather than the
    // ringmaster the sentence plainly described.
    'IS in the game, then "e.g." and a few words a player might use for it. Those',
    'words are EXAMPLES, not a closed list. DECIDE BY MEANING: a word that is not',
    'quoted anywhere but plainly names the same piece, feature or action is that',
    'kind, and where two kinds are close the rest of the sentence decides which.',
    'Match inside longer phrases and in any grammatical form:',
    fieldsByKind(ctx),
    '',
    'Rules:',
    // Nova-3 did this server-side with `numerals: true`. Whisper has no
    // equivalent, so with it as the default STT the transcript now reads
    // "на четыре клетки" rather than "на 4 клетки" and the conversion has
    // to be asked for here instead.
    '- A number may be spoken as a word ("четыре", "four"). Always emit it as an integer.',
    ...closedRule(ctx),
    '- One utterance may contain several commands. Emit one array entry per command.',
    // A rule saying "every command is a COMPLETE score, never an addition to
    // another one; a player scores a given feature in exactly ONE command" was
    // added here and then REMOVED, and the removal is the point. It was aimed
    // at GLM answering ru-14 with a shared row plus a personal top-up; GLM's
    // output did not change by a byte. What did change was gpt-oss, which
    // began splitting ru-06 — a road two players tie for, one command by
    // definition — because "in exactly ONE command" reads as "one command per
    // player". A rule with no measured benefit and a measured cost is not a
    // close call. If the top-up failure needs addressing later, it needs a
    // wording that cannot be read as an arity rule.
    // The old wording stopped at this line, and the model read it as licence to
    // fold two players' separate counts into one command with the counts added.
    // It is only true when the players share ONE feature and therefore score
    // identical values, so say that, and say what to do otherwise.
    // "at the same values" is a TEST for whether one command is right, not a
    // description of what one means — the earlier wording read as the latter,
    // and a shared feature paying two players unequally went out as one
    // command anyway.
    '- `players` lists everyone who scores THAT command AT THE SAME VALUES. Several refs',
    '  are correct only when one feature pays them all identically — e.g. a road two',
    '  players tie for. Otherwise it is one command per player.',
    ...perPlayerRule(ctx),
    ...singlePlayerRule(ctx),
    ...rolePlayerRule(ctx),
    '- A command carries one token type only. "grain and cloth" is two commands.',
    ctx.endgame
      ? '- This is scoring at the end of the game: assume a feature is NOT completed unless the speaker says it is.'
      : '- This is mid-game scoring: assume a feature IS completed unless the speaker says otherwise.',
    // The other half of "decide by meaning". An unrecognised word left the
    // model with two readings of this rule — "nothing scoreable" and "nothing I
    // can name" — and it took the second, which is indistinguishable from a
    // failed recording. Silence is the most expensive answer available here:
    // the player has to notice and say the whole thing again. A best fit costs
    // one tap on a card they are already reading.
    '- Return an empty commands array ONLY if the utterance describes no scoring at all.',
    '  If a score was clearly described but some word is unfamiliar, choose the kind whose',
    '  description fits best rather than returning nothing — every command is shown to the',
    '  player to confirm or edit before it counts.',
  ].join('\n')
}
