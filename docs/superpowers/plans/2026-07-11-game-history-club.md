# Clubs — roster, game history & leaderboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a password-guarded **club** (a new Cloudflare Durable Object) that stores a persistent player roster, an append-only history of finished games, and a computed leaderboard; add roster-picking in setup and an explicit **finish game** action that records standings into the bound club — working in both solo and multiplayer-room play.

**Architecture:** A new `Club` Durable Object (request/response HTTP, SQLite, long-lived) sits alongside the existing `GameRoom`. The shared pure reducer gains `gameId` / `finishGame` / a `clubCode` binding and `Player.rosterId`; the club **write** is a client-orchestrated side effect performed by the game **owner** (solo player, or room host). A new `useClub` hook mirrors `useRoom`. Pure standings/leaderboard math and the server's roster-merge + password hashing are extracted as unit-tested helpers.

**Tech Stack:** React 19 + TypeScript + Vite 6 + Tailwind v4; Cloudflare Workers + Durable Objects (SQLite, `cloudflare:workers`); Vitest (node env) for pure logic; WebCrypto PBKDF2 for password hashing.

## Global Constraints

- **Gate before every commit:** `npm run test:run` green **and** `npm run build` clean (strict `tsc -b` + vite build). Never commit red.
- **No linter** is configured; the type-check is the lint.
- **Localization is mandatory:** every user-facing string is a key in the `Strings` interface in `src/i18n.ts` with **both** `en` and `ru` values (TypeScript enforces completeness). Russian uses official rule-book terms; counts use `pluralRu`. No hard-coded UI text in components.
- **Theming:** use only the semantic tokens (`bg-canvas`, `bg-surface`, `text-fg`, `bg-overlay/N`, `border-line/N`, `ring-line/N`, `bg-scrim/N`, `bg-field`). No raw `bg-gray-*` / `text-white` / `white|black/N` for neutrals (saturated-accent buttons may keep `text-white`).
- **Mobile/tablet first:** phone column is `max-w-md`, tablet `md:max-w-5xl`. New modals are bottom-sheets on phones (`items-end` → `rounded-t-3xl`, `sm:items-center`) with `env(safe-area-inset-bottom)` padding; primary actions sit in a bottom action bar; wide tables scroll inside an `overflow-x-auto` container (the page body never scrolls sideways); touch targets ≥ 44px; motion respects `prefers-reduced-motion`.
- **Never mention the assistant** in commits, comments, or anywhere (per repo/user convention).
- **Reducer stays pure:** impure values (ids, timestamps) travel in action payloads; no `Date.now()`/`Math.random()`/`fetch` inside `applyAction`.
- **Ids** come from `uid()` in `src/storage.ts`.

---

## Task 1: Domain types

**Files:**
- Modify: `src/types.ts`

**Interfaces:**
- Produces: `GameState.gameId?: string`, `GameState.clubCode?: string`, `GameState.finishedAt?: number`, `Player.rosterId?: string`; new exported types `RosterPlayer`, `Standing`, `FinishedGame`, `ClubView`.

- [ ] **Step 1: Add the club types and new state fields**

In `src/types.ts`, add the `rosterId` field to `Player` (after `gold`):

```ts
export interface Player {
  id: string
  name: string
  color: string
  score: number
  goods: TradeGoods
  gold: number
  /** Links this game player to a club RosterPlayer. Undefined = a typed-in
   *  player, created in the roster when the game is finished. */
  rosterId?: string
}
```

Add the new optional fields to `GameState` (after `pendingMessages`):

```ts
export interface GameState {
  players: Player[]
  log: ScoreEntry[]
  started: boolean
  expansions: ExpansionConfig
  pendingMessages: string[]
  /** Stable id stamped at startGame; the finish idempotency key. */
  gameId?: string
  /** The club this game is bound to (undefined = ordinary, non-club game). */
  clubCode?: string
  /** Set by the finishGame action → the board becomes a read-only results view. */
  finishedAt?: number
}
```

Append the club domain types at the end of the file:

```ts
/* ------------------------------------------------------------------ *
 * Clubs — persistent roster, game history & leaderboard
 * ------------------------------------------------------------------ */

/** A persistent club player. No stored color — colors change every game. */
export interface RosterPlayer {
  id: string
  name: string
  createdAt: number
  /** Soft delete: hidden from the picker + leaderboard; history is untouched. */
  deletedAt?: number
}

/** One player's line in a finished game. `color` is the meeple used THAT game. */
export interface Standing {
  rosterId: string
  name: string
  color: string
  score: number
  /** 1-based; ties share a rank (1,1,3,…). */
  rank: number
}

/** An immutable history record of one finished game. */
export interface FinishedGame {
  id: string
  playedAt: number
  expansions: ExpansionConfig
  standings: Standing[]
}

/** The client-facing projection of a club (never carries hashes or the token). */
export interface ClubView {
  code: string
  name: string
  roster: RosterPlayer[]
  history: FinishedGame[]
}
```

- [ ] **Step 2: Verify it type-checks**

Run: `npm run build`
Expected: PASS (no type errors — all additions are optional/new, so existing code still compiles).

- [ ] **Step 3: Commit**

```bash
git add src/types.ts
git commit -m "Add club domain types and finish/roster fields to game state"
```

---

## Task 2: Pure standings & leaderboard math

**Files:**
- Create: `src/game/standings.ts`
- Test: `src/game/standings.test.ts`

**Interfaces:**
- Consumes: `Player`, `Standing`, `FinishedGame`, `RosterPlayer` (Task 1).
- Produces: `computeStandings(players: Player[]): Standing[]`; `computeLeaderboard(history: FinishedGame[], roster: RosterPlayer[]): LeaderRow[]`; `interface LeaderRow { rosterId: string; name: string; played: number; wins: number; winRate: number; avg: number; best: number }`.

- [ ] **Step 1: Write the failing test**

Create `src/game/standings.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { computeStandings, computeLeaderboard } from './standings'
import type { Player, FinishedGame, RosterPlayer } from '../types'
import { emptyGoods } from '../types'
import { BASE_ONLY } from '../expansions'

const player = (id: string, name: string, score: number, rosterId?: string): Player => ({
  id, name, color: '#fff', score, goods: emptyGoods(), gold: 0, rosterId,
})

describe('computeStandings', () => {
  it('ranks by score desc; ties share a rank', () => {
    const st = computeStandings([
      player('a', 'A', 50, 'ra'),
      player('b', 'B', 100, 'rb'),
      player('c', 'C', 100, 'rc'),
    ])
    expect(st.map((s) => [s.name, s.rank])).toEqual([['B', 1], ['C', 1], ['A', 3]])
  })

  it('maps a typed-in player (no rosterId) to an empty rosterId', () => {
    const st = computeStandings([player('a', 'A', 10)])
    expect(st[0].rosterId).toBe('')
  })
})

describe('computeLeaderboard', () => {
  const roster: RosterPlayer[] = [
    { id: 'ra', name: 'Alice', createdAt: 1 },
    { id: 'rb', name: 'Bob', createdAt: 1 },
    { id: 'rc', name: 'Carol', createdAt: 1, deletedAt: 2 },
  ]
  const history: FinishedGame[] = [
    { id: 'g1', playedAt: 1, expansions: BASE_ONLY, standings: [
      { rosterId: 'ra', name: 'Alice', color: '#f00', score: 80, rank: 1 },
      { rosterId: 'rb', name: 'Bob', color: '#00f', score: 60, rank: 2 },
      { rosterId: 'rc', name: 'Carol', color: '#0f0', score: 90, rank: 1 },
    ] },
    { id: 'g2', playedAt: 2, expansions: BASE_ONLY, standings: [
      { rosterId: 'ra', name: 'Alice', color: '#f00', score: 100, rank: 1 },
      { rosterId: 'rb', name: 'Bob', color: '#00f', score: 100, rank: 1 },
    ] },
  ]

  it('aggregates wins/played/avg/best, excludes deleted, sorts by wins→winRate→avg', () => {
    const rows = computeLeaderboard(history, roster)
    expect(rows.map((r) => r.name)).toEqual(['Alice', 'Bob']) // Carol excluded (deleted)
    const alice = rows[0]
    expect(alice).toMatchObject({ played: 2, wins: 2, best: 100 })
    expect(alice.winRate).toBeCloseTo(1)
    expect(alice.avg).toBeCloseTo(90)
    const bob = rows[1]
    expect(bob).toMatchObject({ played: 2, wins: 1, best: 100 })
    expect(bob.winRate).toBeCloseTo(0.5)
    expect(bob.avg).toBeCloseTo(80)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- standings`
Expected: FAIL ("Cannot find module './standings'").

- [ ] **Step 3: Write the implementation**

Create `src/game/standings.ts`:

```ts
import type { Player, Standing, FinishedGame, RosterPlayer } from '../types'

/** Rank players by score desc; equal scores share a rank (1,1,3,…). A typed-in
 *  player with no rosterId gets `''` — the server resolves it on finish. */
export function computeStandings(players: Player[]): Standing[] {
  const sorted = [...players].sort((a, b) => b.score - a.score)
  const out: Standing[] = []
  sorted.forEach((p, i) => {
    const rank = i > 0 && sorted[i - 1].score === p.score ? out[i - 1].rank : i + 1
    out.push({ rosterId: p.rosterId ?? '', name: p.name, color: p.color, score: p.score, rank })
  })
  return out
}

export interface LeaderRow {
  rosterId: string
  name: string
  played: number
  wins: number
  winRate: number
  avg: number
  best: number
}

/** Cross-game ranking derived from history. Excludes soft-deleted roster
 *  players. Sort: wins → win rate → average → name. */
export function computeLeaderboard(history: FinishedGame[], roster: RosterPlayer[]): LeaderRow[] {
  const active = new Map(roster.filter((p) => !p.deletedAt).map((p) => [p.id, p]))
  const agg = new Map<string, { scores: number[]; wins: number }>()
  for (const g of history) {
    for (const s of g.standings) {
      if (!active.has(s.rosterId)) continue
      const cur = agg.get(s.rosterId) ?? { scores: [], wins: 0 }
      cur.scores.push(s.score)
      if (s.rank === 1) cur.wins += 1
      agg.set(s.rosterId, cur)
    }
  }
  const rows: LeaderRow[] = [...agg.entries()].map(([rosterId, v]) => {
    const played = v.scores.length
    const total = v.scores.reduce((a, b) => a + b, 0)
    return {
      rosterId,
      name: active.get(rosterId)!.name,
      played,
      wins: v.wins,
      winRate: played ? v.wins / played : 0,
      avg: played ? total / played : 0,
      best: played ? Math.max(...v.scores) : 0,
    }
  })
  rows.sort((a, b) => b.wins - a.wins || b.winRate - a.winRate || b.avg - a.avg || a.name.localeCompare(b.name))
  return rows
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:run -- standings`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/game/standings.ts src/game/standings.test.ts
git commit -m "Add pure standings and leaderboard math"
```

---

## Task 3: Reducer — gameId, finishGame, roster binding + state passthrough

**Files:**
- Modify: `src/game/reducer.ts`
- Modify: `src/game/protocol.ts:12`
- Modify: `src/storage.ts:16-25` (loadGame passthrough)
- Modify: `src/useGame.ts` (startGame now passes `gameId`)
- Test: `src/game/reducer.test.ts`

**Interfaces:**
- Consumes: types from Task 1.
- Produces: `GameAction` variants `addPlayer` gains `rosterId?: string`; `startGame` becomes `{ type: 'startGame'; gameId: string; clubCode?: string }`; new `{ type: 'finishGame'; at: number }`. `HOST_ONLY_ACTIONS` includes `'finishGame'`.

- [ ] **Step 1: Write the failing tests**

Append to `src/game/reducer.test.ts` inside the top-level `describe('applyAction', …)` block (before its closing `})`):

```ts
  it('startGame stamps gameId and clubCode and marks started', () => {
    const s0 = { ...gameWith([{ id: 'a' }]), started: false }
    const s1 = applyAction(s0, { type: 'startGame', gameId: 'game-1', clubCode: 'MYCLUB' })
    expect(s1.started).toBe(true)
    expect(s1.gameId).toBe('game-1')
    expect(s1.clubCode).toBe('MYCLUB')
  })

  it('startGame with no clubCode leaves the game unbound', () => {
    const s0 = { ...gameWith([{ id: 'a' }]), started: false }
    const s1 = applyAction(s0, { type: 'startGame', gameId: 'game-1' })
    expect(s1.clubCode).toBeUndefined()
  })

  it('finishGame sets finishedAt only while started and not already finished', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, { type: 'finishGame', at: 42 })
    expect(s1.finishedAt).toBe(42)
    // idempotent: a second finish is a no-op
    expect(applyAction(s1, { type: 'finishGame', at: 99 })).toBe(s1)
    // a not-started game cannot finish
    const notStarted = { ...s0, started: false }
    expect(applyAction(notStarted, { type: 'finishGame', at: 1 })).toBe(notStarted)
  })

  it('addPlayer carries a rosterId when supplied', () => {
    const s0 = { ...emptyGame }
    const s1 = applyAction(s0, { type: 'addPlayer', id: 'p1', name: 'Al', color: '#fff', rosterId: 'r1' })
    expect(s1.players[0].rosterId).toBe('r1')
  })

  it('newGame clears gameId, clubCode and finishedAt', () => {
    let s = applyAction(gameWith([{ id: 'a' }]), { type: 'startGame', gameId: 'g', clubCode: 'C' })
    s = applyAction(s, { type: 'finishGame', at: 1 })
    const ng = applyAction(s, { type: 'newGame' })
    expect(ng.gameId).toBeUndefined()
    expect(ng.clubCode).toBeUndefined()
    expect(ng.finishedAt).toBeUndefined()
  })
```

- [ ] **Step 2: Run to verify failure**

Run: `npm run test:run -- reducer`
Expected: FAIL (startGame/finishGame signatures/behaviour not present).

- [ ] **Step 3: Update the action union and reducer**

In `src/game/reducer.ts`, edit the `GameAction` union: change the `addPlayer` and `startGame` lines and add `finishGame`:

```ts
  | { type: 'addPlayer'; id: string; name: string; color: string; rosterId?: string }
  | { type: 'updatePlayer'; id: string; patch: Partial<Pick<Player, 'name' | 'color'>> }
  | { type: 'removePlayer'; id: string }
  | { type: 'startGame'; gameId: string; clubCode?: string }
  | { type: 'finishGame'; at: number }
  | { type: 'editPlayers' }
```

In the `addPlayer` case, carry `rosterId`:

```ts
    case 'addPlayer':
      return {
        ...s,
        players: [...s.players, {
          id: action.id,
          name: action.name.trim() || `#${s.players.length + 1}`,
          color: action.color, score: 0, goods: emptyGoods(), gold: 0,
          rosterId: action.rosterId,
        }],
      }
```

Replace the `startGame` case and add a `finishGame` case right after it:

```ts
    case 'startGame':
      return s.players.length > 0
        ? { ...s, started: true, gameId: action.gameId, clubCode: action.clubCode }
        : s
    case 'finishGame':
      return s.started && !s.finishedAt ? { ...s, finishedAt: action.at } : s
```

- [ ] **Step 4: Make `finishGame` host-only in a room**

In `src/game/protocol.ts:12`, add `'finishGame'` to `HOST_ONLY_ACTIONS`:

```ts
export const HOST_ONLY_ACTIONS: readonly GameAction['type'][] = ['newGame', 'resetScores', 'finishGame']
```

- [ ] **Step 5: Persist the new state fields**

In `src/storage.ts`, update the returned object in `loadGame()` (the block starting at line 16) to carry the new fields through a reload:

```ts
    return {
      players: parsed.players.map(migratePlayer),
      log,
      started: Boolean(parsed.started),
      expansions: normalizeConfig(parsed.expansions, ALL_ON),
      pendingMessages: Array.isArray(parsed.pendingMessages) ? parsed.pendingMessages : [],
      gameId: parsed.gameId,
      clubCode: parsed.clubCode,
      finishedAt: parsed.finishedAt,
    }
```

(`migratePlayer` already spreads `...player`, so `rosterId` survives automatically — no change needed there.)

- [ ] **Step 6: Fix the `startGame` caller so the build stays green**

In `src/useGame.ts`, update the `startGame` callback to pass a `gameId` (club binding is added in Task 9 — for now pass no `clubCode`):

```ts
  const startGame = useCallback(() => dispatch({ type: 'startGame', gameId: uid() }), [dispatch])
```

- [ ] **Step 7: Run tests and build**

Run: `npm run test:run -- reducer`
Expected: PASS.
Run: `npm run build`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/game/reducer.ts src/game/protocol.ts src/storage.ts src/useGame.ts src/game/reducer.test.ts
git commit -m "Reducer: stamp gameId, add finishGame, bind clubCode, carry rosterId"
```

---

## Task 4: Server password hashing

**Files:**
- Create: `src/server/crypto.ts`
- Test: `src/server/crypto.test.ts`

**Interfaces:**
- Produces: `hashPassword(password: string): Promise<{ salt: string; hash: string }>`; `verifyPassword(password: string, salt: string, hash: string): Promise<boolean>`; `randomToken(): string`. All base64 strings; uses the global WebCrypto (`crypto.subtle`, available in Workers and the Node test env).

- [ ] **Step 1: Write the failing test**

Create `src/server/crypto.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword, randomToken } from './crypto'

describe('password hashing', () => {
  it('round-trips the correct password and rejects a wrong one', async () => {
    const { salt, hash } = await hashPassword('correct horse')
    expect(await verifyPassword('correct horse', salt, hash)).toBe(true)
    expect(await verifyPassword('wrong', salt, hash)).toBe(false)
  })

  it('uses a fresh salt each time', async () => {
    const a = await hashPassword('same')
    const b = await hashPassword('same')
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
  })

  it('randomToken returns a non-empty, varying string', () => {
    expect(randomToken().length).toBeGreaterThan(0)
    expect(randomToken()).not.toBe(randomToken())
  })
})
```

- [ ] **Step 2: Run to verify failure**

Run: `npm run test:run -- crypto`
Expected: FAIL ("Cannot find module './crypto'").

- [ ] **Step 3: Implement**

Create `src/server/crypto.ts`:

```ts
// Password hashing for clubs. PBKDF2-SHA256 with a random per-club salt.
// Uses the global WebCrypto, available both in the Workers runtime and in the
// Node/Vitest test environment. All returned strings are base64.

const ENC = new TextEncoder()
const ITERATIONS = 100_000

function toB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64)
  const bytes = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i)
  return bytes
}

async function derive(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', ENC.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    key,
    256,
  )
  return toB64(bits)
}

export async function hashPassword(password: string): Promise<{ salt: string; hash: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derive(password, salt)
  return { salt: toB64(salt.buffer), hash }
}

export async function verifyPassword(password: string, salt: string, hash: string): Promise<boolean> {
  const candidate = await derive(password, fromB64(salt))
  if (candidate.length !== hash.length) return false
  let diff = 0
  for (let i = 0; i < candidate.length; i++) diff |= candidate.charCodeAt(i) ^ hash.charCodeAt(i)
  return diff === 0
}

/** A random shared write-capability token (base64). */
export function randomToken(): string {
  return toB64(crypto.getRandomValues(new Uint8Array(24)).buffer)
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm run test:run -- crypto`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/crypto.ts src/server/crypto.test.ts
git commit -m "Add PBKDF2 password hashing for clubs"
```

---

## Task 5: Server roster merge

**Files:**
- Create: `src/server/roster.ts`
- Test: `src/server/roster.test.ts`

**Interfaces:**
- Consumes: `RosterPlayer`, `Standing` (Task 1).
- Produces: `mergeRoster(roster: RosterPlayer[], standings: Standing[], opts: { now: number; genId: () => string }): { roster: RosterPlayer[]; resolved: Standing[] }`.

- [ ] **Step 1: Write the failing test**

Create `src/server/roster.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { mergeRoster } from './roster'
import type { RosterPlayer, Standing } from '../types'

