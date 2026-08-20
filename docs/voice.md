# Voice assistant

> **Shipped 2026-08-11, and dark.** Implemented 2026-08-10, merged and
> deployed to production on 2026-08-11 with the `VOICE_CLUBS` allow-list
> **unset** — so the code is live but no club has voice: `/api/voice` refuses
> every caller and no mic button renders. The endpoint's refusal path is the
> only part verified in production (`401` without a credential, `401` with a
> bogus token, `405` on `GET`). Nothing past the gate has run against real
> speech. The client surface — the mic, the press-and-hold gesture, the
> recording pill and its waveform, the drag-off cancel, the auto-apply
> toggle — has since been exercised in desktop Chrome, but by an injected
> tone and an edited-away gate, never by a spoken clip. See the design
> spec at
> `docs/superpowers/specs/2026-08-10-voice-assistant-design.md` for the full
> rationale and the plan at
> `docs/superpowers/plans/2026-08-10-voice-assistant.md` for how it was built.
> The implementation diverged from the plan's own reference code in a few
> places — real defects the review process caught while executing it. Where
> code and plan disagree, this note describes what the code does, and calls
> out the divergence. The honest status of what has and hasn't been run is in
> *What's unverified* at the end — read it before trusting this feature at a
> real table.

Say what just happened at the table — "розовый закрыл город на 6 клеток со
щитом", "красный и зелёный закрыли дорогу на 8 клеток с таверной", "Насте
бочка вина" — and a press-and-hold mic button turns it into a pre-filled,
editable confirmation card that, on one tap, applies it. Voice covers exactly
the two things that happen dozens of times a game: **scoring a feature** and
**handing a player trade goods or gold ingots**. The chain ends at the
existing `game.addScore(...)` / `game.recordTokens(...)` actions, so the
reducer, the room protocol and the club API do not change — voice works in
solo play and in rooms on day one, and its absence changes nothing about
either.

It is entirely **optional**: the mic button (`VoiceButton`) only renders once
`state.started && !state.finishedAt` **and the active club is entitled to
voice** — see *Access*, directly below — is disabled with a localized hint
when offline, and a denied mic permission surfaces a hint rather than a dead
button. Nothing about scoring, rooms or clubs depends on it.

```
VoiceButton (press & hold)
  │  MediaRecorder → Blob
  │
  ├─► POST /api/voice   multipart: audio + context
  │      src/server/voice.ts:
  │        1. rate limit by client IP
  │        2. SttProvider.transcribe(audio, vocabulary)  ← vocabulary from context
  │        3. AI.run(gpt-oss-20b, { response_format: schema })  ← schema from context
  │      ◄── { transcript, unsure, commands[], meta }
  │
  ├─► normalizeCommands(raw, state)   PURE — resolves refs, validates,
  │                                    computes points via scoring.ts
  ├─► VoiceConfirmModal — one card, N editable rows
  └─► Apply → game.addScore(…) / game.recordTokens(…)   ← existing dispatch
```

## Access: an entitled club, not the internet

Shipped 2026-08-11, closing a hole the feature launched with: `/api/voice`
had nothing in front of it but `VOICE_LIMITER`, a guardrail its own comment
already called "permissive by design… not a security boundary." Since every
call spends real Workers AI GPU time, that was a paid endpoint open to
anyone who found the path. Design: `docs/superpowers/specs/
2026-08-10-voice-club-entitlement-design.md`.

A request now spends GPU time only when **all three** hold: the club named
in the request exists, the caller holds that club's *current* write token,
and the club's code appears in the `VOICE_CLUBS` Worker secret. Any one of
those failing refuses the request before STT or the LLM ever run.

- **Solo play, and any club not on the list, get no mic at all** — not a
  locked button, not an upsell, nothing. `VoiceButton` simply isn't in the
  render tree: `App.tsx` gates it on `state.started && !state.finishedAt &&
  game.club?.voice`, and `game.club?.voice` traces back to `ClubView.voice`,
  which the `Club` Durable Object computes itself (`entitled()`, in
  `src/server/club.ts`) rather than trusting the client to assert it. This is
  a deliberate choice, not a placeholder for a future upsell screen.
- **`VOICE_CLUBS` is a comma-separated allow-list of club codes**, parsed
  fresh on every call by `voiceClubs()` in `src/server/entitlement.ts` rather
  than cached — dropping a code off the list takes effect on the very next
  request, not on the object's next eviction. It is set in production with
  `npx wrangler secret put VOICE_CLUBS` (paste the comma-separated codes when
  prompted) and locally in `.dev.vars` (gitignored).

  It is **deliberately not declared** in `wrangler.jsonc` under `"secrets": {
  "required": [...] }`. A required secret that is unset **fails `wrangler
  deploy`**, it does not warn — only local dev degrades to a warning — and
  since `main` auto-deploys on every push, declaring it would mean a branch
  that merges before the secret is set wedges deploys of the whole app, not
  just voice. Nothing is lost by omitting it: `voiceClubs()` fails closed on
  `undefined`, so an unset secret already means nobody has voice. Voice can
  therefore ship dark — merge first, set the secret whenever you want to turn
  it on for a club, with no placeholder value needed.

  The cost of omitting it is type generation: `wrangler types` falls back to
  inferring secret names from `.dev.vars`, which is gitignored, so a machine
  without one (CI, a fresh clone) regenerates `worker-configuration.d.ts` with
  no `VOICE_CLUBS` and `src/server/club.ts` stops compiling. The committed
  `src/server/env.d.ts` declares `VOICE_CLUBS?: string` to close that gap —
  optional, since it genuinely may be absent, which is why `voiceClubs()`
  takes `string | undefined`. Both states compile: with `.dev.vars` present
  generation adds `VOICE_CLUBS: string` to the base interface and the optional
  redeclaration merges cleanly; without it, `env.d.ts` is the only declaration.
- **It fails closed.** Unset, empty, all-whitespace, or a string of bare
  commas all parse to an empty set — *nobody*, never *everybody*. That
  inversion is the one mistake in this whole feature that costs real money
  while looking exactly like working software, which is why `voiceClubs` is
  the one function in the module and `src/server/entitlement.test.ts` exists
  specifically to hold the empty-input cases down.
- **The request carries its two credentials in two different places.** The
  club code rides in the query string (`?club=<CODE>`); the write token rides
  in `Authorization: Bearer <token>`. The code isn't a secret — it already
  sits in the club's join URL and its QR — but the token is, hence the
  header. Both are read and checked **before** `request.formData()` is ever
  awaited, so an unauthorized 1&nbsp;MB upload is refused without being
  buffered. The code is also shape-checked against `/^[A-Z0-9-]{1,64}$/`
  (after upper-casing) before it becomes a Durable Object name, so a garbage
  code is refused for the price of a string comparison rather than an object
  instantiation and a `CREATE TABLE`.
- **The order inside `handleVoice` is the design, cheapest check first:**
  method check → the IP-keyed rate limit → the credential shape check →
  one `authorizeVoice` RPC to the named `Club` object → the club-keyed rate
  limit → only then does the body get parsed and STT/the LLM get to run.
  Each step costs strictly more than the one before it. `authorizeVoice`
  answers three ways — `'ok' | 'unauthorized' | 'not-entitled'` — so a stale
  token (`401`) and a club that's simply never had voice (`403`) read as
  different problems to the player, who has different work to do about each.
  The gate treats anything that isn't the literal `'ok'` as a refusal, rather
  than special-casing the two failure literals and trusting everything else
  — a union gains a member more easily than every call site remembers to
  handle it, and a boundary's default has to be refusal.

**Two rate limiters now, one binding shared, one binding new.**
`VOICE_LIMITER` (namespace `1001`, 30 requests/60s) is called **twice** per
request with prefixed keys — `ip:<addr>` first, `club:<code>` second — one
binding's counters are already per-key, so no second binding was needed for
that half. `CLUB_AUTH_LIMITER` (namespace `1002`, 10/60s) is new, and guards
a different endpoint against a different threat: `POST
/api/club/<code>/auth`, keyed on the **club code**, not the IP. An IP key
doesn't stop a distributed guesser, and what needs protecting here is one
club's password and the DO's own CPU — each guess costs 100k PBKDF2
iterations. The accepted cost: a stranger who knows or brute-forces a club
code can spend that club's entire auth budget for a minute and stall a real
member trying to join, without ever needing the password itself.

**This was checked locally, and it's worth being explicit about the
result.** Cloudflare Rate Limiting bindings — unlike the `AI` binding sitting
right next to them in `wrangler.jsonc` — **are enforced under local
`wrangler dev` / the Vite plugin's miniflare emulation.** Twelve `POST /auth`
calls with a wrong password against a pinned local dev server produced nine
`401`s, then three `429`s, then a normal `200` again once the 60s window
cleared. This matters because "Workers AI has no local emulation" is
documented right next to this feature and invites exactly the wrong
assumption about the limiters — they don't share that limitation. Both
`VOICE_LIMITER` and `CLUB_AUTH_LIMITER` can be exercised entirely offline,
spending nothing.

**Rotation is the recovery path for a leaked token.** `POST
/api/club/<code>/rotate`, behind the same write-token gate as every other
club write, mints a fresh token and immediately invalidates the old one.
Clubs have no owner, so **any** member holding the current token can rotate
— the blast radius is one re-entry of a password every other member already
knows; revisit if clubs ever grow roles. Every other device's next
authenticated call then gets a `401`, which the client maps to
`clubSessionExpired` ("enter the password again") rather than clearing the
cached club — the roster and history a player already has stay theirs, only
the session needs refreshing.

**The bench needs a credential too, checked before it spends anything.**
`scripts/voice-bench.ts` now requires `VOICE_BENCH_CLUB` and
`VOICE_BENCH_TOKEN`, checked at module load right after `BASE` — before the
first request — and exits 1 with a usage message if either is missing.
Running the bench unauthenticated would report all sixteen fixtures as a
MISS, which reads exactly like a model regression rather than a forgotten
env var. Find a token in the app's own devtools:

```js
JSON.parse(localStorage['carcassonne-companion:club']).token
```

## `src/voice/` — a pure core shared by client and Worker

`src/voice/` sits alongside `src/game/`, which already shares `reducer.ts`
verbatim between the React client and the Worker (see `docs/multiplayer.md`).
Voice repeats that shape, but the split across the client/Worker boundary is
per-module rather than one shared function:

- `fields.ts` (`VOICE_KINDS`) is the one table every other module reads. It is
  imported by both sides: the client's `normalize.ts` and
  `VoiceConfirmModal`'s editors, and the Worker's `schema.ts`.
- `context.ts`'s `buildVoiceContext` runs client-side, building the
  `VoiceContext` payload that travels over the wire; the `VoiceContext` type
  itself is what `src/server/voice.ts` deserializes the posted JSON into.
