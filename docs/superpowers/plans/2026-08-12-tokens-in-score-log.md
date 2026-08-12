# Tokens in the Score Log — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make collecting and cashing in trade goods / gold ingots write revertible entries to the score log, so a token award can be reviewed, attributed, and taken back.

**Architecture:** A token tally becomes a ledger over the log, exactly as the score already is. `recordTokens` fans its `TokenDelta` into one `amount: 0` entry per token type; `scoreTradeGoods` and `scoreGoldIngots` record the spend they consume; `setEntryCancelled` reverses whichever of score or tally the entry moved. The invariant `player.<tally> === Σ(active token rows) − Σ(active cash-in rows)` is asserted by a reducer test.

**Tech Stack:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Vitest. The reducer is shared with a Cloudflare Worker.

**Spec:** `docs/superpowers/specs/2026-08-12-tokens-in-score-log-design.md`

## Global Constraints

- The gate before every commit is `npm run build` (strict `tsc -b` + build) **and** `npm run test:run`, both green. There is no linter.
- `src/game/**` is shared with the Cloudflare Worker's DOM-free build. It must never import React, `src/i18n.ts`, or any `.tsx` file — not even type-only, since a type-only import still pulls the target into `tsc`'s program.
- No hard-coded user-facing strings in components. Every string is a key on the `Strings` interface in `src/i18n.ts` with **both** `en` and `ru` values; TypeScript enforces completeness.
- Russian uses the official Carcassonne rule terms (Hobby World 2019 "Новое издание") with 3-form pluralization via `pluralRu`.
- Structural neutral colors use the semantic tokens in `src/index.css` (`bg-overlay/N`, `text-fg/N`, `border-line/N`) — never raw `bg-gray-*` / `text-white` / `white|black/N`.
- Never mention the assistant in commit messages, code comments, or anywhere else.
- There is no DOM/component test setup. Pure logic is covered by Vitest; components are verified by running `npm run dev`.
- `noUnusedLocals` is on — an import left dangling by a refactor is a build failure.
- Log any friction hit along the way to `PAPERCUTS.md` in the repo root, one line each.
- Track progress in `.claude/goods-to-log/PROGRESS.MD` after each task.

## File Structure

| File | Responsibility | Change |
|---|---|---|
| `src/types.ts` | `TokenType`; the `token` descriptor variant; `goodsBonus.tokens` | Modify |
| `src/game/tokens.ts` | Pure `TokenDelta` → per-token fan-out, canonically ordered | **Create** |
| `src/game/tokens.test.ts` | Its tests | **Create** |
| `src/scoring.ts` | `TOKEN_EMOJI` — one emoji lookup covering goods *and* gold | Modify |
| `src/game/amount.ts` | `amountOf` prices a `token` at 0 | Modify |
| `src/game/reducer.ts` | `moveToken`; the four ledger actions | Modify |
| `src/messageTrigger.ts` | A `token` row can never draw a Messenger | Modify |
| `src/i18n.ts` | `token` + `goodsBonus` labels, both languages | Modify |
| `src/components/ScoreForms.tsx` | `token` joins the no-editor group | Modify |
| `src/components/Scoreboard.tsx` | Blank zero column; cash-in rows not distributable | Modify |
| `src/components/VoiceConfirmModal.tsx` | Drops its private copy of the fan-out | Modify |
| `src/useGame.ts` | `recordTokens` supplies `id` + `timestamp` | Modify |

Tasks 1–2 are pure refactor and pure addition: behaviour is identical when they land. Tasks 3–6 turn on the ledger one action at a time. Tasks 7–8 are presentation. Task 9 is documentation.

---

### Task 1: Pure token fan-out

`tokenEntries` already exists — inside `src/components/VoiceConfirmModal.tsx`. The reducer needs exactly that function, and the reducer is compiled into the Worker, which must never see a React file. Move it to `src/game/`, and give it a fixed iteration order so two clients in a room derive the same child entry ids from the same action regardless of key order surviving JSON.

**Files:**
- Create: `src/game/tokens.ts`
- Create: `src/game/tokens.test.ts`
- Modify: `src/types.ts` (add `TokenType` directly after the `TokenDelta` interface)
- Modify: `src/scoring.ts` (add `TOKEN_EMOJI` directly after `GOODS_EMOJI`)
- Modify: `src/components/VoiceConfirmModal.tsx:25-46` (drop the private copies)
- Modify: `src/components/VoiceConfirmModal.test.ts:19-43` (the `tokenEntries` block moves)

**Interfaces:**
- Produces: `TokenType = GoodType | 'gold'` from `src/types.ts`; `TOKEN_TYPES: readonly TokenType[]` and `tokenEntries(delta: TokenDelta): { good: TokenType; count: number }[]` from `src/game/tokens.ts`; `TOKEN_EMOJI: Record<TokenType, string>` from `src/scoring.ts`.

- [ ] **Step 1: Add the `TokenType` alias**

In `src/types.ts`, immediately after the `TokenDelta` interface:

```ts
/** Anything a player holds a tally of: the three trade goods, plus gold. */
export type TokenType = GoodType | 'gold'
```

- [ ] **Step 2: Write the failing test**

