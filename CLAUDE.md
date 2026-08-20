# CLAUDE.md

Guidance for working in this repository.

## What this is

A mobile-first web **companion app for the board game Carcassonne** that tracks
each player's score. Solo play is a pure client-side SPA — no accounts, state in
`localStorage`. Multiplayer rooms (shipped 2026-06) add an optional Cloudflare
Worker + Durable Object layer; solo remains the default. Clubs (shipped
2026-07) add an optional password-guarded roster/history/leaderboard, also
backed by a Durable Object. Bilingual (English / Russian).

## Stack & commands

- **React 19 + TypeScript + Vite 6 + Tailwind CSS v4** (Tailwind via the
  `@tailwindcss/vite` plugin; styles live in `src/index.css` via
  `@import 'tailwindcss'`).

```bash
npm install      # install deps
npm run dev      # dev server (http://localhost:5173)
npm run dev:lan  # dev server exposed on the LAN (vite --host) — test on a phone
npm run build    # tsc -b && vite build  → ALWAYS run before committing
npm run preview  # serve the production build (http://localhost:4173)
npm run test:run # vitest run (one-shot); `npm test` for watch mode
```

No linter is configured. **The gate before committing is `npm run build`
(strict type-check + build) AND `npm run test:run` green** — keep both passing.
Pure/game logic is covered by **Vitest** (`src/**/*.test.ts` — e.g. `reducer`,
`roomSync`, `protocol`, `messageTrigger`, `standings`, `crypto`, `roster`,
and the voice modules `voice/fields`, `voice/context`, `voice/vocabulary`,
`voice/schema`, `voice/prompt`, `voice/normalize`).
There is no DOM/component test setup, so hooks/components are verified by
running the app.

## Architecture

State flows top-down from one hook; components are presentational.

- `src/useGame.ts` — **the single source of truth.** Owns `GameState`
  (players + score log + `started`), persists every change to `localStorage`,
  and exposes intent-named actions (`addPlayer`, `addScore`, `recordTokens`,
  `scoreTradeGoods`, `scoreGoldIngots`, `undoEntry`, `resetScores`, `newGame`,
  …). Components never mutate state directly — they call these.
- `src/App.tsx` — top-level layout + header (language toggle, game menu). Renders
  `PlayerSetup` before the game starts, `Scoreboard` after.
- `src/components/`
  - `PlayerSetup.tsx` — add/rename/remove players, pick colors, start.
  - `Scoreboard.tsx` — ranked player cards, the score log, and the token
    tallies. Sorting is **debounced 3s** after the last score change and cards
    reorder with a **FLIP animation** (see `RESORT_DELAY`, `prefersReducedMotion`).
  - `ScoreModal.tsx` — the scoring sheet: **Features / Goods / Manual** tabs.
  - `ScoreForms.tsx` — the **controlled field body for every scoring kind**,
    over the `ScoreDescriptor` it edits. Shared by `ScoreModal` (which adds
    local state, a hint and an Apply bar) and `VoiceConfirmModal` (which drives
    it from a normalized voice row), so the two scoring surfaces cannot drift.
    `DescriptorFields` dispatches on `kind` and is **exhaustive** — a new kind
    without an editor is a `tsc -b` failure.
  - `ScoreFields.tsx` — the control vocabulary those bodies are built from
    (`NumberField`, `Toggle`, `SegmentedField`, `EmojiGridField`,
    `BigChoiceField`).
  - `ColorPicker.tsx` — palette swatches + custom color input.
- `src/scoring.ts` — **pure** scoring math (no UI, no i18n). One function per
  feature returning a point number, plus emoji constants (`FEATURE_EMOJI`,
  `GOODS_EMOJI`, modifier emojis), `goldRate` and `SURROUNDING_FULL`.
- `src/game/amount.ts` — pure `amountOf(desc)`: the one place a
  `ScoreDescriptor` becomes points. Both scoring UIs and `voice/normalize.ts`
  price through it.
- `src/types.ts` — `Player`, `GameState`, `ScoreEntry`, the `ScoreDescriptor`
  union, `TradeGoods`/`TokenDelta`, `emptyGoods()`, plus the club types
  (`RosterPlayer`, `Standing`, `FinishedGame`, `ClubView`).
