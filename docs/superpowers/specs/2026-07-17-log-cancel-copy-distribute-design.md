# Score-log: cancel, copy, and distribute — design

Date: 2026-07-17

Three related improvements to the score log and the score modal:

1. **Cancel a record instead of deleting it.** The per-row action crosses a
   record out (reversible) rather than hard-deleting it. A cancelled record
   stays in the log, renders struck-through, and its points drop out of the
   score. Tap again to restore.
2. **A "Recent" tab in the score modal.** Lists the last 5 feature scores and,
   on tap, copies that record — its *original* kind and points — onto the
   player being scored.
3. **Tap a log row to distribute it.** Opens a popup of player avatars; check
   other players to give each an independent copy of that record.

## Context

- `src/game/reducer.ts` — the pure `applyAction(state, action)` shared by the
  React client and the Cloudflare Worker. Every mutation is a serializable
  `GameAction`; new variants sync over the room socket automatically (protocol
  serializes `action: GameAction` generically). `player.score` is a **stored
  running total** — the log is never re-summed — so anything that removes or
  restores points must adjust that stored total.
- `src/components/Scoreboard.tsx` — renders the ranked player cards and the
  score log. It already computes `recentFeatures` (feature-kind entries with a
  positive amount, newest 5) and passes them to `ScoreModal` for the castle
  "use recent score" list.
- `src/components/ScoreModal.tsx` — Features / Goods / Manual tabs. `CastleForm`
  shows `recentFeatures` and rewrites each to `{ kind: 'castle', value }`.
- `HOST_ONLY_ACTIONS` (`src/game/protocol.ts`) gates host-only actions.
  `addScore` / `undoEntry` / `recordTokens` are **not** host-only — any player
  in a room may score and undo — so the new actions stay non-host-only too.

## Data model

Add one optional field to `ScoreEntry` (`src/types.ts`):

```ts
export interface ScoreEntry {
  id: string
  playerId: string
  amount: number
  desc: ScoreDescriptor
  timestamp: number
  /** Feature 1: crossed-out entry — kept in the log, excluded from the score.
   *  Absent = active. Reversible via setEntryCancelled. */
  cancelled?: boolean
}
```

No storage migration is required: the field is optional and always read
defensively (`e.cancelled` → `undefined` is falsy on old saves), matching how
`endgame` / `pendingMessages` are handled.

## Feature 1 — Cancel toggle (replaces hard delete)

### Reducer

Replace the `undoEntry` action with an explicit, idempotent set:

```ts
| { type: 'setEntryCancelled'; entryId: string; cancelled: boolean }
```

```ts
case 'setEntryCancelled': {
  const entry = s.log.find((e) => e.id === action.entryId)
  if (!entry) return s
  const already = Boolean(entry.cancelled)
  if (already === action.cancelled) return s          // idempotent: no-op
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

Explicit `cancelled` (not a toggle) makes optimistic replay + server echo
converge safely: applying the same target state twice is a no-op.

`undoEntry` is removed. `removePlayer` still filters that player's entries out of
the log (unchanged).

### Hook

`src/useGame.ts`: replace `undoEntry(entryId)` with

```ts
const cancelEntry = useCallback((entryId: string, cancelled: boolean) =>
  dispatch({ type: 'setEntryCancelled', entryId, cancelled }), [dispatch])
