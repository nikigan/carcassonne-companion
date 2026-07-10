# Clubs — persistent roster, game history & leaderboard

**Date:** 2026-07-11
**Status:** Design / approved for planning

## Goal

Give the companion a persistent, shared home for a group that plays together
regularly — a **club** (domain term for a game club / tournament). A club holds:

- a **roster** of players you can pick from when setting up a game (instead of
  retyping names every time),
- an append-only **history** of finished games and their standings,
- a **leaderboard** ranking roster players across all their games.

A club lives behind a **password**, is identified by a human-readable **club
code**, and is reachable from any device that knows the code + password. To feed
the history we also add an explicit **finish game** action that records the final
standings into the bound club.

Solo (no-club) play is unchanged and remains the default. Clubs work in **solo
play and multiplayer rooms** — in a room, the **host** binds the room to their
club and is the only one who finishes it.

## Domain language

| Term | Meaning |
|---|---|
| **Club** | Password-guarded, long-lived store of a group's roster + history. One per club code. |
| **Club code** | Human-readable unique id you share to let others join (e.g. `GANKIN-NIGHTS`). Uppercased. |
| **Roster** | The club's persistent players. A roster player is `{ id, name }` — **no stored color** (colors change every game). |
| **Roster player** | A persistent player identity. Soft-deletable. |
| **Finished game** | An immutable history record: when it was played, the expansions, and the ranked standings. |
| **Standing** | One player's line in a finished game: `{ rosterId, name, color, score, rank }`. The `color` is the meeple used **that game** (a fact about the game, not the player). |
| **Leaderboard** | Cross-game ranking derived from history; never stored. |
| **Owner** | The client allowed to write to the club: the solo player, or a room's host. |