Create `src/game/tokens.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { tokenEntries } from './tokens'

/**
 * The fan-out both the reducer and the voice confirmation card read a
 * `TokenDelta` through. Order is fixed rather than taken from the delta's own
 * keys: the reducer derives `${id}-${i}` entry ids from this list, and two
 * clients in a room must derive the same ids from the same action.
 */
describe('tokenEntries', () => {
  it('reads the single token a normalized voice row carries', () => {
    expect(tokenEntries({ wine: 2 })).toEqual([{ good: 'wine', count: 2 }])
    expect(tokenEntries({ gold: 5 })).toEqual([{ good: 'gold', count: 5 }])
  })

  // The goods form writes every stepper it renders, so an untouched good sits
  // in the delta as 0 — reporting it would hand out a good nobody collected.
  it('skips a zeroed good rather than reporting it', () => {
    expect(tokenEntries({ wine: 0, cloth: 3 })).toEqual([{ good: 'cloth', count: 3 }])
  })

  it('reports every token on an edited multi-good row', () => {
    expect(tokenEntries({ wine: 2, grain: 1 })).toEqual([
      { good: 'wine', count: 2 },
      { good: 'grain', count: 1 },
    ])
  })

  it('reports nothing for an empty or all-zero delta', () => {
    expect(tokenEntries({})).toEqual([])
    expect(tokenEntries({ wine: 0, gold: 0 })).toEqual([])
  })

  // Two clients in a room reduce the same action; a delta that reached them
  // with different key order must still produce the same list, in the same
  // order, or their `${id}-${i}` entry ids diverge.
  it('is canonically ordered, not delta-key ordered', () => {
    expect(tokenEntries({ gold: 1, wine: 2 })).toEqual([
      { good: 'wine', count: 2 },
      { good: 'gold', count: 1 },
    ])
    expect(tokenEntries({ gold: 1, wine: 2 })).toEqual(tokenEntries({ wine: 2, gold: 1 }))
  })
})
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npx vitest run src/game/tokens.test.ts`
Expected: FAIL — `Failed to resolve import "./tokens"`.

- [ ] **Step 4: Write the implementation**

Create `src/game/tokens.ts`:

```ts
import type { TokenDelta, TokenType } from '../types'

/**
 * Canonical token order. Fixed rather than derived from a delta's own key
 * order, because the reducer numbers its fanned-out log entries `${id}-${i}`
 * from this list: two clients in a room reducing the same action must derive
 * the same ids, whatever order the keys survived JSON in.
 */
export const TOKEN_TYPES: readonly TokenType[] = ['wine', 'grain', 'cloth', 'gold']

/**
 * The tokens a delta actually hands out, zeroes and absences dropped.
 *
 * `voice/normalize.ts` builds a spoken row as `{ [good]: count }` — a single
 * token — but that row is edited with the scoring sheet's goods form, which
 * offers a stepper per good, so an edited row can carry several.
 */
export function tokenEntries(delta: TokenDelta): { good: TokenType; count: number }[] {
  return TOKEN_TYPES
    .map((good) => ({ good, count: delta[good] ?? 0 }))
    .filter(({ count }) => count !== 0)
}
```

- [ ] **Step 5: Run it to verify it passes**

Run: `npx vitest run src/game/tokens.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 6: Add the shared emoji lookup**

In `src/scoring.ts`, add `TokenType` to the existing type import from `./types`, then add this directly after the `GOODS_EMOJI` declaration (both `FEATURE_EMOJI` and `GOODS_EMOJI` are declared above it):

```ts
/** Emoji for any collectable token. Gold is an ingot, not a trade good, so it
 *  is absent from `GOODS_EMOJI`; this is the lookup that covers both. */
export const TOKEN_EMOJI: Record<TokenType, string> = {
  ...GOODS_EMOJI,
  gold: FEATURE_EMOJI.gold,
}
```

- [ ] **Step 7: Point `VoiceConfirmModal` at the shared helpers**

In `src/components/VoiceConfirmModal.tsx`:

- Delete `type TokenGood = keyof TokenDelta`, the exported `tokenEntries` function with its docblock, and `const goodEmoji = (key: string) => GOODS_EMOJI[key as GoodType] ?? '🟨'`.
- Import the replacements:

```ts
import { tokenEntries } from '../game/tokens'
import { TOKEN_EMOJI } from '../scoring'
import type { TokenType } from '../types'
```

- Retype `tokenLabel` and use the shared emoji map:

```ts
/** Localized label for a token row's token — `gold` isn't a `GoodType` (it's
 *  not a trade good), so it's handled separately from `t.goodNames`. */
function tokenLabel(key: TokenType, t: Strings): string {
  if (key === 'gold') return t.goldIngots
  return t.goodNames[key]
}

/** A token row's one-line summary: every token it hands out. */
export function tokenSummary(delta: TokenDelta, t: Strings): string {
  return tokenEntries(delta)
    .map(({ good, count }) => t.voiceTokenRow(`${TOKEN_EMOJI[good]} ${tokenLabel(good, t)}`, count))
    .join(', ')
}
```

- Check whether the `GOODS_EMOJI` and `GoodType` imports are now unused and remove them if so — `noUnusedLocals` turns a leftover into a build failure.

- [ ] **Step 8: Move the test block out**

In `src/components/VoiceConfirmModal.test.ts`, delete the whole `describe('tokenEntries', …)` block and drop `tokenEntries` from the import, leaving `import { tokenSummary } from './VoiceConfirmModal'`. Keep the `describe('tokenSummary', …)` block and the file's header docblock as they are.

- [ ] **Step 9: Verify the whole suite and the build**

Run: `npm run test:run && npm run build`
Expected: both green. `tokenSummary`'s existing expectations (`'🛢️ Wine ×2'`, `'🟨 Gold ingots ×3'`, `'🛢️ Wine ×2, 🧣 Cloth ×1'`) must still pass — `TOKEN_EMOJI` produces the same characters the old fallback did.

- [ ] **Step 10: Commit**

```bash
git add src/game/tokens.ts src/game/tokens.test.ts src/types.ts src/scoring.ts \
  src/components/VoiceConfirmModal.tsx src/components/VoiceConfirmModal.test.ts