- `src/colors.ts` — meeple palette, `contrastText`, `nextAvailableColor`.
- `src/storage.ts` — `loadGame`/`saveGame`/`clearGame`, `uid()`, and
  **migrations** for older saves.
- `src/i18n.ts` — `LanguageProvider` + `useI18n`, the `Strings` tables (`en`,
  `ru`), pluralization helpers, and `formatDescriptor`.
- `src/game/standings.ts` — pure `computeStandings`/`computeLeaderboard` math
  for the clubs feature (see below).
- `src/useClub.ts` — the client club hook (composed by `useGame`).
- `src/server/club.ts` — the `Club` Durable Object.
- `src/server/crypto.ts` — PBKDF2 password hashing for clubs.
- `src/server/roster.ts` — pure roster-merge helper used by the `Club` DO.

## Key conventions

### Scoring is data, not strings
Score log entries store a **structured `ScoreDescriptor`** (e.g.
`{ kind: 'city', tiles, pennants, completed, cathedral }`), never a
pre-rendered string. The label is produced at render time by
`formatDescriptor(desc, lang)`. This is what lets the whole log re-localize live
when the language changes — preserve this pattern.

### Everything user-facing is localized
No hard-coded UI strings in components. Add a key to the `Strings` interface in
`src/i18n.ts` and provide **both** `en` and `ru` values (TypeScript enforces
completeness). Russian uses the **official Carcassonne rule terms**, not literal
translations (Дорога, Город, Монастырь, Поле, щит, тайл, Трактир, Собор, Свинья,
Замок, Золото, Послание) with correct 3-form pluralization (`pluralRu`). These
match the Hobby World 2019 "Новое издание" rulebook (поле, щит — not луг, герб),
**except** "тайл" is kept as the familiar community term for the rulebook's
"квадрат". English matches the Z-Man new edition (Monastery, coat of arms).

### Theming (dark / light / system)
Appearance is driven by a `.dark`/`.light` class on `<html>`. Structural neutral
colors use **semantic tokens** defined in `src/index.css` (`bg-canvas`,
`bg-surface`, `text-fg`, `bg-overlay/N`, `border-line/N`, `ring-line/N`,
`bg-scrim/N`, `bg-field`) — the dark values are the defaults and the `.light`
block overrides them, so the same utility reskins both themes. **Don't add raw
`bg-gray-*` / `text-white` / `white|black/N` for neutrals** — use a token so both
themes work. Saturated-accent buttons keep literal `text-white`; the camera
(`QrScanModal`), the QR container, and toggle-switch knobs stay literal
`bg-white`/`bg-black`. Accent-on-tint text (e.g. the amber message toast/badge)
uses a `dark:` override for light-mode contrast. Theme state lives in
`src/theme.ts` (`ThemeProvider`/`useTheme` + pure `resolveTheme`/`nextTheme`,
mirrors `LanguageProvider`); default is **system**, choice persists at
`carcassonne-companion:theme`, and the header's cycling icon button (☀️→🌙→🖥️)
switches it. An inline script in `index.html` paints the resolved canvas before
first paint (fixes the refresh flash) — **keep its hexes in sync** with
`--color-canvas` / `CANVAS_COLOR` in `src/theme.ts`.

### Adding a feature / expansion scoring
1. `scoring.ts`: add a pure `scoreX(...)` returning points (+ any emoji).
2. `types.ts`: add a `ScoreDescriptor` variant `{ kind: 'x'; … }`.
3. `i18n.ts`: add strings + a `formatDescriptor` case for **both** languages.
4. `game/amount.ts`: add the `amountOf` case (exhaustive — skipping it is a
   build failure).