const standing = (name: string, rosterId = ''): Standing => ({ rosterId, name, color: '#fff', score: 10, rank: 1 })

describe('mergeRoster', () => {
  it('keeps an existing rosterId', () => {
    const roster: RosterPlayer[] = [{ id: 'r1', name: 'Alice', createdAt: 1 }]
    const { roster: next, resolved } = mergeRoster(roster, [standing('Alice', 'r1')], { now: 5, genId: () => 'X' })
    expect(next).toHaveLength(1)
    expect(resolved[0].rosterId).toBe('r1')
  })

  it('dedupes a typed-in name against an existing (case-insensitive) roster player', () => {
    const roster: RosterPlayer[] = [{ id: 'r1', name: 'Alice', createdAt: 1 }]
    const { roster: next, resolved } = mergeRoster(roster, [standing('  alice ')], { now: 5, genId: () => 'X' })
    expect(next).toHaveLength(1)
    expect(resolved[0].rosterId).toBe('r1')
  })

  it('creates a new roster player for a genuinely new name', () => {
    const { roster: next, resolved } = mergeRoster([], [standing('Zoe')], { now: 7, genId: () => 'new-1' })
    expect(next).toEqual([{ id: 'new-1', name: 'Zoe', createdAt: 7 }])
    expect(resolved[0].rosterId).toBe('new-1')
  })

  it('does not reuse a soft-deleted player for name dedupe (creates fresh)', () => {
    const roster: RosterPlayer[] = [{ id: 'r1', name: 'Alice', createdAt: 1, deletedAt: 2 }]
    const { resolved } = mergeRoster(roster, [standing('Alice')], { now: 5, genId: () => 'new-1' })
    expect(resolved[0].rosterId).toBe('new-1')
  })
})
```

- [ ] **Step 2: Run to verify failure**

Run: `npm run test:run -- roster`
Expected: FAIL ("Cannot find module './roster'").

- [ ] **Step 3: Implement**

Create `src/server/roster.ts`:

```ts
import type { RosterPlayer, Standing } from '../types'

export interface MergeOpts {
  now: number
  genId: () => string
}

/**
 * Reconcile a finished game's standings against the roster. For each standing:
 *   1. an existing `rosterId` is kept,
 *   2. else a non-deleted roster player whose name matches (trimmed,
 *      case-insensitive) is reused,
 *   3. else a new roster player is created.
 * Returns the (possibly grown) roster and the standings with resolved rosterIds.
 */
export function mergeRoster(
  roster: RosterPlayer[],
  standings: Standing[],
  opts: MergeOpts,
): { roster: RosterPlayer[]; resolved: Standing[] } {
  const next = [...roster]
  const byId = new Map(next.map((p) => [p.id, p]))
  const nameKey = (n: string) => n.trim().toLowerCase()
  const activeByName = new Map(next.filter((p) => !p.deletedAt).map((p) => [nameKey(p.name), p]))

  const resolved = standings.map((st) => {
    if (st.rosterId && byId.has(st.rosterId)) return st
    const match = activeByName.get(nameKey(st.name))
    if (match) return { ...st, rosterId: match.id }
    const player: RosterPlayer = { id: opts.genId(), name: st.name.trim(), createdAt: opts.now }
    next.push(player)
    byId.set(player.id, player)
    activeByName.set(nameKey(player.name), player)
    return { ...st, rosterId: player.id }
  })

  return { roster: next, resolved }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm run test:run -- roster`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/roster.ts src/server/roster.test.ts
git commit -m "Add roster-merge helper for finishing games"
```

---

## Task 6: The `Club` Durable Object + routing + config

**Files:**
- Create: `src/server/club.ts`
- Modify: `src/server/index.ts` (export `Club`, route `/api/club/<code>`)
- Modify: `wrangler.jsonc` (binding + migration)

**Interfaces:**
- Consumes: `hashPassword`/`verifyPassword`/`randomToken` (Task 4), `mergeRoster` (Task 5), `FinishedGame`/`RosterPlayer`/`Standing`/`ClubView` (Task 1).
- Produces: `Club` DO with endpoints `POST /api/club/<code>` (create), `POST …/auth`, `GET …`, `POST …/games`, `PATCH …/roster/<id>`, `DELETE …/roster/<id>`. All non-create/auth endpoints require `Authorization: Bearer <token>`.

- [ ] **Step 1: Write the DO**

Create `src/server/club.ts`:

```ts
import { DurableObject } from 'cloudflare:workers'
import type { ClubView, FinishedGame, RosterPlayer } from '../types'
import { hashPassword, verifyPassword, randomToken } from './crypto'
import { mergeRoster } from './roster'

interface ClubData {
  code: string
  name: string
  pwSalt: string
  pwHash: string
  writeToken: string
  createdAt: number
  roster: RosterPlayer[]
  history: FinishedGame[]
}

const EMPTY: ClubData = {
  code: '', name: '', pwSalt: '', pwHash: '', writeToken: '', createdAt: 0, roster: [], history: [],
}

export class Club extends DurableObject<Env> {
  private data: ClubData = EMPTY

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS club (k TEXT PRIMARY KEY, v TEXT NOT NULL)`)
      const row = ctx.storage.sql.exec<{ v: string }>(`SELECT v FROM club WHERE k = 'data'`).toArray()[0]
      if (row) this.data = JSON.parse(row.v) as ClubData
    })
  }

  private persist() {
    this.ctx.storage.sql.exec(
      `INSERT INTO club (k, v) VALUES ('data', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`,
      JSON.stringify(this.data),
    )
  }

  private view(): ClubView {
    return { code: this.data.code, name: this.data.name, roster: this.data.roster, history: this.data.history }
  }

  private authed(request: Request): boolean {
    const m = (request.headers.get('Authorization') ?? '').match(/^Bearer (.+)$/)
    return this.data.writeToken !== '' && m?.[1] === this.data.writeToken
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const parts = url.pathname.split('/').filter(Boolean) // ['api','club','<code>', ...sub]
    const code = decodeURIComponent(parts[2] ?? '').toUpperCase()
    const sub = parts.slice(3) // [] | ['auth'] | ['games'] | ['roster', '<id>']
    const exists = this.data.code !== ''

    // CREATE — only on an empty DO.
    if (request.method === 'POST' && sub.length === 0) {
      if (exists) return Response.json({ error: 'exists' }, { status: 409 })
      const body = (await request.json().catch(() => null)) as { name?: unknown; password?: unknown } | null
      const password = typeof body?.password === 'string' ? body.password : ''
      if (password.length < 1) return Response.json({ error: 'bad request' }, { status: 400 })
      const { salt, hash } = await hashPassword(password)
      const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : code
      this.data = {
        code, name, pwSalt: salt, pwHash: hash, writeToken: randomToken(),
        createdAt: Date.now(), roster: [], history: [],
      }
      this.persist()
      return Response.json({ token: this.data.writeToken, club: this.view() })
    }

    if (!exists) return Response.json({ error: 'not found' }, { status: 404 })

    // AUTH — unlock/join with the password.
    if (request.method === 'POST' && sub[0] === 'auth') {
      const body = (await request.json().catch(() => null)) as { password?: unknown } | null
      const password = typeof body?.password === 'string' ? body.password : ''
      const ok = await verifyPassword(password, this.data.pwSalt, this.data.pwHash)
      if (!ok) return Response.json({ error: 'unauthorized' }, { status: 401 })
      return Response.json({ token: this.data.writeToken, club: this.view() })
    }

    // Everything below requires the write token.
    if (!this.authed(request)) return Response.json({ error: 'unauthorized' }, { status: 401 })

    if (request.method === 'GET' && sub.length === 0) {
      return Response.json({ club: this.view() })
    }

    // APPEND a finished game (idempotent by game id; merges the roster).
    if (request.method === 'POST' && sub[0] === 'games') {
      const body = (await request.json().catch(() => null)) as { game?: FinishedGame } | null
      const game = body?.game
      if (!game || typeof game.id !== 'string' || !Array.isArray(game.standings)) {
        return Response.json({ error: 'bad request' }, { status: 400 })
      }
      if (this.data.history.some((g) => g.id === game.id)) return Response.json({ club: this.view() })
      const now = Date.now()
      let counter = 0
      const { roster, resolved } = mergeRoster(this.data.roster, game.standings, {
        now, genId: () => `${game.id}-r${counter++}`,
      })
      const stored: FinishedGame = {
        id: game.id, playedAt: game.playedAt || now, expansions: game.expansions, standings: resolved,
      }
      this.data = { ...this.data, roster, history: [...this.data.history, stored] }
      this.persist()
      return Response.json({ club: this.view() })
    }

    // RENAME a roster player.
    if (request.method === 'PATCH' && sub[0] === 'roster' && sub[1]) {
      const id = decodeURIComponent(sub[1])
      const body = (await request.json().catch(() => null)) as { name?: unknown } | null
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      if (!name) return Response.json({ error: 'bad request' }, { status: 400 })
      this.data = { ...this.data, roster: this.data.roster.map((p) => (p.id === id ? { ...p, name } : p)) }
      this.persist()
      return Response.json({ club: this.view() })
    }

    // SOFT-DELETE a roster player (history untouched).
    if (request.method === 'DELETE' && sub[0] === 'roster' && sub[1]) {
      const id = decodeURIComponent(sub[1])
      this.data = {
        ...this.data,
        roster: this.data.roster.map((p) => (p.id === id ? { ...p, deletedAt: Date.now() } : p)),
      }
      this.persist()
      return Response.json({ club: this.view() })
    }

    return Response.json({ error: 'not found' }, { status: 404 })
  }
}
```

- [ ] **Step 2: Route it and export the class**

In `src/server/index.ts`, add the import at the top and re-export `Club`, and add the club route before the room route. The full new `src/server/index.ts` bottom section becomes:

```ts
import { Club } from './club'
export { Club }
// …existing GameRoom class + its export stay unchanged…

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const club = url.pathname.match(/^\/api\/club\/([A-Za-z0-9-]+)(?:\/.*)?$/)
    if (club) return env.CLUB.getByName(club[1].toUpperCase()).fetch(request)
    const room = url.pathname.match(/^\/api\/room\/([A-Za-z0-9]+)(?:\/ws)?$/)
    if (room) return env.GAME_ROOM.getByName(room[1].toUpperCase()).fetch(request)
    return env.ASSETS.fetch(request)
  },
} satisfies ExportedHandler<Env>
```

(Keep the existing `import { DurableObject } …`, `GameRoom` class, and its `export` — only add the `Club` import/export and the club route line.)

- [ ] **Step 3: Add the DO binding + migration**

In `wrangler.jsonc`, update `durable_objects.bindings` and `migrations`:

```jsonc
  "durable_objects": {
    "bindings": [
      { "name": "GAME_ROOM", "class_name": "GameRoom" },
      { "name": "CLUB", "class_name": "Club" }
    ]
  },
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["GameRoom"] },
    { "tag": "v2", "new_sqlite_classes": ["Club"] }
  ],