- `schema.ts`'s `activeKinds`/`activeFields` are consulted by the Worker to
  build the JSON Schema the model is constrained to, **and** by the client
  (`normalize.ts`, `VoiceConfirmModal`) to decide which fields are legal to
  read back and edit. Same functions, same `VOICE_KINDS` input, so what the
  model was allowed to say and what the confirmation card lets you edit can
  never drift apart — there is only one gating computation, not two
  hand-maintained copies of it.
- `terms.ts`, `vocabulary.ts` and `prompt.ts` are only ever *called* from the
  Worker (building the STT vocabulary and the LLM system prompt), but are kept
  free of any Worker- or DOM-specific API so they stay plain, Vitest-testable
  functions — no live STT/LLM call needed to verify them.
- `normalize.ts` runs entirely client-side, turning the model's raw JSON into
  vetted commands.

None of it imports React, `fetch`, or a Worker global. That is not
incidental tidiness: a type-only import still drags its whole source file
into `tsc`'s program (see *Why `Lang` moved out of `i18n.ts`* below), so
anything reachable from `src/server/voice.ts` has to be safe to type-check in
a DOM-free build, and anything reachable from `src/useVoice.ts` has to be safe
to bundle into the React client. Keeping `src/voice/` pure and dependency-free
is what makes it importable from both without either side pulling in the
other's globals.

## `VOICE_KINDS` — one table, three jobs

`src/voice/fields.ts` declares, per intent (`VoiceKind` — every
`ScoreDescriptor` kind except the reducer-only `gold`/`goodsBonus` payouts,
plus a synthetic `token` kind for handing out trade goods and gold ingots),
the fields it carries. This single table drives:

1. the **JSON Schema** properties and enums handed to the LLM
   (`schema.ts`'s `buildResponseSchema`),
2. the **validation** in `normalize.ts`,
3. the **inline editors** on each row of the confirmation card
   (`VoiceConfirmModal`'s steppers/toggles/chips).

Adding a future expansion to voice is one entry here plus its vocabulary
terms — mirroring how `EXPANSIONS` already drives the scoring picker and its
gating.

### Why `default` lives on the field, not on a name

Each `VoiceField` may carry a `default` — the value to use when the speaker
didn't say that field, whether because they left it out or because the field
is gated off by an inactive expansion. **A field with no `default` is the
command's magnitude** (or one of them — `circus` has two: which animal, and
how many meeples). Omitting a magnitude means the model does not know what
was scored, and `normalize.ts` rejects the whole command (`missing-field`)
rather than inventing a score.

The plan's original reference code instead kept optionality in a single flat
object keyed by field *name* — `{ pennants: 0, surrounding: 0, cities: 0,
castles: 0, meeples: 1, count: 1, bonus: 3, … }` — consulted whenever a field
was missing. That shape cannot express this design at all: `surrounding` is
the entire magnitude of `scoreCloister` wherever it appears (`cloister`,
`garden`, `abbey`); `count` is the entire magnitude of both `acrobats` (how
many acrobats) and `token` (how many units of a good); `meeples` is `circus`'s
magnitude; `bonus` picks between two *legal* fairy values with no correct
default between them. A name-keyed map handed all four of these a synthetic
default anyway (`0`, `1`, `1`, `3`), so a command that omitted the number
stopped being incomplete and started being a plausible, silently wrong score.
The review process caught this in execution, not in design — see
`.claude/voice-assistant/PROGRESS.md` for the incident. The fix was to move
`default` onto the field's own entry inside its *kind's* array, so whether a
given `(kind, field)` pair has a legitimate default is declared once, next to
that field, and a global table with one slot per name never has the chance to
paper over two different fields that happen to share a name. `completed` is
the one field exempt from this: it's never given a `default` in the table
because its fallback isn't a constant, it's `!state.endgame`, applied directly
in `normalize.ts`.

`normalize.test.ts` enforces the invariant exhaustively: every field with no
`default` is systematically tried as "missing" for every kind that carries it
and asserted to be rejected as `missing-field`.

## Voice context and the response schema

`buildVoiceContext(state, lang)` (`context.ts`) builds the slice of
`GameState` the rest of the pipeline needs: `lang`, `endgame`, the active
`expansions` (filtered through the `EXPANSIONS` registry, so byte-stable
ordering across requests), and each player as a `{ ref, name, color }` —
`ref` a short synthetic handle (`p1`…`pN`), never the real `uid`, so nothing
local leaks into the request and so the schema's player enum can be plain
strings. `activeExpansions` is exported and reused directly by
`normalize.ts`, so the gating a command is checked against can never drift
from the gating the model was given the same request.

### The color word

`color` is the one field of a `VoicePlayerRef` that is **not** a property of
the player in isolation. It is how a speaker names *that player and no one
else*, and it comes in two shapes (`VoiceColor`):

- a **`ColorKey`** — one of the seven swatches the picker offers, which
  `terms.ts` has a spoken word for in both languages. The prompt prints that
  word (`p1 = Женя (синий)`) and `vocabulary.ts` biases STT toward hearing it.
- a **raw `#rrggbb`** — what a player chose from the custom input. It is passed
  through verbatim, lowercased, and the prompt prints it as-is
  (`p2 = Ваня (#8000ff)`). The `#` is the discriminator; no `ColorKey` starts
  with one, which is what `isCustomColor` tests.

**Naming a custom color is left to the extraction model, deliberately.** When
a hex is on the roster the prompt gains a short rule — omitted otherwise, since
three lines about a case that is not on the table is three lines of distraction
— telling the model to read the hex, match spoken color words against the color
it actually is (`#fc9803` is orange, `#8000ff` is purple), and treat the words
as exclusive: with a blue player and a `#8000ff` player at the table, "blue" is
the blue one and «фиолетовый» is `#8000ff`, never the other way round.

The alternative, and the reason this is not it: naming a custom color ourselves
means picking the nearest swatch, and **the palette has no purple**. A custom
purple would come out "синий" — the word the player who actually picked blue
owns — so the two would be indistinguishable exactly when telling them apart
matters, which is the case this whole path exists for. Widening the palette
into a full set of basic color terms and matching by distance was tried and
abandoned: it needs anchor hexes, a chroma band to stop white being called
"yellow", and a lightness weight to stop every light color being called
"yellow", each a tuned constant standing in for something the model already
knows cold.

What is still decided here, because the model cannot: **two players on the
same color are blanked, both of them.** Color no longer picks either one out,
and a guess between them puts points on the wrong scoreboard — this feature's
worst failure — while falling back to their names costs only that one word.
Two players on two *different* customs are left alone: distinct hexes are
distinct colors, which is the entire point of sending the hex.

Until 2026-08-20 a custom hex produced `color: null`: the player dropped out of
the prompt roster and out of the STT vocabulary, and could only ever be
addressed by name.

**Known gap.** A custom color contributes nothing to the STT vocabulary, because
which word a player would use for it is settled downstream of STT. Color words
are common vocabulary with strong priors — which is already why they rank below
player names in `orderedTerms` — so this is expected to cost little, but like
everything else here it has not been measured against real speech. If it does
cost something, the fix is to push the language's basic color terms whenever any
custom color is in play, rather than to start naming hexes locally again.

`buildResponseSchema(ctx)` (`schema.ts`) generates the JSON Schema **per
request**, from that context:

- `players` is a `string` array whose `items.enum` is the *actual* roster
  refs for this game — an invented player is not merely discouraged, it is
  not a legal value under constrained decoding.
- `kind`'s enum is `activeKinds(ctx.expansions)` — a kind whose expansion is
  off, or whose only enum field has every option gated off (`token` with
  neither Traders & Builders nor Gold Mines active), is absent from the enum
  entirely, and its fields absent from `properties`. A disabled expansion's
  scoring vocabulary is structurally unavailable to the model, not just
  unmentioned in the prompt.

The command object is a **per-kind `anyOf` under `strict: true`**. It was a
single flat object — the union of every active field in one shape — on the
reasoning that small models under constrained decoding handle flat schemas
more reliably. That reasoning predated both `@cf/openai/gpt-oss-20b` and
strict mode, and flatness cost four consecutive live failures, each one
something the schema *declared* but could not *enforce*: a bare array instead
of the `{commands: […]}` envelope; a missing `players` despite it being
`required`; `count: 4` on a `city`, legal because every kind's fields were
legal on every command; and `magic: false` against an enum of `"none" |
"mage" | "witch"`.

Flat + strict would not have fixed the third or fourth. Strict requires every
property in `required`, with optionality expressed as a nullable type — so a
`tiles` shared with `cloister` would have to accept `null`, and the model
could still answer `tiles: null` on a city. **Per-kind branches are what make
a magnitude genuinely mandatory**: `city.tiles` is a plain
`{type: 'integer', minimum: 1, maximum: 50}`, while `pennants`, `completed`
and `cathedral` — which have defaults or derive from the endgame flag — are
nullable. A nullable enum lists `null` among its values, since `enum`
constrains the value set independently of `type`.

The root stays an object with `commands` (strict forbids `anyOf` at the root),
each branch pins `kind` to a single-value enum and sets
`additionalProperties: false`, and `minimum`/`maximum` from `fields.ts` become
structural rather than something `normalize.ts` has to catch afterwards.

`normalize.ts` still validates everything independently and narrows the result
back to a real `ScoreDescriptor` — `strict` is a request to Workers AI, and
nothing has yet confirmed it is honoured. One check remains outside the schema
regardless: `pennants > tiles` is a cross-field rule no JSON Schema here
expresses.

`COMPLETED_FROM_SURROUNDING` (in `fields.ts`) names the kinds whose
`completed` is **derived, not spoken** — see *A monastery has no completed
flag* below.

`buildSystemPrompt(ctx)` (`prompt.ts`) carries what the schema cannot: the
roster (`ref = name (color)`), **which fields belong to which kind**, the
endgame-dependent default for `completed`, and the arity rules in prose that a
schema can't encode — one utterance may yield several commands; a feature
scored by several players at once is *one* command listing all of them, not
several; and a command names exactly one token type, so "grain and cloth" is
two commands, not one with both. Which kinds exist and which players may be
named do live in the schema, where they're a guarantee rather than a request.

The field-to-kind mapping was **not** one of those guarantees while the schema
was flat, and assuming it was cost a live failure: for «Никита закрыл город на
4 клетки» the model emitted `count: 4` (a field of `acrobats` and `token`)
instead of `tiles: 4`, the schema accepted it, and `normalize.ts` rejected the
row as `missing-field` — surfacing to the player as a bare "1 command could
not be read". Per-kind branches under `strict` now make that structurally
impossible.

`prompt.ts` still lists each active kind with its fields and types, marking
magnitudes `(required)`, generated from the same `activeKinds`/`activeFields`
the schema is built from so the two cannot drift. That is now belt-and-braces
rather than the only enforcement — worth keeping, because whether Workers AI
honours `strict` is unconfirmed, and it costs nothing if it does.

It also carries the **"closed with no number"** rule, which no schema can
express: «Синий закрыл монастырь» states the whole score, but carries no
number. Since completion is derived from the tile count (below), "closed" has
exactly one expression — `surrounding` at its maximum — for every
monastery-like kind. The bound is read from `fields.ts` rather than written
into the prompt, and the sentence lists only the kinds actually in play.

### A monastery has no completed flag

`cloister` and `abbey` used to declare `completed` as an independent boolean
field. They no longer do, because it is not an independent fact: a monastery
is finished exactly when all eight neighbours are placed, so
`completed === surrounding >= SURROUNDING_FULL`. That is precisely how
`CloisterForm` and `AbbeyForm` compute it in `ScoreModal.tsx` — the scoring
sheet has never offered a completed toggle for them, only a tile count.

Declaring it separately let voice mint descriptors the scoring sheet cannot
produce — `{ surrounding: 3, completed: true }`, a three-tile monastery
scoring a flat 9 — and made a missing `completed` fall back to `!endgame`
rather than to the count the speaker actually gave, so mid-game «монастырь на
три клетки» silently scored 9 instead of 4. `normalize.ts` now derives it
after validation, listed in `COMPLETED_FROM_SURROUNDING`, and `surrounding`
becomes an unconditional magnitude for all three kinds — non-nullable in the
strict schema, so the model can never answer it with null. A `garden` keeps no
completion at all: it is always taken at its current size.

### A modifier can belong to a player, not to the feature

`players` on one command means "everyone who scores this, at these values", and
the rule saying so covered a feature that pays everyone equally. It said nothing
about one that does not — and that gap cost points in the direction that matters:

> «У Никиты и Кристины поле с десятью городами, но у Никиты в поле была свинья»

**Both** good arms returned a single field command naming both players with
`pig: true`, paying each of them 40. Кристина was owed 30. Two independent
models failing identically is an ambiguous prompt, not a careless model.

The distinction the rule was missing: an inn is ON the road, a cathedral is IN
the city, the witch stands on the thing being scored — those belong to the
feature, so everyone tied there scores the same. A pig and a barn are that
player's own piece on a field two players can farm at once. `VoiceField` now
carries `perPlayer`, set on `field.pig` and `field.mode`, and `prompt.ts`
generates the rule from it — gated by expansion, so a field that is off drops
out of the sentence with it. The contrast is stated rather than implied, because
a rule about pigs alone leaves the model no place to put the inn it was already
handling correctly.

`normalize.ts` is deliberately unchanged. It cannot repair this: one command
carrying `pig: true` and two refs does not record whose pig it was, so splitting
it would be a guess in exactly the case where guessing costs a player points.

**A rule that was added and then removed, which is the more useful story.** GLM
answered ru-14 by splitting it *and* emitting a shared base — the field for both
players at 30, plus Никита's pig version at 40, paying him 70. So the prompt
gained "every command is a COMPLETE score… a player scores a given feature in
exactly ONE command". GLM's output then did not change by a single byte. What
did change was gpt-oss, which started splitting **ru-06** — a road two players
tie for, one command by definition — because that sentence reads just as well as
an arity rule.

No measured benefit, a measured cost. It is gone, and `prompt.test.ts` asserts
no rule reads as "one command per player" so it does not come back by accident.
Re-measured after the removal: ru-06 is green again and ru-01/ru-14 held, so
gpt-oss now gets all three multi-player shapes right — and GLM's ru-14 output
was byte-identical across all three runs, before the rule, with it, and after
it. The rule never touched the model it was written for.

The top-up failure is still open. Addressing it needs wording that cannot be
mistaken for arity — most plausibly a clause *inside* the per-player rule
("each player then appears exactly once for that feature") rather than a new
top-level one, since that is scoped to the case and cannot be read as a global
statement about command counts.

### A second player can be the other END of a command, not another scorer

Every rule above is about people scoring the *same* thing — `players` has always
meant "everyone this command is for". The Tower's buy-back is the first command
where that is not the shape at all: it names two players on opposite sides of
one transfer, three points moving from the one who lost a follower to the one
holding it. Both names in `players` is the obvious misreading, and it would
charge them both and pay nobody.

Three pieces, none of them a special case by name:

- **A `player` field type** (`VoiceField`), whose value set is not in
  `fields.ts` at all — it is the roster from the context, so `schema.ts` emits
  the same ref enum `players` gets. A captor who is not in the game is
  structurally impossible, which is the guarantee the context-generated schema
  exists for. It carries no `default`, so an omitted captor is rejected exactly
  as an omitted magnitude is: a buy-back with nobody to pay is not a buy-back,
  and there is no opponent worth inventing.
- **`effect: 'ransom'`** on the kind, alongside the existing `effect: 'token'`.
  Both mean "these fields do not become a `ScoreDescriptor`" — a token moves a
  counter, a ransom moves points between two players — and `normalize.ts`
  diverts them into a command of their own rather than a descriptor.
- **A generated prompt rule** (`rolePlayerRule`), built from the field type, so
  a future kind with a second role gets the sentence without anyone remembering
  to write it. `singlePlayer` and the schema's `maxItems: 1` pin the arity; what
  prose has to carry is *which* player belongs in which slot.

`normalize.ts` also rejects a self-ransom, which the schema cannot express —
"any ref except the one in `players`" is not a JSON Schema enum — and the
confirmation card's own no-op guard flags one reached by editing.

The descriptor stays free of player ids. It carries only
`role: 'paid' | 'received'`, because `formatDescriptor(desc, lang)` has no way
to resolve an id into a name, and the pair already sits in the log under the two
players it names. The counterpart lives on the action instead — which is also
why the card edits it with `RansomFields` rather than through
`DescriptorFields`, and why that body is shared with the scoring sheet like
every other one.

**The card and the sheet pick opposite ends of that transfer, and the shared
control is parameterised rather than picked for them.** A spoken ransom names
the payer as its subject, so the row is about the payer and what is left to
choose is the captor. The scoring sheet cannot follow that: opening a player's
sheet means giving that player points everywhere else in the app, so it is
opened on the captor and picks the payer instead. `RansomFields` therefore takes
the label and the player to exclude as props. The parity rule is untouched —
both surfaces reach the same `ransom(payerId, captorId)` action over the same
set of ordered pairs, so neither can express a transfer the other cannot.

Fixture **ru-15** guards the whole shape.

### The pig never rides the barn

The same shape of bug, found by auditing every field against its form. The
scoring sheet hides the pig toggle the moment barn mode is picked, because
`scoreField` ignores the pig for a barn — so `{ mode: 'barn', pig: true }` is a
descriptor no tap can produce. Nothing stopped the model emitting it, and
because the pairing changes no score it would not have shown up as a wrong
total: it changes the **log**, printing a 🐷 on an entry that never counted one.
`normalize.ts` clears it alongside the monastery derivation.

That is the general rule this class of bug follows: **a control the scoring
sheet hides is a value the scoring sheet cannot produce.** Wherever the sheet
computes a field instead of asking for it (`completed` on a monastery) or
suppresses it under another field's value (the pig under barn mode), voice has
to do the same or it mints descriptors from outside the reachable set.

## The confirmation card renders the scoring sheet's own forms

`VoiceConfirmModal` used to build its editors from `VOICE_KINDS` — the same
table the schema is generated from, which sounds like the tighter guarantee. It
is not the one that matters. What a player compares is the card against the
sheet they already know, and two hand-written layouts over one field table had
drifted apart in five places: a `completed` toggle on a road with no inn, tiles
split from coats of arms with Mage & Witch off, a pig offered on a barn, six
circus animals crushed into a text strip where the sheet has an emoji grid with
each animal's payout, and the goods sheet's four steppers reduced to a radio
plus a count.

So the field bodies now live once, in `src/components/ScoreForms.tsx`, as
controlled components over the `ScoreDescriptor` they edit. `ScoreModal` wraps
one in local state plus a hint and an Apply bar; `VoiceConfirmModal` drives one
straight from a normalized row. Neither owns a layout the other can drift from,
and the hidden-control invariant above holds in both by construction.

Two supporting moves came with it:

- **`amountOf` moved to `src/game/amount.ts`.** It was `voice/normalize.ts`'s
  export, but both scoring UIs need it — the sheet to price the form being
  filled in, the card to reprice a row after an edit — and a component reaching
  into `voice/` for it was the wrong direction. It stays pure and DOM-free, so
  the Worker's build is unaffected.
- **`SURROUNDING_FULL` moved to `scoring.ts`.** It is a rule of the game, not a
  fact about the voice schema, and the sheet's steppers need it too.

The card keeps two things the sheet has no use for: the player swatches (voice
can mishear a name; a tap cannot) and the per-row delete. It drops the sheet's
hint lines — the card is a review surface, not a teaching one.

### Where the card still diverges, on purpose

**A city's coats of arms.** With Mage & Witch off, the sheet collapses tiles and
shields into one `tilesAndPennants` stepper, since only the mage (+1 per tile,
pennants excluded) cares about the split. The card shows the same single
stepper — but the *schema* keeps both fields regardless, because "on four tiles
with two shields" is one ordinary utterance and dropping `pennants` from the
schema would cost those points. So a spoken city can arrive split while the card
shows only the sum; touching the stepper folds the total into `tiles`. The score
is identical either way (`scoreCity` sums them), only the log's wording changes.

**Field bounds.** `VOICE_KINDS` bounds (`castle.value` min 1, `message.points`
min 1) constrain the *model* and are enforced by `normalize.ts`; the forms use
the sheet's own mins (0), which are looser. That is not drift — a hand edit is a
human's deliberate entry, held to the same limits as tapping the sheet, while a
model's magnitude of 0 is a failed extraction worth rejecting. An edited row is
never re-validated by `normalize.ts`, so the card enforces the one invariant
that matters at that point: a row worth nothing (`amount === 0`, or a goods row
emptied out) blocks Apply rather than reaching the reducer to be silently
ignored.

## Vocabulary reaches BOTH models, not just STT

`terms.ts` was built for the STT vocabulary, and for a long time that is all it
fed. The extraction model got the kinds and fields as bare English identifiers:
`ringmaster`, `tiles`. Nothing told it that «директор» is a ringmaster, or that
`ringmaster.tiles` counts circus tiles beside a figure rather than the length of
something.

The failure that surfaced it: «Зелёный директор цирка стоял рядом с тремя
объектами из циркового набора» — an unambiguous ringmaster score — transcribed
**word-perfectly** and then extracted to an **empty** command list. Not a
rejection, so nothing showed in the card's ⚠️ count; just nothing. The STT half
of the vocabulary had done its job and the other half did not exist.

`prompt.ts` now renders, per active kind:

```
- ringmaster — the ringmaster figure, the circus performer who runs the show, standing on his own tile; e.g. "директор", "шпрехшталмейстер", "конферансье"
    tiles (integer 1 to 20, required) — circus and acrobat tiles on or next to the ringmaster's own tile
```

Three additions, for three separate hops:

- **Spoken terms**, from the same `KIND_TERMS`/`FIELD_TERMS`/`TOKEN_TERMS` the
  STT vocabulary is built from, in the utterance's language. One table, so the
  two models cannot disagree about what a concept is called. Token goods get
  their values glossed individually (`"вино"/"бочка" = "wine"`), since the enum
  value is English and the speaker is not.
- **`FIELD_HINTS`**, an English gloss of what each field counts. A field *name*
  is not a definition — `tiles` means the road's length, the city's size, and
  the ringmaster's neighbours, and only the gloss separates them.
- **`KIND_HINTS`**, the same for the kind itself — see below, and note that
  `manual` and `token` have no `KIND_TERMS` entry at all, so before this they
  reached the model as a bare identifier and nothing else.

`prompt.test.ts` asserts `FIELD_HINTS` matches `VOICE_KINDS` key for key in both
directions, so a new field cannot ship undescribed and a removed one cannot
leave prose behind. `KIND_HINTS` needs no such test: it is keyed by `VoiceKind`,
so a missing entry is a `tsc -b` failure.

### A term list is a sample of a language, not a set of accepted inputs

The round above fixed the hop and left the shape wrong. `- ringmaster — spoken
as "директор", …` reads as a lookup table, and a lookup table has a miss:
«циркач» — an everyday Russian word for a circus performer that simply nobody
had written down — matched nothing, and the model returned an empty command
list. Same symptom as before, one layer further in.

Enumerating synonyms loses by construction. Every language has more ways to name
a thing than anyone will list, and each miss is indistinguishable from a failed
recording. So each entry now leads with **what the thing is** and demotes the
words to samples, with the prompt saying so outright:

> Each entry below says what the thing IS in the game, then "e.g." and a few
> words a player might use for it. Those words are EXAMPLES, not a closed list.
> DECIDE BY MEANING: a word that is not quoted anywhere but plainly names the
> same piece, feature or action is that kind, and where two kinds are close the
> rest of the sentence decides which.

That last clause is doing real work. «Циркач» is genuinely ambiguous across
`circus`, `acrobats` and `ringmaster` — no glossary settles it, and the noun
alone never will. What settles it is «стоял рядом с тремя тайлами», which only
`ringmaster.tiles` describes. The definitions are what make the rest of the
sentence usable as evidence.

The other half is the exit the model was taking. "If the utterance names nothing
scoreable, return an empty commands array" has two readings — *nothing
scoreable* and *nothing I can name* — and an unfamiliar word pushed it to the
second. Silence is the most expensive answer available here: the player has to
notice the card said "Не расслышал" and speak the whole thing again. A wrong
guess costs one tap on a card they are already reading. The rule now says so:

> Return an empty commands array ONLY if the utterance describes no scoring at
> all. If a score was clearly described but some word is unfamiliar, choose the
> kind whose description fits best rather than returning nothing — every command
> is shown to the player to confirm or edit before it counts.

This does **not** loosen `normalize.ts`. Inventing a *magnitude* is still
rejected outright, because a fabricated number is a wrong score that looks
right. Choosing a *kind* is different: it is visible on the card, priced by
`amountOf`, and one tap from correct.

**Not verified live.** Whether the model actually generalises from these
descriptions is exactly the sort of thing only a real call answers, and none has
been made.

## Vocabulary — two shapes, two budgets

`terms.ts` holds the spoken-term tables (`KIND_TERMS`, `FIELD_TERMS`,
`TOKEN_TERMS`, `COLOR_TERMS`), deliberately **separate** from the display
strings in `i18n.ts`: the UI needs exactly one canonical label per concept,
speech needs every synonym a player might actually say ("трактир" and
"таверна", "щит" and "герб"). Reusing the display strings would quietly
narrow what the models can hear. `terms.ts` also stays free of value imports
from `i18n.ts` for the same DOM-free-Worker reason as `Lang` below.

It has **two** consumers: `vocabulary.ts` below, for STT, and `prompt.ts`, for
the extraction model (see the section above — it had only the first for a while,
and a perfectly transcribed utterance extracted to nothing as a result).

`vocabulary.ts`'s `buildVocabulary(ctx)` walks the same content — player
names, then gated expansion/field/token nouns, then the color words of the
swatches in play (see *The color word* above — a custom color has no word to
push here, and a color two players share is not in play), then base-game
nouns — into two different shapes, because the two STT providers' vocabulary
mechanisms consume text differently and have different budgets:

| Provider | Mechanism | Budget | On overflow |
|---|---|---|---|
| Deepgram Nova-3 | `keyterm` (real term boost) | 500 tokens | drops from the **tail** |
| Whisper | `initial_prompt` (soft decoder conditioning) | 224 tokens | keeps only the **trailing** 224 — silently |

`orderedTerms` emits content in **descending** priority (player names first,
base-game nouns last — the models already have strong priors for "дорога" and
"город", so those are the cheapest thing to lose). `buildVocabulary` uses that
list two ways:

- `terms` (Deepgram) keeps the list as-is and stops appending once the next
  term would exceed 500 estimated tokens — so it naturally keeps the head and
  drops the lowest-priority tail.
- `prompt` (Whisper) **reverses** the list to ascending priority, joins it
  into one sentence, and trims from the *front* until the sentence fits in
  224 tokens — because Whisper discards whatever came first on overflow. Emit
  ascending, trim from the front, and the highest-priority terms are always
  the ones nearest the end that survive.

Both directions are exercised in `vocabulary.test.ts`; getting the Whisper
direction backwards would silently discard exactly the names and nouns that
matter most, while looking correct in every case that never overflows the
budget. `estimateTokens` has no real tokenizer to call at the edge, so it
approximates (2.5 chars/token for Cyrillic, 4 for Latin) and deliberately
over-counts so the cap is never breached in practice even though the estimate
is inexact.

## Normalization — the safety net (`src/voice/normalize.ts`)

`normalizeCommands(raw, state)` is pure, total, and never throws — it treats
every model output as hostile, because it is fed one. For each raw command it:

- rejects anything that isn't a plain object, or whose `kind` isn't one of
  `activeKinds(expansions)` (`bad-shape`) — defense in depth; the schema
  should already prevent this;
- requires a non-empty `players` array and maps every ref back to a real
  player id via `playerRefs(state)`, rejecting on any unknown ref
  (`unknown-player`) or an empty array (`no-player`); a ref repeated within
  one command (`['p1', 'p1']`) is deduped to score that player once — the
  same precedent as `copyEntry`'s target-id dedup elsewhere in the app;
- for each field `activeFields` says belongs to this kind: uses the supplied
  value if it type/range/enum-checks, defaults `completed` from
  `!state.endgame`, defaults everything else from the field's own `default`,
  or rejects as `missing-field` if there is none (see above);
- for a `token`-effect kind, builds a `TokenDelta` and dispatches no amount —
  tokens move a counter, they never score;
- for a scoring kind, computes `amount` via `amountOf(desc)` — which calls
  straight into `scoring.ts` (`scoreRoad`, `scoreCity`, `scoreCloister`,
  `scoreField`, `scoreCastle`, `scoreMessage`, `scoreCircus`, `scoreAcrobats`,
  `scoreRingmaster`, `applyMagic`, the fairy bonus constants) — **the LLM
  never computes points.** It names what happened; `scoring.ts` stays the
  single source of truth for what that's worth, exactly as it is for every
  other scoring path in the app (`ScoreModal`, the reducer, the room sync).
  Two belt-and-braces checks close the loop: a non-finite `amount` is
  rejected (`bad-shape`) and a zero `amount` is rejected (`out-of-range`),
  since `addScore` silently no-ops on zero and an accepted zero row would
  look applied while doing nothing.

`amountOf` is exported on its own so `VoiceConfirmModal` can rescore an edited
row through the *exact same path* — a row can never show a stale total after
an inline edit.

This is where the historical bug lived: before the field-spec `default` fix
above, a fully schema-compliant response that omitted a magnitude flowed
through as `undefined` into e.g. `scoreRoad`, produced `NaN`, and sailed past
the only guard that existed at the time (`amount === 0`, which `NaN` never
satisfies) straight into the score log. `RejectReason` gained `missing-field`
as a result — a fifth reason beyond the plan's original four
(`unknown-player`, `no-player`, `bad-shape`, `out-of-range`), specifically so
a command that's well-formed but missing its magnitude is distinguishable
from one that's malformed.

### Why the magnitudes are not all called `value`

Every kind names its amount differently — `tiles`, `surrounding`, `cities`,
`points`, `value`, `count`, `meeples`, `amount` — and the obvious simplification
is to collapse them into one field. It is worth being clear about why that is
not free.

**These names are not chosen for the model.** They are `ScoreDescriptor` keys.
`normalize.ts` builds the descriptor by spreading the validated values
(`{ kind, ...values }`), so the voice field key *is* the descriptor key, read by
`scoring.ts`, `amountOf`, `formatDescriptor` in both languages, `storage.ts`'s
migrations and both scoring UIs. Collapsing them means either renaming across
all of that — and `{kind: 'city', value: 4, pennants: 2}` is a worse log entry
than `tiles`, because *value of what?* — or adding a per-kind alias table, which
is a second hand-maintained mapping of exactly the sort `VOICE_KINDS` exists to
avoid.

**What the variety buys** is redundancy. A model that emits `surrounding: 6` has
had to commit to a monastery-like kind to reach for that word; `value: 6` says
nothing and gives a wrong `kind` no second chance to show itself.

**What it costs** is the model reaching for the wrong word — measured:
«Никита закрыл город на четыре клетки» came back as `{kind: "city", count: 4}`,
`count` being the acrobats/token word. Kind, player and number all correct, and
`missing-field` threw the whole thing away.

So the cost is paid off directly rather than by renaming. A magnitude wearing
another kind's magnitude name is recovered, under three conditions that keep it
a repair rather than a guess: the kind must be missing exactly one whole-number
magnitude, exactly one stray key must qualify, and that key must be a magnitude
word some kind actually uses — `{kind: "road", foo: 5}` stays rejected. The
value still faces its target field's range check, and the row is still shown on
the card. This repairs a **label**, which is why it does not contradict the rule
against inventing a magnitude: the number was spoken, only its name was wrong.

## The Worker endpoint (`src/server/voice.ts`)

`POST /api/voice`, routed in `src/server/index.ts` ahead of the static-asset
fallback, alongside `/api/room/<code>` and `/api/club/<code>`.

1. **Method + rate limit by `CF-Connecting-IP`**, via the `VOICE_LIMITER`
   Rate Limiting binding keyed `ip:<addr>` (30 requests / 60s) — permissive
   by design, and per-colo and eventually consistent as a result, so this is
   a cost guardrail against a stray script, not the security boundary. It
   runs first purely because it is the cheapest check available, ahead of
   even reading a credential.
2. **Read and check the club credential**, before the body is ever touched
   — see *Access*, above, for the full shape of this. A malformed or missing
   `?club=`/`Authorization` pair is a `401` for the price of a string
   comparison; a well-formed pair goes to one `authorizeVoice` RPC against
   the named `Club` object, which is the actual boundary (`401` stale token,
   `403` a real token on a club `VOICE_CLUBS` doesn't list).
3. **Rate limit again**, same `VOICE_LIMITER` binding, now keyed
   `club:<code>` — once a caller is known to hold a real club's token, the
   club is the unit worth bounding, not the NAT address a whole table of
   phones might share.
4. Parse the `multipart/form-data` body (`audio` blob + `context` JSON
   string); reject a body missing either, an empty `players` array, or audio
   over **1 MB** (`MAX_AUDIO_BYTES`) — the client caps recording at 15s
   client-side, but the client isn't trusted, so size is re-checked
   server-side.
5. **Transcribe.** `SttProvider` picks `nova3` or `whisperTurbo` by the
   `VOICE_STT` var, overridable per-request with `?stt=nova3|whisper` (the
   bench uses this to force either arm). `?vocab=off` is a bench-only escape
   hatch that hands the provider an empty `{ terms: [], prompt: '' }` instead
   of skipping the call — the only way to measure whether the vocabulary
   layer changes anything without also changing which code path runs.
6. **Extract commands.** `env.AI.run(LLM_MODEL, { messages, response_format:
   { type: 'json_schema', json_schema: buildResponseSchema(ctx) } })`, then
   pull JSON out of `choices[0].message.content` (an OpenAI-style chat
   completion, since Workers AI's generated return type for this model is a
   union of several shapes and this is the one that applies to a `messages`
   input with no streaming).
7. Return `{ transcript, unsure, commands, meta: { stt, sttMs, llmMs } }`,
   unvalidated — validation is `normalizeCommands`'s job, on the client.

Each leg (STT, LLM) gets its **own** `AbortSignal.timeout(10_000)`, wired
directly into that leg's `env.AI.run` call — a deliberate fix over two real
defects in the plan's original code. First, its one `AbortSignal` was only
ever used to lose a `Promise.race` around the STT call; it was never passed
into `env.AI.run` at all, so a timed-out call kept running upstream and kept
billing regardless of the race losing. Second, the LLM call had no timeout of
any kind — not a shared, reduced one, but none — so the `504` the spec
promises could never actually fire on that leg.

**The model's reply is read tolerantly.** `strict` is off on the
`json_schema` response format — OpenAI's strict mode demands
`additionalProperties: false` plus every property in `required`, which the
flat command schema exists precisely to avoid — so the `{"commands": […]}`
envelope is a hint the model may ignore, and gpt-oss-20b does: for «Никита
закрыл город на четыре клетки» it returned the bare array
`[{"kind":"city","tiles":4,…}]`. The row was perfectly formed; only the
wrapper was missing, and reading just `.commands` discarded a correct answer
as "nothing to score". `commandsFrom` (`src/server/voice.ts`, covered by
`voice.test.ts`) accepts either shape and yields nothing for any third one,
while still throwing on non-JSON so `parse failed` stays a distinct error.

Status codes: `400` bad request, `401` missing, malformed, or stale
credential, `403` a valid token for a club `VOICE_CLUBS` doesn't list, `405`
non-`POST` request, `413` audio too large, `429` rate limited (by IP or by
club), `502` STT/LLM call failed (or the LLM's reply didn't parse as the
expected shape), `504` a leg's 10s budget was exceeded.

## Client hook and components

`src/useVoice.ts` owns microphone permission, recording, and the
`/api/voice` round trip; it is **not** composed into `useGame` — it produces a
proposal, not game state, and `App.tsx` wires the accepted rows to
`game.addScore`/`game.recordTokens`. It's a small state machine (`idle →
recording → uploading → thinking → confirming → idle`, with `error` reachable
from anywhere) built around a `generation` counter bumped on every
start/cancel/dismiss/unmount, so a late or out-of-order response from a
superseded request is provably inert rather than resurrecting a dismissed
proposal.

### The mic needs a secure context — `npm run dev:lan` cannot work

`navigator.mediaDevices` is exposed **only in a secure context**: `https://`,
`localhost`, `127.0.0.1`, `*.localhost`, or `file://`. A private LAN IP is
**not** one of those, so on `npm run dev:lan` (`http://192.168.x.x:5173`) —
the script that exists precisely to test on a phone — the mic API is simply
absent, `getUserMedia` is unreachable, and **no permission prompt can ever
appear**. `start()` checks `window.isSecureContext` up front and reports this
as its own `insecure` error rather than letting the missing API throw a bare
`TypeError` that would be mislabelled "microphone blocked" — advice that sends
the player to un-block a permission the browser never asked for.

To test voice on a real phone, put an HTTPS origin in front of the dev server:

```bash
npm run dev              # terminal 1 — ngrok reaches 127.0.0.1, so no --host needed
ngrok http 5173          # terminal 2 → https://<random>.ngrok-free.app
```

Open the printed HTTPS URL on the device. The tunnel fronts the Vite dev
server *and* the Worker, so `/api/voice` is same-origin and needs no extra
setup.

`vite.config.ts` allowlists `.ngrok-free.app` under `server.allowedHosts` —
Vite rejects any `Host` header it doesn't recognise (an anti-DNS-rebinding
measure; only `localhost`, `*.localhost` and raw IPs pass by default), so
without that entry the tunnel returns a blocked-request page instead of the
app. The leading dot matches every subdomain because a **free ngrok tunnel is
assigned a new random subdomain on every restart**. `cloudflared tunnel --url
http://localhost:5173` works the same way if you add `.trycloudflare.com`.

Remember that every press bills real Workers AI neurons — `env.AI.run` has no
local emulation (see the gotcha in `CLAUDE.md`).

`VoiceButton` is a press-and-hold control: releasing outside the button
cancels. The inside/outside decision is made from live pointer position on
every `pointermove`, captured via `setPointerCapture`, and gated on the
button's own press-active ref rather than on `status` — `status` is still
`'idle'` for the whole `getUserMedia` permission round-trip, so gating on it
would miss a drag-off-and-release that happens while the permission prompt is
still open.

On failure the button renders the reason as a **visible** pill above itself,
not only in `aria-label`/`title`: a touch device has no hover, so `title`
never appears and the entire error vocabulary would otherwise collapse into an
undifferentiated ⚠️. The pill is `aria-hidden` (the button's own label already
carries the text) and `pointer-events-none` (it must not eat a tap meant for
the scoreboard beneath). It is deliberately **not** shown for the offline
case: solo play is fully supported offline, and a standing nag about an
optional feature would be noise.

`VoiceConfirmModal` shows the verbatim transcript (words below 0.6 confidence
underlined — Nova-3 reports per-word confidence, Whisper returns none), one
row per command, a player picker (every player as a color swatch; tapping one
toggles that row's membership, since a feature can be scored jointly), and
inline editors built from `activeFields(kind, expansions)` — the *same*
function the schema was built from, so an expansion that's off can never
surface an editor chip that scores as though it were on. Editing a value
calls `amountOf` again to rescore the row live. Apply dispatches each
surviving row through the existing actions; nothing is committed before that
tap.

The rows are an **accordion**, one open at a time, first row open on mount —
the full-size controls are much taller than the chips they replaced, and
expanding every row at once would bury the Apply button on a multi-command
utterance. Apply carries the running total, summed over score rows only.

The editors are the **same controls as the scoring sheet**, shared through
`src/components/ScoreFields.tsx` (`NumberField`, `Toggle`, `SegmentedField`),
so "Tiles" looks and behaves identically however a player reached it. They are
driven by the same `activeFields` the schema was built from, which means a
`token` row needs no special case: `VOICE_KINDS.token` already declares a
good-selector and a count, so the generic loop renders them — closing the
former limitation that a mis-transcribed token row could only be deleted and
re-said. Design: `docs/superpowers/specs/2026-08-10-voice-confirm-score-ui-design.md`.

## Auto-apply, the waveform, and the bigger mic

Four more slices, shipped 2026-08-11 as a set of client-only changes on top of
everything above — none of them touch `/api/voice`, the JSON Schema, the
prompt, or `src/voice/`'s pure core. Design: `docs/superpowers/specs/
2026-08-11-voice-improvements-design.md`; plan: `docs/superpowers/plans/
2026-08-11-voice-improvements.md`.

### Auto-apply: skipping the card

`VoiceConfirmModal` is the default, but it is now skippable.
`src/voiceSettings.ts`'s `useVoiceAuto` reads and writes a single
device-local flag, `carcassonne-companion:voice-auto` in `localStorage`,
surfaced through `App.tsx`'s header menu as **🎙 Apply voice instantly**,
rendered under the same gate as the mic itself (`game.club?.voice`, and not
finished) — a club without the entitlement gets no switch for a capability it
doesn't have. The pure `parseVoiceAuto(raw)` treats only the literal `'on'`
as enabled: absent, empty, or a value from some older or future shape of the
flag all read as off, because this switch removes the last human look before
a spoken sentence changes scores, and the safe reading of anything unexpected
is "keep asking." It mirrors the per-device sound preference in
`useMessageAlerts` for the same reason: a *synced* flag would let one player
in a room disarm every other player's confirmation card, and nobody
consented to that by flipping their own.

When it's on, an effect in `App.tsx` watching `voice.proposal` dispatches the
moment a proposal lands — `VoiceConfirmModal` is never rendered at all — by
calling `applyVoiceRows`, the exact function the card's own Apply button
calls. That sharing is the point: the two paths cannot dispatch differently,
because they are the same code walking the same rows through
`game.addScore`/`game.recordTokens`. Rows `normalize.ts` already rejected are
simply absent from `proposal.commands`; rows that price to zero (`isZero`,
also shared with the card) are filtered out immediately before the call.
Both kinds vanish **silently** — no toast, no count, nothing — and the score
log is the only feedback: a row that lands there is a row that was applied,
and it now eases in rather than appearing mid-frame (see *the score log*,
below). An `appliedProposal` ref keyed on the proposal object itself keeps a
second run of the same effect from double-dispatching.

This now covers token awards too. `recordTokens` fans its delta into one
`amount: 0` log entry per token type, so an auto-applied "Насте бочка вина"
lands as a visible row that eases in like any other, and cancelling that row
hands the tokens back. That closes what used to be an *undo* gap as much as a
feedback one: the Goods form's `NumberField` still clamps at `min = 0`, so
there is no negative delta even in principle, and before the log carried
tokens a mis-heard award was permanent short of a full `resetScores`. With
Traders & Builders a stray token can flip a majority worth real points at game
end, which is what made it worth fixing.

### The waveform: `useVoice` owns the analyser because it owns the mic

The recording pill's live bars come from a `Uint8Array`, an `AnalyserNode`
and an `AudioContext`, all living inside `useVoice.ts` rather than inside
`VoiceWave.tsx` — because the analyser has to tap the same `MediaStream` the
recorder itself is reading, and `useVoice` is what already owns that stream.
`attachAnalyser(stream)` runs immediately after `getUserMedia` resolves, and
only past the point where a cancelled-during-the-permission-prompt press
bails out, so a press that never becomes a real recording never gets an
`AudioContext` either. It builds an `AudioContext` (falling back to
`webkitAudioContext`), resumes it — iOS Safari has been known to hand back a
suspended context even for a stream source, a workaround with no phone yet to
confirm it against, see *what's unverified* below — sets `fftSize: 512` on
the analyser, and connects the stream through it.

The whole graph is **best-effort**. Every step sits inside one `try`; on any
failure — no Web Audio API, a refused `AudioContext`, a throw from
`createMediaStreamSource` — `analyser.current`/`levelBuf.current` stay `null`,
and a context that was constructed before the throw is closed inside the
`catch` rather than left to leak with nothing holding a reference to it.
`getLevel()` (also on `useVoice`) reads a `null` analyser as `0`
unconditionally, so a failed graph draws a flat, silent pill rather than
breaking the one thing the player actually asked for — the recording itself.
Teardown happens in two places on purpose: inside `cleanup()`, which every
path that ends a recording calls, and again inside the hook's unmount effect,
because a component can disappear mid-recording — navigating away, a room
disconnect — without `cleanup()` ever running.

`getLevel` is **polled**, not subscribed to. `VoiceWave.tsx` samples it on a
plain `setInterval` at `PERIOD = 70`ms (~14Hz) rather than reading it once per
`requestAnimationFrame` or wiring a subscription, because a subscription
would drive re-renders at the audio graph's own cadence — and `VoiceWave` is
deliberately the *only* thing that re-renders at that cadence. It is split
out of `VoiceButton` for exactly this reason, so the button, `App`, and the
whole scoreboard beneath stay untouched while the pill redraws roughly
fourteen times a second. The pure exported `rmsLevel(samples)` (in
`useVoice.ts`) computes RMS over the *time-domain* bytes, not the frequency
bins — the measure that actually tracks how loud a voice is — re-centring
each byte from `getByteTimeDomainData`'s 0–255 range (128 = silence) to ±1
before squaring, then applies a fixed `LEVEL_GAIN = 3.5` before clamping to
`[0, 1]`: ordinary speech at arm's length sits near 0.1 raw RMS, which would
draw as a flat line without the gain.

### Hit-box inflation: scaling the cached rect, not re-reading it

The mic button grows to `scale-125` (`RECORDING_SCALE`) while recording, so
the box the player is actually pressing is 25% bigger on screen than
`getBoundingClientRect()` would report — the CSS transform changes paint, not
layout. `VoiceButton` reads the rect **once**, at `pointerdown`, before the
recording transform applies, and the pure exported `hitBox(rect, scale)`
inflates it about its own centre — the transform's origin — rather than the
button re-reading `getBoundingClientRect()` on every `pointermove`, a layout
read on a handler that can fire dozens of times over one press. The same
cached, inflated box is what the drag-off/drag-back decision is tested
against for the whole press, including while cancel is armed and the button
has visually shrunk back to `scale-100`: the hit region stays a little larger
than what's drawn for that stretch, which errs toward "stay inside" — the
forgiving direction for a gesture whose entire purpose is "let go if you said
the wrong thing."

### The score log eases a new row in

`useFlipList` (`src/components/useFlipList.ts`) was pulled out of
`Scoreboard.tsx`, where it already drove the player cards' debounced
re-rank, and is now also handed the score log's row ids — one FLIP
implementation shared verbatim rather than a second twenty-line copy in the
same file. A newly-applied command's row fades in from just above its
resting place while the rows already in the log glide down to make room, on
both the player-card reorder and the log's newest-first insert.

It skips animating entirely whenever `document.visibilityState === 'hidden'`.
`requestAnimationFrame` never fires on a hidden document, and the FLIP
"invert" step here is only ever undone from inside an `rAF` callback — so
animating on a page the browser has frozen (a backgrounded tab, an inactive
PWA) could strand a row at `opacity: 0`, genuinely invisible, waiting on an
`rAF` callback a frozen page may never deliver. There is nothing to animate
for someone who isn't looking, so the hidden case skips straight to the
bookkeeping and lets the *next* visible change animate instead.

### The busy state spins, and the button stays a microphone

While the clip is uploading or the model is thinking, an arc traces the
button's rim — an absolutely-positioned `inset-0` circle whose top border is
the only one painted, spun by `motion-safe:animate-spin`. It replaced a
static `…`, which at 56–80px read as a typographic accident rather than as
activity. The 🎙 stays underneath at 40% opacity: the button should still
look like the thing it is while it works, and swapping the glyph out made it
briefly unrecognisable.

`motion-safe:` rather than an unconditional spin, because an endless
rotation is the archetypal thing `prefers-reduced-motion` exists to
suppress. Under that setting the arc still renders — static, but plainly a
state change — and `aria-label` carries `voiceThinking` for anyone who sees
neither.

One knock-on worth knowing: the button is `disabled` while busy, and the
`disabled:opacity-40` that used to sit in its class list would have taken
the spinner down to 40% along with everything else. Dimming is now
conditional on `disabled` (the offline case, where fading correctly says
"unavailable") instead of on the DOM attribute, so the busy case keeps full
contrast and dims only the icon. Both reasons still disable the button —
only the fading differs.

### Haptics, and why iOS probably feels nothing

`src/haptics.ts` is a four-entry pattern table plus one guarded `haptic()`.
The voice button fires it at four moments: the mic actually opening, the
finger crossing the button's edge in either direction, a release that
commits a clip, and a failed attempt (the only multi-pulse pattern — a
failure should feel different from a success, not merely longer).

Two of those are deliberately *not* where they look like they should be.
The start tick fires on the transition into `status === 'recording'`, not
from `pointerdown`: the press leads the microphone by a whole permission
round-trip, so buzzing on touch would promise a recording the browser may
then refuse. And the commit tick is gated on `recording`, so a tap too short
to have opened the mic — under `MIN_MS`, sending nothing — stays silent
rather than confirming a clip that does not exist.

`haptic()` swallows everything. `navigator.vibrate` is **absent on iOS
Safari**, so a no-op is the normal path here rather than an error worth
reporting; support there has been reported and contradicted more than once,
and the one known polyfill drives off a real `click`, which this
press-and-hold button never generates (it `preventDefault`s `pointerdown`).
The API is also spec'd to throw in some engines. Since this runs from inside
the handlers that own the gesture, a throw escaping would abort the press
and cost the player their recording — which no missing buzz justifies.
`src/haptics.test.ts` pins exactly that: absent `vibrate`, absent
`navigator`, and a throwing `vibrate` all have to stay silent.

## Why `Lang` lives in `src/lang.ts`

`src/lang.ts` exports nothing but `export type Lang = 'en' | 'ru'`. It exists
because a **type-only import still pulls the whole target file into `tsc`'s
type-check program** — `import type { Lang } from '../i18n'` is erased from
the bundle at runtime, but `tsc -b`'s program still has to load and check
`i18n.ts` to resolve the type, and `i18n.ts` imports React and assumes DOM
globals exist. `src/server/voice.ts` needs `Lang` (via `VoiceContext`) and is
part of the Worker's DOM-free build, so that one type-only import was enough
to drag React and DOM types into a build that must never see them. `i18n.ts`
now imports `Lang` from `src/lang.ts` and re-exports it, so every existing
call site is unaffected. This was caught in review, not in design — see
`.claude/voice-assistant/PROGRESS.md`.

## The provider bench (`scripts/voice-bench.ts`)

Not part of `test:run` — it costs real money per run and needs the network. It
does **not** need a deploy: `VOICE_BENCH_URL=http://localhost:5173` points it at
`npm run dev`, which serves the same Worker. `env.AI.run` still reaches the real
account from `wrangler dev` — there is no local emulation and never was — so a
local run bills exactly like a production one. While `/api/voice` lives on a
branch this is the *only* way to run it: the default base is the deployed
production Worker, where the endpoint does not exist.

### It compares the extraction step, not the STT provider

The design planned a three-way STT comparison (nova-3 ±vocabulary, whisper).
**That question was settled by a refusal, not by the bench**: Deepgram rejects
`keyterm` for `language=ru`, so nova-3 runs this app's second language with no
vocabulary biasing at all, and Whisper — which takes the vocabulary through
`initial_prompt` — is the default. Benchmarking the arm that cannot use the
vocabulary against the arm that can, on Russian, measures a decision already
made.

So the arms are now **extraction** arms, and STT is held fixed. Two phases,
because mixing the two makes both answers worse:

1. Each clip is transcribed **once** with `?stt=whisper&llm=off` and cached in
   `fixtures/audio/.transcripts.json`, keyed on the recording's filename and
   byte length. `VOICE_BENCH_INPUT=said` skips this phase entirely and feeds the
   arms each fixture's written line instead — which is the default until every
   fixture has a recording, so the models can be compared before a microphone is
   involved.
2. Every arm parses that same text, posted as `text=` instead of audio.

A `said` run is deliberately labelled as one, on the banner and on every totals
line, because that line is the sentence as *intended* — punctuated, correctly
spelled, every word present — and a real transcript is not. It settles whether
an arm can follow the schema at all, whether it fences its JSON, and how the
arms compare on latency. It does not settle accuracy.

Identical input across arms, so a difference is the model rather than a coin
flip in STT — and a prompt change costs only the parsing leg to re-measure,
which matters when the prompt is what keeps changing.

| Arm | Model | |
|---|---|---|
| `20b-low` | `@cf/openai/gpt-oss-20b` | **production**: `reasoning_effort: low` |
| `glm-flash` | `@cf/zai-org/glm-4.7-flash` | thinking **off** |

Also allow-listed: `20b-low-t0`, `20b-medium`, `20b-high`, `120b-low`,
`120b-medium`, `glm-flash-think`.

**`glm-flash` is one hypothesis: that this task no longer needs reasoning.** The
prompt now carries every kind's definition, every field's meaning and the spoken
vocabulary — the work of *deducing* what «циркач» might be has been moved into
the prompt, and what is left may be lookup. If a non-reasoning pass matches the
baseline, the reasoning budget gpt-oss spends is buying latency and nothing
else. `glm-flash-think` exists so "thinking off" is measured rather than
asserted.

**Two models have been benched and dropped, both with numbers.** `@cf/qwen/qwen3-30b-a3b-fp8` scored 4/14 and then 0/3 on a
re-run. It was worth re-testing because it is the **cheapest** model on the
account by input price ($0.051/M against production's $0.200) and because
*accurate but too slow* and *inaccurate* are different verdicts — so it ran on
its own 25s budget rather than against a wall of 504s. Both questions came back
negative, and a third one nobody had asked came back too: with no way to bound
its reasoning it spent 524 output tokens in one run and 965 in the next, against
GLM's 63–95, landing at $0.27–$0.42 per thousand calls. Dearer than GLM
throughout, and dearer than production on the second run. **An unbounded
reasoning budget is not only slow — it is a price that will not hold still**,
which is a better argument against it than the accuracy was. Removing it also
removed the only second request shape here: Workers AI's legacy JSON mode takes
the bare schema where the OpenAI-compatible models take the envelope.

`@cf/google/gemma-4-26b-a4b-it`: 4/14 with two 504s, and its failures were
*degenerate* rather than wrong — eight identical `cloister` rows for a road
utterance, `message points: 100` for a circus one. It took the request shape
fine; it could not do the task.

`LLM_ARMS` in `src/server/voice.ts` is an **allow-list**, because `/api/voice`
is open and unauthenticated and a pass-through `?llm=` would make it a proxy
for every model on the account. An unknown key is a 400 naming the real ones —
a typo that silently ran production settings would have the bench compare a
model against itself and report it as a tie.

Every arm's model takes the **same** request shape, which is what keeps an arm
a parameter set rather than a second code path. That is checked, not assumed:
the generated `worker-configuration.d.ts` gives GLM and Gemma
`ChatCompletionsInput`, which the same file defines as *exactly*
`ChatCompletionsMessagesInput` — gpt-oss's own. Qwen3 does not qualify; it has
its own legacy input type, which is the second reason it is absent.

The reasoning switches are per-family and mutually irrelevant, so each is sent
**only** by the arms that set it — `reasoning_effort` (gpt-oss) and
`chat_template_kwargs.enable_thinking` (GLM). The generated types document the
latter as "Whether to enable reasoning, **enabled by default**", so an arm that
means "no thinking" must say `false` rather than stay silent, or it would be
reasoning without saying so. A parameter sent to the wrong family is at best ignored and at worst
rejected, and a rejection would read as the model failing the task rather than
the request being malformed.

### A fenced reply is not a failed one

Adding two non-gpt-oss arms made `commandsFrom` tolerant of two more wrappers:
a leading `<think>` block, and a markdown ```` ```json ```` fence. Neither is
hypothetical — a leaked think block is the documented risk that helped push
Qwen out, and a fence is the commonest way an instruct model answers "reply
with JSON" when the schema is a request rather than a constraint, which is what
must be assumed while nothing confirms Workers AI enforces `strict`.

The stakes are highest for a bench arm: a model that produced a perfectly
correct command list inside a fence would be recorded as `parse failed` and
read as unable to do the task at all. That is the wrong conclusion to draw from
three backticks.

It stays narrow on purpose — only a *leading* think block and an *outer* fence.
It does not hunt for JSON inside prose: a reply that needs that ignored the
schema, and that is a real result about the model, not noise to clean up until
the bench reports a pass.

`temperature` is an arm rather than a decision. Pinning it to 0 for a pure
extraction task is the obvious guess, and the obvious guess is exactly what a
bench is for — production keeps the model's own default until there is a
measurement.

### What a call actually costs, and which cheaper models could take it

The request is **input-dominated**: the system prompt is ~1714 tokens for a
full-expansion Russian context and the reply is a couple of commands. So the
input rate is what decides the bill, not the headline model size — and a
reasoning model's thinking is billed as *output*, which is why `meta.usage`
reports `in` / `out` / `cached` from the provider rather than being estimated.
The bench prints per-call averages for each arm.

Priced against production (`gpt-oss-20b`, $0.200/M in, $0.300/M out):

| model | $/M in | $/M out | why not |
|---|---|---|---|
| `granite-4.0-h-micro` | 0.017 | 0.112 | legacy `AiTextGenerationInput`; absent from Cloudflare's JSON-mode list; micro-class against 1714 tokens of rules; Russian not documented |
| `llama-3.2-1b-instruct` | 0.027 | 0.201 | the same, more so |
| `llama-3.2-3b-instruct` | 0.051 | 0.335 | the same; Llama 3.2 does not list Russian |
| `qwen3-30b-a3b-fp8` | 0.051 | 0.335 | **benched: 4/14 then 0/3.** Cheapest input price on the account, and it still came out dearer — 524–965 output tokens of unreachable reasoning |
| **`glm-4.7-flash`** | **0.060** | 0.400 | **already an arm** — 3.3× cheaper input |
| `gemma-4-26b-a4b-it` | 0.100 | 0.300 | benched 4/14 with two 504s |
| `llama-3.1-8b-instruct-fp8` | 0.152 | 0.287 | legacy shape; Russian not official |
| `llama-4-scout`, `llama-3.3-70b`, `mistral-small-3.1`, `gpt-oss-120b`, `glm-5.2` | 0.27–1.40 | — | all dearer than production |

Three filters knock out nearly everything below `glm-flash`: **Russian**, which
Llama 3.1/3.2 do not officially support and Granite does not document;
**structured output**, since Cloudflare's JSON-mode page lists nine models and
none of the cheap ones are among them; and **capacity**, because 1714 tokens of
per-kind field tables and eight behavioural rules is not a 1–3B workload.

So the cheapest genuinely viable option is one already in the bench — and the
two rows that looked worth trying have since been tried. Gemma and Qwen were
both benched and both dropped, Qwen despite the cheapest input price here: a
price per *input* token is not a price per call when the model chooses how much
output to spend. The larger lever is not the model at all — it is the prompt, which is billed on **every**
command and is the same text all game.

**Prompt caching does not help the bill here.** Workers AI does prefix-cache by
default for some models, and `AiOptions.extraHeaders` could carry the
`x-session-affinity` header that raises the hit rate — but neither
`gpt-oss-20b` nor `glm-4.7-flash` lists a discounted cached-input price
(`glm-5.2` and the Kimi models do). It would buy latency, not money.

### Both sides go through `normalizeCommands`

The bench compares **what the app would do** — which score it applies to whom —
not the JSON the model happened to type. That is not a refinement; the first
live run scored six false failures without it. gpt-oss answered ru-06 with
`{…, inn: true, magic: "none"}` where the key said `{…, inn: true}`: the same
command, one defaulted field written out rather than left off. Three of the
three arms' totals were wrong.

Hand-patching a defaults table into the bench would have re-created
`VOICE_KINDS` in a file nothing type-checks. Instead `voice:bench` now bundles
through **esbuild** (already present as a Vite dependency) rather than
`node --experimental-strip-types`, which could not resolve the app's
extensionless imports. Every equivalence `normalize.ts` already knows comes
free and cannot drift: defaulted fields, `null` as "not given", `completed`
from the endgame flag, a monastery's derived completion, the pig cleared off a
barn, a repeated player ref.

It also means a row the app would **reject** counts as a row the model did not
produce, which is the honest reading — an unscoreable command is not a partial
answer. Rejections are printed with their reason, so `missing-field` on a
`{kind: "circus", tiles: 4}` reads as what it is.

Order-insensitivity holds on **two** axes — which order several commands come
back in, and which order several players are named *within* one command — so a
semantically identical reorder is never scored as wrong. Word error rate is
reported once per clip in phase 1, where it belongs now that every arm shares
one transcript.

**A run trips this app's own rate limiter.** `VOICE_LIMITER` allows 30 requests
per 60s per IP, so the bench backs off and retries on a 429 rather than
recording the guardrail as a model failure.

**`meta.promptChars` is a staleness check, not a statistic.** Nearly every fix
here is a prompt edit measured by re-running the bench, and a long-running
`npm run dev` serving a prompt from before the edit is indistinguishable from a
model that ignored it — the arm answers exactly as it did last time. It is
reported on the `?llm=off` path too, which spends nothing, so confirming what
the server is actually running costs one free request.

Two real bugs were found in the plan's own reference bench code during
review (not merely inherited assumptions, but bugs that would have biased the
comparison): the original `matches()` was not order-insensitive within a
command's `players` list (a false negative on a correct reorder), and the
original `wer()` already lowercased both sides but never stripped
punctuation, which would have systematically inflated Nova-3's measured error
rate relative to Whisper — rigging the very comparison the bench exists to
make, against the provider the design actually recommends.

### Three more, found while writing the answer key

The same class of bug, each one a way for the instrument to lie:

- **Every clip declared no format.** `new Blob([bytes])` has an empty `type`,
  and `src/server/voice.ts` forwards `audio.type` to the model as
  `contentType` unchecked. The bench now derives it from the file extension,
  and resolves clips by **basename** so whatever container the phone produced
  drops in without editing the answer key.
- **The number-word fold.** nova-3 runs with `numerals: true` and returns «4»;
  Whisper has no equivalent and returns «четыре». However `said` was written,
  one arm ate a substitution on nearly every fixture for a correct
  transcription — on WER, half of what the bench compares.
- **`null` and an absent `completed` scored as wrong answers.** Strict-mode
  Structured Outputs express optionality as a nullable type, so `null` *is*
  "not given"; and `completed` mid-game is equally correctly said as `true` or
  as silence, since `normalize.ts` derives it from the endgame flag. Both are
  now resolved on both sides before comparison.

A **preflight** also lists every missing or unrecognised clip and exits before
the first call, rather than discovering the eleventh one after ten paid ones.

### The answer key is checked by `test:run`

`src/voice/fixtures.test.ts` pushes every `expect` row through the real
`normalizeCommands` under its own fixture's context, and rejects any field the
schema would not have offered there. A typo in the key is otherwise the most
expensive kind available: it survives a recording session and a paid run, and
what it produces at the end is a MISS that looks like a model failure.

## What's unverified

This feature **is deployed, and off**. What that does and does not prove is the
whole point of this section: the gate has been exercised in production, nothing
behind it has. Earlier live requests came from a dev tunnel, which resolved a
few questions and left the rest open. Concretely:

- **Resolved: the deploy itself, and the refusal path.** Merged to `main` and
  auto-deployed 2026-08-11 with `VOICE_CLUBS` unset. Verified against
  `https://carcassonne.gankin.xyz` immediately after: `POST /api/voice` with no
  credential → `401`, with `?club=NOPE` and a bogus bearer → `401`, `GET
  /api/voice` → `405`, and the app shell still `200`. This is also the proof
  that dropping the `secrets.required` declaration worked — the build would
  have failed outright with an unset required secret, and instead it succeeded
  and the endpoint fails closed exactly as `voiceClubs()` promises. It proves
  nothing whatsoever about the paid path, which no production request has yet
  reached.
- **Unverified: the ransom command, end to end.** The pure half is covered —
  schema, prompt, `normalizeCommands`, and the ru-15 fixture all run on every
  `test:run` — but no model has ever been asked to produce one, so whether
  gpt-oss actually reads «выкупил мипла **у** Кристины» as payer-then-captor
  rather than two scorers is exactly the kind of question only the bench
  answers. The confirmation card's ransom row is likewise unexercised: the card
  cannot be reached without a mic, and no mic renders while voice is dark. The
  scoring sheet's half of the same shared control *has* been driven in a
  browser, which is some evidence for the picker but none for the row around it.
- **Resolved: `audio.body` must be a `ReadableStream`, not an `ArrayBuffer`.**
  The binding types it as the far looser `body: object`, so `await
  audio.arrayBuffer()` type-checked and then failed schema validation at
  runtime with `AiError: 5006: required properties at '/audio' are
  'body,contentType'` — reporting the property as *missing* rather than
  wrongly typed, which made it read as a malformed request. Both providers now
  pass `audio.stream()`. Cloudflare's own example passes `(await
  fetch(url)).body`.
- **Resolved (as not-a-problem): `language: 'ru'`.** Nova-3 supports Russian
  and accepts the plain `ru` code; `multi` is only needed for code-switching.
- **Resolved: `"secrets": { "required": [...] }` types the secret, but the
  declaration was removed anyway.** Declaring `VOICE_CLUBS` that way (rather
  than under `"vars"`, which would check it into the repo) was a bet that
  wrangler 4.105.0 would generate an `Env` member for it, and it does — `npx
  wrangler types` put `VOICE_CLUBS: string` straight into
  `worker-configuration.d.ts`. The declaration still came out, because the
  same field also makes an unset secret **fail** `wrangler deploy`, which on an
  auto-deploying `main` means an optional feature can take down deploys of the
  whole app. Both throw sites in `wrangler-dist/cli.js` are gated on
  `config.secrets?.required` (`addRequiredSecretsInheritBindings` returns early
  when the list is empty), so removing the entry removes the failure mode
  entirely. The fallback the original bet was trying to avoid — a hand-written
  declaration — is now the deliberate mechanism: `src/server/env.d.ts`.

  Regenerate deliberately rather than assuming the checked-in file is current.
  It had already drifted once before this work touched it — `VOICE_STT` was
  still typed as the literal `"nova3"`, from before the STT default switched to
  `whisper` — and `npx wrangler types` is not wired into `npm run build`, so
  nothing catches that kind of drift automatically. The committed
  `worker-configuration.d.ts` is now the version a machine **without**
  `.dev.vars` generates (no `VOICE_CLUBS` member); a regeneration on a machine
  that has one will re-add it, which is harmless churn that still compiles.
- **`keyterm` is sent as an ARRAY, and that is unverified.** Deepgram's
  keyterm page says to boost multiple terms you *repeat* the parameter
  (`?keyterm=A&keyterm=B`) so each is processed individually; in a JSON body
  that is an array, so `vocab.terms` goes over as-is, one element per term.
  Terms containing spaces are left alone — a space encodes to `%20`, which is
  exactly how Deepgram joins a multi-word phrase. The 500-token ceiling the
  page states is already enforced by `KEYTERM_BUDGET` in
  `src/voice/vocabulary.ts`.

  **This diverges from Cloudflare's schema on purpose.** Their model page and
  the `wrangler types` output both type it `keyterm?: string`, not
  `string[]`, so the call carries a cast and the binding may reject the array
  the way it rejected an ArrayBuffer for `audio.body`. Generated schemas do
  lag real APIs, so this is worth measuring rather than assuming — but it has
  not been measured yet.

  **A refusal naming keyterm is retried once without it.** `language: 'ru'`
  has been observed to fail with `AiError: 8007: The selected Nova-3 model
  does not support keyterm prompting. Model UUID: e8345677-…`. That UUID does
  **not** appear in `wrangler ai models` (Cloudflare's nova-3 is
  `a226909f-…`), so it is Deepgram's own error about its own internal
  variant, relayed through Workers AI — not a Cloudflare-side restriction.
  Deepgram's docs claim keyterm covers "monolingual and multilingual" Nova-3,
  which that contradicts; the untested reading is that "multilingual" means
  `language=multi` rather than a code like `ru`. Since the vocabulary is an
  accuracy optimisation, losing it must never cost the player a transcript —
  hence the single retry, which logs `[voice] nova-3 refused keyterm` so the
  degradation is visible rather than silent.

  Deepgram's legacy `keywords` parameter is not an escape hatch if this
  fails: it covers Nova-2 and earlier, explicitly not Nova-3. The remaining
  route to guaranteed keyterm support would be calling Deepgram directly
  through AI Gateway with a Deepgram key, where the query string is yours to
  build and the parameter can genuinely repeat.

- **No audio clips exist yet.** The answer key is real now —
  `fixtures/voice/expected.json` holds sixteen Russian fixtures, one per
  regression this feature has actually hit, validated against
  `normalizeCommands` on every `test:run`. What is missing is the audio:
  `fixtures/audio/` is empty (and gitignored — these are real voices), so
  `npm run voice:bench` exits at its preflight. Recording is one pass through
  the `said` column in `fixtures/voice/README.md`, ideally on the iPhone the
  app is used from, since that also exercises the unverified `audio/mp4` path
  below. Everything the bench measures is unmeasured until then.
- **Three values in `src/server/voice.ts` are explicit, labeled guesses, not
  measurements** — the three blocking spikes the design called out were
  skipped:
  - **iOS `audio/mp4`.** Safari's `MediaRecorder` can't emit Opus, so it's
    the only container iOS can produce; whether either STT model accepts it
    as-is is unverified — `audio.type` is passed straight through as
    `contentType` with no client-side transcoding. The first live calls came
    from a browser sending `audio/webm;codecs=opus`, so they did **not**
    exercise this path. Deepgram's docs do list M4A/AAC among supported
    formats, which is encouraging but not a measurement.
  - **LLM latency.** The Qwen3 model this replaced took **9701ms** on a
    live one-command utterance — 299ms inside `UPSTREAM_TIMEOUT_MS`, i.e. a
    coin flip from a 504 on every request. `@cf/openai/gpt-oss-20b` with
    `reasoning_effort: 'low'` replaced it for that reason, but its latency
    has not itself been measured yet, and it is also a reasoning model.
  - Related but separate: whether `AiOptions.signal` actually cancels the
    upstream HTTP request server-side, or merely stops the binding from
    waiting on it, is also unconfirmed against a live call — the type
    declares support for it, and it is now wired through, but the effect at
    the moment a timeout fires has not been observed.
- **Nothing has been run end-to-end past STT — but the UI shell around it now
  has had one manual pass, and it matters exactly what that pass did and did
  not cover.** `src/voice/` is Vitest-covered; `useVoice`/`VoiceButton`/
  `VoiceConfirmModal`/`VoiceWave` remain, per this repo's existing convention
  for hooks and components, unverified by any automated test. What the
  convention normally substitutes for that — a manual look — has now happened
  once: in Chrome against `npm run dev`, with the render gate temporarily
  forced open (`state.started && !state.finishedAt`, dropping the
  `game.club?.voice` clause) and that edit reverted before anything was
  committed. That pass established real behaviour, not just read code: the
  md+ mic is 80×80 idle, growing to 100px (`scale: 1.25`) and turning red
  while recording; the pill is always mounted and `aria-hidden`, opening from
  0 to 288px and holding all 28 bars; the clock resets to `0:00` per
  recording and keeps ticking, and its last frame stays on screen so it fades
  out with the pill instead of vanishing mid-collapse; the bars genuinely
  track loudness — 3px at silence, the full 22px maximum when a tone was
  injected straight into the app's own `AnalyserNode` — exercising the
  analyser → `rmsLevel` → bar-height path end to end, short of an actual
  voice; dragging off the button swaps the icon to ✕, drops the scale back to
  1, and cross-fades the bars out for "← Release to cancel"; releasing
  outside cancels cleanly, with no request made and no error shown; and the
  menu toggle sits under the sound row, flips its ✓, persists `on`/`off`
  across a reload, and leaves the menu open. That is genuine coverage of the
  pointer-driven desktop path — and also its limit. The three gaps below are
  not hedging; they are what one desktop Chrome tab structurally cannot
  exercise.
- **Resolved: the narrow-viewport (base 56px) button size.** Measured at a
  414px viewport during the spinner pass — `56×56`, with
  `matchMedia('(min-width: 768px)')` false, against the `80×80` measured
  earlier at 1728px. Both branches of the sizing have now been seen on
  screen.
- **Not verified, visually: the FLIP animations.** The automation tab was
  permanently `document.visibilityState === 'hidden'` for the whole pass
  above — precisely the condition `useFlipList` now skips animating under
  (see *the score log eases a new row in*, above) — so no card reorder and no
  log-entry animation ever actually played during it. That dead end is also
  how the hidden-document skip was found in the first place: it's a fix this
  pass produced, not a gap it merely left open.
- **Not verified: the reduced-motion path.** `prefersReducedMotion()` in
  `useFlipList`, every `motion-reduce:` variant added on this branch, and the
  spinner's `motion-safe:animate-spin` have not been run with the OS-level
  setting turned on — only read, not watched. The spinner is the one worth
  actually checking, since under that setting it degrades to a *static* arc
  and nothing else on screen moves; whether that still reads as "working" is
  a judgement no type-check makes.
- **Not verified: haptics fire anywhere.** No device with a vibration motor
  has run this branch. `src/haptics.test.ts` proves `haptic()` stays silent
  and never throws when `navigator.vibrate` is absent, throwing, or
  unreachable — which is the property that could break the gesture — but
  nothing has confirmed that a real Android device buzzes, that the patterns
  read as ticks rather than as faults at 8–12ms, or that the
  threshold tick fires often enough to be useful without becoming noise when
  a finger hovers on the button's edge. On iOS it is expected to do nothing
  at all (see *haptics, and why iOS probably feels nothing*, above).
- **Not verified against a real microphone, and in particular not on iOS
  Safari.** Nothing in this branch has run against `getUserMedia` outside a
  desktop Chrome permission grant, so whether `AudioContext.resume()`
  actually leaves the context `running` for a stream source on iOS Safari —
  the one browser `attachAnalyser`'s workaround targets — is still exactly
  the guess its own comment says it is.
- **No browser has run the entitlement gate itself.** Whether the mic button
  actually appears for an entitled club and stays absent for solo play and
  for a club that isn't on `VOICE_CLUBS` has not been checked in a browser —
  only by reading the render gate in `App.tsx` and letting `tsc -b`
  type-check it. Three checks remain, none of them run: solo → no mic; a
  club outside `VOICE_CLUBS` → no mic; a club on the list → mic present. The
  manual pass above doesn't move this: it saw the mic by editing the gate
  away, not by satisfying it, so it says nothing about whether the real
  `game.club?.voice` condition ever evaluates true in a browser.
- **No clip has been spoken through the gated endpoint.** The full path —
  hold the mic, speak, get a confirmation card — has not been exercised since
  the gate landed. What has been proven is narrower, and worth stating
  precisely rather than rounding it up: an authenticated `text=` request
  returns `200`, and one authenticated bench call against a single written
  fixture line scored `match=1/1` through the real extraction model. Neither
  of those touches a microphone, `getUserMedia`, or real audio — and neither
  does the manual pass above: no clip was ever sent to `/api/voice`, so no
  Workers AI time was spent and the end-to-end round trip remains exactly as
  unverified as it was before this branch.
- **The two-browser-profile rotation test has not been run.** The design's
  UI recovery story — join a club in two browser profiles, rotate the token
  in one, watch the other report a stale session (`clubSessionExpired`) and
  recover by re-entering the club password — is unverified as a user-facing
  flow. Only the endpoint's behavior after rotation was checked, and only by
  `curl`: the old token 401s, the new one 200s.

A doc that read as though this were battle-tested would be lying. Treat
everything above this section as an accurate description of what the code
does; treat this section as the list of what "does" has not yet been checked
against reality.