5. `ScoreForms.tsx`: add the controlled field body + its `DescriptorFields`
   case (also exhaustive). Then `ScoreModal.tsx`: add the kind to the Features
   grid, `initialDesc` and `hintFor`. Collected-then-scored tokens go on the
   Goods tab + a menu action in `App.tsx` instead, like trade goods / gold —
   both the collection and the payout write log entries, and a tally is
   exactly the sum of its active rows less what the payouts consumed
   (`src/game/tokens.ts`, `moveToken` in `src/game/reducer.ts`).
   **Never lay out a control that only one of the two scoring surfaces sees** —
   a control the sheet hides is a value the sheet cannot produce, and voice
   would then mint descriptors from outside the reachable set (see
   [`docs/voice.md`](docs/voice.md)).
6. If it adds a `Player`/`ScoreEntry` field, add a **migration** in
   `storage.ts` so old saves don't break.
7. `src/voice/fields.ts`: add a `VOICE_KINDS` entry for the new kind (or new
   fields on an existing one) — mark a modifier `perPlayer` if it belongs to a
   player rather than to the feature (a pig, a barn), since that decides whether
   two players sharing the feature are one command or two — it's a `Record<VoiceKind, VoiceKindSpec>`,
   exhaustive and type-checked by `npm run build`, so skipping this step is a
   build failure, not a runtime gap. `src/voice/terms.ts`: add the spoken
   vocabulary (synonyms a player might actually say) for the new kind/fields
   so voice can hear it too — see `docs/voice.md`.