```

- [ ] **Step 4: Regenerate the Env types + build**

Run: `npm run cf-typegen`
Expected: updates `worker-configuration.d.ts` so `Env.CLUB` is typed.
Run: `npm run build`
Expected: PASS.

- [ ] **Step 5: Verify the API end-to-end against the dev worker**

Start the dev server in one shell: `npm run dev` (serves the client **and** the DO via `@cloudflare/vite-plugin`).
In another shell, exercise the endpoints (expect the described JSON):

```bash
# create
curl -s -X POST localhost:5173/api/club/TESTCLUB -d '{"name":"Test","password":"pw"}'
#   → {"token":"…","club":{"code":"TESTCLUB","name":"Test","roster":[],"history":[]}}
TOKEN=$(curl -s -X POST localhost:5173/api/club/TESTCLUB/auth -d '{"password":"pw"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
# wrong password → 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:5173/api/club/TESTCLUB/auth -d '{"password":"nope"}'   # → 401
# append a finished game
curl -s -X POST localhost:5173/api/club/TESTCLUB/games -H "Authorization: Bearer $TOKEN" \
  -d '{"game":{"id":"g1","playedAt":0,"expansions":{},"standings":[{"rosterId":"","name":"Alice","color":"#f00","score":80,"rank":1},{"rosterId":"","name":"Bob","color":"#00f","score":60,"rank":2}]}}'
#   → club with roster [Alice,Bob] (fresh ids) and history [g1]
# idempotent repost (same id) → same history length
curl -s -X POST localhost:5173/api/club/TESTCLUB/games -H "Authorization: Bearer $TOKEN" \
  -d '{"game":{"id":"g1","playedAt":0,"expansions":{},"standings":[]}}' | python3 -c 'import sys,json;print(len(json.load(sys.stdin)["club"]["history"]))'   # → 1
# creating an existing code → 409
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:5173/api/club/TESTCLUB -d '{"password":"x"}'   # → 409
```

Confirm each response matches. Stop the dev server.

- [ ] **Step 6: Commit**

```bash
git add src/server/club.ts src/server/index.ts wrangler.jsonc worker-configuration.d.ts
git commit -m "Add Club Durable Object with create/auth/games/roster endpoints"
```

---

## Task 7: i18n strings for clubs

**Files:**
- Modify: `src/i18n.ts` (the `Strings` interface + both `en` and `ru` tables)

**Interfaces:**
- Produces: the string keys consumed by Tasks 8–12. Adding to the `Strings` interface forces both `en` and `ru` to define them (build fails otherwise), which is the verification.

- [ ] **Step 1: Add the keys to the `Strings` interface**

In `src/i18n.ts`, add this block to the `Strings` interface (before its closing `}`):

```ts
  // Clubs
  club: string
  clubMenu: string
  createClub: string
  joinClub: string
  leaveClub: string
  leaveClubConfirm: string
  clubCodeLabel: string
  clubNameLabel: string
  clubPasswordLabel: string
  clubCodePlaceholder: string
  clubNamePlaceholder: string
  suggestCode: string
  codeRequired: string
  passwordRequired: string
  clubCodeTaken: string
  clubNotFound: string
  wrongPassword: string
  clubError: string
  playingInClub: (name: string) => string
  notInClubHint: string
  rosterPickHint: string
  rosterEmpty: string
  leaderboardTab: string
  historyTab: string
  rosterTab: string
  leaderboardEmpty: string
  historyEmpty: string
  colWins: string
  colPlayed: string
  colWinRate: string
  colAvg: string
  colBest: string
  ariaWins: string
  ariaPlayed: string
  ariaWinRate: string
  ariaAvg: string
  ariaBest: string
  finishGame: string
  confirmFinish: string
  gameOver: string
  winnerLabel: string
  winnersLabel: string
  savedToClub: (name: string) => string
  savingToClub: string
  saveFailed: string
  retry: string
  finishedBanner: string
  viewResults: string
  renameAction: string
  deleteAction: string
  confirmDeletePlayer: (name: string) => string
  gamesPlural: (n: number) => string
  winsPlural: (n: number) => string
```

- [ ] **Step 2: Add the English values**

In the `en` table (find the object literal assigned for English), add:

```ts
  club: 'Club',
  clubMenu: 'Club 🏆',
  createClub: 'Create club',
  joinClub: 'Join club',
  leaveClub: 'Leave club',
  leaveClubConfirm: 'Leave this club on this device?',
  clubCodeLabel: 'Club code',
  clubNameLabel: 'Name',
  clubPasswordLabel: 'Password',
  clubCodePlaceholder: 'e.g. FRIDAY-KNIGHTS',
  clubNamePlaceholder: 'Optional display name',
  suggestCode: 'Suggest',
  codeRequired: 'Enter a club code.',
  passwordRequired: 'Enter a password.',
  clubCodeTaken: 'That club code is taken.',
  clubNotFound: 'Club not found.',
  wrongPassword: 'Wrong password.',
  clubError: "Couldn't reach the club. Try again.",
  playingInClub: (name) => `Playing in ${name}`,
  notInClubHint: 'Create or join a club to pick saved players and keep a leaderboard.',
  rosterPickHint: 'Tap a saved player to add them, or type a new name.',
  rosterEmpty: 'No saved players yet.',
  leaderboardTab: 'Leaderboard',
  historyTab: 'History',
  rosterTab: 'Players',
  leaderboardEmpty: 'No finished games yet.',
  historyEmpty: 'No finished games yet.',
  colWins: 'W',
  colPlayed: 'GP',
  colWinRate: 'Win%',
  colAvg: 'Avg',
  colBest: 'Best',
  ariaWins: 'Wins',
  ariaPlayed: 'Games played',
  ariaWinRate: 'Win rate',
  ariaAvg: 'Average score',
  ariaBest: 'Best score',
  finishGame: 'Finish game',
  confirmFinish: 'Finish this game and save the result to the club?',
  gameOver: 'Game over',
  winnerLabel: 'Winner',
  winnersLabel: 'Winners',
  savedToClub: (name) => `Saved to ${name}`,
  savingToClub: 'Saving…',
  saveFailed: "Couldn't save to the club.",
  retry: 'Retry',
  finishedBanner: 'Game finished',
  viewResults: 'View results',
  renameAction: 'Rename',
  deleteAction: 'Delete',
  confirmDeletePlayer: (name) => `Remove ${name} from the roster? Past games stay in history.`,
  gamesPlural: (n) => pluralEn(n, 'game', 'games'),
  winsPlural: (n) => pluralEn(n, 'win', 'wins'),
```

- [ ] **Step 3: Add the Russian values**

In the `ru` table, add:

```ts
  club: 'Клуб',
  clubMenu: 'Клуб 🏆',
  createClub: 'Создать клуб',
  joinClub: 'Войти в клуб',
  leaveClub: 'Выйти из клуба',
  leaveClubConfirm: 'Выйти из клуба на этом устройстве?',
  clubCodeLabel: 'Код клуба',
  clubNameLabel: 'Название',
  clubPasswordLabel: 'Пароль',
  clubCodePlaceholder: 'напр. FRIDAY-KNIGHTS',
  clubNamePlaceholder: 'Название (необязательно)',
  suggestCode: 'Сгенерировать',
  codeRequired: 'Введите код клуба.',
  passwordRequired: 'Введите пароль.',
  clubCodeTaken: 'Такой код клуба уже занят.',
  clubNotFound: 'Клуб не найден.',
  wrongPassword: 'Неверный пароль.',
  clubError: 'Не удалось связаться с клубом. Попробуйте ещё раз.',
  playingInClub: (name) => `Клуб: ${name}`,
  notInClubHint: 'Создайте клуб или войдите, чтобы выбирать сохранённых игроков и вести таблицу лидеров.',
  rosterPickHint: 'Нажмите на сохранённого игрока, чтобы добавить его, или введите новое имя.',
  rosterEmpty: 'Пока нет сохранённых игроков.',
  leaderboardTab: 'Таблица лидеров',
  historyTab: 'История',
  rosterTab: 'Игроки',
  leaderboardEmpty: 'Ещё нет завершённых игр.',
  historyEmpty: 'Ещё нет завершённых игр.',
  colWins: 'П',
  colPlayed: 'И',
  colWinRate: '%П',
  colAvg: 'Ср.',
  colBest: 'Рек.',
  ariaWins: 'Победы',
  ariaPlayed: 'Сыграно игр',
  ariaWinRate: 'Процент побед',
  ariaAvg: 'Средний счёт',
  ariaBest: 'Лучший счёт',
  finishGame: 'Завершить игру',
  confirmFinish: 'Завершить игру и сохранить результат в клуб?',
  gameOver: 'Игра завершена',
  winnerLabel: 'Победитель',
  winnersLabel: 'Победители',
  savedToClub: (name) => `Сохранено в «${name}»`,
  savingToClub: 'Сохранение…',
  saveFailed: 'Не удалось сохранить в клуб.',
  retry: 'Повторить',
  finishedBanner: 'Игра завершена',
  viewResults: 'Показать результаты',
  renameAction: 'Переименовать',
  deleteAction: 'Удалить',
  confirmDeletePlayer: (name) => `Удалить ${name} из состава? Прошлые игры останутся в истории.`,
  gamesPlural: (n) => pluralRu(n, ['игра', 'игры', 'игр']),
  winsPlural: (n) => pluralRu(n, ['победа', 'победы', 'побед']),
