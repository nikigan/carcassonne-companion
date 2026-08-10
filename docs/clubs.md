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
| `POST /api/club/<code>` | — | Create. Rate-limited (see below). Only succeeds on an empty DO (`409` if it already exists, `400` on a missing password). Hashes the password, mints a `writeToken`, returns `{ token, club }`. |
| `POST /api/club/<code>/auth` | — | Join/unlock with the password. Rate-limited (see below). Verifies the hash, returns `{ token, club }` on success, `401` on a wrong password, `404` if the club doesn't exist. |
| `GET /api/club/<code>` | Bearer | Refresh `{ club }` (roster + history). |
| `POST /api/club/<code>/rotate` | Bearer | Mint a fresh `writeToken`, invalidating the old one immediately, and return `{ token, club }` — the same shape `/auth` returns. Any member holding the current token may do this; clubs have no owner concept, so the recovery path for a leaked token is "re-enter the password everyone already knows", not "ask whoever created the club." (`src/server/club.ts:139-143`.) |
| `POST /api/club/<code>/games` | Bearer | Append a finished game. Body `{ game }`; deduped by `game.id` (a repeat is a no-op that just returns the current club). Reconciles the roster (see below), appends, persists, returns `{ club }`. |
| `PATCH /api/club/<code>/roster/<id>` | Bearer | Rename a roster player (`{ name }`). |
| `DELETE /api/club/<code>/roster/<id>` | Bearer | Soft-delete a roster player (`deletedAt`), history untouched. |

`club` in every response is the client-facing projection `{ code, name,
roster, history, voice }` — never the password hash/salt or the write token
beyond its initial issue. `voice` is a boolean the `Club` DO computes itself
(`entitled()`, `src/server/club.ts:65-67`) from the `VOICE_CLUBS` Worker
secret, read fresh on every request rather than cached — it's the single
source of truth the client renders its microphone button on. The full voice
entitlement design (the allow-list secret, `authorizeVoice`, fail-closed
behaviour) lives in [`docs/voice.md`](voice.md), not here — this note only
covers the shape it adds to the club API.

### Rate limiting the password doors

A `CLUB_AUTH_LIMITER` Rate Limiting binding (`wrangler.jsonc:47`, namespace
`1002`, 10 requests/60s) sits in front of both unauthenticated doors — club
creation (`POST /api/club/<code>` with no sub-path) and joining (`POST
/api/club/<code>/auth`) — enforced in the Worker router
(`src/server/index.ts:188-205`) *before* the request ever reaches the `Club`
Durable Object. Both doors share **one** budget, keyed `auth:<code>`
(`src/server/index.ts:191`), because what needs bounding is the total PBKDF2
spend against one club code, not which door it came through: a successful
call on either door costs the DO 100k PBKDF2 iterations (`hashPassword`/
`verifyPassword`, `src/server/crypto.ts`) — hashing a new password or
verifying an existing one. Creation isn't always that expensive, though: it
returns `409`/`400` before `hashPassword` runs when the club already exists
or the request has no password (`src/server/club.ts:93,96`), so a create
against an existing code spends a limiter slot for free. That makes stalling
a club's joins cheaper for a stranger than the PBKDF2 framing implies — ten
rejected creates against a known code do it, no hashing required.

It's keyed on the **club code**, not the caller's IP
(`src/server/index.ts:178-182`): a distributed guesser walks straight through
an IP key, and what actually needs protecting is this club's password and
this object's CPU, not a particular network address. The accepted trade-off:
a stranger who knows or guesses a club code can spend its entire budget and
stall a real member's join for up to a minute. On a limiter failure the
router fails **open** (`src/server/index.ts:193-203`) — refusing every club
request because the limiter itself hiccuped is worse than briefly unbounded
PBKDF2 spend; the password check right after is still the real boundary.

This was added alongside the voice entitlement and is separate from
`/api/voice`'s own `VOICE_LIMITER` (see `docs/voice.md`) — a club's password
door is worth protecting on its own even where no voice entitlement is in
play, and became more urgent once a club password could also unlock the
voice assistant.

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
security level for a hobby club, not a multi-tenant system. `POST
/api/club/<code>/rotate` (behind this same token check) mints a fresh token
and kills the old one immediately — the recovery path for a token suspected
leaked, without changing the underlying capability model: rotation still
requires holding a currently-valid token or the password, never an identity
check.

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