### Implemented expansion scoring
Base game; Inns & Cathedrals (inn 🍺 on roads, cathedral ✝️ on cities);
Traders & Builders (trade goods majorities, pig 🐷); Bridges, Castles & Bazaars
(castle 🏯); Gold Mines (🟨 progressive: 1–3→1/ea, 4–6→2, 7–9→3, 10+→4 — scored
from the menu at game end via `goldRate`); The Messages (📜 manual point entry);
The Mage & Witch (🧙 mage adds, 🧹 witch halves a road/city); Circus & Artists
(🎪 Big Top animals, 🤸 acrobats, 🎩 ringmaster); The Princess & the Dragon (🧚
fairy: +1 each turn, +3 when a feature scores); The Abbot (🌷 garden — scores
like a monastery); Abbey & Mayor (🏛️ abbey — scores like a monastery; 🚜 the
Field form's scoring **mode** — farmer / barn / linked — where the barn owner
scores a flat 4/completed-city and a farmer whose field is *joined to* a barn
scores a reduced 1/city (2 with a pig); the pig applies to farmer modes only,
never the barn); The Tower (🗼 the **ransom** — buying a captured follower back
for a flat `RANSOM_COST` of 3 paid to whoever holds it; towers themselves score
nothing and a mutual prisoner exchange is free, so the buy-back is the whole of
this expansion's scoring). Gardens and abbeys reuse `scoreCloister`; the field
modes are a `FieldMode` on `scoreField`. The Mayor and Wagon are intentionally
omitted — they change city majority / figure movement, never point totals.

**The ransom is the one scoring action that moves points BETWEEN two players**,
which is why it does not go through `addScore`. Its own reducer action
(`ransom`, taking `payerId`/`captorId`) writes a linked PAIR of entries —
`{ kind: 'ransom'; role: 'paid' }` at −3 and `role: 'received'` at +3 — sharing
a `ScoreEntry.groupId`, and `setEntryCancelled` flips a whole group at once so
half a transfer can never be cancelled and leave 3 points minted from nothing.
`copyEntry` refuses a ransom row for the same reason it refuses a payout. The
descriptor deliberately holds no player id (`formatDescriptor(desc, lang)` could
not render one); the counterpart lives on the action. The rulebook's floor —
"If you do not have at least 3 points, you may not buy back a meeple" — is
enforced in the reducer as well as the sheet, and a buy-back is a turn action,
so its 🗼 tile is hidden in endgame exactly as The Messages' is.

**The two scoring surfaces enter that transfer from opposite ends, on purpose.**
Opening a player's sheet means giving that player points everywhere else in the
app, so the sheet is opened on the player COLLECTING the ransom and picks the
payer ("Paid by" / «Кто платит»); the affordability floor is therefore checked
against the *picked* player, not the sheet's. A spoken command names the payer
as its subject («Никита выкупил мипла у Кристины»), so the voice row is about
the payer and the card picks the captor ("Paid to" / «Кому платим»). Both reach
the same `ransom(payerId, captorId)` action and the same set of ordered pairs,
which is why `RansomFields` takes the role it is picking as a parameter rather
than hard-coding one.

## Deployment

Deployed to **Cloudflare Workers (Static Assets)**. Live at
**https://carcassonne.gankin.xyz**.

- `wrangler.jsonc` configures the Worker with a **`main` entry**
  (`src/server/index.ts`): it serves the `GameRoom` Durable Object and routes
  `/api/room/<code>` to it, while static assets (the @cloudflare/vite-plugin
  build now emits `dist/client`) are served directly. `not_found_handling:
  single-page-application` makes unmatched routes serve `index.html` (SPA deep
  links). The custom domain is attached via `routes` + `custom_domain: true`,
  which auto-provisions DNS + TLS on the `gankin.xyz` zone.
- Served from the **domain root**, so `vite.config.ts` sets `base: '/'`.
  Reference public assets with root-relative paths.
- **CI/CD:** **Cloudflare Workers Builds** (git-connected) auto-builds + deploys
  on push to `main` (build `npm run build`, deploy `npx wrangler deploy`). Manual
  deploys: `npm run deploy` (runs the build, then `wrangler deploy`).

## Multiplayer

Shipped 2026-06. One Cloudflare **Durable Object** (`GameRoom`) per 6-char room
code holds the authoritative `GameState` over a WebSocket (Hibernation API, SQLite
persistence). A pure `applyAction(state, action)` reducer in `src/game/reducer.ts`
is shared by the React client AND the Worker (`src/server/index.ts`), which routes
`/api/room/<code>` to the DO and falls through to static assets for everything
else. Clients update optimistically (confirmed-base + pending replay,
`src/game/roomSync.ts`) and reconcile on the server echo. Rooms are seeded from
the current local game; join by `/r/<code>` URL, QR of that URL, or 6-char code.
Per-room state caches in `localStorage`; auto-reconnect with snapshot resync. The
room creator is host — only they can reset / start a new game (token-gated) — and
idle rooms self-expire after 7 days (DO alarm). Solo (no-room) play is unchanged
and remains the default. `npm run dev` runs the client + DO together via
`@cloudflare/vite-plugin`. Room logic lives in `src/useRoom.ts` (composed by
`useGame`).

Design spec: `docs/superpowers/specs/2026-06-26-multiplayer-rooms-design.md`.
Rationale and architecture notes: [`docs/multiplayer.md`](docs/multiplayer.md).

## Clubs

Shipped 2026-07. A **club** is a password-guarded Cloudflare **Durable Object**
(`Club`, `src/server/club.ts`) per human-readable club code, separate from
`GameRoom`: it holds a persistent player **roster** and an append-only game
**history**, reached over plain HTTP (`/api/club/<code>`, routed alongside
`/api/room/<code>` in `src/server/index.ts`). Passwords are hashed with
PBKDF2-SHA256 (`src/server/crypto.ts`); writes require a shared `writeToken`
minted on create/auth. `POST /api/club/<code>/rotate` mints a fresh token and
invalidates the old one — the recovery path for a leaked token. Clubs have no
owner, so **any** member holding the current token may rotate; every other
device's next authenticated call then 401s into a "re-enter the password"
prompt rather than losing its cached club. Both unauthenticated password
doors — club creation (`POST /api/club/<code>`) and `POST
/api/club/<code>/auth` — are rate-limited by `CLUB_AUTH_LIMITER` (10
requests/60s, keyed on the club code, sharing one budget across both doors)
against password guessing, since each guess costs the DO 100k PBKDF2
iterations. `src/useClub.ts` (composed by `useGame`) owns the client
club concern — create/join/leave, roster rename/delete, rotation, and
`recordFinish`.
`GameState` gains `gameId`/`clubCode`/`finishedAt` and `Player.rosterId` (all
optional, migrated). **Finishing a game** records the final standings into the
bound club and is **owner-only** — the solo player, or a room's host — gated
both in the UI and, for rooms, by the `GameRoom` DO itself (`finishGame` is a
`HOST_ONLY_ACTION`); every other client just flips to a read-only results view
when `finishedAt` syncs. The **leaderboard** is never stored — it's computed
client-side from `history` (`src/game/standings.ts`), ranked wins → win% →
average score. Solo and room play are both supported; solo remains unaffected
when no club is active.

Design spec: `docs/superpowers/specs/2026-07-11-game-history-club-design.md`.
Architecture notes: [`docs/clubs.md`](docs/clubs.md).

## Voice assistant

Shipped 2026-08-11 (implemented 2026-08-10) — deployed and **dark**: the code
is live, `/api/voice` refuses every caller, and no mic renders anywhere,
because the `VOICE_CLUBS` allow-list is unset. Turning it on for a club is one
`npx wrangler secret put VOICE_CLUBS` away, so read `docs/voice.md`'s
unverified list first: no part of this has run against real speech, and the
entitlement gate itself hasn't been exercised in a browser. It is entirely
**optional**, and since 2026-08-11 it is also **gated on a club
entitlement**: a press-and-hold mic button (`VoiceButton`) only renders once
`state.started && !state.finishedAt && game.club?.voice` — solo play and any
club not entitled to voice get no mic at all, not a locked one, not an
upsell — is disabled offline, and its absence changes nothing about solo or
room play.

Speak a scoring event or a token award ("красный закрыл дорогу на 6 клеток",
"Насте бочка вина") and the button POSTs the clip plus a `VoiceContext`
(players, colors, active expansions, language, endgame flag) to
`/api/voice`. The Worker (`src/server/voice.ts`) transcribes it with an STT
model, then runs an LLM constrained to a JSON Schema generated **from that
same context** — so an invented player or a disabled expansion's scoring
kind is structurally absent from the schema, not merely discouraged in the
prompt. The pure, shared `src/voice/` core (`fields.ts`'s `VOICE_KINDS` table
drives both the schema and the validation in `normalize.ts` from one place)
turns the raw reply into vetted rows — `normalize.ts` computes every point
total itself via `game/amount.ts`, since the **LLM never computes points** —
shown by default on an editable `VoiceConfirmModal` before anything is
dispatched through the existing `addScore`/`recordTokens`. That card is
skippable: a device-local **Apply voice instantly** toggle in the header menu
(`src/voiceSettings.ts`, `carcassonne-companion:voice-auto`, default **off**,
rendered only under the same gate as the mic) dispatches a proposal the moment
it lands, silently dropping rejected commands and rows that price to zero —
the score log is the feedback, and a new row there eases in
(`src/components/useFlipList.ts`) — including a token award, since
`recordTokens` writes one `amount: 0` entry per token type, so a mis-heard
"Насте бочка вина" is one cancel away rather than permanent.
It is per-device on purpose: a synced flag
would let one player in a room disarm every other player's card. Voice field
keys **are** `ScoreDescriptor` keys (`normalize.ts` spreads the validated
values into the descriptor), which is why the magnitudes keep per-kind names
rather than a single `value` — and why a magnitude arriving under another
kind's name is recovered rather than rejected. That card edits rows with the
scoring sheet's **own** field bodies (`ScoreForms.tsx`), so the two scoring
surfaces are identical by construction and voice cannot produce a descriptor
a tap cannot. `src/lang.ts` holds just the `Lang` type, split out of
`i18n.ts` because a type-only import still pulls the whole target file into
`tsc`'s program, and `i18n.ts` imports React — which the Worker's DOM-free
build must never see.

**A player's color reaches the model in one of two shapes** (`VoiceColor` in
`src/voice/context.ts`): one of the picker's seven swatches, printed as the
spoken word for it (`p1 = Женя (синий)`), or — for a custom color — the raw
`#rrggbb`, printed as-is (`p2 = Ваня (#8000ff)`), with a prompt rule (emitted
only when a hex is actually on the roster) telling the model to read the hex
and match spoken color words against the color it is. **Naming a custom color
is the model's job on purpose:** doing it locally means picking the nearest
swatch, and the palette has no purple — a custom purple would come out as the
blue player's word, so the two would be indistinguishable exactly when telling
them apart matters. What `colorWords` still decides is uniqueness: two players
on the **same** color are both blanked and fall back to their names, since
guessing between them puts points on the wrong scoreboard; two players on two
different customs are left alone. Until 2026-08-20 a custom hex produced `null`
and dropped that player out of the prompt roster and the STT vocabulary
entirely.