git commit -m "Lift the token fan-out out of the voice card"
```

---

### Task 2: The `token` descriptor

Purely additive — nothing constructs a `token` entry yet. This exists so the exhaustive switches are satisfied in one reviewable step rather than smeared across the behavioural tasks.

`goodsBonus.tokens` is **optional**. Old logs have entries without it, and `?? 0` is how this repo already reads a field that predates a save (see `ScoreEntry.cancelled`). It also keeps `src/game/amount.test.ts`'s existing `amountOf({ kind: 'goodsBonus', good: 'wine' })` compiling.

**Files:**
- Modify: `src/types.ts` (the `ScoreDescriptor` union)
- Modify: `src/game/amount.ts`
- Modify: `src/game/amount.test.ts`
- Modify: `src/messageTrigger.ts`
- Modify: `src/messageTrigger.test.ts`
- Modify: `src/components/ScoreForms.tsx:473-475`
- Modify: `src/voice/fields.ts:12-17` (comment only)

**Interfaces:**
- Consumes: `TokenType` from Task 1.
- Produces: `{ kind: 'token'; token: TokenType; count: number }` and `{ kind: 'goodsBonus'; good: GoodType; tokens?: number }` on `ScoreDescriptor`.

- [ ] **Step 1: Write the failing tests**

In `src/game/amount.test.ts`, replace the existing `'prices the reducer-only descriptors'` test with:

```ts
  // These are produced by the reducer rather than by a form, but they are part
  // of the descriptor union and must still price.
  it('prices the reducer-only descriptors', () => {
    expect(amountOf({ kind: 'gold', ingots: 4 })).toBe(8)
    expect(amountOf({ kind: 'goodsBonus', good: 'wine' })).toBe(10)
    expect(amountOf({ kind: 'goodsBonus', good: 'wine', tokens: 3 })).toBe(10)
  })

  // A collected token is worth nothing at the moment it is collected; its value
  // arrives later, through the cash-in entry that consumes it.
  it('prices a collected token at zero', () => {
    expect(amountOf({ kind: 'token', token: 'wine', count: 2 })).toBe(0)
    expect(amountOf({ kind: 'token', token: 'gold', count: 5 })).toBe(0)
  })
```

Append to the existing `describe('kindCanTriggerMessage', …)` block in `src/messageTrigger.test.ts` (the file already imports the function):

```ts
  // A token row sits in the log at amount 0, so `messageQualifies` already
  // refuses it — but only incidentally. Excluding the kind outright keeps that
  // true if a token row ever carries points.
  it('never lets a collected token draw a message', () => {
    expect(kindCanTriggerMessage('token')).toBe(false)
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/game/amount.test.ts src/messageTrigger.test.ts`
Expected: FAIL. The amount test fails to type-check / errors on the unknown `token` kind; the trigger test fails with `expected true to be false`.

- [ ] **Step 3: Add the descriptor variants**

In `src/types.ts`, inside the `ScoreDescriptor` union, replace the `goodsBonus` member and add the `token` member beside it:

```ts
  /** A cash-in entry: `tokens` is how many of that good it consumed, so
   *  cancelling it hands them back. Optional — entries written before the log
   *  became a token ledger have none, and read as 0. */
  | { kind: 'goodsBonus'; good: GoodType; tokens?: number }
  /** Tokens collected during play. Worth no points; moves a tally. */
  | { kind: 'token'; token: TokenType; count: number }
```

- [ ] **Step 4: Price it**

In `src/game/amount.ts`, add to the `switch`, directly above `case 'manual'`:

```ts
    // Collected tokens score nothing here — they are paid out later by
    // `scoreTradeGoods` / `scoreGoldIngots`, which log their own entries.
    case 'token': return 0
```

- [ ] **Step 5: Exclude it from the Messengers**

In `src/messageTrigger.ts`, add `'token'` to `END_GAME_KINDS` and update the docblock above it:

```ts
/**
 * Fields, trade goods and gold are all scored at game *end* — fields only count
 * when the game is over, and goods/gold are tallied in one batch via the menu —
 * so they never move a figure during play and must not draw a message.
 * Collecting a token is not a score at all. Every other entry is an in-play
 * feature/manual move that can.
 */
const END_GAME_KINDS = new Set<ScoreDescriptor['kind']>([
  'field',
  'gold',
  'goodsBonus',
  'token',
])
```

- [ ] **Step 6: Give it no field editor**

In `src/components/ScoreForms.tsx`, extend the existing null-returning group in `DescriptorFields`:

```ts
    case 'gold':
    case 'goodsBonus':
    case 'token':
      // Reducer-written entries: end-of-game payouts and collected tokens.
      // Never spoken into this form, never tapped into it.
      return null
```

(The voice card edits a token row through `GoodsFields` on its own `action: 'tokens'` shape, not through a `ScoreDescriptor` — so this branch is genuinely unreachable, not merely unused.)

- [ ] **Step 7: Correct the `VoiceKind` comment**

In `src/voice/fields.ts`, `VoiceKind` is `Exclude<ScoreDescriptor['kind'], 'gold' | 'goodsBonus'> | 'token'`. The union member is now redundant but harmless; leave the type alone and correct the comment, which currently implies `token` is not a descriptor kind:

```ts
export type VoiceKind =
  // `gold` and `goodsBonus` are excluded on purpose: those descriptors exist in
  // the log but are produced by the reducer's end-of-game payouts, never named
  // by a speaker. `token` is spelled out because it is spoken — it reaches the
  // game through `recordTokens`, not through `addScore`.
  | Exclude<ScoreDescriptor['kind'], 'gold' | 'goodsBonus'>
  // Hands a player trade goods or ingots. Moves a counter, scores nothing.
  | 'token'
```

- [ ] **Step 8: Run tests and build**

Run: `npm run test:run && npm run build`
Expected: both green. If `tsc` reports a non-exhaustive switch anywhere not listed above, add the `token` case there too and note the file in the commit body.

- [ ] **Step 9: Commit**

```bash
git add src/types.ts src/game/amount.ts src/game/amount.test.ts \
  src/messageTrigger.ts src/messageTrigger.test.ts \
  src/components/ScoreForms.tsx src/voice/fields.ts
git commit -m "Add a token descriptor for collected goods and ingots"
```

---

### Task 3: `recordTokens` writes to the log

**Files:**
- Modify: `src/game/reducer.ts` (the `recordTokens` action and case)
- Modify: `src/game/reducer.test.ts`
- Modify: `src/useGame.ts:72-73`

**Interfaces:**
- Consumes: `tokenEntries`, `TOKEN_TYPES` (Task 1); the `token` descriptor (Task 2).
- Produces: `moveToken(p: Player, token: TokenType, by: number): Player` — a module-private helper in `reducer.ts`, used by Tasks 4 and 6. The action becomes `{ type: 'recordTokens'; id: string; playerId: string; delta: TokenDelta; timestamp: number }`.

- [ ] **Step 1: Write the failing tests**

Add to `src/game/reducer.test.ts`, inside the `describe('applyAction', …)` block:

```ts
  it('recordTokens moves the tally and logs one zero-point entry per token', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, {
      type: 'recordTokens', id: 'tk', playerId: 'a',
      delta: { wine: 2, gold: 1 }, timestamp: 7,
    })
    expect(s1.players[0].goods.wine).toBe(2)
    expect(s1.players[0].gold).toBe(1)
    expect(s1.players[0].score).toBe(0)
    expect(s1.log).toHaveLength(2)
    expect(s1.log.map((e) => e.id)).toEqual(['tk-0', 'tk-1'])
    expect(s1.log.every((e) => e.amount === 0)).toBe(true)
    expect(s1.log[0].desc).toEqual({ kind: 'token', token: 'wine', count: 2 })
    expect(s1.log[1].desc).toEqual({ kind: 'token', token: 'gold', count: 1 })
  })

  it('recordTokens ignores a delta that hands out nothing', () => {
    const s0 = gameWith([{ id: 'a' }])
    expect(applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: {}, timestamp: 7 })).toBe(s0)
    expect(applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 0 }, timestamp: 7 })).toBe(s0)
  })

  it('recordTokens ignores an unknown player', () => {
    const s0 = gameWith([{ id: 'a' }])
    expect(applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'ghost', delta: { wine: 1 }, timestamp: 7 })).toBe(s0)
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/game/reducer.test.ts`
Expected: FAIL — the action type has no `id`/`timestamp`, so these do not type-check.

- [ ] **Step 3: Widen the action**

In `src/game/reducer.ts`, replace the `recordTokens` member of `GameAction`:

```ts
  | { type: 'recordTokens'; id: string; playerId: string; delta: TokenDelta; timestamp: number }
