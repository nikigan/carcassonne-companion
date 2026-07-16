# Duplicate-name guard & one-row roster chips — design

Date: 2026-07-11
Status: approved

## Problem

Two problems on the pre-game **PlayerSetup** screen, both in the context of the
clubs feature:

1. **Roster suggestion chips wrap.** The club roster quick-add chips
   (`pickable` in `PlayerSetup.tsx`) render in a wrapping flex row and grow the
   screen vertically as the roster grows.

2. **Same-name players double-count in the club leaderboard.** When two players
   in a club game share a name and neither carries a `rosterId` (both typed in),
   the server's `mergeRoster` (`src/server/roster.ts`) resolves **both** to a
   single roster player: the first standing creates the roster entry, the second
   matches it by name. The finished game is then stored with two standings
   pointing at the same `rosterId`, so `computeLeaderboard`
   (`src/game/standings.ts`) counts that player's *played* — and possibly
   *wins* — twice.

The fix for (2) is **input-time prevention** in a club game: don't let a game
start with two same-named players, and steer a typed name that already exists in
the roster toward the real roster player (which carries the correct `rosterId`).

## Scope

- All duplicate-name restrictions apply **only when a club is active**
  (`club != null`). Non-club solo and room play is unchanged — duplicate names
  stay allowed there because they never reach club history.
- **Prevention only.** No changes to `computeLeaderboard`, the `Club` DO, or
  `mergeRoster`. Any history record already corrupted by the old behavior keeps
  its current (double-counted) leaderboard numbers.
- All changes are confined to `src/components/PlayerSetup.tsx` and
  `src/i18n.ts`. `useGame`, `useClub`, and the server are untouched.

## Name matching

Every comparison uses the **same key as the server**:

```ts
const nameKey = (n: string) => n.trim().toLowerCase()
```

So `"Alice"`, `"alice "`, and `" ALICE"` all collide, matching
`mergeRoster`'s `nameKey`. Keep this consistent — divergence would let a name
slip past the client guard yet still collapse on the server.

## Part 1 — roster chips in one scrollable row

In `PlayerSetup.tsx`, the `pickable` chips container changes from a wrapping row
to a single non-wrapping, horizontally-scrollable row:

- Container: `flex flex-wrap gap-2` → `flex gap-2 overflow-x-auto` (add a hidden
  scrollbar and a small negative-margin/padding bleed so chips can scroll to the
  edges without clipping the tap targets). Reuse the codebase's existing
  scrollbar-hiding approach if one exists; otherwise a minimal utility is fine.
- Each chip: add `shrink-0` (and `whitespace-nowrap`) so chips keep their width
  and the row scrolls instead of squishing/wrapping.

No logic change — this is purely the pickable list's layout.

## Part 2 — duplicate-name guard (club active only)

All guard logic lives in `PlayerSetup.tsx`, derived from the already-available
`players` and `club.roster`. No new hook state beyond what classification needs.

### Classification of the typed name

When `club != null`, classify the current add-field value `name` (by `nameKey`)
into one of:

- **`'player'`** — matches a player already in this game
  (`players.some(p => nameKey(p.name) === key)`). This includes a roster player
  already picked into the game.
- **`'roster'`** — otherwise matches an **active, not-yet-added** roster player.
  "Active" = `!deletedAt`; "not-yet-added" = the same `pickable` filter already
  used (`!takenRosterIds.has(r.id)`). Capture the matched `RosterPlayer` so its
  `id`/`name` can drive the quick-add button.
- **`null`** — no collision (or the field is empty, or no club is active).

Empty field → treated as no collision; `submit()` keeps its existing
default-name behavior.

### Add-field behavior

- **`'player'`** → block Add (disable the button and make Enter a no-op). Show
  helper text under the input: *"<name> is already playing — pick a different
  name."*
- **`'roster'`** → block plain Add; render a prominent quick-add button that adds
  the matched roster player **with its real `rosterId`** (same call as
  `pickRoster`): *"<name> is in your club"* + `[+ <name>]`. This is the
  "suggest a player from roster" path.
- **`null`** → Add works as today.

### Start-button guard

A final safety net that collision-detects on the **club member each player will
resolve to on finish** — a player's own `rosterId` *when it belongs to this
club's roster* (the server's `mergeRoster` `byId.has` guard), else an
active-roster name match — mirroring the server's `mergeRoster`
(`duplicateRosterName` in `src/game/names.ts`). This also catches a collision
created by **inline-renaming** a roster pick so its typed namesake would still
merge onto the same member on finish, and a **foreign `rosterId`** carried over
from another club before a mid-setup club switch (which the server re-resolves
by name) — not just two players sharing a literal name today.
When `club != null`, if any two players resolve to the same club member (or, for
two typed names with no roster match, share a `nameKey`):

- Disable **Start** (in addition to the existing `players.length === 0`
  condition).
- Show a message near the Start button: *"Two players are named '<name>' —
  names must be unique in a club."* (name = the first duplicated name found).

Non-club games keep the current Start behavior (only gated on
`players.length === 0`).

## New i18n keys (both `en` and `ru`)

Add to the `Strings` interface and both tables (TypeScript enforces
completeness). RU uses official Carcassonne rule terms and correct 3-form
pluralization where applicable (none of these need pluralization). Proposed
keys/signatures:

- `nameInGameError: (name: string) => string` — Add-field `'player'` collision.
  - en: `` `${name} is already playing — choose a different name.` ``
  - ru: `` `${name} уже в игре — выберите другое имя.` ``
- `nameInRosterHint: (name: string) => string` — Add-field `'roster'` collision.
  - en: `` `${name} is in your club:` ``
  - ru: `` `${name} есть в клубе:` ``
- `duplicateNamesError: (name: string) => string` — Start guard.
  - en: `` `Two players are named "${name}" — names must be unique in a club.` ``
  - ru: `` `Два игрока с именем «${name}» — в клубе имена должны быть уникальными.` ``

(Exact wording may be refined during implementation; keep the meaning and the
`en`/`ru` parity.)

## Testing

- `npm run build` (strict typecheck) and `npm run test:run` stay green.
- No new pure-logic module is introduced, so no new Vitest suite is required. If
  the `nameKey`/classification logic is extracted to a tiny pure helper, a small
  unit test may be added; otherwise the guard is verified by running the app
  (there is no component test harness).

## Manual verification (club active)

1. Roster has "Alice"; type "alice" in the add field → Add blocked, quick-add
   `[+ Alice]` shown; pressing it adds Alice with her `rosterId`.
2. Add "Bob" (typed). Type "bob" again → Add blocked, "already playing" hint.
3. Add two players, inline-rename the second to match the first → Start
   disabled with the duplicate-names message.
4. Roster suggestion chips render in one horizontally-scrollable row.
5. No club active → duplicates allowed, Start enabled, no hints (unchanged).