Key files: `src/voice/{fields,context,terms,vocabulary,schema,prompt,
normalize}.ts`, `src/server/voice.ts` (the `/api/voice` handler, routed in
`src/server/index.ts`), `src/server/entitlement.ts` (+ its test — the
`voiceClubs()` allow-list parser the gate is built on), `src/useVoice.ts`
(mic + request state machine), `src/voiceSettings.ts` (the device-local
auto-apply preference), `src/haptics.ts` (+ its test — the guarded
`navigator.vibrate` wrapper the button's gesture ticks go through; it is a
no-op on iOS and must never throw, since a throw inside those handlers would
abort the press), `src/components/{VoiceButton, VoiceConfirmModal,
VoiceWave}.tsx`, `src/components/{ScoreForms,ScoreFields}.tsx` (shared with
the scoring sheet), `src/lang.ts`, and `scripts/voice-bench.ts` (a manual,
non-CI provider comparison; see below).

**Access, since 2026-08-11: voice is a club capability, not an open
endpoint.** A request to `/api/voice` spends Workers AI GPU time only when
all three hold: the club named in `?club=<CODE>` exists, the caller holds
that club's *current* write token in `Authorization: Bearer <token>`, and
the code is in the `VOICE_CLUBS` Worker secret — a comma-separated allow-list
parsed fresh on every call by `voiceClubs()` (`src/server/entitlement.ts`),
which **fails closed**: unset, empty, or separator-only means no club has
voice, never every club (that inversion is the one mistake here that spends
real money while looking like working software, which is why
`src/server/entitlement.test.ts` exists). The `Club` Durable Object
(`src/server/club.ts`) answers the check itself over an `authorizeVoice(
token): Promise<'ok' | 'unauthorized' | 'not-entitled'>` RPC — `handleVoice`
treats anything but the literal `'ok'` as a refusal. `POST
/api/club/<code>/rotate` mints a fresh write token and invalidates the old
one — the leaked-token recovery path; any member may call it, since clubs
have no owner, and every other device's next call 401s into a
"re-enter the password" prompt rather than losing its cached club. `VOICE_CLUBS` is set with
`npx wrangler secret put VOICE_CLUBS` (comma-separated codes) and is
**deliberately not declared** under `wrangler.jsonc`'s `secrets.required`:
a required secret that is unset **fails `wrangler deploy` outright** rather
than warning (only local dev degrades to a warning; verified against wrangler
4.105.0's throw sites for `The following required secrets have not been set:`,
both gated on `config.secrets?.required`), which — since `main` auto-deploys via
Cloudflare Workers Builds — would turn a missing *optional* feature into a
failed deploy of the whole app. Leaving it out costs nothing, because
`voiceClubs()` already fails closed on `undefined`: no secret means no club has
voice, which is the same end state. The name is typed by the committed
`src/server/env.d.ts` (`VOICE_CLUBS?: string`) rather than by generation, since
without a `secrets.required` entry `wrangler types` infers secret names from
the gitignored `.dev.vars` and omits it on any machine without one. See
`docs/voice.md`'s *Access* section for the full order of operations, the two
rate limiters, and what is still unverified about this gate specifically.