```

Exported as `cancelEntry`.

### UI (Scoreboard log row)

- The per-row `undo` button becomes a **Cancel ⇄ Restore** toggle whose label
  and `aria-label` depend on `e.cancelled`. It calls
  `onCancel(e.id, !e.cancelled)` and stops propagation (so it doesn't open the
  distribute popup — feature 3).
- A cancelled row renders struck-through and dimmed: the descriptor and the
  amount get `line-through` and reduced opacity. The amount keeps no color
  emphasis while cancelled.
- Still hidden entirely in `readOnly` (finished) mode, exactly as `undo` is
  today.

### Consistency

`recentFeatures` (Scoreboard) gains a `!e.cancelled` clause so cancelled entries
can neither seed a castle value nor appear in the Recent tab.

## Feature 2 — "Recent" tab in the score modal

Scope (chosen): **feature scores only** — the same set already in
`recentFeatures`, so no new computation.

- `ScoreModal` gains a `'recent'` tab, appended after Manual and shown **only
  when `recentFeatures.length > 0`** (same conditional style as the Goods tab).
- The tab body reuses the castle recent-list markup (colored dot, player name,
  `formatDescriptor(desc, lang)`, `+amount`), but on tap it calls
  `onScore(e.amount, { ...e.desc })` and closes — copying the **original**
  descriptor and points onto the current player. No conversion to castle.
- No new reducer action: this is an ordinary `addScore`. Feature kinds never hit
  the `manual` merge path, so each tap adds a distinct entry.

`recentFeatures` is already a prop (`CastleEntry[]`); the same array feeds both
the castle list and the Recent tab.

## Feature 3 — Tap a log row → distribute popup

### Reducer

New action creating independent copies for each target:

```ts
| { type: 'copyEntry'; id: string; entryId: string; targetIds: string[]; timestamp: number }
```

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

Copies are plain new entries (never `cancelled`, fresh ids `${id}-${i}` per the
existing multi-entry convention). They are **independent** of the source:
cancelling the source later does not affect them. Copying bypasses the `manual`
merge intentionally — a distributed record is always its own row.

### Hook

```ts
const copyEntry = useCallback((entryId: string, targetIds: string[]) =>
  dispatch({ type: 'copyEntry', id: uid(), entryId, targetIds, timestamp: Date.now() }),
  [dispatch])
```

### UI

- The log row (when `!readOnly`) becomes tappable and opens a new
  **`DistributeModal`**, tracked by a `distributeId` state in `Scoreboard`.
- `DistributeModal` (new component, centered overlay like `ScoreModal`):
  - Header: a one-line summary of the record (player dot + name +
    `formatDescriptor` + `+amount`).
  - Body: the **other** players (origin excluded) as tappable avatar chips
    (colored circle with the name initial, matching the scoreboard/modal avatar
    style); tapping toggles selection.
  - Footer: a confirm button labelled "Copy to N players", disabled at N = 0.
  - Confirm calls `onCopy(entryId, selectedIds)` then closes.
- Read-only mode: rows are inert (no tap), consistent with the hidden cancel
  control.

## Cross-cutting

- Neither `setEntryCancelled` nor `copyEntry` is host-only.
- Both new actions go through the existing `dispatch` seam, so they work
  identically solo and in a room (optimistic + echo).
- i18n (`src/i18n.ts`): `undo` / `undoAria` are used **only** by the row button
  that feature 1 replaces, so remove them and add the keys below. New keys
  (names indicative):
  - `cancelEntry` / `restoreEntry` (button labels)
  - `cancelAria(desc?)` / `restoreAria` (row aria-labels)
  - `recentTab` (tab label) + reuse existing `useRecentScore` heading or add
    `recentTabHint`
  - `distributeTitle`, `distributeHint`, `copyToPlayers(n)` (pluralized;
    Russian via `pluralRu`), `distributeAria(desc)` for the row tap target
  - `noOtherPlayers` empty state if a 1-player game taps a row

## Testing

`src/game/reducer.test.ts`:

- Replace the `undoEntry` test with `setEntryCancelled`:
  - cancelling subtracts the amount from the owner's score and keeps the entry
    with `cancelled: true`;
  - restoring adds it back and clears the flag;
  - cancelling an already-cancelled entry (or restoring an active one) is a
    no-op (score unchanged, idempotent).
- Add a `copyEntry` test:
  - copies the source's `desc` and `amount` to each target, adding to each
    target's score and prepending `${id}-${i}` entries to the log;
  - unknown / empty targets are ignored;
  - the copies are independent (cancelling the source leaves copies intact).

`npm run build` (strict types) + `npm run test:run` are the gate.

## Out of scope

- No change to castle scoring (`CastleForm` keeps converting to `castle`).
- No permanent-delete action (cancel fully replaces hard delete).
- No "distribute to everyone" shortcut — the popup is explicit per-player.
