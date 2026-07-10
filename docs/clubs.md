# Clubs

> **Implemented — shipped 2026-07.**
> See the design spec at
> `docs/superpowers/specs/2026-07-11-game-history-club-design.md` for the full
> rationale and UX detail. This note describes the shipped architecture.

A **club** is a password-guarded, long-lived store for a group that plays
together regularly: a **roster** of players you pick from instead of retyping
names, an append-only **history** of finished games, and a **leaderboard**
derived from that history. Clubs work in both solo play and multiplayer rooms.
Solo (no-club) play is completely unchanged.

## The `Club` Durable Object (`src/server/club.ts`)

One `Club` DO instance per club code, separate from `GameRoom`. It's plain
HTTP request/response (no WebSocket, no idle-alarm expiry — a club is meant to
live indefinitely) backed by a single SQLite row (same `k`/`v` blob pattern as
`GameRoom`):

```ts
interface ClubData {
  code: string; name: string
  pwSalt: string; pwHash: string   // PBKDF2-SHA256, see below
  writeToken: string               // shared write capability, see below
  createdAt: number
  roster: RosterPlayer[]
  history: FinishedGame[]          // append-only
}
```

`RosterPlayer` is `{ id, name, createdAt, deletedAt? }` — no color (a player's
meeple color is a per-game fact, not a roster fact). `FinishedGame` is
`{ id, playedAt, expansions, standings }`, where `id` doubles as the finish
idempotency key. `Standing` is `{ rosterId, name, color, score, rank }` — a
snapshot that survives later roster renames/deletes. The leaderboard is never
stored; it's computed from `history` on the client (see below).

### Endpoints

Routed in `src/server/index.ts` alongside `/api/room/<code>`, matched by
`/^\/api\/club\/([A-Za-z0-9-]+)(?:\/.*)?$/` before the static-asset fallthrough:

| Method + path | Auth | Behaviour |
|---|---|---|
| `POST /api/club/<code>` | — | Create. Only succeeds on an empty DO (`409` if it already exists, `400` on a missing password). Hashes the password, mints a `writeToken`, returns `{ token, club }`. |
| `POST /api/club/<code>/auth` | — | Join/unlock with the password. Verifies the hash, returns `{ token, club }` on success, `401` on a wrong password, `404` if the club doesn't exist. |
| `GET /api/club/<code>` | Bearer | Refresh `{ club }` (roster + history). |
| `POST /api/club/<code>/games` | Bearer | Append a finished game. Body `{ game }`; deduped by `game.id` (a repeat is a no-op that just returns the current club). Reconciles the roster (see below), appends, persists, returns `{ club }`. |
| `PATCH /api/club/<code>/roster/<id>` | Bearer | Rename a roster player (`{ name }`). |
| `DELETE /api/club/<code>/roster/<id>` | Bearer | Soft-delete a roster player (`deletedAt`), history untouched. |

`club` in every response is the client-facing projection `{ code, name,
roster, history }` — never the password hash/salt or the write token beyond
its initial issue.

### Roster merge on finish (`src/server/roster.ts`)

`mergeRoster(roster, standings, { now, genId })` is a pure helper, unit-tested
independently of the DO (`src/server/roster.test.ts`). For each standing:

1. an existing `rosterId` that's present in the roster (even soft-deleted) is
   kept;
2. else a non-deleted roster player whose name matches trimmed,
   case-insensitively is reused (dedupes a typed-in name against a saved
   player);
3. else a new `RosterPlayer` is created.

The DO calls it with a server-generated id scheme (`${game.id}-r${n}`) so new
roster ids are deterministic within that write, then stores the rewritten
standings — history always points at real roster entries.

### Password hashing (`src/server/crypto.ts`)