```

- [ ] **Step 4: Verify completeness via the type-check**

Run: `npm run build`
Expected: PASS (a missing `en`/`ru` key would fail here).

- [ ] **Step 5: Commit**

```bash
git add src/i18n.ts
git commit -m "Add en/ru strings for clubs, leaderboard and finishing"
```

---

## Task 8: `useClub` hook + client storage

**Files:**
- Create: `src/useClub.ts`
- Modify: `src/storage.ts` (add `loadClub`/`saveClub`/`clearClub`)

**Interfaces:**
- Consumes: `ClubView`, `GameState`, `FinishedGame` (Task 1); `computeStandings` + `LeaderRow` + `computeLeaderboard` (Task 2); `uid` (storage).
- Produces:

```ts
export interface ActiveClub { code: string; name: string; token: string; roster: RosterPlayer[]; history: FinishedGame[] }
export interface UseClub {
  club: ClubView | null
  busy: boolean
  error: string | null
  clearError: () => void
  leaderboard: LeaderRow[]
  createClub: (code: string, name: string, password: string) => Promise<boolean>
  joinClub: (code: string, password: string) => Promise<boolean>
  leaveClub: () => void
  refresh: () => Promise<void>
  renamePlayer: (id: string, name: string) => Promise<void>
  deletePlayer: (id: string) => Promise<void>
  recordFinish: (state: GameState) => Promise<boolean>
}
```

- [ ] **Step 1: Add client storage helpers**

In `src/storage.ts`, after the room-cache helpers (around line 84), add:

```ts
// --- Club storage ----------------------------------------------------------
// The device's active club (code + name + write token + cached roster/history)
// so it stays unlocked across reloads and paints instantly.

const CLUB_KEY = 'carcassonne-companion:club'

export function loadClub<T>(): T | null {
  try {
    const raw = localStorage.getItem(CLUB_KEY)
    return raw ? (JSON.parse(raw) as T) : null
  } catch { return null }
}

export function saveClub(value: unknown): void {
  try { localStorage.setItem(CLUB_KEY, JSON.stringify(value)) } catch { /* ignore */ }
}

export function clearClub(): void {
  try { localStorage.removeItem(CLUB_KEY) } catch { /* ignore */ }
}
```

- [ ] **Step 2: Implement the hook**

Create `src/useClub.ts`:

```ts
import { useCallback, useMemo, useRef, useState } from 'react'
import type { ClubView, FinishedGame, GameState, RosterPlayer } from './types'
import { computeStandings, computeLeaderboard, type LeaderRow } from './game/standings'
import { loadClub, saveClub, clearClub, uid } from './storage'

export interface ActiveClub {
  code: string
  name: string
  token: string
  roster: RosterPlayer[]
  history: FinishedGame[]
}

export interface UseClub {
  club: ClubView | null
  busy: boolean
  error: string | null
  clearError: () => void
  leaderboard: LeaderRow[]
  createClub: (code: string, name: string, password: string) => Promise<boolean>
  joinClub: (code: string, password: string) => Promise<boolean>
  leaveClub: () => void
  refresh: () => Promise<void>
  renamePlayer: (id: string, name: string) => Promise<void>
  deletePlayer: (id: string) => Promise<void>
  recordFinish: (state: GameState) => Promise<boolean>
}

/** Error string keys understood by the UI (mapped to localized copy there). */
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubError'

const normalizeCode = (code: string) => code.trim().toUpperCase()