```

- [ ] **Step 4: Add the tally primitive**

In `src/game/reducer.ts`, add the import and the helper directly above `applyManual`:

```ts
import { tokenEntries } from './tokens'
```

```ts
/**
 * Move one of a player's tallies. The single place a `TokenType` is turned into
 * a field, so the goods/gold split lives here and nowhere else.
 */
function moveToken(p: Player, token: TokenType, by: number): Player {
  return token === 'gold'
    ? { ...p, gold: p.gold + by }
    : { ...p, goods: { ...p.goods, [token]: p.goods[token] + by } }
}
```

Add `TokenType` to the existing type import from `'../types'`.

- [ ] **Step 5: Rewrite the case**

Replace the whole `case 'recordTokens':` block:

```ts
    case 'recordTokens': {
      if (!s.players.some((p) => p.id === action.playerId)) return s
      const parts = tokenEntries(action.delta)
      if (parts.length === 0) return s
      const entries: ScoreEntry[] = parts.map(({ good, count }, i) => ({
        id: `${action.id}-${i}`,
        playerId: action.playerId,
        amount: 0,
        desc: { kind: 'token', token: good, count },
        timestamp: action.timestamp,
      }))
      return {
        ...s,
        players: s.players.map((p) => (
          p.id === action.playerId
            ? parts.reduce((acc, { good, count }) => moveToken(acc, good, count), p)
            : p
        )),
        log: [...entries, ...s.log],
      }
    }
```

- [ ] **Step 6: Supply the id and timestamp**

In `src/useGame.ts`, replace the `recordTokens` callback:

```ts
  const recordTokens = useCallback((playerId: string, delta: TokenDelta) =>
    dispatch({ type: 'recordTokens', id: uid(), playerId, delta, timestamp: Date.now() }), [dispatch])
```

- [ ] **Step 7: Run tests and build**

Run: `npm run test:run && npm run build`
Expected: both green.

- [ ] **Step 8: Verify in the app**

Run `npm run dev`, start a game with Traders & Builders and Gold Mines on, tap a player, open the **Goods** tab, record 2 wine + 1 gold. Two rows appear at the top of the score log; the player's score is unchanged; the goods chips under their name read as before.

- [ ] **Step 9: Commit**

```bash
git add src/game/reducer.ts src/game/reducer.test.ts src/useGame.ts
git commit -m "Log every collected trade good and gold ingot"
```

---

### Task 4: Cancelling reverses the tally

**Files:**
- Modify: `src/game/reducer.ts` (the `setEntryCancelled` case)
- Modify: `src/game/reducer.test.ts`

**Interfaces:**
- Consumes: `moveToken` (Task 3); `token` / `goodsBonus.tokens` (Task 2).

- [ ] **Step 1: Write the failing tests**

Add to `src/game/reducer.test.ts`:

```ts
  it('cancelling a token entry takes the tokens back, not points', () => {
    const s0 = gameWith([{ id: 'a', score: 12 }])
    const s1 = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 2 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'tk-0', cancelled: true })
    expect(s2.players[0].goods.wine).toBe(0)
    expect(s2.players[0].score).toBe(12)
    const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'tk-0', cancelled: false })
    expect(s3.players[0].goods.wine).toBe(2)
    expect(s3.players[0].score).toBe(12)
  })

  it('cancelling a gold payout refunds the ingots so they can be re-scored', () => {
    const s0 = gameWith([{ id: 'a' }])
    const s1 = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { gold: 5 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'scoreGoldIngots', id: 'g', timestamp: 2 })
    expect(s2.players[0].score).toBe(10) // 5 ingots at rate 2
    expect(s2.players[0].gold).toBe(0)
    const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'g-0', cancelled: true })
    expect(s3.players[0].score).toBe(0)
    expect(s3.players[0].gold).toBe(5)
    // Re-scoring now yields exactly the same payout.
    const s4 = applyAction(s3, { type: 'scoreGoldIngots', id: 'g2', timestamp: 3 })
    expect(s4.players[0].score).toBe(10)
    expect(s4.players[0].gold).toBe(0)
  })

  // Built by hand rather than through `scoreTradeGoods`, which does not write
  // `tokens` until Task 5 — this pins the cancel branch on its own.
  it('cancelling a goods majority refunds the goods it consumed', () => {
    const s0 = gameWith([{ id: 'a', score: 10 }])
    s0.log = [{ id: 'gb', playerId: 'a', amount: 10, timestamp: 1, desc: { kind: 'goodsBonus', good: 'wine', tokens: 3 } }]
    const s1 = applyAction(s0, { type: 'setEntryCancelled', entryId: 'gb', cancelled: true })
    expect(s1.players[0].score).toBe(0)
    expect(s1.players[0].goods.wine).toBe(3)
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'gb', cancelled: false })
    expect(s2.players[0].score).toBe(10)
    expect(s2.players[0].goods.wine).toBe(0)
  })

  // A goodsBonus entry written before the log became a token ledger carries no
  // `tokens`; cancelling it must refund nothing rather than crash or drift.
  it('refunds nothing for a pre-ledger goods entry', () => {
    const s0 = gameWith([{ id: 'a', score: 10 }])
    s0.log = [{ id: 'old', playerId: 'a', amount: 10, timestamp: 1, desc: { kind: 'goodsBonus', good: 'wine' } }]
    const s1 = applyAction(s0, { type: 'setEntryCancelled', entryId: 'old', cancelled: true })
    expect(s1.players[0].score).toBe(0)
    expect(s1.players[0].goods.wine).toBe(0)
  })