- **State:** the active club `{ code, name, token, roster, history, voice? }`
  or `null`, persisted to `localStorage` under
  `carcassonne-companion:club` for instant paint and to stay unlocked across
  reloads (`ActiveClub`, `src/useClub.ts:6-15`). `voice` is optional rather
  than defaulted, on purpose: a cache written before voice existed simply has
  no value there, and every read falls back with `?? false` so an old cache
  fails closed (no mic) until the next refresh fills it in, rather than
  defaulting open.
- **Actions:** `createClub`, `joinClub`, `leaveClub`, `refresh`,
  `renamePlayer`, `deletePlayer`, `rotateToken` — thin wrappers around the
  endpoints above, all folding the returned `club` projection (including
  `voice`) back into the cached state.
- **`recordFinish(state)`** — builds a `FinishedGame` from the current
  `GameState` (`id: state.gameId`, `standings: computeStandings(state.players)`)
  and `POST`s it to `.../games`. Idempotent by `gameId`, so retrying after a
  network failure is safe.
- **`voiceCredential()`** (`src/useClub.ts:208-212`) — a getter, not a
  memoised value, returning `{ code, token } | null`: `null` when there's no
  active club or `voice` is falsy, so `/api/voice` is simply never called for
  an unentitled club rather than called and refused. It's a getter because
  `useVoice`'s `send` runs from a `MediaRecorder` `onstop` handler that closed
  over an older render — after a rotation, reading a captured token value
  would resend a guaranteed-401 token; reading through the getter always gets
  what's current.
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

### Session expiry and recovery

Every authenticated call funnels through one helper, `authedFetch`
(`src/useClub.ts:99-117`), which is where a `401` is interpreted. A `401` on
an authenticated call means the stored token is no longer the club's — most
likely another member rotated it — and `authedFetch` maps that to the error
key `clubSessionExpired` rather than a generic failure, **without** clearing
the cached club (`src/useClub.ts:107-114`): losing a player's club code
because their token went stale is a worse outcome than the error itself.
`ClubContent` in `src/components/ClubModal.tsx` (`sessionExpired`, line 152)
renders that specific error with a password field that re-authenticates using
the code it already has — the player never has to retype or relocate the club
code, only its password (`reauth`, `ClubModal.tsx:154-159`; the recovery UI,
`ClubModal.tsx:177-203`).

The **rotate** button (`ClubModal.tsx:206-214`, confirmed before firing) is
the other half of this: any member can invalidate the current token on
purpose — the recovery path for one they suspect leaked — and every other
device sees exactly the same `clubSessionExpired` → reauth flow the next time
it makes an authenticated call.

### The mount refresh

`useClub` also refreshes the cached club once on mount when a club is
already cached (`src/useClub.ts:149-155`), guarded by a `useRef` rather than
an empty-deps effect alone so React StrictMode's dev-mode double-invoke can't
fire it twice. The purpose is narrow: a club just added to `VOICE_CLUBS`
should reach a member who had already joined, without them having to open the
club menu first (previously the only other trigger for a refresh) — otherwise
their cached `voice: false` would hide the mic indefinitely. Revocation needs
no such push, since it's enforced server-side on the very next `/api/voice`
call regardless of what's cached.

This call is deliberately **quiet** — it passes `quiet = true` into
`authedFetch`, which skips every `setError` on a failure path but still
persists a *successful* response the same as always
(`src/useClub.ts:99-117, 149-155`). This app is an installable PWA whose
ordinary cold start is offline solo play, and a device with a cached club can
just as easily start offline — a loud background call would then surface
`clubError` (or, worse, `clubSessionExpired`) for a request the user never
asked for and doesn't know happened, and an earlier version that cleared that
error unconditionally could just as easily wipe out an error the user's *own*
concurrent action had just set. A real problem still surfaces normally the
next time the user does something that calls `authedFetch` on purpose —
`refresh()` does that loudly, by design.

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
Roster** — plus create/join/leave and a **rotate token** action; the Roster
tab supports rename and soft delete. The club-code input in the create/join
form caps at `maxLength={64}` — matching the shape the voice gate checks a
club code against (`/^[A-Z0-9-]{1,64}$/`, `src/server/voice.ts`) — so a
hand-typed code can't land in a state where every club endpoint accepts it
except `/api/voice`.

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
