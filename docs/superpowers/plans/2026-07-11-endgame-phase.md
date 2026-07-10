# Endgame Phase Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a host-toggled "endgame phase" that retunes scoring-form defaults (cities/roads default to incomplete), hides in-play-only controls (the 📜 Messages feature, the fairy's +1 turn bonus), and silences The Messengers' notifications — without changing any scoring math.

**Architecture:** Model the phase as a synced `endgame: boolean` on `GameState`, transitioned by a pure `setEndgame` reducer action so the React client and the Cloudflare Worker agree. It persists to `localStorage` solo and rides the room snapshot/action stream in multiplayer. UI (score forms, message-alert hook, header) reads `state.endgame` to change defaults and visibility. The toggle is host-only, gated both in the client menu and server-side via `HOST_ONLY_ACTIONS`.

**Tech Stack:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4; Vitest for pure/game logic; Cloudflare Worker + Durable Object for rooms.

## Global Constraints

- **Gate before commit:** `npm run build` clean (strict `tsc -b` + build) AND `npm run test:run` green. Both must pass.
- **Localization:** no hard-coded user-facing strings. Every new string is a key on the `Strings` interface in `src/i18n.ts` with **both** `en` and `ru` values (TypeScript enforces completeness). Russian uses official rulebook terms.
- **Theming:** neutrals use semantic tokens (`bg-surface`, `text-fg`, `bg-overlay/N`, …), never raw `bg-gray-*`. Amber accent-on-tint text carries a `dark:` override for light-mode contrast (mirror the existing message badge/toast).
- **Scoring is data:** log entries store a structured `ScoreDescriptor`; this feature adds none — it only changes form defaults and visibility.
- **Never mention the assistant** in commits, comments, or anywhere (per repo owner's global rule): plain commit messages, no co-author trailers.
- **Progress tracking:** maintain `.claude/endgame-phase/PROGRESS.md`, updating it after each completed task.
- **Spec:** `docs/superpowers/specs/2026-07-11-endgame-phase-design.md`.

---

### Task 1: Endgame state in the pure reducer

The synced flag, its transition action, and its interaction with `pendingMessages` / reset — all in the pure, Vitest-covered core.

**Files:**
- Modify: `src/types.ts` (add `endgame` to `GameState`)
- Modify: `src/game/reducer.ts` (`emptyGame`, `GameAction`, `setEndgame` case, `resetScores`)
- Test: `src/game/reducer.test.ts` (append an `endgame phase` describe block)

**Interfaces:**
- Consumes: existing `applyAction`, `emptyGame`, `gameWith` test helper.
- Produces:
  - `GameState.endgame: boolean`
  - `GameAction` variant `{ type: 'setEndgame'; on: boolean }`
  - Reducer semantics: `setEndgame{on:true}` sets `endgame=true` and clears `pendingMessages`; `setEndgame{on:false}` sets `endgame=false` and leaves `pendingMessages`; `resetScores`/`newGame` yield `endgame=false`.

- [ ] **Step 1: Write the failing tests**

Append this block inside the top-level `describe('applyAction', …)` in `src/game/reducer.test.ts` (after the `pendingMessages` describe, before the closing `})` of `applyAction`):

```ts
  describe('endgame phase', () => {
    it('setEndgame on sets the flag and clears pending badges', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'earnMessage', playerId: 'a' })
      const on = applyAction(s, { type: 'setEndgame', on: true })
      expect(on.endgame).toBe(true)
      expect(on.pendingMessages).toEqual([])
    })

    it('setEndgame off clears the flag but leaves pending badges', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'setEndgame', on: true })
      s = applyAction(s, { type: 'earnMessage', playerId: 'a' })
      const off = applyAction(s, { type: 'setEndgame', on: false })
      expect(off.endgame).toBe(false)
      expect(off.pendingMessages).toEqual(['a'])
    })

    it('resetScores resets the endgame flag', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'setEndgame', on: true })
      const reset = applyAction(s, { type: 'resetScores' })
      expect(reset.endgame).toBe(false)
    })

    it('newGame starts back in play (endgame false)', () => {
      let s = gameWith([{ id: 'a' }])
      s = applyAction(s, { type: 'setEndgame', on: true })
      const fresh = applyAction(s, { type: 'newGame' })
      expect(fresh.endgame).toBe(false)
    })
  })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm run test:run -- src/game/reducer.test.ts`
Expected: FAIL — TypeScript rejects `{ type: 'setEndgame', … }` (not in the `GameAction` union) and/or `endgame` is missing from `GameState`.

- [ ] **Step 3: Add the `endgame` field to `GameState`**

In `src/types.ts`, inside the `GameState` interface, add the field after `started`:

```ts
  /** Whether the game has started (players locked in and scoring begun). */
  started: boolean
  /**
   * Whether the game is in end-of-game scoring. Retunes scoring-form defaults
   * (cities/roads default to incomplete), hides in-play-only controls (the
   * Messages feature, the fairy's +1 turn bonus), and silences The Messengers.
   * Predates older saves / rooms, so read it as a plain boolean (falsy = off).
   */
  endgame: boolean
```

- [ ] **Step 4: Add the action, case, and resets to the reducer**

In `src/game/reducer.ts`:

Add `endgame: false` to `emptyGame`:

```ts
export const emptyGame: GameState = {
  players: [], log: [], started: false, expansions: BASE_ONLY, pendingMessages: [], endgame: false,
}
```

Add the action variant to the `GameAction` union (next to `setExpansion`):

```ts
  | { type: 'setExpansion'; expansion: ExpansionId; on: boolean }
  | { type: 'setEndgame'; on: boolean }
```

Add `endgame: false` to the `resetScores` return object:

```ts
    case 'resetScores':
      return {
        ...s,
        players: s.players.map((p) => ({ ...p, score: 0, goods: emptyGoods(), gold: 0 })),
        log: [],
        pendingMessages: [],
        endgame: false,
      }
```

Add the `setEndgame` case (place it right after the `setExpansion` case):

```ts
    case 'setEndgame':
      // Entering endgame clears the 📜 badge set (meaningless in endgame, and
      // this propagates the clear to the whole room). Leaving it alone on exit.
      return action.on
        ? { ...s, endgame: true, pendingMessages: [] }
        : { ...s, endgame: false }
```

(`newGame` already returns `{ ...emptyGame, expansions: s.expansions }`, so it inherits `endgame: false` — no edit needed there.)

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm run test:run -- src/game/reducer.test.ts`
Expected: PASS (all four new tests plus the existing suite).

- [ ] **Step 6: Commit**

```bash
git add src/types.ts src/game/reducer.ts src/game/reducer.test.ts
git commit -m "Add endgame flag and setEndgame action to the reducer"
```

---

### Task 2: Host-gate the endgame toggle in the room protocol

Make the Durable Object reject a non-host's `setEndgame`, matching reset / new-game gating.

**Files:**
- Modify: `src/game/protocol.ts` (`HOST_ONLY_ACTIONS`)
- Test: `src/game/protocol.test.ts` (append a `HOST_ONLY_ACTIONS` describe block)

**Interfaces:**
- Consumes: `GameAction` union (Task 1's `setEndgame` variant).
- Produces: `HOST_ONLY_ACTIONS` now includes `'setEndgame'`. `src/server/index.ts` already enforces `HOST_ONLY_ACTIONS` against the sender's `hostToken`, so no server edit is needed.

- [ ] **Step 1: Write the failing test**

Append to `src/game/protocol.test.ts`. Add `HOST_ONLY_ACTIONS` to the existing import from `./protocol`, then add this describe block at the end of the file:

```ts
describe('HOST_ONLY_ACTIONS', () => {
  it('gates endgame toggling behind the host', () => {
    expect(HOST_ONLY_ACTIONS).toContain('setEndgame')
  })

  it('still gates reset and new game', () => {
    expect(HOST_ONLY_ACTIONS).toContain('resetScores')
    expect(HOST_ONLY_ACTIONS).toContain('newGame')
  })
})
```

Update the import at the top of the file to:

```ts
import {
  generateRoomCode,
  roomCodeFromPath,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  HOST_ONLY_ACTIONS,
} from './protocol'
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run test:run -- src/game/protocol.test.ts`
Expected: FAIL — `HOST_ONLY_ACTIONS` does not contain `'setEndgame'`.

- [ ] **Step 3: Add `setEndgame` to the host-only list**

In `src/game/protocol.ts`:

```ts
export const HOST_ONLY_ACTIONS: readonly GameAction['type'][] = ['newGame', 'resetScores', 'setEndgame']
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm run test:run -- src/game/protocol.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/game/protocol.ts src/game/protocol.test.ts
git commit -m "Gate endgame toggle behind the room host"
```

---

### Task 3: Persist the flag and expose a `setEndgame` action

Load the field from storage (old saves → `false`) and surface an intent-named action from `useGame`.

**Files:**
- Modify: `src/storage.ts` (`loadGame`)
- Modify: `src/useGame.ts` (`setEndgame` callback + return)

**Interfaces:**
- Consumes: `GameState.endgame`, `GameAction` `setEndgame` (Task 1).
- Produces: `useGame().setEndgame(on: boolean): void`. `state.endgame` is already surfaced via the returned `state`.

- [ ] **Step 1: Default `endgame` when loading a saved solo game**

In `src/storage.ts`, in the object returned by `loadGame`, add `endgame` after `pendingMessages`:

```ts
      // The 📜 badge set predates older saves; default to none pending.
      pendingMessages: Array.isArray(parsed.pendingMessages) ? parsed.pendingMessages : [],
      // Endgame phase predates older saves; default to off.
      endgame: Boolean(parsed.endgame),
```

- [ ] **Step 2: Add the `setEndgame` action to `useGame`**

In `src/useGame.ts`, add the callback next to `setExpansion`:

```ts
  const setExpansion = useCallback((id: ExpansionId, on: boolean) =>
    dispatch({ type: 'setExpansion', expansion: id, on }), [dispatch])
  const setEndgame = useCallback((on: boolean) =>
    dispatch({ type: 'setEndgame', on }), [dispatch])
```

Add `setEndgame` to the returned object (in the actions line with `setExpansion`):

```ts
    setExpansion, setEndgame, addScore, recordTokens, scoreTradeGoods, scoreGoldIngots,
```

- [ ] **Step 3: Verify the build and full test suite**

Run: `npm run build && npm run test:run`
Expected: build clean; all tests pass.

- [ ] **Step 4: Commit**

```bash
git add src/storage.ts src/useGame.ts
git commit -m "Persist endgame flag and expose setEndgame from useGame"
```

---

### Task 4: Localized strings for the menu toggle and header pill

**Files:**
- Modify: `src/i18n.ts` (`Strings` interface + `en` + `ru`)

**Interfaces:**
- Produces: `t.endgamePhase` (menu label) and `t.endgameBadge` (header pill), both languages.

- [ ] **Step 1: Add the interface keys**

In `src/i18n.ts`, in the `Strings` interface, add after `newGame: string`:

```ts
  newGame: string
  endgamePhase: string
  endgameBadge: string
```

- [ ] **Step 2: Add the English values**

In the `en: Strings` table, after `newGame: 'New game',`:

```ts
  newGame: 'New game',
  endgamePhase: 'Endgame phase',
  endgameBadge: 'Endgame',
```

- [ ] **Step 3: Add the Russian values**

In the `ru: Strings` table, after `newGame: 'Новая игра',`:

```ts
  newGame: 'Новая игра',
  endgamePhase: 'Финальный подсчёт',
  endgameBadge: 'Финал',
```

- [ ] **Step 4: Verify the build (TypeScript enforces both languages)**

Run: `npm run build`
Expected: clean — a missing `en`/`ru` key would fail the type-check.

- [ ] **Step 5: Commit**

```bash
git add src/i18n.ts
git commit -m "Add endgame phase strings (en + ru)"
```

---

### Task 5: Silence The Messengers during endgame

**Files:**
- Modify: `src/useMessageAlerts.ts` (the `enabled` guard)

**Interfaces:**
- Consumes: `state.endgame` (Task 1).
- Produces: no new export; the hook's chime/toast/`earnMessage` detection is suppressed while `state.endgame` is true.

- [ ] **Step 1: Gate detection on the endgame flag**

In `src/useMessageAlerts.ts`, change the `enabled` line (currently `const enabled = state.expansions.messages`):

```ts
  // Suppressed in endgame: no messages are drawn at game end, and the badge set
  // is cleared on entry (reducer). The effect keeps maintaining `seen`/`prevLen`
  // while disabled, so toggling endgame back off never replays history.
  const enabled = state.expansions.messages && !state.endgame
```

- [ ] **Step 2: Verify the build and tests**

Run: `npm run build && npm run test:run`
Expected: build clean; all tests pass.

- [ ] **Step 3: Manual smoke test**

Run: `npm run dev`, then in the browser:
1. Start a game with The Messages expansion on; give a player a score that lands on a multiple of 5 → the 📜 chime/toast fires and a badge appears.
2. Open the menu → toggle **🏁 Endgame phase** on.
3. Confirm: the badge disappears, and scoring another multiple-of-5 fires **no** chime/toast.
4. Toggle endgame off → scoring a fresh multiple of 5 fires again (no replay of the earlier ones).

- [ ] **Step 4: Commit**

```bash
git add src/useMessageAlerts.ts
git commit -m "Suppress message notifications during endgame"
```

---

### Task 6: Header menu toggle and endgame pill

**Files:**
- Modify: `src/App.tsx` (header pill + host-gated menu item)

**Interfaces:**
- Consumes: `game.setEndgame` (Task 3), `state.endgame` (Task 1), `t.endgamePhase` / `t.endgameBadge` (Task 4), existing `MenuItem`, `room.isHost`.
- Produces: a host-gated menu toggle and an always-visible header pill reflecting `state.endgame`.

- [ ] **Step 1: Add the header pill**

In `src/App.tsx`, the right-hand header controls open with `<div className="flex items-center gap-2">` (just before `{room && (`). Insert the pill as the first child of that div, before the room chip:

```tsx
          <div className="flex items-center gap-2">
            {state.endgame && (
              <span className="flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-1 text-xs font-semibold text-amber-900 dark:text-amber-100">
                <span aria-hidden>🏁</span>
                {t.endgameBadge}
              </span>
            )}
            {room && (
```

- [ ] **Step 2: Add the host-gated menu toggle**

Still in `src/App.tsx`, inside the `{state.started && (<> … </>)}` menu block, add the toggle as the **first** item — immediately after the opening `<>` and before the `{!room ? ( … ) : ( … )}` share item:

```tsx
                  {state.started && (
                    <>
                      {(!room || room.isHost) && (
                        <MenuItem
                          label={`🏁 ${t.endgamePhase}${state.endgame ? ' ✓' : ''}`}
                          onClick={() => {
                            game.setEndgame(!state.endgame)
                            setMenuOpen(false)
                          }}
                        />
                      )}
                      {!room ? (
```

- [ ] **Step 3: Verify the build and tests**

Run: `npm run build && npm run test:run`
Expected: build clean; all tests pass.

- [ ] **Step 4: Manual smoke test**

Run: `npm run dev`:
1. Start a game → open the menu → **🏁 Endgame phase** appears at the top.
2. Tap it → the menu closes, and a **🏁 Endgame** pill shows in the header. The menu now shows the item with a trailing ✓.
3. Check the pill's contrast in both light and dark theme (header theme control).
4. Create a room as host → the toggle is present. Join that room in a second window as a non-host → the toggle is **absent** from that menu, but toggling it in the host window makes the **pill appear** in the guest window (synced).

- [ ] **Step 5: Commit**

```bash
git add src/App.tsx
git commit -m "Add endgame menu toggle and header pill"
```

---

### Task 7: Retune the score-sheet defaults for endgame

Cities/roads default to incomplete, the 📜 Messages feature is hidden, and the fairy sheet drops its +1 turn bonus.

**Files:**
- Modify: `src/components/Scoreboard.tsx` (pass `endgame` into `ScoreModal`)
- Modify: `src/components/ScoreModal.tsx` (`Props`, `PresetForms`, `CityForm`, `RoadForm`, `FairyForm`)

**Interfaces:**
- Consumes: `state.endgame` (Task 1).
- Produces: `ScoreModal` gains an `endgame: boolean` prop; forms read it to set defaults / visibility. Pure scoring functions are unchanged.

- [ ] **Step 1: Pass `endgame` from the Scoreboard into the modal**

In `src/components/Scoreboard.tsx`, in the `<ScoreModal …>` JSX, add the prop:

```tsx
        <ScoreModal
          player={active}
          recentFeatures={recentFeatures}
          expansions={state.expansions}
          endgame={state.endgame}
          initialFeature={initialFeature}
          onClose={() => setActiveId(null)}
          onScore={(amount, desc) => onScore(active.id, amount, desc)}
          onRecordTokens={(delta) => onRecordTokens(active.id, delta)}
        />
```

- [ ] **Step 2: Add `endgame` to `ScoreModal` Props and thread it to `PresetForms`**

In `src/components/ScoreModal.tsx`, add to the `Props` interface (after `expansions`):

```ts
  /** Active expansions — gates which scoring inputs appear. */
  expansions: ExpansionConfig
  /** End-of-game scoring: incomplete defaults, hide in-play-only controls. */
  endgame: boolean
```

Destructure it in the `ScoreModal` component signature (add `endgame,` after `expansions,`) and pass it into `PresetForms`:

```tsx
        {tab === 'preset' && (
          <PresetForms
            onApply={apply}
            recentFeatures={recentFeatures}
            expansions={expansions}
            endgame={endgame}
            initialFeature={initialFeature}
          />
        )}
```

- [ ] **Step 3: Consume `endgame` in `PresetForms` — hide Messages, thread to forms**

In `PresetForms`, add `endgame: boolean` to its props type and destructure it. Change the `message` entry in the `features` list to also require `!endgame`:

```tsx
    ...(expansions.messages && !endgame ? (['message'] as const) : []),
```

Pass `endgame` to the road, city, and fairy forms:

```tsx
      {active === 'road' && (
        <RoadForm
          onApply={onApply}
          innsCathedrals={expansions.innsCathedrals}
          mageWitch={expansions.mageWitch}
          endgame={endgame}
        />
      )}
      {active === 'city' && (
        <CityForm
          onApply={onApply}
          innsCathedrals={expansions.innsCathedrals}
          mageWitch={expansions.mageWitch}
          endgame={endgame}
        />
      )}
```

```tsx
      {active === 'fairy' && <FairyForm onApply={onApply} endgame={endgame} />}
```

- [ ] **Step 4: Default cities and roads to incomplete in endgame**

In `RoadForm`, add `endgame: boolean` to its props type/destructure and change the `completed` initial state:

```tsx
  const [completed, setCompleted] = useState(!endgame)
```

In `CityForm`, add `endgame: boolean` to its props type/destructure and change the `completed` initial state:

```tsx
  const [completed, setCompleted] = useState(!endgame)
```

- [ ] **Step 5: Drop the fairy's +1 turn bonus in endgame**

Replace `FairyForm` in `src/components/ScoreModal.tsx` with:

```tsx
function FairyForm({ onApply, endgame }: { onApply: ApplyFn; endgame: boolean }) {
  const { t } = useI18n()
  // At game end there are no more turns, so the +1 "start of turn" bonus no
  // longer applies — only the +3 "feature scores" bonus can still fire.
  const bonuses: { bonus: 1 | 3; label: string }[] = endgame
    ? [{ bonus: FAIRY_FEATURE_BONUS, label: t.fairyFeatureBonus }]
    : [
        { bonus: FAIRY_TURN_BONUS, label: t.fairyTurnBonus },
        { bonus: FAIRY_FEATURE_BONUS, label: t.fairyFeatureBonus },
      ]
  return (
    <div>
      <div className={`grid gap-2 ${endgame ? 'grid-cols-1' : 'grid-cols-2'}`}>
        {bonuses.map(({ bonus, label }) => (
          <button
            key={bonus}
            onClick={() => onApply(bonus, { kind: 'fairy', bonus })}
            className="flex flex-col items-center gap-1 rounded-xl bg-emerald-500 py-4 text-white transition hover:bg-emerald-400 active:scale-[0.98]"
          >
            <span className="text-2xl font-bold tabular-nums">+{bonus}</span>
            <span className="text-xs font-medium">{label}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-fg/40">{t.fairyHint}</p>
    </div>
  )
}
```

- [ ] **Step 6: Verify the build and tests**

Run: `npm run build && npm run test:run`
Expected: build clean; all tests pass.

- [ ] **Step 7: Manual smoke test**

Run: `npm run dev`, with all expansions on:
1. **Not** in endgame: open a player's Score sheet → City "Completed" is **on** by default; Road with an inn shows "Completed" **on**; the Features grid shows **📜 Message**; the Fairy tab shows **both** +1 and +3.
2. Toggle endgame on (menu) → reopen the Score sheet → City "Completed" defaults **off**; Road-with-inn "Completed" defaults **off**; **📜 Message is gone** from the grid; the Fairy tab shows **only +3** (full-width).
3. Sanity-check math: an incomplete 3-tile city scores 3; add a cathedral → 0 (correct game-end value); flip "Completed" back on → the value returns, proving the override still works.

- [ ] **Step 8: Commit**

```bash
git add src/components/Scoreboard.tsx src/components/ScoreModal.tsx
git commit -m "Retune score-sheet defaults for endgame phase"
```

---

### Task 8: Final verification and progress log

**Files:**
- Create/Modify: `.claude/endgame-phase/PROGRESS.md`

- [ ] **Step 1: Full gate**

Run: `npm run build && npm run test:run`
Expected: build clean; all tests green.

- [ ] **Step 2: End-to-end manual pass**

Run: `npm run dev` and walk the acceptance list from the spec's Testing section — toggle on/off, city/road/fairy/message behavior, header pill, and a two-window room where a non-host cannot toggle but sees the synced phase.

- [ ] **Step 3: Record completion in PROGRESS.md**

Write `.claude/endgame-phase/PROGRESS.md` summarizing what shipped (the synced `endgame` flag, host-gated toggle, form defaults, message suppression), the files touched, and the verification result.

- [ ] **Step 4: Commit**

```bash
git add .claude/endgame-phase/PROGRESS.md
git commit -m "Record endgame phase completion notes"
```

---

## Self-Review

**1. Spec coverage:**
- Cities completed off → Task 7 Step 4. ✓
- Roads completed off → Task 7 Step 4. ✓
- Messages: no notifications → Task 5; feature hidden → Task 7 Step 3; badges cleared on entry → Task 1 (reducer `setEndgame` on). ✓
- Fairy +1 hidden → Task 7 Step 5. ✓
- Host-only gating → Task 2 (server) + Task 6 Step 2 (client menu). ✓
- Synced `endgame` state → Task 1; persistence/migration → Task 3 Step 1; `resetScores`/`newGame` reset → Task 1. ✓
- Header pill indicator → Task 6 Step 1. ✓
- i18n both languages → Task 4. ✓
- Reducer tests → Task 1; protocol test → Task 2. ✓

**2. Placeholder scan:** No TBD/TODO; every code step shows the exact code; commands include expected output. ✓

**3. Type consistency:** The action is `{ type: 'setEndgame'; on: boolean }` and `game.setEndgame(on)` everywhere (Tasks 1, 3, 6). The prop is `endgame: boolean` consistently across `ScoreModal` → `PresetForms` → `RoadForm`/`CityForm`/`FairyForm` (Task 7). Strings `t.endgamePhase` / `t.endgameBadge` match Task 4's definitions. ✓