```

No new imports are needed — every type used here is already imported by the file.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/game/reducer.test.ts`
Expected: FAIL — cancelling a token entry currently subtracts `amount` (0) from the score and never touches a tally, so `goods.wine` stays 2 in the first test.

- [ ] **Step 3: Branch the cancel on what the entry moved**

In `src/game/reducer.ts`, replace the whole `case 'setEntryCancelled':` block:

```ts
    case 'setEntryCancelled': {
      const entry = s.log.find((e) => e.id === action.entryId)
      if (!entry) return s
      if (Boolean(entry.cancelled) === action.cancelled) return s
      // Cancelling reverses whatever the entry did; restoring re-applies it.
      // A scoring entry moved `score`; a token entry moved a tally; a cash-in
      // entry moved both, in opposite directions.
      const sign = action.cancelled ? -1 : 1
      const d = entry.desc
      return {
        ...s,
        players: s.players.map((p) => {
          if (p.id !== entry.playerId) return p
          const scored = { ...p, score: p.score + sign * entry.amount }
          if (d.kind === 'token') return moveToken(scored, d.token, sign * d.count)
          if (d.kind === 'gold') return moveToken(scored, 'gold', -sign * d.ingots)
          if (d.kind === 'goodsBonus') return moveToken(scored, d.good, -sign * (d.tokens ?? 0))
          return scored
        }),
        log: s.log.map((e) =>
          e.id === action.entryId ? { ...e, cancelled: action.cancelled } : e),
      }
    }
  ```

- [ ] **Step 4: Run tests and build**

Run: `npm run test:run && npm run build`
Expected: both green.

- [ ] **Step 5: Commit**

```bash
git add src/game/reducer.ts src/game/reducer.test.ts
git commit -m "Reverse the tally when a token or payout entry is cancelled"
```

---

### Task 5: The goods payout records what it spent

`scoreTradeGoods` clears **every** player's goods but only logs entries for majority holders — so today a non-winner's tokens vanish with no record at all. Emitting a 0-point entry for every holder is what closes that and completes the ledger.

**Files:**
- Modify: `src/game/reducer.ts` (the `scoreTradeGoods` case)
- Modify: `src/game/reducer.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `src/game/reducer.test.ts`:

```ts
  it('scoreTradeGoods logs a zero-point row for a holder who wins no majority', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    s0.players[0].goods = { wine: 3, grain: 0, cloth: 0 }
    s0.players[1].goods = { wine: 1, grain: 0, cloth: 0 }
    const s1 = applyAction(s0, { type: 'scoreTradeGoods', id: 'tg', timestamp: 5 })
    expect(s1.players[0].score).toBe(10)
    expect(s1.players[1].score).toBe(0)
    const rows = s1.log.filter((e) => e.desc.kind === 'goodsBonus')
    expect(rows).toHaveLength(2)
    expect(rows.find((e) => e.playerId === 'a')).toMatchObject({
      amount: 10, desc: { kind: 'goodsBonus', good: 'wine', tokens: 3 },
    })
    expect(rows.find((e) => e.playerId === 'b')).toMatchObject({
      amount: 0, desc: { kind: 'goodsBonus', good: 'wine', tokens: 1 },
    })
  })