`hashPassword`/`verifyPassword` wrap the global WebCrypto `PBKDF2` (available
in both the Workers runtime and Vitest's Node environment): a random 16-byte
salt per club, 100k iterations, SHA-256, base64-encoded salt/hash. Verification
compares in constant time. Unit-tested for round-trip + wrong-password
rejection in `src/server/crypto.test.ts`. `randomToken()` mints the 24-byte
`writeToken`.

Writes (everything past create/auth) require `Authorization: Bearer
<writeToken>`. The token is a **shared capability**, not per-user auth: anyone
who knows the club password can obtain it via `/auth`. That's the intentional
security level for a hobby club, not a multi-tenant system.

### `wrangler.jsonc`

A second DO binding plus a new SQLite migration tag, additive to the existing
room config:

```jsonc
"durable_objects": { "bindings": [
  { "name": "GAME_ROOM", "class_name": "GameRoom" },
  { "name": "CLUB",      "class_name": "Club" }
]},
"migrations": [
  { "tag": "v1", "new_sqlite_classes": ["GameRoom"] },
  { "tag": "v2", "new_sqlite_classes": ["Club"] }
]
```

## `GameState` additions

All optional, all defaulted by a `storage.ts` migration so old saves and old
room snapshots keep working, and all sync through a room like any other field:

```ts
interface GameState {
  // …existing…
  gameId?: string        // stamped at startGame; the finish idempotency key
  clubCode?: string      // the club this game is bound to; undefined = ordinary game
  finishedAt?: number     // set by finishGame → read-only results view for everyone
}
interface Player {
  // …existing…
  rosterId?: string      // links to a club RosterPlayer; undefined until finish resolves it
}
```

The reducer (`src/game/reducer.ts`) stays pure — no club I/O in it:

- `startGame { gameId, clubCode? }` stamps both onto state alongside `started`.
- `finishGame { at }` sets `finishedAt`, guarded to only apply while
  `started && !finishedAt` (a second finish, or finishing before start, is a
  no-op that returns the same reference).
- `newGame` resets to `emptyGame` and only carries over `expansions` — it
  clears `gameId`, `clubCode` and `finishedAt` along with everything else, so
  starting the next game re-applies whatever club is currently active on the
  device (see `useGame.startGame` below), rather than the binding persisting
  by itself across games.
- `editPlayers` just flips `started` back to `false`, so it keeps `clubCode`
  (you're still mid-setup for the same club night).

## `useClub` (`src/useClub.ts`, composed by `useGame`)

Mirrors the shape of `useRoom.ts`: owns the **club concern**, separate from the
game concern.

- **State:** the active club `{ code, name, token, roster, history }` or
  `null`, persisted to `localStorage` under `carcassonne-companion:club` for
  instant paint and to stay unlocked across reloads.
- **Actions:** `createClub`, `joinClub`, `leaveClub`, `refresh`,
  `renamePlayer`, `deletePlayer` — thin wrappers around the endpoints above,
  all folding the returned `club` projection back into the cached state.
- **`recordFinish(state)`** — builds a `FinishedGame` from the current
  `GameState` (`id: state.gameId`, `standings: computeStandings(state.players)`)
  and `POST`s it to `.../games`. Idempotent by `gameId`, so retrying after a
  network failure is safe.
- **`leaderboard`** — memoised `computeLeaderboard(history, roster)`.

`src/game/standings.ts` holds the two pure, independently-tested functions
(`standings.test.ts`):

- `computeStandings(players)` — ranks by score descending; tied scores share a
  rank (`1, 1, 3, …`). A typed-in player with no `rosterId` gets `''`; the
  server resolves it on finish via `mergeRoster`.
- `computeLeaderboard(history, roster)` — aggregates wins/games/scores per
  roster player across `history`, excluding soft-deleted players, and sorts by
  **wins → win rate → average score → name**. A tied rank-1 in a game counts as
  a win for everyone sharing it.

## The finish flow (owner writes)

The **owner** is whoever is allowed to write to the club: the solo player, or
in a room, the host (`room.isHost`). This is the same gating `GameRoom` already
uses for `resetScores`/`newGame` — `finishGame` is a third entry in
`HOST_ONLY_ACTIONS` (`src/game/protocol.ts`), so the Durable Object rejects a
non-host's `finishGame` message server-side, not just in the UI.

1. `App.tsx` only renders the **Finish game** menu item when
   `state.clubCode && isOwner && !isFinished` (`isOwner = !room || room.isHost`).
2. `useGame.finishGame()` dispatches `{ type: 'finishGame', at }`. In a room
   this goes over the socket like any other action, so **every** connected
   client's `finishedAt` flips together and everyone's UI switches to the
   read-only results view at the same moment.
3. The dispatching client also calls `useClub.recordFinish(snapshot)` — a POST
   of the pre-finish player standings to the club, using `state.gameId` as the
   idempotency key. On failure, `useGame` exposes `finishError` and
   `retryFinish()`; because the write is idempotent and the game is already in
   its finished state, retrying is always safe.
4. `ResultsModal` (`src/components/ResultsModal.tsx`) shows the final ranking
   (winner(s) highlighted, computed client-side with the same
   `computeStandings`) to every client, reading straight from `state` — it
   doesn't need the club write to have succeeded to render.
5. **New game** (host-only in a room) dispatches `newGame`, which — per the
   reducer behaviour above — clears the club binding along with the rest of
   state; the next game re-binds to whatever club is active on that device
   when `startGame` runs.

Only the owner ever touches the club API from the client; non-owners in a room
see the `clubCode` (for a badge) but hold no `writeToken` and can't finish or
edit the roster — enforced both by hiding the UI and by the DO's own
`writeToken` check.

## Entering / managing a club

`PlayerSetup.tsx` shows a club affordance: with a club active, adding a player
becomes a roster picker (tap a saved, non-deleted roster player to add them
with a fresh color, or type a new name) instead of only free text; without one,
it's an entry point into create/join. The header's **Club modal**
(`src/components/ClubModal.tsx`) has three tabs — **Leaderboard / History /
Roster** — plus create/join/leave; the Roster tab supports rename and soft
delete.

## Localization

Every club-related string lives in `src/i18n.ts`'s `Strings` interface with
both `en` and `ru` values, using the same official rule-book Russian terms as
the rest of the app (клуб, состав/игроки, таблица лидеров, история игр,
завершить игру).

## Testing

New Vitest suites, alongside the existing `reducer`/`roomSync`/`protocol`
coverage:

- `src/game/standings.test.ts` — `computeStandings` ranking/ties,
  `computeLeaderboard` sorting and soft-delete exclusion.
- `src/server/crypto.test.ts` — password hash round-trip + wrong-password
  rejection.
- `src/server/roster.test.ts` — `mergeRoster`'s keep/dedupe/create paths.
- `src/game/reducer.test.ts` gained cases for `startGame`'s `gameId`/`clubCode`
  stamping, `finishGame`'s guard/idempotency, and `newGame` clearing
  `gameId`/`clubCode`/`finishedAt`.

`useClub`, the Club modal and the results modal have no DOM test setup in this
repo (as with `useRoom` and the rest of the UI), so they're verified by running
the app, including a two-device room finish.

## Known v1 limitations

- Finishing a game needs connectivity — there's no offline finish queue (the
  game stays in its finished state and the write can be retried).
- The write token is a shared capability tied to the password, not per-user
  auth.
- No UI to restore a soft-deleted roster player yet (the data model already
  supports it).
