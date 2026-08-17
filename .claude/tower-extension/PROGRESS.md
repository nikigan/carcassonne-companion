# The Tower (expansion 4) — ransom scoring

## What the rules actually require

Fetched from the official Z-Man 2nd-edition rulebook (2017,
`cundco.de/media/bf/8d/05/1715104320/cc-1-0-4-exp-en.pdf`). The Tower's entire
scoring surface is the buy-back:

> "during your turn you may buy back one of your captured meeples. Pay the
> player who captured it 3 points (you reduce your score and increase theirs).
> If you do not have at least 3 points, you may not buy back a meeple (this
> would drop your score below 0, which is not allowed)."

Everything else is board mechanics a score tracker never sees: towers score
nothing, a mutual prisoner exchange is free and automatic, and the cost is a
flat 3 regardless of the figure captured (large meeple, abbot, wagon, mayor).

Scope decided with the user: **ransom only** — no prisoner tracking (the
captured meeples sit in front of the captor on the table). Voice **is** in
scope.

## Design

- Two linked log entries, not one: `${id}-0` on the payer (−3, `role: 'paid'`)
  and `${id}-1` on the captor (+3, `role: 'received'`), sharing a `groupId`.
- The descriptor carries no player id, so `formatDescriptor(desc, lang)` stays
  pure; the counterpart lives on the action.
- `setEntryCancelled` flips a whole `groupId` at once, so half a ransom can
  never be cancelled and leave 3 points minted.
- Voice models the captor as a new `player`-typed `VoiceField`, diverted into
  an `action: 'ransom'` command exactly as `effect: 'token'` already diverts
  its fields away from a descriptor.

## Steps

- [x] Fetch the real rules
- [x] Design approved by the user (ransom only + voice + `tower: false` save fallback)
- [x] `expansions.ts` — the `tower` id (🗼)
- [x] `scoring.ts` — `RANSOM_COST`, `FeatureType`, emoji
- [x] `types.ts` — the `ransom` descriptor + `ScoreEntry.groupId`
- [x] `game/amount.ts` — pricing both roles
- [x] `game/reducer.ts` — the `ransom` action, group cancel, copy refusal
- [x] `storage.ts` — `tower: false` for saves predating this release
- [x] `i18n.ts` — en + ru strings and both `formatDescriptor` cases
- [x] `useGame.ts` — the `ransom` action
- [x] `ScoreFields.tsx` / `ScoreForms.tsx` — the shared `PlayerPicker` / `RansomFields`
- [x] `ScoreModal.tsx` / `Scoreboard.tsx` / `App.tsx` — the sheet's 🗼 tile
- [x] `voice/fields.ts` — the `player` field type + the `ransom` kind
- [x] `voice/{schema,normalize,prompt,terms}.ts`
- [x] `VoiceConfirmModal.tsx` — the ransom row
- [x] Tests: reducer, amount, normalize, schema, storage, ru-15 fixture (+25)
- [x] Docs: CLAUDE.md, docs/voice.md, fixtures/voice/README.md
- [x] `npm run build` + `npm run test:run` green (394 tests)

## The sheet is opened on the RECEIVER (post-review change)

First cut had the sheet's player paying, which fights the app's own idiom:
opening a player's sheet means giving that player points. Flipped — the sheet
is now opened on the captor collecting the ransom and picks the payer ("Paid
by" / «Кто платит», green submit reading "Receive 3 from X"), and the
affordability floor is checked against the *picked* player.

Voice keeps the other orientation, because a spoken command names the payer as
its subject («Никита выкупил мипла у Кристины»), so the card picks the captor.
`RansomFields` became role-neutral (`label` + `selfId` + `value`) to serve both;
the reducer, the action and the log are unchanged, since the domain has one
direction and only the entry point differs.

## Verified in a browser

Driven against `npm run dev` with a seeded three-player game: the 🗼 tile
appears only with The Tower on and outside endgame; the picker excludes the
sheet's own player; collecting moves 3 points both ways and re-sorts the
leaderboard; the log shows «Выкуп пленника» −3 on the payer and «Выкуп
получен» +3 on the receiver and re-localizes live; cancelling *either* half
strikes out both and restores both scores; picking a payer under 3 points
replaces the submit with the refusal line.

## Not verified

The voice path end to end. Its pure half is covered by tests and the ru-15
fixture, but no model has been asked to produce a ransom command, and the
confirmation card's ransom row cannot be reached while voice is dark (no mic
renders, `/api/voice` refuses every caller). Recorded in `docs/voice.md`'s
*What's unverified*.

## Status

Complete, uncommitted.