```

Then the end-to-end round trip through the real payout, and the ledger invariant. Its two helpers are what make the invariant readable — they compute the same tally two ways and assert the two agree:

```ts
  it('a cancelled goods payout hands the goods back, re-scorable', () => {
    const s0 = gameWith([{ id: 'a' }])
    s0.players[0].goods = { wine: 3, grain: 0, cloth: 0 }
    const s1 = applyAction(s0, { type: 'scoreTradeGoods', id: 'tg', timestamp: 2 })
    expect(s1.players[0].score).toBe(10)
    expect(s1.players[0].goods.wine).toBe(0)
    const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'tg-0', cancelled: true })
    expect(s2.players[0].score).toBe(0)
    expect(s2.players[0].goods.wine).toBe(3)
    // Re-scoring now yields exactly the same payout.
    const s3 = applyAction(s2, { type: 'scoreTradeGoods', id: 'tg2', timestamp: 3 })
    expect(s3.players[0].score).toBe(10)
    expect(s3.players[0].goods.wine).toBe(0)
  })

  /** The tally the log says a player holds: collected, less what was cashed in. */
  function ledgerOf(s: GameState, playerId: string, token: TokenType): number {
    return s.log
      .filter((e) => e.playerId === playerId && !e.cancelled)
      .reduce((n, e) => {
        const d = e.desc
        if (d.kind === 'token' && d.token === token) return n + d.count
        if (d.kind === 'gold' && token === 'gold') return n - d.ingots
        if (d.kind === 'goodsBonus' && d.good === token) return n - (d.tokens ?? 0)
        return n
      }, 0)
  }

  /** The tally the player record actually holds. */
  function heldOf(s: GameState, playerId: string, token: TokenType): number {
    const p = s.players.find((x) => x.id === playerId)!
    return token === 'gold' ? p.gold : p.goods[token]
  }

  it('holds the ledger invariant across collect, cash-in, cancel and restore', () => {
    let s = gameWith([{ id: 'a' }, { id: 'b' }])
    s = applyAction(s, { type: 'recordTokens', id: 't1', playerId: 'a', delta: { wine: 3, gold: 2 }, timestamp: 1 })
    s = applyAction(s, { type: 'recordTokens', id: 't2', playerId: 'b', delta: { wine: 1 }, timestamp: 2 })
    s = applyAction(s, { type: 'setEntryCancelled', entryId: 't1-0', cancelled: true })
    s = applyAction(s, { type: 'setEntryCancelled', entryId: 't1-0', cancelled: false })
    s = applyAction(s, { type: 'scoreTradeGoods', id: 'tg', timestamp: 3 })
    s = applyAction(s, { type: 'scoreGoldIngots', id: 'g', timestamp: 4 })
    s = applyAction(s, { type: 'setEntryCancelled', entryId: 'g-0', cancelled: true })

    for (const id of ['a', 'b']) {
      for (const token of ['wine', 'grain', 'cloth', 'gold'] as const) {
        // Compared as tuples so a failure names the player and token it broke on.
        expect([id, token, heldOf(s, id, token)]).toEqual([id, token, ledgerOf(s, id, token)])
      }
    }
  })
```

Add `TokenType` to the type import at the top of `reducer.test.ts` (`GameState` is already imported).

Also extend the existing `'scoreTradeGoods awards majorities with deterministic entry ids; ties shared'` test — with `a: {wine:3, grain:1}` and `b: {wine:3, grain:2}`, every good is held by both players, so it now writes four rows rather than three:

```ts
    expect(s1.log).toHaveLength(4) // wine ×2 (tie, both paid), grain ×2 (b paid, a not)
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/game/reducer.test.ts`
Expected: FAIL — only one `goodsBonus` row exists, and it has no `tokens`.

- [ ] **Step 3: Rewrite the case**

In `src/game/reducer.ts`, replace the whole `case 'scoreTradeGoods':` block:

```ts
    case 'scoreTradeGoods': {
      const bonus: Record<string, number> = {}
      const entries: ScoreEntry[] = []
      for (const good of GOOD_TYPES) {
        const max = s.players.reduce((m, p) => Math.max(m, p.goods[good]), 0)
        if (max <= 0) continue
        for (const p of s.players) {
          // Every holder gets a row, not only the majority. The payout clears
          // all tallies, so a non-winner's tokens need an entry to be spent
          // into — without one they would vanish, and cancelling could never
          // hand them back.
          const held = p.goods[good]
          if (held <= 0) continue
          const amount = held === max ? GOODS_MAJORITY_BONUS : 0
          bonus[p.id] = (bonus[p.id] ?? 0) + amount
          entries.push({
            id: `${action.id}-${entries.length}`, playerId: p.id, amount,
            desc: { kind: 'goodsBonus', good, tokens: held }, timestamp: action.timestamp,
          })
        }
      }
      if (entries.length === 0) return s
      return {
        ...s,
        players: s.players.map((p) => ({ ...p, score: p.score + (bonus[p.id] ?? 0), goods: emptyGoods() })),
        log: [...entries, ...s.log],
      }
    }
```

- [ ] **Step 4: Run the full suite**

Run: `npm run test:run`
Expected: PASS — including the two tests left red at the end of Task 4.

- [ ] **Step 5: Build**

Run: `npm run build`
Expected: green.

- [ ] **Step 6: Commit**

```bash
git add src/game/reducer.ts src/game/reducer.test.ts
git commit -m "Record every holder's goods spend when the majority is paid"
```

---

### Task 6: Distributing a token row

Tapping a log row copies it to other players. A `token` row should copy as a token grant. A cash-in row must not copy at all: it carries a spend, so copying one would award points while debiting tokens the target never held. The reducer refuses it rather than trusting the UI, because an older client in a room can still send the action.

**Files:**
- Modify: `src/game/reducer.ts` (the `copyEntry` case)
- Modify: `src/game/reducer.test.ts`

- [ ] **Step 1: Write the failing tests**

Add to `src/game/reducer.test.ts`:

```ts
  it('copyEntry hands a token row\'s tokens to the targets, and no points', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    const s1 = applyAction(s0, { type: 'recordTokens', id: 'tk', playerId: 'a', delta: { wine: 2 }, timestamp: 1 })
    const s2 = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'tk-0', targetIds: ['b'], timestamp: 2 })
    const b = s2.players.find((p) => p.id === 'b')!
    expect(b.goods.wine).toBe(2)
    expect(b.score).toBe(0)
    expect(s2.players.find((p) => p.id === 'a')!.goods.wine).toBe(2) // source untouched
    expect(s2.log.filter((e) => e.playerId === 'b')).toHaveLength(1)
  })

  it('copyEntry refuses a cash-in row, which carries a spend', () => {
    const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
    s0.players[0].gold = 3
    const s1 = applyAction(s0, { type: 'scoreGoldIngots', id: 'g', timestamp: 1 })
    expect(applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'g-0', targetIds: ['b'], timestamp: 2 })).toBe(s1)
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/game/reducer.test.ts`
Expected: FAIL — `b.goods.wine` is 0, and the gold row copies instead of being refused.

- [ ] **Step 3: Rewrite the case**

In `src/game/reducer.ts`, replace the whole `case 'copyEntry':` block:

```ts
    case 'copyEntry': {
      const src = s.log.find((e) => e.id === action.entryId)
      if (!src) return s
      // A cash-in row carries the tokens it consumed. Copying one would award
      // points while debiting tokens the target never held, so it is not a
      // thing that can be distributed — refused here, not just hidden in the UI,
      // because an older client in a room can still send the action.
      if (src.desc.kind === 'gold' || src.desc.kind === 'goodsBonus') return s
      const targets = [...new Set(action.targetIds)].filter((id) => s.players.some((p) => p.id === id))
      if (targets.length === 0) return s
      const entries: ScoreEntry[] = targets.map((playerId, i) => ({
        id: `${action.id}-${i}`,
        playerId,
        amount: src.amount,
        desc: { ...src.desc },
        timestamp: action.timestamp,
      }))
      const token = src.desc.kind === 'token' ? src.desc : null
      const targetSet = new Set(targets)
      return {
        ...s,
        players: s.players.map((p) => {
          if (!targetSet.has(p.id)) return p
          const scored = { ...p, score: p.score + src.amount }
          return token ? moveToken(scored, token.token, token.count) : scored
        }),
        log: [...entries, ...s.log],
      }
    }
