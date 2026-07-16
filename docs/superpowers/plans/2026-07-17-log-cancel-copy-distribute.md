# Score-log: cancel, copy & distribute — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let players cross out a score-log entry (reversible, uncounted) instead of deleting it, copy a recent feature score onto a player from a new "Recent" tab, and distribute a copy of any log entry to other players via a tap-to-open avatar popup.

**Architecture:** All state changes go through the pure `applyAction` reducer in `src/game/reducer.ts` (shared by the React client and the Cloudflare Worker, so new `GameAction` variants sync over the room socket for free). Two new actions are added — `setEntryCancelled` (idempotent set, adjusts the owner's stored running score) and `copyEntry` (independent per-target copies). The UI changes are in `Scoreboard.tsx` (cancel toggle, strikethrough, tappable rows), a new `DistributeModal.tsx`, and a "Recent" tab in `ScoreModal.tsx`. `undoEntry` is added-alongside then removed in a final cleanup task so every task builds green.

**Tech Stack:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4, Vitest for pure logic.

## Global Constraints

- **Gate before every commit:** `npm run build` (tsc -b + vite build, strict) AND `npm run test:run` both green. Copy this into every task's final step.
- **No hard-coded UI strings.** Every user-facing string is a key in the `Strings` interface in `src/i18n.ts` with **both** `en` and `ru` values (TypeScript enforces completeness). Russian uses official Carcassonne rule terms and `pluralRu(n, [one, few, many])` for pluralization.
- **Scoring is data, not strings.** Log entries store a structured `ScoreDescriptor`; labels come from `formatDescriptor(desc, lang)` at render time. Copies must preserve the original `desc`.
- **Theming:** use semantic tokens (`bg-overlay/N`, `text-fg`, `bg-surface`, `bg-scrim/N`, `bg-field`, `border-line/N`) — never raw `bg-gray-*` / `text-white` for neutrals. Saturated-accent buttons keep literal `text-white`.
- **`player.score` is a stored running total** — the log is never re-summed. Any action that removes/restores/adds points must adjust the stored `score`.
- `strict` TypeScript with `noUnusedLocals`/`noUnusedParameters`: do not leave destructured-but-unused props or variables.

---

### Task 1: Reducer — `setEntryCancelled` action + `cancelled` field

Adds the `cancelled?: boolean` field and the idempotent cancel/restore action. Additive: `undoEntry` stays until Task 8, so the build stays green.

**Files:**
- Modify: `src/types.ts` (`ScoreEntry` interface, ~line 94)
- Modify: `src/game/reducer.ts` (`GameAction` union ~line 38; add a `case` in `applyAction`)
- Test: `src/game/reducer.test.ts`

**Interfaces:**
- Produces: `ScoreEntry.cancelled?: boolean`; action `{ type: 'setEntryCancelled'; entryId: string; cancelled: boolean }`.

- [ ] **Step 1: Add the `cancelled` field to `ScoreEntry`**

In `src/types.ts`, add the field to the `ScoreEntry` interface:

```ts
export interface ScoreEntry {
  id: string
  playerId: string
  amount: number
  /** What was scored. Formatted for display via the active language. */
  desc: ScoreDescriptor
  timestamp: number
  /** Crossed-out entry: kept in the log but excluded from the score. Absent =
   *  active. Reversible via the `setEntryCancelled` action. Optional so old
   *  saves/rooms read it as falsy — no migration needed. */
  cancelled?: boolean
}
```

- [ ] **Step 2: Write the failing tests**

In `src/game/reducer.test.ts`, add inside the `describe('applyAction', …)` block:

```ts
it('setEntryCancelled crosses out an entry and removes its points', () => {
  const s0 = gameWith([{ id: 'a' }])
  const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 5, desc: { kind: 'castle', value: 5 }, timestamp: 1 })
  const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
  expect(s2.players[0].score).toBe(0)
  expect(s2.log).toHaveLength(1)
  expect(s2.log[0].cancelled).toBe(true)
})

it('setEntryCancelled restores the points when un-cancelled', () => {
  const s0 = gameWith([{ id: 'a' }])
  const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 5, desc: { kind: 'castle', value: 5 }, timestamp: 1 })
  const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
  const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'e1', cancelled: false })
  expect(s3.players[0].score).toBe(5)
  expect(s3.log[0].cancelled).toBe(false)
})

it('setEntryCancelled is idempotent — cancelling twice does not double-subtract', () => {
  const s0 = gameWith([{ id: 'a' }])
  const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 5, desc: { kind: 'castle', value: 5 }, timestamp: 1 })
  const s2 = applyAction(s1, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
  const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
  expect(s3.players[0].score).toBe(0)
  expect(s3).toEqual(s2)
})
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm run test:run -- src/game/reducer.test.ts`
Expected: FAIL — the three new tests error (no `setEntryCancelled` case; the action type is not assignable to `GameAction`).

- [ ] **Step 4: Add the action to the union**

In `src/game/reducer.ts`, add to the `GameAction` union (next to `undoEntry`, ~line 38):

```ts
  | { type: 'undoEntry'; entryId: string }
  | { type: 'setEntryCancelled'; entryId: string; cancelled: boolean }
```

- [ ] **Step 5: Add the `case` to `applyAction`**

In `src/game/reducer.ts`, add before the `undoEntry` case:

```ts
    case 'setEntryCancelled': {
      const entry = s.log.find((e) => e.id === action.entryId)
      if (!entry) return s
      if (Boolean(entry.cancelled) === action.cancelled) return s
      const delta = action.cancelled ? -entry.amount : entry.amount
      return {
        ...s,
        players: s.players.map((p) =>
          p.id === entry.playerId ? { ...p, score: p.score + delta } : p),
        log: s.log.map((e) =>
          e.id === action.entryId ? { ...e, cancelled: action.cancelled } : e),
      }
    }
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npm run test:run -- src/game/reducer.test.ts`
Expected: PASS (all tests, including the existing `undoEntry` one).

- [ ] **Step 7: Verify the full gate and commit**

```bash
npm run build && npm run test:run
git add src/types.ts src/game/reducer.ts src/game/reducer.test.ts
git commit -m "Add setEntryCancelled action + cancelled log field"
```

---

### Task 2: Reducer — `copyEntry` action

Independent per-target copies of a log entry (feature 3's data change). Additive.

**Files:**
- Modify: `src/game/reducer.ts` (`GameAction` union; add a `case`)
- Test: `src/game/reducer.test.ts`

**Interfaces:**
- Consumes: `ScoreEntry` (from Task 1).
- Produces: action `{ type: 'copyEntry'; id: string; entryId: string; targetIds: string[]; timestamp: number }`.

- [ ] **Step 1: Write the failing tests**

In `src/game/reducer.test.ts`, add:

```ts
it('copyEntry copies desc + amount to each target and adds to their score', () => {
  const s0 = gameWith([{ id: 'a' }, { id: 'b' }, { id: 'c' }])
  const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 8, desc: { kind: 'city', tiles: 4, pennants: 0, completed: true, cathedral: false, magic: 'none' }, timestamp: 1 })
  const s2 = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: ['b', 'c'], timestamp: 2 })
  expect(s2.players.find((p) => p.id === 'b')!.score).toBe(8)
  expect(s2.players.find((p) => p.id === 'c')!.score).toBe(8)
  expect(s2.players.find((p) => p.id === 'a')!.score).toBe(8) // source untouched
  expect(s2.log[0]).toMatchObject({ id: 'cp-0', playerId: 'b', amount: 8, desc: { kind: 'city' } })
  expect(s2.log[1]).toMatchObject({ id: 'cp-1', playerId: 'c', amount: 8 })
  expect(s2.log).toHaveLength(3)
})

it('copyEntry ignores unknown or empty targets', () => {
  const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
  const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 4, desc: { kind: 'castle', value: 4 }, timestamp: 1 })
  const sUnknown = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: ['ghost'], timestamp: 2 })
  expect(sUnknown).toEqual(s1)
  const sEmpty = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: [], timestamp: 2 })
  expect(sEmpty).toEqual(s1)
})

it('copyEntry produces independent copies — cancelling the source leaves them intact', () => {
  const s0 = gameWith([{ id: 'a' }, { id: 'b' }])
  const s1 = applyAction(s0, { type: 'addScore', id: 'e1', playerId: 'a', amount: 6, desc: { kind: 'castle', value: 6 }, timestamp: 1 })
  const s2 = applyAction(s1, { type: 'copyEntry', id: 'cp', entryId: 'e1', targetIds: ['b'], timestamp: 2 })
  const s3 = applyAction(s2, { type: 'setEntryCancelled', entryId: 'e1', cancelled: true })
  expect(s3.players.find((p) => p.id === 'b')!.score).toBe(6) // copy unaffected
  expect(s3.log.find((e) => e.id === 'cp-0')!.cancelled).toBeUndefined()
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm run test:run -- src/game/reducer.test.ts`
Expected: FAIL — no `copyEntry` case; action type not assignable to `GameAction`.

- [ ] **Step 3: Add the action to the union**

In `src/game/reducer.ts`, add after the `setEntryCancelled` line:

```ts
  | { type: 'copyEntry'; id: string; entryId: string; targetIds: string[]; timestamp: number }
```

- [ ] **Step 4: Add the `case` to `applyAction`**

In `src/game/reducer.ts`, add near the other multi-entry actions (e.g. after `setEntryCancelled`):

```ts
    case 'copyEntry': {
      const src = s.log.find((e) => e.id === action.entryId)
      if (!src) return s
      const targets = action.targetIds.filter((id) => s.players.some((p) => p.id === id))
      if (targets.length === 0) return s
      const entries: ScoreEntry[] = targets.map((playerId, i) => ({
        id: `${action.id}-${i}`,
        playerId,
        amount: src.amount,
        desc: { ...src.desc },
        timestamp: action.timestamp,
      }))
      const add = new Map(entries.map((e) => [e.playerId, e.amount]))
      return {
        ...s,
        players: s.players.map((p) => ({ ...p, score: p.score + (add.get(p.id) ?? 0) })),
        log: [...entries, ...s.log],
      }
    }
```

`ScoreEntry` is already imported at the top of `reducer.ts` — no new import.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm run test:run -- src/game/reducer.test.ts`
Expected: PASS.

- [ ] **Step 6: Verify the full gate and commit**

```bash
npm run build && npm run test:run
git add src/game/reducer.ts src/game/reducer.test.ts
git commit -m "Add copyEntry action for distributing a log entry to players"
```

---

### Task 3: i18n — cancel / restore / recent / distribute strings

Adds every new user-facing string in both languages. Additive: `undo`/`undoAria` stay until Task 8.

**Files:**
- Modify: `src/i18n.ts` (`Strings` interface ~line 162-165; `en` table ~line 423-426; `ru` table ~line 695-698)

**Interfaces:**
- Produces (all on the `Strings` type, available via `useI18n().t`):
  - `cancelEntry: string`, `restoreEntry: string`
  - `cancelAria: string`, `restoreAria: string`
  - `recentTab: string`, `recentTabHint: string`
  - `distributeTitle: string`, `distributeHint: string`
  - `copyToPlayers: (n: number) => string`
  - `distributeAria: string`
  - `noOtherPlayers: string`

- [ ] **Step 1: Add the keys to the `Strings` interface**

In `src/i18n.ts`, next to `undo`/`undoAria` in the interface (~line 164):

```ts
  undo: string
  undoAria: string
  cancelEntry: string
  restoreEntry: string
  cancelAria: string
  restoreAria: string
  recentTab: string
  recentTabHint: string
  distributeTitle: string
  distributeHint: string
  copyToPlayers: (n: number) => string
  distributeAria: string
  noOtherPlayers: string
```

- [ ] **Step 2: Add the English values**

In the `en` table, next to `undo`/`undoAria` (~line 425):

```ts
  undo: 'undo',
  undoAria: 'Undo this entry',
  cancelEntry: 'cancel',
  restoreEntry: 'restore',
  cancelAria: 'Cancel this entry',
  restoreAria: 'Restore this entry',
  recentTab: 'Recent',
  recentTabHint: 'Tap a recent feature to copy it onto this player.',
  distributeTitle: 'Copy to players',
  distributeHint: 'Give a copy of this entry to the players you pick.',
  copyToPlayers: (n) => (n === 0 ? 'Pick players' : `Copy to ${n} ${n === 1 ? 'player' : 'players'}`),
  distributeAria: 'Copy this entry to other players',
  noOtherPlayers: 'No other players to copy to.',
```

- [ ] **Step 3: Add the Russian values**

In the `ru` table, next to `undo`/`undoAria` (~line 697). Use official rule terms and `pluralRu`:

```ts
  undo: 'отмена',
  undoAria: 'Отменить запись',
  cancelEntry: 'отменить',
  restoreEntry: 'вернуть',
  cancelAria: 'Отменить эту запись',
  restoreAria: 'Вернуть эту запись',
  recentTab: 'Недавние',
  recentTabHint: 'Нажмите на недавний объект, чтобы скопировать его этому игроку.',
  distributeTitle: 'Скопировать игрокам',
  distributeHint: 'Выдайте копию этой записи выбранным игрокам.',
  copyToPlayers: (n) =>
    n === 0 ? 'Выберите игроков' : `Скопировать ${n} ${pluralRu(n, ['игроку', 'игрокам', 'игрокам'])}`,
  distributeAria: 'Скопировать эту запись другим игрокам',
  noOtherPlayers: 'Нет других игроков для копирования.',
```

- [ ] **Step 4: Verify the gate and commit**

Run: `npm run build` (TypeScript fails the build if any key is missing from either language table).
Expected: PASS.

```bash
npm run build && npm run test:run
git add src/i18n.ts
git commit -m "Add i18n strings for cancel, recent tab, and distribute popup"
```

---

### Task 4: Hook — expose `cancelEntry` and `copyEntry`

Adds the two new intent-named actions to `useGame`. Additive: `undoEntry` stays until Task 8.

**Files:**
- Modify: `src/useGame.ts` (add callbacks ~line 81-82; add to the returned object ~line 124)

**Interfaces:**
- Consumes: actions from Tasks 1-2.
- Produces (on the `useGame()` return value):
  - `cancelEntry: (entryId: string, cancelled: boolean) => void`
  - `copyEntry: (entryId: string, targetIds: string[]) => void`

- [ ] **Step 1: Add the callbacks**

In `src/useGame.ts`, just after the existing `undoEntry` callback (~line 82):

```ts
  const cancelEntry = useCallback((entryId: string, cancelled: boolean) =>
    dispatch({ type: 'setEntryCancelled', entryId, cancelled }), [dispatch])

  const copyEntry = useCallback((entryId: string, targetIds: string[]) =>
    dispatch({ type: 'copyEntry', id: uid(), entryId, targetIds, timestamp: Date.now() }), [dispatch])
```

(`uid` and `Date.now` are already used in this file.)

- [ ] **Step 2: Return them from the hook**

In the returned object (~line 124), add `cancelEntry` and `copyEntry` next to `undoEntry`:

```ts
    undoEntry, cancelEntry, copyEntry, resetScores, newGame,
```

- [ ] **Step 3: Verify the gate and commit**

```bash
npm run build && npm run test:run
git add src/useGame.ts
git commit -m "Expose cancelEntry and copyEntry from useGame"
```

---

### Task 5: `DistributeModal` component

The tap-to-open popup: a record summary plus other-player avatar chips and a confirm button. New standalone file, not yet imported (Task 7 wires it), so the build stays green.

**Files:**
- Create: `src/components/DistributeModal.tsx`

**Interfaces:**
- Consumes: `ScoreEntry`, `Player` from `../types`; `contrastText` from `../colors`; `formatDescriptor`, `useI18n` from `../i18n`.
- Produces:
  ```ts
  interface DistributeModalProps {
    entry: ScoreEntry
    players: Player[]        // all players in the game
    onClose: () => void
    onCopy: (entryId: string, targetIds: string[]) => void
  }
  export function DistributeModal(props: DistributeModalProps): JSX.Element
  ```

- [ ] **Step 1: Create the component**

Create `src/components/DistributeModal.tsx`:

```tsx
import { useState } from 'react'
import type { Player, ScoreEntry } from '../types'
import { contrastText } from '../colors'
import { formatDescriptor, useI18n } from '../i18n'

interface DistributeModalProps {
  /** The log entry being distributed. */
  entry: ScoreEntry
  /** Every player in the game; the entry's owner is filtered out below. */
  players: Player[]
  onClose: () => void
  onCopy: (entryId: string, targetIds: string[]) => void
}

/** Popup: pick other players to each receive an independent copy of `entry`. */
export function DistributeModal({ entry, players, onClose, onCopy }: DistributeModalProps) {
  const { t, lang } = useI18n()
  const [selected, setSelected] = useState<string[]>([])
  const others = players.filter((p) => p.id !== entry.playerId)
  const owner = players.find((p) => p.id === entry.playerId)

  const toggle = (id: string) =>
    setSelected((sel) => (sel.includes(id) ? sel.filter((s) => s !== id) : [...sel, id]))

  const confirm = () => {
    if (selected.length === 0) return
    onCopy(entry.id, selected)
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-scrim/60 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-lg font-bold">{t.distributeTitle}</div>
            <div className="text-sm text-fg/50">{t.distributeHint}</div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-fg/50 hover:bg-overlay/10"
            aria-label={t.close}
          >
            ✕
          </button>
        </div>

        <div className="mb-4 flex items-center gap-2.5 rounded-lg bg-overlay/5 px-3 py-2 text-sm">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: owner?.color ?? '#666' }}
          />
          <span className="font-medium">{owner?.name ?? '—'}</span>
          <span className="min-w-0 flex-1 truncate text-fg/50">
            {formatDescriptor(entry.desc, lang)}
          </span>
          <span className="shrink-0 font-bold tabular-nums text-emerald-400">
            {entry.amount > 0 ? '+' : ''}
            {entry.amount}
          </span>
        </div>

        {others.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line/10 p-4 text-center text-sm text-fg/40">
            {t.noOtherPlayers}
          </p>
        ) : (
          <div className="mb-4 grid grid-cols-4 gap-2">
            {others.map((p) => {
              const on = selected.includes(p.id)
              return (
                <button
                  key={p.id}
                  onClick={() => toggle(p.id)}
                  aria-pressed={on}
                  className={`flex flex-col items-center gap-1 rounded-xl py-2 transition ${
                    on ? 'bg-overlay/15' : 'bg-overlay/5 hover:bg-overlay/10'
                  }`}
                >
                  <span
                    className={`flex h-10 w-10 items-center justify-center rounded-full text-base font-bold ring-2 transition ${
                      on ? 'ring-emerald-500' : 'ring-transparent'
                    }`}
                    style={{ backgroundColor: p.color, color: contrastText(p.color) }}
                  >
                    {p.name.charAt(0).toUpperCase() || '?'}
                  </span>
                  <span className="w-full truncate px-0.5 text-center text-xs text-fg/70">
                    {p.name}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        <button
          disabled={selected.length === 0}
          onClick={confirm}
          className="w-full rounded-xl bg-emerald-500 py-3 text-lg font-bold text-white transition enabled:hover:bg-emerald-400 enabled:active:scale-[0.98] disabled:opacity-40"
        >
          {t.copyToPlayers(selected.length)}
        </button>
      </div>
    </div>
  )
}
```

- [ ] **Step 2: Verify the gate and commit**

`npm run build` type-checks the new file even though nothing imports it yet.

```bash
npm run build && npm run test:run
git add src/components/DistributeModal.tsx
git commit -m "Add DistributeModal for copying a log entry to other players"
```

---

### Task 6: `ScoreModal` — "Recent" tab

A tab that copies a recent feature score (original `desc` + amount) onto the current player. Self-contained in `ScoreModal.tsx` — it reuses the existing `recentFeatures` prop and the existing `apply` helper (`onScore` + `onClose`).

**Files:**
- Modify: `src/components/ScoreModal.tsx` (`Tab` type ~line 63; `tabs` array ~line 85-91; tab body render ~line 139-158; extract a shared `RecentScoreButton`; refactor `CastleForm`'s recent list ~line 648-676)

**Interfaces:**
- Consumes: `recentFeatures: CastleEntry[]` (already a prop), `formatDescriptor`, `useI18n`, the local `apply(amount, desc)` helper.
- Produces: `RecentScoreButton({ entry: CastleEntry, onPick: (entry: CastleEntry) => void })` — one tappable recent-score row, reused by both `CastleForm` and `RecentForm`.

- [ ] **Step 1: Add `'recent'` to the `Tab` type**

In `src/components/ScoreModal.tsx` (~line 63):

```ts
type Tab = 'preset' | 'goods' | 'manual' | 'recent'
```

- [ ] **Step 2: Add the conditional tab**

In the `tabs` array (~line 85), show `recent` only when there are recent features. Insert after the `manual` entry:

```ts
  const showGoodsTab = expansions.tradersBuilders || expansions.goldMines
  const showRecentTab = recentFeatures.length > 0
  const tabs: { key: Tab; label: string }[] = [
    { key: 'preset', label: t.featuresTab },
    ...(showGoodsTab
      ? [{ key: 'goods' as const, label: `${GOODS_EMOJI.wine} ${t.goodsTab}` }]
      : []),
    { key: 'manual', label: `${FEATURE_EMOJI.manual} ${t.manualTab}` },
    ...(showRecentTab ? [{ key: 'recent' as const, label: t.recentTab }] : []),
  ]
```

- [ ] **Step 3: Render the Recent tab body**

After the `{tab === 'manual' && <ManualForm onApply={apply} />}` line (~line 158), add:

```tsx
        {tab === 'recent' && showRecentTab && (
          <RecentForm recentFeatures={recentFeatures} onApply={apply} />
        )}
```

- [ ] **Step 4: Extract `RecentScoreButton`, refactor `CastleForm`, add `RecentForm`**

The castle recent-scores list and the new Recent tab render the same row and
differ only in the descriptor they apply. Extract the row into one shared
component (avoids duplicating the block) and use it from both.

Add the shared component near `CastleForm` in `src/components/ScoreModal.tsx`:

```tsx
/** One tappable recent-score row: colored dot, player, descriptor, +amount.
 *  `onPick` receives the entry so each caller chooses the descriptor to apply. */
function RecentScoreButton({
  entry,
  onPick,
}: {
  entry: CastleEntry
  onPick: (entry: CastleEntry) => void
}) {
  const { lang } = useI18n()
  return (
    <button
      onClick={() => onPick(entry)}
      className="flex w-full items-center gap-2.5 rounded-lg bg-overlay/5 px-3 py-2 text-left text-sm transition hover:bg-overlay/10 active:scale-[0.99]"
    >
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: entry.playerColor }}
      />
      <span className="font-medium">{entry.playerName}</span>
      <span className="min-w-0 flex-1 truncate text-fg/50">
        {formatDescriptor(entry.desc, lang)}
      </span>
      <span className="shrink-0 font-bold tabular-nums text-emerald-400">
        +{entry.amount}
      </span>
    </button>
  )
}
```

Refactor `CastleForm`'s recent list (~line 648-676) to use it. Replace the
`<ul>…</ul>` block inside the `recentFeatures.length > 0` guard with:

```tsx
          <ul className="space-y-1.5">
            {recentFeatures.map((e) => (
              <li key={e.id}>
                <RecentScoreButton
                  entry={e}
                  onPick={(x) => onApply(x.amount, { kind: 'castle', value: x.amount })}
                />
              </li>
            ))}
          </ul>
```

`CastleForm` no longer uses `lang` directly (it moved into `RecentScoreButton`),
so change its `const { t, lang } = useI18n()` to `const { t } = useI18n()` —
otherwise `noUnusedLocals` fails the build.

Then add `RecentForm`, which preserves the original `desc` (unlike `CastleForm`,
which rewrites to `{ kind: 'castle', value }`):

```tsx
function RecentForm({
  recentFeatures,
  onApply,
}: {
  recentFeatures: CastleEntry[]
  onApply: ApplyFn
}) {
  const { t } = useI18n()
  return (
    <div>
      <p className="mb-3 text-xs text-fg/40">{t.recentTabHint}</p>
      <ul className="space-y-1.5">
        {recentFeatures.map((e) => (
          <li key={e.id}>
            <RecentScoreButton
              entry={e}
              onPick={(x) => onApply(x.amount, { ...x.desc })}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}
```

- [ ] **Step 5: Verify and manually test**

```bash
npm run build && npm run test:run
```
Then `npm run dev`, start a game with ≥2 players, score a city for player A, open player B's score sheet → the **Recent** tab appears; tapping A's city adds an identically-described entry to B and closes the sheet.

- [ ] **Step 6: Commit**

```bash
git add src/components/ScoreModal.tsx
git commit -m "Add Recent tab to score modal to copy a recent feature score"
```

---

### Task 7: `Scoreboard` — cancel toggle, strikethrough, distribute popup (+ App wiring)

Replaces the per-row `undo` button with a cancel/restore toggle, strikes out cancelled rows, excludes cancelled entries from `recentFeatures`, and makes each row open the `DistributeModal`. Changing the `Scoreboard` props forces the matching `App.tsx` change, so both are in this task to keep the build green.

**Files:**
- Modify: `src/components/Scoreboard.tsx` (`Props` ~line 14-27; `recentFeatures` filter ~line 142-144; log-row markup ~line 246-277; modal render ~line 282-293; add `distributeId` state)
- Modify: `src/App.tsx` (`Scoreboard` props ~line 252-261)

**Interfaces:**
- Consumes: `DistributeModal` (Task 5); `game.cancelEntry`, `game.copyEntry` (Task 4); i18n keys (Task 3).
- Produces: `Scoreboard` prop shape — replaces `onUndo` with `onCancel: (entryId: string, cancelled: boolean) => void` and adds `onCopy: (entryId: string, targetIds: string[]) => void`.

- [ ] **Step 1: Update the `Scoreboard` `Props`**

In `src/components/Scoreboard.tsx`, replace the `onUndo` prop (~line 18):

```ts
  onCancel: (entryId: string, cancelled: boolean) => void
  onCopy: (entryId: string, targetIds: string[]) => void
```

Update the destructured params (~line 47-56): remove `onUndo`, add `onCancel` and `onCopy`.

- [ ] **Step 2: Import `DistributeModal` and add the popup state**

Add the import near the `ScoreModal` import (~line 12):

```ts
import { DistributeModal } from './DistributeModal'
```

Add state next to `activeId` (~line 58):

```ts
  const [distributeId, setDistributeId] = useState<string | null>(null)
  const distributeEntry = state.log.find((e) => e.id === distributeId) ?? null
```

- [ ] **Step 3: Exclude cancelled entries from `recentFeatures`**

Update the filter (~line 142):

```ts
  const recentFeatures = state.log
    .filter((e) => FEATURE_DESC_KINDS.has(e.desc.kind) && e.amount > 0 && !e.cancelled)
    .slice(0, 5)
```

- [ ] **Step 4: Rewrite the log-row markup**

Replace the `<li>` block (~line 246-277) with a tappable row + cancel/restore toggle. The row is a `<button>` that opens the distribute popup (only when `!readOnly`); the toggle stops propagation:

```tsx
            {state.log.slice(0, 50).map((e) => {
              const cancelled = Boolean(e.cancelled)
              const rowInner = (
                <>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: colorById(e.playerId) }}
                  />
                  <span className={`font-medium ${cancelled ? 'text-fg/40 line-through' : ''}`}>
                    {nameById(e.playerId)}
                  </span>
                  <span
                    className={`min-w-0 flex-1 truncate ${
                      cancelled ? 'text-fg/30 line-through' : 'text-fg/50'
                    }`}
                  >
                    {formatDescriptor(e.desc, lang)}
                  </span>
                  <span
                    className={`shrink-0 font-bold tabular-nums ${
                      cancelled
                        ? 'text-fg/30 line-through'
                        : e.amount >= 0
                          ? 'text-emerald-400'
                          : 'text-red-400'
                    }`}
                  >
                    {e.amount > 0 ? '+' : ''}
                    {e.amount}
                  </span>
                </>
              )
              return (
                <li
                  key={e.id}
                  className="flex items-center gap-2.5 rounded-lg bg-overlay/5 px-1 text-sm"
                >
                  {readOnly ? (
                    <span className="flex flex-1 items-center gap-2.5 px-2 py-2">{rowInner}</span>
                  ) : (
                    <button
                      onClick={() => setDistributeId(e.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-2 text-left transition hover:bg-overlay/10 active:scale-[0.99]"
                      aria-label={t.distributeAria}
                    >
                      {rowInner}
                    </button>
                  )}
                  {!readOnly && (
                    <button
                      onClick={() => onCancel(e.id, !cancelled)}
                      className="shrink-0 rounded px-1.5 py-0.5 text-xs text-fg/40 hover:bg-overlay/10 hover:text-fg/80"
                      aria-label={cancelled ? t.restoreAria : t.cancelAria}
                    >
                      {cancelled ? t.restoreEntry : t.cancelEntry}
                    </button>
                  )}
                </li>
              )
            })}
```

- [ ] **Step 5: Render the `DistributeModal`**

After the `{active && (<ScoreModal … />)}` block (~line 293), add:

```tsx
      {distributeEntry && (
        <DistributeModal
          entry={distributeEntry}
          players={state.players}
          onClose={() => setDistributeId(null)}
          onCopy={onCopy}
        />
      )}
```

- [ ] **Step 6: Wire the new props in `App.tsx`**

In `src/App.tsx` (~line 256), replace `onUndo={game.undoEntry}` with:

```tsx
            onCancel={game.cancelEntry}
            onCopy={game.copyEntry}
```

- [ ] **Step 7: Verify and manually test**

```bash
npm run build && npm run test:run
```
Then `npm run dev`:
- Score points, tap **cancel** on a log row → the row goes struck-through and the player's total drops; tap **restore** → it comes back.
- Tap a log row (not the cancel button) → the distribute popup opens; select one or more other players, tap **Copy to N players** → each gets an identical entry and score bump.
- Verify a cancelled entry no longer appears in the score modal's Recent tab.

- [ ] **Step 8: Commit**

```bash
git add src/components/Scoreboard.tsx src/App.tsx
git commit -m "Cancel/restore log rows and distribute copies from the scoreboard"
```

---

### Task 8: Remove the obsolete `undoEntry`

Now that nothing uses `undoEntry`, delete it end-to-end. This is the "replace" from the spec, done last so every prior task built green.

**Files:**
- Modify: `src/game/reducer.ts` (remove union member + `case`)
- Modify: `src/game/reducer.test.ts` (remove the `undoEntry` test)
- Modify: `src/useGame.ts` (remove callback + return field)
- Modify: `src/i18n.ts` (remove `undo`/`undoAria` from interface + both tables)

- [ ] **Step 1: Remove from the reducer**

In `src/game/reducer.ts`, delete the `| { type: 'undoEntry'; entryId: string }` union member and the entire `case 'undoEntry': { … }` block.

- [ ] **Step 2: Remove the reducer test**

In `src/game/reducer.test.ts`, delete the `it('undoEntry reverts the score and removes the entry', …)` test.

- [ ] **Step 3: Remove from the hook**

In `src/useGame.ts`, delete the `undoEntry` `useCallback` (~line 81-82) and remove `undoEntry` from the returned object (~line 124).

- [ ] **Step 4: Remove the i18n keys**

In `src/i18n.ts`, delete `undo` and `undoAria` from the `Strings` interface and from both the `en` and `ru` tables.

- [ ] **Step 5: Verify the gate and commit**

`npm run build` fails if any reference to `undoEntry`/`t.undo`/`t.undoAria` remains — a clean build confirms full removal.

```bash
npm run build && npm run test:run
git add src/game/reducer.ts src/game/reducer.test.ts src/useGame.ts src/i18n.ts
git commit -m "Remove obsolete undoEntry in favor of cancel toggle"
```

---

## Self-review notes

- **Spec coverage:** Feature 1 (cancel) → Tasks 1, 3, 4, 7, 8. Feature 2 (Recent tab) → Tasks 3, 6. Feature 3 (distribute) → Tasks 2, 3, 4, 5, 7. Data-model field → Task 1. i18n → Tasks 3, 8. Reducer tests → Tasks 1, 2, 8. All spec sections map to a task.
- **Type consistency:** `setEntryCancelled { entryId, cancelled }`, `copyEntry { id, entryId, targetIds, timestamp }`, hook `cancelEntry(entryId, cancelled)` / `copyEntry(entryId, targetIds)`, `Scoreboard` `onCancel`/`onCopy`, `DistributeModal` `onCopy(entryId, targetIds)` — names/types match across tasks.
- **Green-build ordering:** `undoEntry` is kept through Tasks 1-7 and removed only in Task 8, so every task's `npm run build` passes. `DistributeModal` is created (Task 5) before it is imported (Task 7).
- **No migration needed:** `cancelled` is optional and read defensively, matching the `endgame`/`pendingMessages` convention (per CLAUDE.md, an optional field defaulting to falsy needs no storage migration).