export function useClub(): UseClub {
  const [active, setActive] = useState<ActiveClub | null>(() => loadClub<ActiveClub>())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A ref mirror so recordFinish reads the latest token/code without stale closures.
  const ref = useRef<ActiveClub | null>(active)
  ref.current = active

  const persist = useCallback((next: ActiveClub | null) => {
    setActive(next)
    ref.current = next
    if (next) saveClub(next); else clearClub()
  }, [])

  const clearError = useCallback(() => setError(null), [])

  const createClub = useCallback(async (code: string, name: string, password: string): Promise<boolean> => {
    const c = normalizeCode(code)
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/club/${c}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password }),
      })
      if (res.status === 409) { setError('clubCodeTaken' as ErrKey); return false }
      if (!res.ok) { setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { token: string; club: ClubView }
      persist({ code: data.club.code, name: data.club.name, token: data.token, roster: data.club.roster, history: data.club.history })
      return true
    } catch { setError('clubError' as ErrKey); return false }
    finally { setBusy(false) }
  }, [persist])

  const joinClub = useCallback(async (code: string, password: string): Promise<boolean> => {
    const c = normalizeCode(code)
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/club/${c}/auth`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (res.status === 404) { setError('clubNotFound' as ErrKey); return false }
      if (res.status === 401) { setError('wrongPassword' as ErrKey); return false }
      if (!res.ok) { setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { token: string; club: ClubView }
      persist({ code: data.club.code, name: data.club.name, token: data.token, roster: data.club.roster, history: data.club.history })
      return true
    } catch { setError('clubError' as ErrKey); return false }
    finally { setBusy(false) }
  }, [persist])

  const leaveClub = useCallback(() => { persist(null); setError(null) }, [persist])

  // Authenticated helper that folds the returned club into the active cache.
  const authedFetch = useCallback(async (path: string, init?: RequestInit): Promise<boolean> => {
    const a = ref.current
    if (!a) return false
    try {
      const res = await fetch(`/api/club/${a.code}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}`, ...(init?.headers ?? {}) },
      })
      if (!res.ok) { setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { club: ClubView }
      persist({ ...a, name: data.club.name, roster: data.club.roster, history: data.club.history })
      return true
    } catch { setError('clubError' as ErrKey); return false }
  }, [persist])

  const refresh = useCallback(async () => { await authedFetch('', { method: 'GET' }) }, [authedFetch])

  const renamePlayer = useCallback(async (id: string, name: string) => {
    await authedFetch(`/roster/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) })
  }, [authedFetch])

  const deletePlayer = useCallback(async (id: string) => {
    await authedFetch(`/roster/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }, [authedFetch])

  const recordFinish = useCallback(async (state: GameState): Promise<boolean> => {
    const a = ref.current
    if (!a) return false
    const game: FinishedGame = {
      id: state.gameId ?? uid(),
      playedAt: Date.now(),
      expansions: state.expansions,
      standings: computeStandings(state.players),
    }
    setError(null)
    return authedFetch('/games', { method: 'POST', body: JSON.stringify({ game }) })
  }, [authedFetch])

  const club: ClubView | null = active
    ? { code: active.code, name: active.name, roster: active.roster, history: active.history }
    : null

  const leaderboard = useMemo(
    () => (active ? computeLeaderboard(active.history, active.roster) : []),
    [active],
  )

  return { club, busy, error, clearError, leaderboard, createClub, joinClub, leaveClub, refresh, renamePlayer, deletePlayer, recordFinish }
}
```

- [ ] **Step 3: Build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/useClub.ts src/storage.ts
git commit -m "Add useClub hook and client club storage"
```

---

## Task 9: Compose `useClub` into `useGame` + finish wiring

**Files:**
- Modify: `src/useGame.ts`

**Interfaces:**
- Consumes: `useClub` (Task 8), reducer actions (Task 3).
- Produces on the `useGame` return value: `club`, `clubBusy`, `clubError`, `clearClubError`, `leaderboard`, `createClub`, `joinClub`, `leaveClub`, `refreshClub`, `renamePlayer`, `deletePlayer`, `finishGame`, `finishSaving`, `finishError`, `retryFinish`; `addPlayer(name, color, rosterId?)`; `startGame()` now binds `clubCode` for solo/host.

- [ ] **Step 1: Wire the hook and actions**

Edit `src/useGame.ts`. Add the import:

```ts
import { useClub } from './useClub'
```

Inside `useGame`, after `const room = useRoom(...)`, add the club hook and finish-save state:

```ts
  const club = useClub()
  const [finishSaving, setFinishSaving] = useState(false)
  const [finishError, setFinishError] = useState(false)
```

Change `addPlayer` to accept an optional `rosterId`:

```ts
  const addPlayer = useCallback((name: string, color: string, rosterId?: string) =>
    dispatch({ type: 'addPlayer', id: uid(), name, color, rosterId }), [dispatch])
```

Replace the `startGame` callback (from Task 3's minimal version) so it binds the club for the owner (solo, or room host):

```ts
  const startGame = useCallback(() => {
    // Bind the game to the active club only when this device may finish it:
    // solo always, or the room host. A non-host start leaves the game unbound.
    const clubCode = room.room && !room.room.isHost ? undefined : club.club?.code
    dispatch({ type: 'startGame', gameId: uid(), clubCode })
  }, [dispatch, room.room, club.club])
```

Add the finish orchestration (owner computes standings from the pre-finish snapshot, dispatches the synced `finishGame`, then POSTs to the club):

```ts
  const runFinishSave = useCallback(async (snapshot: GameState) => {
    setFinishSaving(true); setFinishError(false)
    const ok = await club.recordFinish(snapshot)
    setFinishSaving(false); setFinishError(!ok)
  }, [club])

  const finishGame = useCallback(() => {
    const snapshot = stateRef.current
    dispatch({ type: 'finishGame', at: Date.now() })
    void runFinishSave(snapshot)
  }, [dispatch, runFinishSave])

  const retryFinish = useCallback(() => { void runFinishSave(stateRef.current) }, [runFinishSave])
```

Add `useState` to the React import at the top if not already imported (it is: `useState` is already imported).

- [ ] **Step 2: Expose the new API in the return object**

Extend the returned object in `useGame` with the club + finish members:

```ts
  return {
    state,
    room: room.room,
    syncEpoch: room.syncEpoch,
    createRoom: room.createRoom,
    joinRoom: room.joinRoom,
    leaveRoom: room.leaveRoom,
    addPlayer, updatePlayer, removePlayer, startGame, editPlayers,
    setExpansion, addScore, recordTokens, scoreTradeGoods, scoreGoldIngots,
    undoEntry, resetScores, newGame,
    earnMessage, dismissMessage, resolveMessages,
    // Clubs
    club: club.club,
    clubBusy: club.busy,
    clubError: club.error,
    clearClubError: club.clearError,
    leaderboard: club.leaderboard,
    createClub: club.createClub,
    joinClub: club.joinClub,
    leaveClub: club.leaveClub,
    refreshClub: club.refresh,
    renamePlayer: club.renamePlayer,
    deletePlayer: club.deletePlayer,
    finishGame, finishSaving, finishError, retryFinish,
  }
```

- [ ] **Step 3: Build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/useGame.ts
git commit -m "Compose useClub into useGame and wire the finish-game flow"
```

---

## Task 10: `PlayerSetup` — club affordance + roster picker

**Files:**
- Modify: `src/components/PlayerSetup.tsx`
- Modify: `src/App.tsx` (pass the new props)

**Interfaces:**
- Consumes: `useGame` club members (Task 9); `ClubView` (Task 1).
- Produces: `PlayerSetup` prop additions `club: ClubView | null`, `onAdd: (name, color, rosterId?) => void`, `onOpenClub: () => void`.

- [ ] **Step 1: Extend the props and header**

In `src/components/PlayerSetup.tsx`, add to the `Props` interface:

```ts
  /** The active club (roster picking is enabled when non-null). */
  club: import('../types').ClubView | null
  /** Open the Club modal (create / join / manage). */
  onOpenClub: () => void
```

and change `onAdd` in `Props` to:

```ts
  onAdd: (name: string, color: string, rosterId?: string) => void
```

Destructure `club` and `onOpenClub` in the component signature.

- [ ] **Step 2: Add the club banner above the players heading**

Immediately inside the left column `<div>` (before `<h2>{t.playersHeading}</h2>`), add:

```tsx
        <button
          type="button"
          onClick={onOpenClub}
          className="mb-4 flex w-full items-center justify-between gap-3 rounded-2xl bg-overlay/5 px-4 py-3 text-left hover:bg-overlay/10"
        >
          <span className="min-w-0">
            {club ? (
              <>
                <span className="block truncate font-semibold">{t.playingInClub(club.name)}</span>
                <span className="block text-xs text-fg/50">{t.clubMenu}</span>
              </>
            ) : (
              <>
                <span className="block font-semibold">{t.clubMenu}</span>
                <span className="block text-xs text-fg/50">{t.notInClubHint}</span>
              </>
            )}
          </span>
          <span aria-hidden className="shrink-0 text-fg/40">›</span>
        </button>
```

- [ ] **Step 3: Add the roster picker in the add-player card**

Compute the pickable roster (non-deleted, not already added) near the top of the component, after `usedHexes`:

```ts
  const takenRosterIds = new Set(players.map((p) => p.rosterId).filter(Boolean))
  const pickable = (club?.roster ?? []).filter((r) => !r.deletedAt && !takenRosterIds.has(r.id))
```

Add a `pickRoster` handler next to `submit`:

```ts
  const pickRoster = (rp: { id: string; name: string }) => {
    const hex = nextAvailableColor([...usedHexes])
    onAdd(rp.name, hex, rp.id)
  }
```

Inside the add-player card `<div className="rounded-2xl bg-overlay/5 p-4">`, above the existing name-input row, render the picker only when a club is active:

```tsx
          {club && (
            <div className="mb-3">
              <p className="mb-2 text-xs text-fg/50">{t.rosterPickHint}</p>
              {pickable.length === 0 ? (
                <p className="text-xs text-fg/40">{t.rosterEmpty}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {pickable.map((rp) => (
                    <button
                      key={rp.id}
                      type="button"
                      onClick={() => pickRoster(rp)}
                      className="min-h-[44px] rounded-full bg-overlay/10 px-4 text-sm font-medium hover:bg-overlay/15 active:scale-95"
                    >
                      + {rp.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
```

(The existing `submit()` already calls `onAdd(name, color)` — a typed-in player passes no `rosterId`, which is correct.)

- [ ] **Step 4: Pass the props from App**

In `src/App.tsx`, update the `<PlayerSetup … />` render to pass `club` and `onOpenClub`, and confirm `onAdd={game.addPlayer}` still type-checks (it now accepts the optional third arg). Add a `clubOpen` state (a `useState(false)` near the other modal states) and:

```tsx
          <PlayerSetup
            players={state.players}
            expansions={state.expansions}
            club={game.club}
            onAdd={game.addPlayer}
            onUpdate={game.updatePlayer}
            onRemove={game.removePlayer}
            onToggleExpansion={game.setExpansion}
            onStart={game.startGame}
            onOpenClub={() => setClubOpen(true)}
            onCreateRoom={async () => { await game.createRoom(); setRoomPanelOpen(true) }}
            onJoinRoom={game.joinRoom}
            inRoom={room !== null}
          />
```

(The `ClubModal` mounted by `clubOpen` is added in Task 11 — for now add the `const [clubOpen, setClubOpen] = useState(false)` state so this compiles; the modal render comes next task. To keep the build green this task, temporarily reference `clubOpen` with a `void clubOpen` line or simply add the state and the modal in the same commit as Task 11. **Do Task 11 before running the final build/commit of this task** — or add a placeholder `{clubOpen && null}` in the JSX.)

To keep this task independently buildable, add this placeholder near the other modals for now:

```tsx
      {clubOpen && null}
```

- [ ] **Step 5: Build + run**

Run: `npm run build`
Expected: PASS.
Run: `npm run dev`, open `localhost:5173`. Without a club, the setup shows the "Club" banner with the hint and no roster chips. (Roster chips are verified after Task 11 lets you create a club.)

- [ ] **Step 6: Commit**

```bash
git add src/components/PlayerSetup.tsx src/App.tsx
git commit -m "PlayerSetup: club banner and roster picker"
```

---

## Task 11: `ClubModal` — create / join / leaderboard / history / roster

**Files:**
- Create: `src/components/ClubModal.tsx`
- Modify: `src/App.tsx` (mount it; add the header menu item)

**Interfaces:**
- Consumes: `useGame` club members (Task 9); `LeaderRow` (Task 2); `ClubView` (Task 1).
- Produces: `ClubModal` component taking the club API as props.

- [ ] **Step 1: Create the modal**

Create `src/components/ClubModal.tsx`:

```tsx
import { useState } from 'react'
import type { ClubView, FinishedGame } from '../types'
import type { LeaderRow } from '../game/standings'
import { useI18n } from '../i18n'

type Tab = 'leaderboard' | 'history' | 'roster'
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubError'

interface Props {
  club: ClubView | null
  leaderboard: LeaderRow[]
  busy: boolean
  error: string | null
  onClearError: () => void
  onCreate: (code: string, name: string, password: string) => Promise<boolean>
  onJoin: (code: string, password: string) => Promise<boolean>
  onLeave: () => void
  onRename: (id: string, name: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onClose: () => void
}

function suggestCode(): string {
  // Deterministic-free suggestion: an adjective-noun pair (no external deps).
  const A = ['RED', 'BLUE', 'GOLD', 'GREEN', 'GRAND', 'ROYAL', 'MERRY', 'SWIFT']
  const N = ['KNIGHTS', 'MEEPLES', 'FARMERS', 'ABBOTS', 'TILES', 'CASTLES', 'ROADS']
  const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)]
  return `${pick(A)}-${pick(N)}`
}

export function ClubModal(props: Props) {
  const { t, lang } = useI18n()
  const { club } = props

  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-scrim/60 sm:items-center"
      onClick={props.onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl md:max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-5">
          <h2 className="text-lg font-bold">{club ? club.name : t.clubMenu}</h2>
          <button onClick={props.onClose} className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10" aria-label={t.close}>✕</button>
        </div>
        {club ? (
          <ClubContent {...props} club={club} lang={lang} />
        ) : (
          <AuthForms {...props} />
        )}
      </div>
    </div>
  )

}

function AuthForms(props: Props) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'join' | 'create'>('join')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [localErr, setLocalErr] = useState<string | null>(null)

  const errText = (key: string | null): string | null => {
    if (!key) return null
    const map: Record<ErrKey, string> = {
      clubCodeTaken: t.clubCodeTaken, clubNotFound: t.clubNotFound, wrongPassword: t.wrongPassword, clubError: t.clubError,
    }
    return map[key as ErrKey] ?? t.clubError
  }

  const submit = async () => {
    setLocalErr(null)
    props.onClearError()
    if (!code.trim()) { setLocalErr(t.codeRequired); return }
    if (!password) { setLocalErr(t.passwordRequired); return }
    if (mode === 'create') await props.onCreate(code, name, password)
    else await props.onJoin(code, password)
  }

  return (
    <div className="flex flex-col gap-3 px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <div className="flex rounded-lg bg-overlay/5 p-0.5 text-sm font-semibold">
        <button onClick={() => setMode('join')} aria-pressed={mode === 'join'} className={`flex-1 rounded-md py-2 ${mode === 'join' ? 'bg-overlay/15 text-fg' : 'text-fg/50'}`}>{t.joinClub}</button>
        <button onClick={() => setMode('create')} aria-pressed={mode === 'create'} className={`flex-1 rounded-md py-2 ${mode === 'create' ? 'bg-overlay/15 text-fg' : 'text-fg/50'}`}>{t.createClub}</button>
      </div>

      <label className="text-xs font-medium text-fg/60">{t.clubCodeLabel}</label>
      <div className="flex gap-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
          placeholder={t.clubCodePlaceholder}
          className="min-w-0 flex-1 rounded-lg bg-field px-3 py-2 text-sm font-mono uppercase tracking-wide outline-none ring-1 ring-line/10 focus:ring-line/30"
        />
        {mode === 'create' && (
          <button type="button" onClick={() => setCode(suggestCode())} className="shrink-0 rounded-lg bg-overlay/10 px-3 text-sm font-semibold hover:bg-overlay/15">{t.suggestCode}</button>
        )}
      </div>

      {mode === 'create' && (
        <>
          <label className="text-xs font-medium text-fg/60">{t.clubNameLabel}</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.clubNamePlaceholder} className="rounded-lg bg-field px-3 py-2 text-sm outline-none ring-1 ring-line/10 focus:ring-line/30" />
        </>
      )}

      <label className="text-xs font-medium text-fg/60">{t.clubPasswordLabel}</label>
      <input
        type="password"
        autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void submit() }}
        className="rounded-lg bg-field px-3 py-2 text-sm outline-none ring-1 ring-line/10 focus:ring-line/30"
      />

      {(localErr || props.error) && (
        <p className="text-sm text-red-400">{localErr ?? errText(props.error)}</p>
      )}

      <button
        type="button"
        disabled={props.busy}
        onClick={() => void submit()}
        className="mt-1 rounded-xl bg-amber-500 py-3 font-bold text-gray-900 transition enabled:hover:bg-amber-400 enabled:active:scale-[0.98] disabled:opacity-40"
      >
        {mode === 'create' ? t.createClub : t.joinClub}
      </button>
    </div>
  )
}

function ClubContent(props: Props & { club: ClubView; lang: 'en' | 'ru' }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('leaderboard')
  const { club, lang } = props

  return (
    <>
      <div className="mx-5 mt-3 flex rounded-lg bg-overlay/5 p-0.5 text-sm font-semibold">
        {(['leaderboard', 'history', 'roster'] as Tab[]).map((tb) => (
          <button key={tb} onClick={() => setTab(tb)} aria-pressed={tab === tb} className={`flex-1 rounded-md py-2 ${tab === tb ? 'bg-overlay/15 text-fg' : 'text-fg/50'}`}>
            {tb === 'leaderboard' ? t.leaderboardTab : tb === 'history' ? t.historyTab : t.rosterTab}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {tab === 'leaderboard' && <Leaderboard rows={props.leaderboard} />}
        {tab === 'history' && <History history={club.history} lang={lang} />}
        {tab === 'roster' && <Roster {...props} />}
      </div>

      <div className="border-t border-line/10 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => { if (confirm(t.leaveClubConfirm)) { props.onLeave(); props.onClose() } }}
          className="w-full rounded-xl bg-overlay/5 py-2.5 text-sm font-semibold text-red-400 hover:bg-overlay/10"
        >
          {t.leaveClub}
        </button>
      </div>
    </>
  )
}

function Leaderboard({ rows }: { rows: LeaderRow[] }) {
  const { t } = useI18n()
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-fg/40">{t.leaderboardEmpty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="text-fg/50">
            {/* Single sticky left column: rank + name. Numeric columns scroll. */}
            <th className="sticky left-0 z-10 bg-surface py-1 pr-3 text-left font-semibold">#</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaWins}>{t.colWins}</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaPlayed}>{t.colPlayed}</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaWinRate}>{t.colWinRate}</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaAvg}>{t.colAvg}</th>
            <th className="px-2 py-1 text-right font-semibold" title={t.ariaBest}>{t.colBest}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.rosterId} className="border-t border-line/10">
              <td className="sticky left-0 z-10 whitespace-nowrap bg-surface py-2 pr-3">
                <span className="mr-2 tabular-nums text-fg/40">{i + 1}</span>
                <span className="font-medium">{r.name}</span>
              </td>
              <td className="px-2 py-2 text-right font-bold tabular-nums">{r.wins}</td>
              <td className="px-2 py-2 text-right tabular-nums text-fg/70">{r.played}</td>
              <td className="px-2 py-2 text-right tabular-nums text-fg/70">{Math.round(r.winRate * 100)}%</td>
              <td className="px-2 py-2 text-right tabular-nums text-fg/70">{r.avg.toFixed(1)}</td>
              <td className="px-2 py-2 text-right tabular-nums text-fg/70">{r.best}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function History({ history, lang }: { history: FinishedGame[]; lang: 'en' | 'ru' }) {
  const { t } = useI18n()
  if (history.length === 0) return <p className="py-6 text-center text-sm text-fg/40">{t.historyEmpty}</p>
  const fmt = (ts: number) => new Date(ts).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <ul className="space-y-2">
      {[...history].reverse().map((g) => {
        const ranked = [...g.standings].sort((a, b) => a.rank - b.rank)
        const winners = ranked.filter((s) => s.rank === 1)
        return (
          <li key={g.id} className="rounded-xl bg-overlay/5 p-3">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-fg/50">
              <span>{fmt(g.playedAt)}</span>
              <span className="font-semibold text-fg/70">
                🏆 {winners.map((w) => w.name).join(', ')}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
              {ranked.map((s) => (
                <span key={s.rosterId + s.name} className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                  <span className="text-fg/80">{s.name}</span>
                  <span className="font-bold tabular-nums">{s.score}</span>
                </span>
              ))}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function Roster(props: Props & { club: ClubView }) {
  const { t } = useI18n()
  const players = props.club.roster.filter((p) => !p.deletedAt)
  if (players.length === 0) return <p className="py-6 text-center text-sm text-fg/40">{t.rosterEmpty}</p>
  return (
    <ul className="space-y-2">
      {players.map((p) => (
        <li key={p.id} className="flex items-center gap-2 rounded-xl bg-overlay/5 p-2.5">
          <input
            defaultValue={p.name}
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== p.name) void props.onRename(p.id, v) }}
            className="min-w-0 flex-1 bg-transparent text-base font-medium outline-none"
            aria-label={t.renameAction}
          />
          <button
            type="button"
            onClick={() => { if (confirm(t.confirmDeletePlayer(p.name))) void props.onDelete(p.id) }}
            className="rounded-lg px-2 py-1 text-fg/40 hover:bg-overlay/10 hover:text-red-400"
            aria-label={t.deleteAction}
          >
            🗑
          </button>
        </li>
      ))}
    </ul>
  )
}
```

- [ ] **Step 2: Mount it + add the header menu item in App**

In `src/App.tsx`: add the import `import { ClubModal } from './components/ClubModal'`. Replace the Task-10 placeholder `{clubOpen && null}` with the real mount, and add a **Club** item to the header menu (always available — put it just above `<MenuAppearance />`, outside the `state.started` block so it shows before and during a game):

```tsx
      {clubOpen && (
        <ClubModal
          club={game.club}
          leaderboard={game.leaderboard}
          busy={game.clubBusy}
          error={game.clubError}
          onClearError={game.clearClubError}
          onCreate={game.createClub}
          onJoin={game.joinClub}
          onLeave={game.leaveClub}
          onRename={game.renamePlayer}
          onDelete={game.deletePlayer}
          onClose={() => setClubOpen(false)}
        />
      )}
```

Menu item (inside the dropdown, before `<MenuAppearance />`):

```tsx
                  <MenuItem
                    label={t.clubMenu}
                    onClick={() => { game.refreshClub(); setClubOpen(true); setMenuOpen(false) }}
                  />
```

- [ ] **Step 3: Build + run the full club flow**

Run: `npm run build`
Expected: PASS.
Run: `npm run dev`. In the browser: open the header menu → **Club** → **Create** a club (`Suggest` fills a code, enter a password) → it unlocks. Reopen setup: the roster is empty; type-in players and start a game (Task 12 wires finishing). Reopen Club → tabs render (empty leaderboard/history). Confirm bottom-sheet on a narrow window, centered card when wide.

- [ ] **Step 4: Commit**

```bash
git add src/components/ClubModal.tsx src/App.tsx
git commit -m "Add ClubModal (create/join, leaderboard, history, roster)"
```

---

## Task 12: `ResultsModal`, finish menu item, and read-only finished board

**Files:**
- Create: `src/components/ResultsModal.tsx`
- Modify: `src/App.tsx` (Finish menu item + mount ResultsModal)
- Modify: `src/components/Scoreboard.tsx` (read-only when finished)

**Interfaces:**
- Consumes: `computeStandings` (Task 2); `useGame` finish members (Task 9).
- Produces: `ResultsModal` component; `Scoreboard` prop `readOnly?: boolean`.

- [ ] **Step 1: Create the results modal**

Create `src/components/ResultsModal.tsx`:

```tsx
import type { GameState } from '../types'
import { computeStandings } from '../game/standings'
import { contrastText } from '../colors'
import { useI18n } from '../i18n'

interface Props {
  state: GameState
  clubName: string | null
  saving: boolean
  saveError: boolean
  onRetry: () => void
  canStartNew: boolean
  onNewGame: () => void
  onClose: () => void
}

export function ResultsModal({ state, clubName, saving, saveError, onRetry, canStartNew, onNewGame, onClose }: Props) {
  const { t } = useI18n()
  const standings = computeStandings(state.players)
  const winners = standings.filter((s) => s.rank === 1)

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-scrim/70 sm:items-center" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-6 text-center">
          <div className="text-4xl" aria-hidden>🏆</div>
          <h2 className="mt-1 text-xl font-bold">{t.gameOver}</h2>
          <p className="mt-1 text-sm text-fg/60">
            {winners.length > 1 ? t.winnersLabel : t.winnerLabel}: <span className="font-semibold text-fg">{winners.map((w) => w.name).join(', ')}</span>
          </p>
        </div>

        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-5 py-4">
          {standings.map((s) => (
            <li key={s.rosterId + s.name} className="flex items-center gap-3 rounded-xl bg-overlay/5 p-2.5">
              <span className="w-5 text-center text-sm font-bold text-fg/40 tabular-nums">{s.rank}</span>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold" style={{ backgroundColor: s.color, color: contrastText(s.color) }}>
                {s.name.charAt(0).toUpperCase() || '?'}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
              <span className="text-2xl font-black tabular-nums">{s.score}</span>
            </li>
          ))}
        </ul>

        <div className="border-t border-line/10 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {clubName && (
            <p className="mb-2 text-center text-xs text-fg/50">
              {saving ? t.savingToClub : saveError ? (
                <span className="text-red-400">
                  {t.saveFailed}{' '}
                  <button onClick={onRetry} className="font-semibold underline">{t.retry}</button>
                </span>
              ) : t.savedToClub(clubName)}
            </p>
          )}
          {canStartNew ? (
            <button
              type="button"
              onClick={onNewGame}
              className="w-full rounded-xl bg-amber-500 py-3 text-lg font-bold text-gray-900 transition hover:bg-amber-400 active:scale-[0.98]"
            >
              {t.newGame}
            </button>
          ) : (
            <button type="button" onClick={onClose} className="w-full rounded-xl bg-overlay/10 py-3 font-semibold hover:bg-overlay/15">{t.close}</button>
          )}
        </div>
      </div>
    </div>
  )
}
```

- [ ] **Step 2: Make the Scoreboard read-only when finished**

In `src/components/Scoreboard.tsx`, add `readOnly?: boolean` to `Props` and destructure it (default `false`). Guard the three per-card action buttons (the `−`, `+`, and `t.scoreBtn` buttons) and the log `undo` button so they don't render when `readOnly`. Wrap the action `<div className="flex items-center gap-1.5">` (the +/−/Score cluster) like:

```tsx
              {!readOnly && (
                <div className="flex items-center gap-1.5">
                  {/* …existing − / + / Score buttons… */}
                </div>
              )}
```

and the undo button in the log list:

```tsx
                {!readOnly && (
                  <button onClick={() => onUndo(e.id)} className="shrink-0 rounded px-1.5 py-0.5 text-xs text-fg/40 hover:bg-overlay/10 hover:text-fg/80" aria-label={t.undoAria}>
                    {t.undo}
                  </button>
                )}
```

- [ ] **Step 3: Wire the Finish menu item, read-only board, and results modal in App**

In `src/App.tsx`:

Add the import: `import { ResultsModal } from './components/ResultsModal'`.

Add a `resultsOpen` visibility state near the other modal states, and derive owner/finished flags in the component body:

```tsx
  const isOwner = !room || room.isHost
  const isFinished = Boolean(state.finishedAt)
  const [resultsDismissed, setResultsDismissed] = useState(false)
```

Reset the dismissal whenever a new game's finished flag flips (so the modal reappears on the next finish):

```tsx
  useEffect(() => { if (!isFinished) setResultsDismissed(false) }, [isFinished])
```

In the header menu, add a **Finish game** item — inside the `state.started` block, shown only for a bound club, an owner, and a not-yet-finished game (place it just above the reset/newGame `(!room || room.isHost)` block):

```tsx
                      {state.clubCode && isOwner && !isFinished && (
                        <MenuItem
                          label={t.finishGame}
                          onClick={() => { if (confirm(t.confirmFinish)) game.finishGame(); setMenuOpen(false) }}
                        />
                      )}
```

Pass `readOnly` to the Scoreboard:

```tsx
          <Scoreboard
            state={state}
            onScore={game.addScore}
            onRecordTokens={game.recordTokens}
            onUndo={game.undoEntry}
            readOnly={isFinished}
            messagePending={alerts.pending}
            onClearMessages={alerts.clear}
            onDismissMessage={alerts.dismiss}
          />
```

Mount the results modal (near the other modals), shown when finished and not dismissed:

```tsx
      {isFinished && !resultsDismissed && (
        <ResultsModal
          state={state}
          clubName={state.clubCode ? (game.club?.name ?? state.clubCode) : null}
          saving={game.finishSaving}
          saveError={game.finishError}
          onRetry={game.retryFinish}
          canStartNew={isOwner}
          onNewGame={() => { game.newGame(); setResultsDismissed(true) }}
          onClose={() => setResultsDismissed(true)}
        />
      )}
```

When the board is finished and the modal was dismissed, add a small banner with a "view results" button. Just above the `<main>`'s footer (or right after `<main>` closes), add:

```tsx
      {isFinished && resultsDismissed && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex justify-center px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => setResultsDismissed(false)}
            className="rounded-xl border border-line/10 bg-surface px-4 py-2.5 text-sm font-semibold shadow-xl"
          >
            {t.finishedBanner} · {t.viewResults}
          </button>
        </div>
      )}
```

- [ ] **Step 4: Build + run the finish flow**

Run: `npm run build`
Expected: PASS.
Run: `npm run dev`. Create/enter a club, start a club game, score a bit, menu → **Finish game** → confirm. Expect: the board goes read-only, the **Results modal** shows ranked standings + winner + "Saved to <club>", **New game** returns to setup (still in the club). Reopen Club → **History** shows the game, **Leaderboard** shows the players, **Roster** lists them. Verify the results sheet is a bottom sheet on a narrow window.

- [ ] **Step 5: Commit**

```bash
git add src/components/ResultsModal.tsx src/components/Scoreboard.tsx src/App.tsx
git commit -m "Add finish-game results modal and read-only finished board"
```

---

## Task 13: Multi-device + docs

**Files:**
- Create: `docs/clubs.md`
- Modify: `CLAUDE.md`
- Modify: `docs/multiplayer.md`

- [ ] **Step 1: Two-device room finish (manual verification)**

Run: `npm run dev:lan`. On device A (host): enter a club, set up a club game (pick/type players), **Share game 🔗** to create a room. On device B: join via code. Score from both. On A (host) only: menu shows **Finish game**; on B it does **not**. Host finishes → both devices show the results view; the club **History**/**Leaderboard** on A reflect it. Confirm B cannot finish or edit the roster.

- [ ] **Step 2: Write the club architecture note**

Create `docs/clubs.md` describing: the `Club` Durable Object (HTTP, SQLite, endpoints, password hashing, shared write token), the `GameState` additions (`gameId`/`clubCode`/`finishedAt`/`rosterId`), the owner-writes finish flow, `useClub`, and the leaderboard derivation. Link the spec `docs/superpowers/specs/2026-07-11-game-history-club-design.md`.

- [ ] **Step 3: Update CLAUDE.md**

Add a **Clubs** section to `CLAUDE.md` (after Multiplayer) summarizing: password-guarded `Club` DO per code holds roster + history; `useClub` (composed by `useGame`); finish game records standings (owner/host only); leaderboard computed from history; solo + room supported; link `docs/clubs.md`. Add `src/game/standings.ts`, `src/server/club.ts`, `src/server/crypto.ts`, `src/server/roster.ts`, `src/useClub.ts` to the architecture file list where appropriate. Note the new Vitest coverage (`standings`, `crypto`, `roster`).

- [ ] **Step 4: Final gate**

Run: `npm run test:run`
Expected: PASS (all suites, including `standings`, `crypto`, `roster`, `reducer`).
Run: `npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/clubs.md CLAUDE.md docs/multiplayer.md
git commit -m "Document the clubs layer"
```

---

## Self-review notes (spec coverage)

- **Server-backed club DO, create/join by code + password** → Tasks 4, 6.
- **Roster (no color), soft delete, rename** → Tasks 1, 5, 6, 11.
- **New players added to roster on finish; typed-name dedupe** → Task 5 (`mergeRoster`), Task 6.
- **History (append-only, immutable standings)** → Tasks 1, 6.
- **Leaderboard wins→win%→avg, W/GP/Win%/Avg/Best** → Task 2, Task 11.
- **`gameId`/`clubCode`/`finishedAt`/`rosterId`, synced + migrated** → Tasks 1, 3.
- **Finish flow (owner writes, shared read-only results view, idempotent, retry)** → Tasks 3, 9, 12.
- **Rooms too (host binds at start, host-only finish)** → Tasks 3 (HOST_ONLY), 9 (host-gated clubCode), 12 (owner-gated UI), 13 (verify).
- **Roster picker in setup; club affordance; club modal tabs** → Tasks 10, 11.
- **Security: PBKDF2 hash + shared write token** → Tasks 4, 6.
- **Mobile/tablet UX (bottom sheets, overflow-x table, tap targets, safe-area)** → Tasks 11, 12 (Global Constraints).
- **Localization en/ru** → Task 7 (+ every UI task uses `t.*`).
- **Suggest club code** → Task 11 (`suggestCode`).

**Known v1 limitations (per spec, intentional):** finishing needs connectivity (retry, no offline queue); shared write-token capability; no roster restoration UI.