```

- [ ] **Step 4: Run tests and build**

Run: `npm run test:run && npm run build`
Expected: both green. The existing `'copyEntry dedupes duplicate target ids'` test must still pass.

- [ ] **Step 5: Commit**

```bash
git add src/game/reducer.ts src/game/reducer.test.ts
git commit -m "Distribute a token row as tokens; refuse to copy a payout"
```

---

### Task 7: Localized labels

`formatDescriptor` takes `lang`, not the `Strings` table, so it cannot reach `t.goodNames`; its label text is inline per language, as every other case there already is. Lift the Russian good names the `goodsBonus` case declares inline to module scope so the new `token` case shares one copy.

**Files:**
- Modify: `src/i18n.ts` (`formatEn` and `formatRu`, plus a module-scope name record)

- [ ] **Step 1: Add the Russian name records**

In `src/i18n.ts`, directly above `function formatEn(d: ScoreDescriptor): string`:

```ts
/** Russian token names, lowercase — they appear mid-phrase in the goods
 *  majority label and capitalized in the token label. Official rule terms. */
const RU_GOOD_NAMES: Record<GoodType, string> = {
  wine: 'вино',
  grain: 'зерно',
  cloth: 'ткань',
}

const RU_TOKEN_NAMES: Record<TokenType, string> = { ...RU_GOOD_NAMES, gold: 'золото' }
```

Add `TokenType` to the type import from `./types`, and `TOKEN_EMOJI` to the value import from `./scoring`.

- [ ] **Step 2: Add the English cases**

In `formatEn`, replace the `goodsBonus` case and add `token` beside it:

```ts
    case 'goodsBonus':
      // The count is what cancelling this entry hands back. Pre-ledger entries
      // have none and read exactly as they always did.
      return d.tokens
        ? `${GOODS_EMOJI[d.good]} ${capitalize(d.good)} majority (${d.tokens})`
        : `${GOODS_EMOJI[d.good]} ${capitalize(d.good)} majority`
    case 'token':
      return `${TOKEN_EMOJI[d.token]} ${capitalize(d.token)} ×${d.count}`
```

`capitalize` is declared between `formatEn` and `formatRu` at module scope, so both can call it.

- [ ] **Step 3: Add the Russian cases**

In `formatRu`, replace the `goodsBonus` case (deleting its inline `names` record, now redundant) and add `token`:

```ts
    case 'goodsBonus':
      return d.tokens
        ? `${GOODS_EMOJI[d.good]} Большинство: ${RU_GOOD_NAMES[d.good]} (${d.tokens})`
        : `${GOODS_EMOJI[d.good]} Большинство: ${RU_GOOD_NAMES[d.good]}`
    case 'token':
      return `${TOKEN_EMOJI[d.token]} ${capitalize(RU_TOKEN_NAMES[d.token])} ×${d.count}`
```

No `pluralRu` here: the label is a token name and a count (`Вино ×2`), not a counted noun phrase, so nothing needs to agree.

- [ ] **Step 4: Run tests and build**

Run: `npm run test:run && npm run build`
Expected: both green. `tsc` will flag the `token` case if either switch is missed.

- [ ] **Step 5: Verify both languages in the app**

Run `npm run dev`. Record 2 wine and 1 gold; the log reads `🛢️ Wine ×2` and `🟨 Gold ×1`. Toggle the language in the header: the same rows re-render as `🛢️ Вино ×2` and `🟨 Золото ×1` without a reload. Score the trade goods from the menu and confirm the majority row shows its count in both languages.

- [ ] **Step 6: Commit**

```bash
git add src/i18n.ts
git commit -m "Localize the token log rows in both languages"
```

---

### Task 8: The log reads well with token traffic

**Files:**
- Modify: `src/components/Scoreboard.tsx:224-290`

- [ ] **Step 1: Mark the rows that cannot be distributed**

Beside the existing `FEATURE_DESC_KINDS` declaration near the top of `src/components/Scoreboard.tsx`:

```ts
/** Cash-in rows carry the tokens they consumed, so copying one would award
 *  points while debiting tokens the target never held. Not distributable. */
const SPEND_DESC_KINDS = new Set(['gold', 'goodsBonus'])
```

- [ ] **Step 2: Blank the zero column and gate the tap**

Inside the `visibleLog.map` callback, replace the `canDistribute` line and the amount `<span>`:

```tsx
              const canDistribute =
                !readOnly && state.players.length > 1 && !SPEND_DESC_KINDS.has(e.desc.kind)
              // A collected token is worth no points, and a non-majority goods
              // spend pays none. A column of "+0" down a Traders & Builders log
              // would make the real scores harder to find, so it stays empty.
              const amountLabel = e.amount === 0 ? '' : `${e.amount > 0 ? '+' : ''}${e.amount}`