Russian terms (official rule-book style, consistent with the rest of the app):
Club → **Клуб**, roster → **состав**/**игроки**, leaderboard → **таблица
лидеров**, history → **история игр**, finish game → **завершить игру**, winner →
**победитель**.

## Non-goals (v1)

- No account system — the club **code + password** is the only identity.
- No offline finish queue — finishing a game needs connectivity (documented
  limitation; the game stays in its finished/results state and can be retried).
- No roster-player **restoration** UI — delete is soft (a flag), so restoration
  is trivial to add later, but not built now.
- No live socket for clubs — plain request/response HTTP is enough; a club isn't
  edited concurrently the way a live game is.
- Leaderboard ranking is fixed (wins → win% → avg); no configurable scoring.

---

## Architecture overview

```
┌────────────────────────────┐        ┌──────────────────────────────┐
│  React client              │        │  Cloudflare Worker           │
│                            │        │                              │
│  useGame ── useRoom ───────┼──ws────┼─▶ GameRoom DO  (live game)   │
│         └─ useClub ────────┼──http──┼─▶ Club DO      (roster+hist) │  ← NEW
│                            │        │                              │
│  GameState (+clubCode,     │        │  routes in src/server/index  │
│   gameId, finishedAt,      │        │   /api/room/<code>  → GameRoom│
│   Player.rosterId)         │        │   /api/club/<code>  → Club    │  ← NEW
└────────────────────────────┘        └──────────────────────────────┘
```

The `Club` Durable Object is a **new** DO, separate from `GameRoom`. It is
request/response HTTP (no WebSocket) and long-lived (no 7-day idle wipe). The
existing pure `applyAction` reducer is still shared by client + `GameRoom`; the
club write path is a client-orchestrated side effect, **not** a reducer action,
because it touches an external store and the reducer must stay pure.

---

## Backend — the `Club` Durable Object

### Persisted shape (SQLite, one row, like `GameRoom`)

```ts
interface ClubData {
  code: string            // uppercased join code / id
  name: string            // display name (defaults to code)
  pwSalt: string          // base64 random 16-byte salt
  pwHash: string          // base64 PBKDF2-SHA256(password, salt, 100k iters)
  writeToken: string      // random secret returned on auth; required for writes
  createdAt: number
  roster: RosterPlayer[]
  history: FinishedGame[] // append-only
}

interface RosterPlayer {
  id: string
  name: string
  createdAt: number
  deletedAt?: number      // soft delete; hidden from picker + leaderboard
}

interface FinishedGame {
  id: string              // == the game's gameId → idempotency key
  playedAt: number
  expansions: ExpansionConfig
  standings: Standing[]   // sorted by score desc; ties share a rank
}

interface Standing {
  rosterId: string
  name: string            // snapshot at finish time (survives renames/deletes)
  color: string           // meeple color used THIS game
  score: number
  rank: number            // 1-based; ties share a rank (1,1,3,…)
}
```

The **leaderboard is not stored** — it is computed from `history` on the client,
so it can never drift from the games that produced it.

### Endpoints (routed in `src/server/index.ts`, alongside `/api/room/`)

| Method + path | Auth | Behaviour |
|---|---|---|
| `POST /api/club/<code>` | — | **Create.** Succeeds only if the DO is empty (same guard as room seeding). Body `{ name?, password }`. Hashes pw, generates `writeToken`, returns `{ token, club }`. Non-empty → `409`. Bad body → `400`. |
| `POST /api/club/<code>/auth` | — | **Join / unlock.** Body `{ password }`. Recompute hash, constant-time compare → `{ token, club }`. Wrong → `401`. Unknown club → `404`. |
| `GET /api/club/<code>` | Bearer | Refresh `{ club }` (roster + history). Bad token → `401`. |
| `POST /api/club/<code>/games` | Bearer | **Append a finished game.** Body `{ game }`. Dedupe by `game.id` (already present → no-op, return current `club`). Merge roster (see below). Append game. Persist. Return `{ club }`. |
| `PATCH /api/club/<code>/roster/<id>` | Bearer | **Rename** a roster player (`{ name }`). |
| `DELETE /api/club/<code>/roster/<id>` | Bearer | **Soft delete** (set `deletedAt`). History is untouched. |

`club` in every response is the client-facing projection: `{ code, name,
roster, history }` (never the hashes or token beyond the initial issue).

### Roster merge on finish

When `POST …/games` arrives, each standing is reconciled against the roster:

1. If the standing has a `rosterId` that exists (even if soft-deleted) → keep it.
2. Else if a **non-deleted** roster player's name matches case-insensitively
   (trimmed) → reuse that player's id (dedupe typed-in twins).
3. Else → create a new `RosterPlayer { id, name }` and use its id.

The server rewrites each standing's `rosterId` to the resolved id before storing,
so history always points at real roster entries. New ids are generated **on the
server** (deterministic uniqueness within the DO) and returned in the fresh
`club` so the client's cache updates.

### Security

- Password is stored **hashed** (WebCrypto PBKDF2-SHA256, random per-club salt,
  100k iterations) — never plaintext. Auth compares in constant time.
- Writes are gated by a `writeToken`: a random secret minted at create time and
  handed out on every successful `auth`. It is a **shared capability** — anyone
  who knows the password can obtain it. This is the intended level for a hobby
  club and is documented as such (it is *not* per-user auth).
- All traffic is HTTPS (the app is already served only over TLS).

### wrangler config

`wrangler.jsonc` gains a second DO binding and a migration:

```jsonc
"durable_objects": { "bindings": [
  { "name": "GAME_ROOM", "class_name": "GameRoom" },
  { "name": "CLUB",      "class_name": "Club" }        // NEW
]},
"migrations": [
  { "tag": "v1", "new_sqlite_classes": ["GameRoom"] },
  { "tag": "v2", "new_sqlite_classes": ["Club"] }      // NEW
]
```

The router in `src/server/index.ts` matches `/api/club/<code>(/…)?` before the
static-asset fallthrough, mirroring the existing `/api/room/<code>` match.

---

## Client changes

### `GameState` / `types.ts`

New fields — all optional and defaulted by migrations so old saves and old room
snapshots keep working; all sync through the room like any other state:

```ts
interface GameState {
  // …existing…
  gameId?: string        // stable id stamped at startGame; finish idempotency key
  clubCode?: string      // the club this game is bound to (undefined = ordinary game)
  finishedAt?: number    // set by finishGame → read-only results view for all
}
interface Player {
  // …existing…
  rosterId?: string      // links to a club RosterPlayer; undefined = typed-in, created on finish
}
```

### Reducer (`src/game/reducer.ts`) — stays pure

- `startGame` payload carries a fresh `gameId`; the reducer stamps it onto state
  (alongside setting `started`).
- **New** `finishGame { at }` → sets `finishedAt`. No club I/O here (the reducer
  is pure); the owner client performs the DO write as a side effect after
  dispatch. Guard: only meaningful when `started && !finishedAt`.
- `newGame` clears `log`, scores, `finishedAt`, `gameId` but **keeps
  `clubCode`** + `expansions` so the next game of a club night stays bound.
- `editPlayers` keeps `clubCode` (you're still setting up the same club night).

Storage migrations in `storage.ts` default the new fields (`gameId`/`clubCode`/
`finishedAt` → `undefined`, `Player.rosterId` → `undefined`). The `GameRoom` seed
validator already only checks `players`/`log` arrays, so it accepts the richer
state unchanged.

### New hook `src/useClub.ts` (mirrors `useRoom.ts`, composed by `useGame`)

Owns the **club concern**, isolated from the game concern:

- **State:** active club `{ code, name, token, roster, history }` or `null`.
  Persisted to `localStorage` key `carcassonne-companion:club` for instant paint
  and to stay unlocked across reloads.
- **Actions:** `createClub(code, name, password)`, `joinClub(code, password)`,
  `leaveClub()`, `refresh()`, `renamePlayer(id, name)`, `deletePlayer(id)`.
- **`finishGame(state)`** — computes standings from the current `GameState`
  (rank by score desc, ties share a rank), POSTs to `…/games` with the game's
  `gameId` as the idempotency key, then updates the cached roster/history from the
  response. Only the **owner** calls it (solo player always; in a room, the host —
  they hold the `token`). On failure → error toast; retriable from the results
  screen (state is already `finishedAt`, so retry is safe/idempotent).
- **`leaderboard`** — derived (memoised) from `history`, excluding soft-deleted
  players: per player `{ wins, played, winRate, avg, best }`, sorted **wins →
  winRate → avg**. Ties in a game each count as a win (shared rank 1).

The active-club binding is **client-local** (which club this device is unlocked
into). Binding a *game* to a club is separate: `state.clubCode` (synced), set when
a club game is started.

### Finish flow

1. **Header menu → Finish game** — rendered only when `state.clubCode` is set
   **and** the viewer is the owner (solo, or `room.isHost`). Confirm dialog.
2. Dispatch `finishGame` → `finishedAt` syncs → **every** client in the room flips
   to the read-only results view.
3. The owner client calls `useClub.finishGame(state)` → POST standings. Success →
   roster/history refresh. Failure → retry toast.
4. **Results modal** (final ranking, winner highlighted, per-game colors) shows to
   all clients, reading standings from `state`.
5. **New game** (host-only in a room) → `newGame`, keeping the club binding, back
   to `PlayerSetup`.

Non-club games keep the existing `resetScores` / `newGame` menu items unchanged;
`Finish game` simply doesn't appear for them.

### Entering / managing a club

- **`PlayerSetup`** gains a **club affordance** at the top: if a club is active it
  shows the club name + a "playing in this club" note; otherwise a **Create /
  Join** entry. With a club active, the player-add area becomes a **roster
  picker** — saved (non-deleted) players are chips you tap to add; typing a new
  name adds a fresh player. Each added player still gets a color via the existing
  `ColorPicker` (`nextAvailableColor` default). The started game carries
  `clubCode` + each player's `rosterId` (typed-in players have none until finish).
- **Header menu → Club** opens the **Club modal** with three tabs:
  **Leaderboard / History / Roster**. Roster tab supports **rename** and
  **delete** (soft). The modal also hosts **create / join / leave**. On the
  create form the **club code** can be typed or filled by a **Suggest** button
  that generates a human-readable code (e.g. an adjective-noun pair or a short
  base-32 token); uniqueness is confirmed on submit (a taken code returns `409`
  and the form re-prompts).
- **In a room:** the host binds the room to their active club **at create time** —
  the seeded `GameState` already has `clubCode` + `rosterId`s. Non-hosts receive
  `clubCode` in state and see a club badge, but cannot finish or manage the club
  (they don't hold the token; the Finish item and roster edits are host-only,
  matching how reset / new-game are already gated).

### Localization & theming

Every new string is added to the `Strings` interface in `src/i18n.ts` with
**both `en` and `ru`** values (TypeScript enforces completeness), using the
Russian domain terms above and correct pluralization (`pluralRu`) for counts
("N games", "N wins"). All new surfaces use the existing **semantic color
tokens** (`bg-surface`, `text-fg`, `bg-overlay/N`, `border-line/N`, …) so dark /
light / system all work — no raw `bg-gray-*` / `text-white` for neutrals.

---

## Mobile / tablet UX (first-class requirement)

The app is mobile-first (`max-w-md` phone column, `md:max-w-5xl` tablet
two-column). The club surfaces must feel native on a phone and make use of tablet
width. Concrete requirements:

- **Bottom-sheet modals on phones.** The Club modal and the results modal use the
  existing bottom-sheet pattern (`items-end` → `rounded-t-3xl`, slide up from the
  bottom, `sm:items-center` centered card on larger screens) already used by the
  expansions sheet in `App.tsx`. Respect `env(safe-area-inset-bottom)` padding.
- **Thumb-reachable primary actions.** Finish game, Create/Join, and New game sit
  low in their sheets (bottom action bar), not at the top where a thumb can't
  reach on a tall phone.
- **Leaderboard table scrolls, the page never does.** The stats table (W/GP/Win%/
  Avg/Best) can exceed phone width; wrap it in an `overflow-x-auto` container so
  the row scrolls horizontally inside the sheet while the page body never scrolls
  sideways. Rank + name stay in a **sticky left column**; numeric columns scroll.
  On tablet the full table fits without scroll.
- **Roster picker = tap targets, not a dropdown.** Saved players are a wrapping
  grid of chips (≥44px touch height); tapping toggles them into the game. Adding
  a new name uses the existing text input. No hover-dependent affordances.
- **History as cards on phone, denser on tablet.** Each finished game is a card
  (date, winner, top-3 with colors, tap to expand full standings). Single column
  on phone; the tablet layout may show two columns to use the width.
- **Results modal is celebratory but compact.** Winner(s) prominent at top;
  full ranking below; a large **New game** button in the bottom action bar. Fits a
  phone viewport without scrolling for a typical 2–5 player game.
- **Motion respects `prefers-reduced-motion`** (consistent with the Scoreboard's
  FLIP animation guard).
- **Keyboard / inputs:** the password field uses `type="password"`
  `autocomplete`, the club-code field uppercases and restricts to
  `[A-Z0-9-]`, and forms submit on Enter.

Verification includes running the app at phone and tablet widths (`npm run
dev:lan` to test on a real phone) before the feature is called done.

---

## Testing

Pure logic is unit-tested with Vitest (matching the repo's existing
`reducer`/`roomSync`/`protocol` coverage). New tests:

- **`reducer.test.ts`** — `finishGame` sets `finishedAt`; `startGame` stamps
  `gameId`; `newGame` keeps `clubCode` + expansions, clears `finishedAt`/scores.
- **`src/game/standings.ts` + `standings.test.ts`** — a pure
  `computeStandings(players)` (rank by score desc, ties share a rank) and a pure
  `computeLeaderboard(history)` (wins → win% → avg), extracted so both are testable
  without the DO or DOM.
- **Server roster-merge** — a pure `mergeRoster(roster, standings)` helper
  (existing-id keep / name-dedupe / create) unit-tested independently of the DO.
- **Password hashing** — a pure `hashPassword`/`verifyPassword` pair
  (WebCrypto) unit-tested for round-trip + wrong-password rejection.

Hooks/components (`useClub`, the Club modal, results modal, roster picker) have no
DOM test setup in this repo, so they are verified by running the app — including
at phone and tablet widths, and a two-device room finish.

---

## File-level impact

New:
- `src/server/club.ts` — the `Club` Durable Object + pure helpers
  (`mergeRoster`, password hashing), or inline in `src/server/index.ts` if small.
- `src/useClub.ts` — the client club hook.
- `src/game/standings.ts` (+ test) — pure standings + leaderboard math.
- `src/components/ClubModal.tsx` — Leaderboard / History / Roster tabs + create/
  join/leave.
- `src/components/ResultsModal.tsx` — the finish results view.

Changed:
- `src/types.ts` — new `GameState` / `Player` fields; `Club*` types.
- `src/game/reducer.ts` — `gameId` stamp, `finishGame`, `newGame`/`editPlayers`
  keep `clubCode`.
- `src/storage.ts` — migrations for the new fields.
- `src/useGame.ts` — compose `useClub`; expose finish + club actions.
- `src/App.tsx` — Club menu item, Finish game item (owner-gated), mount the modals.
- `src/components/PlayerSetup.tsx` — club affordance + roster picker.
- `src/i18n.ts` — new `en`/`ru` strings.
- `src/server/index.ts` — `/api/club/<code>` routing (export the `Club` class).
- `wrangler.jsonc` — `CLUB` binding + `v2` migration.
- `CLAUDE.md` / `docs/multiplayer.md` — document the club layer.
```