**Models**, via the Workers AI `AI` binding (`wrangler.jsonc`): STT defaults
to `@cf/openai/whisper-large-v3-turbo` (`VOICE_STT` var, overridable
per-request with `?stt=nova3|whisper`), with `@cf/deepgram/nova-3` as the
other provider; command extraction is `@cf/openai/gpt-oss-20b` with
`reasoning_effort: 'low'` and `response_format: { type: 'json_schema',
json_schema: { name, strict: true, schema } }` — note the OpenAI-style
**envelope**, not the bare schema the legacy Workers AI JSON mode takes;
passing the bare schema to gpt-oss is a type error, not a runtime surprise.
The schema is a **per-kind `anyOf`** built to satisfy strict mode
(`additionalProperties: false`, every property in `required`, optionality as
nullable types), so a field belonging to another kind and a missing magnitude
are structurally impossible rather than merely discouraged. Whisper is the default
because Deepgram refuses `keyterm` for `language=ru`, leaving Nova-3 with no
vocabulary biasing on this app's second language, while Whisper takes the
vocabulary via `initial_prompt`. The costs of that choice: Whisper reports no
per-word confidence (the confirmation card's "unsure" underlining goes dark)
and has no `numerals` equivalent (the LLM must read "четыре" rather than being
handed `4`). **Rate limiters, not the boundary:** a Rate Limiting binding
(`VOICE_LIMITER`, 30 requests/60s, called twice per request — keyed
`ip:<addr>` then `club:<code>` — permissive by design and so per-colo and
eventually consistent, a cost guardrail against a stray script rather than a
security boundary) bounds how fast an IP or an already-entitled club can
spend through `/api/voice`, since every call spends real Workers AI GPU
time; the actual boundary is the club gate above. A second binding,
`CLUB_AUTH_LIMITER` (10 requests/60s, keyed on the **club code** rather than
the IP, since a distributed guesser defeats an IP key), caps guesses against
`POST /api/club/<code>/auth` — each guess costs the DO 100k PBKDF2
iterations. Both bindings **are enforced under local `wrangler dev`**, unlike
`AI` immediately below — worth knowing, since the two gotchas sit right next
to each other and invite the wrong assumption.

**Gotcha: Workers AI has no local emulation.** `env.AI.run` always hits the
real account — `npm run dev`/`wrangler dev` and `npm run voice:bench` bill
real neurons, and there is no offline dev loop for this feature the way
there is for everything else in this repo. Local does still mean *no deploy*:
`VOICE_BENCH_URL=http://localhost:5173 npm run voice:bench` runs the bench
against `npm run dev`, which is the only way to run it while voice lives on a
branch — the bench's default base is the deployed production Worker, where
`/api/voice` does not exist.

**Bench fixtures:** `fixtures/voice/expected.json` is the answer key —
sixteen Russian utterances, one per regression this feature has actually hit,
each carrying a `guards` line printed beside a MISS. `src/voice/fixtures.test.ts`
validates every row against the real `normalizeCommands` on each `test:run`, so
a typo in the key fails there rather than deep into a paid run. Recordings live
in `fixtures/audio/<clip>.<ext>` (basename resolution — any container) and are
**gitignored**: real voices, never committed.

**The bench compares the EXTRACTION step, not STT.** `?llm=<arm>` picks from
the `LLM_ARMS` allow-list in `src/server/voice.ts`. Defaults: `20b-low`
(production, `@cf/openai/gpt-oss-20b` at `reasoning_effort: low`) and
`glm-flash` (`@cf/zai-org/glm-4.7-flash`, thinking **off** via
`chat_template_kwargs.enable_thinking: false` — which defaults to *true*, so an
arm that means no thinking must say so). Also allow-listed: `20b-low-t0`,
`20b-medium`, `20b-high`, `120b-low`, `120b-medium`, `glm-flash-think`. Every
arm's model takes the same `ChatCompletionsMessagesInput` (checked in
`worker-configuration.d.ts` — GLM's `ChatCompletionsInput` is defined as exactly
that type), so an arm is a parameter set, not a code path. **Benched and
dropped, with numbers:** Gemma-4-26b (4/14, two 504s, degenerate output) and
Qwen3 (4/14 then 0/3; cheapest input price on the account, but 524–965 output
tokens of unbounded reasoning made it dearer than production). Don't re-add
either without new numbers. `?llm=off` transcribes and stops, and a `text=` form field replaces
`audio` to skip STT entirely — together they let the bench buy each clip's
transcript once and then vary only the parser. `VOICE_BENCH_INPUT=said|audio`
picks what the arms parse; it defaults to `said` (each fixture's written line,
no STT calls at all) until every fixture has a recording, and a `said` run is
labelled as such on every totals line because that line is not a transcript. The STT arms are gone: Deepgram
refuses `keyterm` for `language=ru`, which settled that choice by refusal.
A run trips `VOICE_LIMITER` (30/60s per IP), so the script backs off on 429.
`commandsFrom` strips a leading `<think>` block and an outer ```json fence, so
a correct answer in a wrapper is not recorded as `parse failed`.

**Still unverified** (see `docs/voice.md` for the full list): no audio clips
have been recorded yet, so nothing the bench measures is measured, and three
values in `src/server/voice.ts` are explicit, labeled guesses rather than
measurements — the Deepgram `keyterm` delimiter, whether either STT model
accepts iOS Safari's `audio/mp4` output, and whether the Qwen3 reasoning model
leaks a `<think>` block past `response_format`.

Design spec: `docs/superpowers/specs/2026-08-10-voice-assistant-design.md`.
Architecture notes: [`docs/voice.md`](docs/voice.md).

## Meeple set card

A setup reference reached from the header menu (`🪆`), rendered **before and
during** a game: given the switched-on expansions, which physical pieces each
player takes. Pure `src/meepleSet.ts` (`computeMeepleSet(config, players)` →
`perPlayer` / `inTheBox` / `onTheTable`, Vitest-covered) feeds the
presentational `src/components/MeepleSetModal.tsx`; `t.pieceNames` is a
`Record<PieceId, (n: number) => string>` because Russian declines the noun with
the count.

Its reason for existing is the `inTheBox` list: this app **is** the scoreboard,
so the scoreboard-only figures are surplus — the base game's 8th follower, and
also **the messenger**, since The Messages puts one of those on space 0 per
player too (`messageTrigger.ts` already simulates both). The card names them
instead of silently subtracting, or they get played onto the map by mistake.

Adding an expansion to `EXPANSIONS` does **not** automatically list its pieces —
add its rows to `PIECES` in `meepleSet.ts` (source, per-player vs shared, and a
count that may be a `(players) => number` for the ones the rules scale, like
bridges and tower floors) plus their `t.pieceNames` entries and a
`public/pieces/<id>.webp`. `PieceId` is exhaustive over `pieceNames`, so a piece
without a name is a build failure; a piece without an **image** is not, so check
the card renders. Artwork is `public/pieces/*.webp` (25 WikiCarpedia figure
renders, ~134 KB); `webp` **must stay in** `vite.config.ts`'s Workbox
`globPatterns` or the card breaks offline. Notes: [`docs/meeple-set.md`](docs/meeple-set.md).

## PWA

Installable + offline-capable via **`vite-plugin-pwa`** (Workbox `generateSW`,
configured in `vite.config.ts`). The build precaches the app shell, so **solo
play works fully offline** (state already lives in `localStorage`); multiplayer
still needs a connection. The service worker's navigation fallback denylists
`/^\/api\//` so it never shadows the `/api/room/<code>` WebSocket. Updates use
`registerType: 'prompt'` — `src/components/UpdatePrompt.tsx` shows a localized
"new version → Refresh" toast and never auto-reloads mid-game. Manifest +
`apple-touch-icon`/`apple-mobile-web-app-*` meta live in `index.html`; the 🏰
app icons are in `public/` (`pwa-*.png`, `apple-touch-icon-180x180.png`).

An **in-app QR scanner** (`src/components/QrScanModal.tsx`, using the `qr-scanner`
library) lets a player join a room by scanning the host's QR from inside the PWA:
the OS cannot route a scanned URL into an installed PWA on iOS (it always opens
Safari), so the in-app camera is the only cross-platform join-by-QR path. The
overlay renders through a `createPortal` to `<body>` because the join controls
sit inside a `backdrop-blur` action bar (a containing block for `position:fixed`).
The manifest also carries Android-only `launch_handler`/`handle_links` hints so
Chrome can capture in-scope `/r/<code>` links — a no-op on iOS.

Design specs: `docs/superpowers/specs/2026-06-26-pwa-design.md`,
`docs/superpowers/specs/2026-06-26-pwa-qr-scanner-design.md`.

## Git

Commit only when work is verified (`npm run build` clean). Do not create
PRs unless asked.