```

```tsx
                  {amountLabel && (
                    <span
                      className={`shrink-0 font-bold tabular-nums ${
                        cancelled
                          ? 'text-fg/30 line-through'
                          : e.amount > 0
                            ? 'text-emerald-400'
                            : 'text-red-400'
                      }`}
                    >
                      {amountLabel}
                    </span>
                  )}
```

- [ ] **Step 3: Use the same label in the accessible name**

In the distribute button's `aria-label`:

```tsx
                      aria-label={t.distributeAria(
                        `${nameById(e.playerId)} ${formatDescriptor(e.desc, lang)} ${amountLabel}`.trim(),
                      )}
```

- [ ] **Step 4: Build**

Run: `npm run build`
Expected: green.

- [ ] **Step 5: Verify in the app**

Run `npm run dev` and check, in one game with Traders & Builders and Gold Mines on:

1. A recorded token shows a row with an empty right-hand column, and the row still has its **cancel** control.
2. Cancelling it strikes the row through and the goods chip under the player's name drops by that many.
3. Restoring it puts the tokens back.
4. Tapping a token row opens the distribute sheet; picking another player gives *them* the tokens.
5. After scoring gold from the menu, the payout row is **not** tappable (no distribute sheet) but is still cancellable, and cancelling it returns the ingots to the chip.
6. Ordinary scoring rows are unchanged: signed amount, tappable, cancellable.

- [ ] **Step 6: Commit**

```bash
git add src/components/Scoreboard.tsx
git commit -m "Keep the score column clean and payout rows undistributable"
```

---

### Task 9: Retire the documented gap

Three documents state the old behaviour as current. `docs/voice.md` even names this work: *"Accepted for now — per-token log entries are separate later work that fixes this for free."* It is no longer later.

**Files:**
- Modify: `CLAUDE.md:262-272`
- Modify: `docs/voice.md:904-916`
- Modify: `CLAUDE.md` (the *Adding a feature / expansion scoring* section)
- Create: `.claude/goods-to-log/PROGRESS.MD`

- [ ] **Step 1: Correct CLAUDE.md's voice paragraph**

Replace the clause beginning `the score log is the feedback, and a new row there now eases in` through `no undo short of a reset.` with:

```
the score log is the feedback, and a new row there eases in
(`src/components/useFlipList.ts`) — including a token award, since
`recordTokens` writes one `amount: 0` entry per token type, so a mis-heard
"Насте бочка вина" is one cancel away rather than permanent.
```

- [ ] **Step 2: Record the ledger in CLAUDE.md's architecture notes**

In the *Adding a feature / expansion scoring* section, extend the sentence about collected-then-scored tokens:

```
Collected-then-scored tokens go on the Goods tab + a menu action in `App.tsx`
instead, like trade goods / gold — both the collection and the payout write log
entries, and a tally is exactly the sum of its active rows less what the
payouts consumed (`src/game/tokens.ts`, `moveToken` in `src/game/reducer.ts`).
```

- [ ] **Step 3: Rewrite the `docs/voice.md` passage**

Replace the paragraph beginning `Not covered by auto-apply, and out of scope for this round:` through `separate later work that fixes this for free.` with:

```
This now covers token awards too. `recordTokens` fans its delta into one
`amount: 0` log entry per token type, so an auto-applied "Насте бочка вина"
lands as a visible row that eases in like any other, and cancelling that row
hands the tokens back. That closes what used to be an *undo* gap as much as a
feedback one: the Goods form's `NumberField` still clamps at `min = 0`, so
there is no negative delta even in principle, and before the log carried
tokens a mis-heard award was permanent short of a full `resetScores`. With
Traders & Builders a stray token can flip a majority worth real points at game
end, which is what made it worth fixing.
```

- [ ] **Step 4: Start the progress file**

Create `.claude/goods-to-log/PROGRESS.MD`, filling each hash from `git log --oneline`:

```markdown
# Tokens in the score log

Spec: `docs/superpowers/specs/2026-08-12-tokens-in-score-log-design.md`
Plan: `docs/superpowers/plans/2026-08-12-tokens-in-score-log.md`

Trade goods and gold ingots are now a ledger over the score log: collecting
writes one `amount: 0` entry per token type, the payouts record what they
consumed, and cancelling any of them reverses exactly what it did.
Invariant: `player.<tally> === Σ(active token rows) − Σ(active cash-in rows)`.

## Status: complete

| # | Task | Commit |
|---|------|--------|
| 1 | Pure token fan-out (`game/tokens.ts`) | `<hash>` |
| 2 | The `token` descriptor | `<hash>` |
| 3 | `recordTokens` writes to the log | `<hash>` |
| 4 | Cancelling reverses the tally | `<hash>` |
| 5 | The goods payout records what it spent | `<hash>` |
| 6 | Distributing a token row | `<hash>` |
| 7 | Localized labels | `<hash>` |
| 8 | Log reads well with token traffic | `<hash>` |
| 9 | Docs | `<hash>` |

## Verified by hand

`npm run dev`, Traders & Builders + Gold Mines on — all six checks in Task 8
Step 5 pass, in both languages.

## Left undone on purpose

`useMessageAlerts`' `grew === prevLen + 1` detector still misses a score
applied in the same commit as another entry. Pre-existing; see the plan's
closing section.
```

- [ ] **Step 5: Final verification**

Run: `npm run build && npm run test:run`
Expected: both green.

- [ ] **Step 6: Commit**

```bash
git add CLAUDE.md docs/voice.md .claude/goods-to-log/PROGRESS.MD
git commit -m "Retire the token-award feedback and undo gap from the docs"
```

---

## Known interaction, deliberately out of scope

`useMessageAlerts` detects a new in-play score with `grew = log.length === prevLen.current + 1` — it judges only a log that grew by exactly one. A `recordTokens` call carrying two token types now grows the log by two, and a voice proposal mixing a score row with a token row grows it by two in one React commit, so the score's Messenger would not fire.

This is a pre-existing limitation, not something these changes introduce — two score rows applied together already miss it the same way — and Task 2 makes a token row explicitly ineligible to draw a message. Widening the detector to judge every newly-appeared entry rather than only the top one is separate work; note it if it starts biting.
