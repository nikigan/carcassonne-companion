# Duplicate-name guard & one-row roster chips — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In club games, prevent duplicate player names (which double-count in the leaderboard), and make the club roster suggestion chips a single horizontally-scrollable row.

**Architecture:** Pure name-matching helpers live in a new `src/game/names.ts` (unit-tested with Vitest, mirroring `src/game/standings.ts`). `PlayerSetup.tsx` consumes them to gate the Add button and the Start button when a club is active. A tiny `.no-scrollbar` CSS utility plus a flex/overflow change turns the roster chips into one scrollable row. No changes to `useGame`, `useClub`, the server, or the leaderboard math.

**Tech Stack:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4, Vitest.

## Global Constraints

- The gate before committing is `npm run build` (strict tsc + build) **and** `npm run test:run` — both must be green.
- All duplicate-name restrictions apply **only when a club is active** (`club != null`). Non-club solo/room play is unchanged.
- Name matching uses `name.trim().toLowerCase()` everywhere — identical to the server's `mergeRoster` `nameKey` (`src/server/roster.ts:23`).
- Everything user-facing is localized: every new string is added to the `Strings` interface **and both** the `en` and `ru` tables in `src/i18n.ts` (TypeScript enforces completeness). RU uses official Carcassonne rule terms, guillemets «», and an em dash.
- Theming: use semantic neutral tokens (`bg-overlay/N`, `text-fg/N`, etc.); accent colors (`red`, `emerald`, `amber`) are fine but pair a `dark:` override when contrast on the light canvas is at risk.
- Never mention the assistant in commits, comments, or code.

---

### Task 1: Pure name-matching helpers + tests

**Files:**
- Create: `src/game/names.ts`
- Test: `src/game/names.test.ts`

**Interfaces:**
- Consumes: `Player`, `RosterPlayer` from `src/types.ts`.
- Produces:
  - `nameKey(n: string): string`
  - `duplicatePlayerName(players: Pick<Player, 'name'>[]): string | null`
  - `type NameClash = { kind: 'player' } | { kind: 'roster'; player: RosterPlayer } | null`
  - `classifyTypedName(name: string, players: Pick<Player, 'name' | 'rosterId'>[], roster: RosterPlayer[]): NameClash`

- [ ] **Step 1: Write the failing test**

Create `src/game/names.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { nameKey, duplicatePlayerName, classifyTypedName } from './names'
import type { Player, RosterPlayer } from '../types'

const player = (name: string, rosterId?: string): Pick<Player, 'name' | 'rosterId'> => ({ name, rosterId })
const roster = (id: string, name: string, deletedAt?: number): RosterPlayer => ({ id, name, createdAt: 0, deletedAt })

describe('nameKey', () => {
  it('trims and lowercases', () => {
    expect(nameKey('  Alice ')).toBe('alice')
  })
})

describe('duplicatePlayerName', () => {
  it('returns null when all names are distinct', () => {
    expect(duplicatePlayerName([player('Alice'), player('Bob')])).toBeNull()
  })
  it('detects a case/space-insensitive duplicate and returns the first spelling', () => {
    expect(duplicatePlayerName([player('Alice'), player(' alice ')])).toBe('Alice')
  })
  it('ignores blank names', () => {
    expect(duplicatePlayerName([player(''), player('  ')])).toBeNull()
  })
})

describe('classifyTypedName', () => {
  const rosterList = [roster('r1', 'Alice'), roster('r2', 'Bob'), roster('r3', 'Old', 1)]

  it('returns null for a fresh name', () => {
    expect(classifyTypedName('Carol', [], rosterList)).toBeNull()
  })
  it('flags a name already used by a current player', () => {
    expect(classifyTypedName('alice', [player('Alice', 'r1')], rosterList)).toEqual({ kind: 'player' })
  })
  it('suggests an active roster player not yet added', () => {
    expect(classifyTypedName('bob', [], rosterList)).toEqual({ kind: 'roster', player: rosterList[1] })
  })
  it('reports a player clash (not a roster suggestion) when that roster player is already in the game', () => {
    expect(classifyTypedName('bob', [player('Bob', 'r2')], rosterList)).toEqual({ kind: 'player' })
  })
  it('ignores soft-deleted roster players', () => {
    expect(classifyTypedName('old', [], rosterList)).toBeNull()
  })
  it('returns null for a blank name', () => {
    expect(classifyTypedName('   ', [], rosterList)).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- src/game/names.test.ts`
Expected: FAIL — cannot resolve `./names` / functions not defined.

- [ ] **Step 3: Write minimal implementation**

Create `src/game/names.ts`:

```ts
import type { Player, RosterPlayer } from '../types'

/** Canonical name key — identical to the server's mergeRoster nameKey. */
export const nameKey = (n: string) => n.trim().toLowerCase()

/** The first name shared (by nameKey) by two players, or null. Blank names are
 *  ignored so unnamed rows never count as duplicates. Returns the first
 *  occurrence's original spelling for display. */
export function duplicatePlayerName(players: Pick<Player, 'name'>[]): string | null {
  const seen = new Map<string, string>()
  for (const p of players) {
    const k = nameKey(p.name)
    if (!k) continue
    if (seen.has(k)) return seen.get(k)!
    seen.set(k, p.name)
  }
  return null
}

export type NameClash =
  | { kind: 'player' }
  | { kind: 'roster'; player: RosterPlayer }
  | null

/** Classify a typed-in name against the current game + club roster:
 *   - 'player'  → already used by someone in this game (rename required)
 *   - 'roster'  → matches an active roster player not yet added (suggest them)
 *   - null      → no collision (or blank name) */
export function classifyTypedName(
  name: string,
  players: Pick<Player, 'name' | 'rosterId'>[],
  roster: RosterPlayer[],
): NameClash {
  const k = nameKey(name)
  if (!k) return null
  if (players.some((p) => nameKey(p.name) === k)) return { kind: 'player' }
  const taken = new Set(players.map((p) => p.rosterId).filter(Boolean))
  const match = roster.find((r) => !r.deletedAt && !taken.has(r.id) && nameKey(r.name) === k)
  return match ? { kind: 'roster', player: match } : null
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm run test:run -- src/game/names.test.ts`
Expected: PASS (all cases green).

- [ ] **Step 5: Full gate + commit**

Run: `npm run build && npm run test:run`
Expected: both succeed.

```bash
git add src/game/names.ts src/game/names.test.ts
git commit -m "Add pure name-matching helpers for the club duplicate-name guard"
```

---

### Task 2: Localized strings for the guard

**Files:**
- Modify: `src/i18n.ts` (the `Strings` interface + the `en` table + the `ru` table)

**Interfaces:**
- Produces three `Strings` keys used by Task 3:
  - `nameInGameError: (name: string) => string`
  - `nameInRosterHint: (name: string) => string`
  - `duplicateNamesError: (name: string) => string`

- [ ] **Step 1: Add the keys to the `Strings` interface**

In `src/i18n.ts`, in the club region of the `interface Strings` block, immediately after the `rosterEmpty: string` line (~line 226), add:

```ts
  nameInGameError: (name: string) => string
  nameInRosterHint: (name: string) => string
  duplicateNamesError: (name: string) => string
```

- [ ] **Step 2: Add the English values**

In the `en` table, immediately after the `rosterEmpty: 'No saved players yet.',` line (~line 471), add:

```ts
  nameInGameError: (name) => `${name} is already playing — choose a different name.`,
  nameInRosterHint: (name) => `${name} is in your club:`,
  duplicateNamesError: (name) => `Two players are named "${name}" — names must be unique in a club.`,
```

- [ ] **Step 3: Add the Russian values**

In the `ru` table, immediately after the `rosterEmpty: 'Пока нет сохранённых игроков.',` line (~line 721), add:

```ts
  nameInGameError: (name) => `${name} уже в игре — выберите другое имя.`,
  nameInRosterHint: (name) => `${name} есть в клубе:`,
  duplicateNamesError: (name) => `Два игрока с именем «${name}» — в клубе имена должны быть уникальными.`,
```

- [ ] **Step 4: Gate + commit**

Run: `npm run build && npm run test:run`
Expected: both succeed (TypeScript confirms both tables satisfy the interface — a missing key in either table fails the build).

```bash
git add src/i18n.ts
git commit -m "Add localized strings for the club duplicate-name guard"
```

---

### Task 3: Wire the duplicate-name guard into PlayerSetup

**Files:**
- Modify: `src/components/PlayerSetup.tsx`

**Interfaces:**
- Consumes: `classifyTypedName`, `duplicatePlayerName` from `src/game/names.ts` (Task 1); `t.nameInGameError`, `t.nameInRosterHint`, `t.duplicateNamesError` (Task 2).
- Produces: no new exports (behavioral change to the component only).

- [ ] **Step 1: Import the helpers**

Add to the imports at the top of `src/components/PlayerSetup.tsx`:

```ts
import { classifyTypedName, duplicatePlayerName } from '../game/names'
```

- [ ] **Step 2: Compute the guard state**

In the component body, immediately after `const [scanning, setScanning] = useState(false)`, add:

```ts
  // Club games forbid duplicate player names (they double-count in the
  // leaderboard when they resolve to one roster player). `clash` gates the Add
  // field for the currently-typed name; `dupName` gates Start (catches inline
  // renames that bypass the Add field). Both are inert when no club is active.
  const clash = club ? classifyTypedName(name, players, club.roster) : null
  const dupName = club ? duplicatePlayerName(players) : null
  const addBlocked = clash !== null
```

- [ ] **Step 3: Block `submit` when the typed name clashes**

Change the existing `submit` function so its first line short-circuits on a clash:

```ts
  const submit = () => {
    if (addBlocked) return
    onAdd(name.trim() || t.defaultPlayerName(players.length + 1), color)
    setName('')
    // Advance to the next free color so back-to-back adds don't collide.
    setColor(nextAvailableColor([...usedHexes, color]))
  }
```

- [ ] **Step 4: Reflect the block in the Add input + button**

Replace the add-field input and button (the `<input value={name} …>` and the `{t.add}` button inside `<div className="mb-3 flex gap-2">`) with:

```tsx
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={t.playerNamePlaceholder}
              className={`min-w-0 flex-1 rounded-lg bg-field px-3 py-2 text-base outline-none ring-1 focus:ring-line/30 ${addBlocked ? 'ring-red-500/50' : 'ring-line/10'}`}
            />
            <button
              type="button"
              onClick={submit}
              disabled={addBlocked}
              className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-white transition enabled:hover:bg-emerald-400 enabled:active:scale-95 disabled:opacity-40"
            >
              {t.add}
            </button>
```

(`submit` already early-returns, so the Enter handler stays safe when blocked.)

- [ ] **Step 5: Show the clash helper / roster suggestion**

Immediately after the closing `</div>` of that `mb-3 flex gap-2` row, and **before** `<ColorPicker value={color} …>`, insert:

```tsx
          {clash?.kind === 'player' && (
            <p className="mb-3 text-xs text-red-600 dark:text-red-400">
              {t.nameInGameError(name.trim())}
            </p>
          )}
          {clash?.kind === 'roster' && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-fg/60">
              <span>{t.nameInRosterHint(clash.player.name)}</span>
              <button
                type="button"
                onClick={() => { pickRoster(clash.player); setName('') }}
                className="min-h-[36px] shrink-0 rounded-full bg-overlay/10 px-3 font-medium hover:bg-overlay/15 active:scale-95"
              >
                + {clash.player.name}
              </button>
            </div>
          )}
```

(`pickRoster` already accepts `{ id, name }`; a `RosterPlayer` satisfies it and supplies the real `rosterId`.)

- [ ] **Step 6: Gate Start on unique names + show the message**

In the fixed action bar, replace the Start button block (the `<button … onClick={onStart} disabled={players.length === 0} …>{t.startGame}</button>`) with a duplicate message followed by the button:

```tsx
          {dupName && (
            <p className="text-center text-xs text-red-600 dark:text-red-400">
              {t.duplicateNamesError(dupName)}
            </p>
          )}
          <button
            type="button"
            onClick={onStart}
            disabled={players.length === 0 || dupName !== null}
            className="block w-full rounded-xl bg-amber-500 py-3 text-lg font-bold text-gray-900 transition enabled:hover:bg-amber-400 enabled:active:scale-[0.98] disabled:opacity-40"
          >
            {t.startGame}
          </button>
```

(The bar's `ResizeObserver` re-measures automatically when the message line appears/disappears, so reserved space stays correct.)

- [ ] **Step 7: Gate + commit**

Run: `npm run build && npm run test:run`
Expected: both succeed.

Then manually verify in the app (`npm run dev`) with a club active:
1. Roster has "Alice"; typing "alice" → Add disabled, input ring red, `+ Alice` suggestion shows; pressing it adds Alice and clears the field.
2. Add "Bob" (typed), type "bob" again → Add disabled, "already playing" hint.
3. Add two players, inline-rename the second to equal the first → Start disabled with the duplicate-names message.
4. No club active → duplicates allowed, no hints, Start enabled.

```bash
git add src/components/PlayerSetup.tsx
git commit -m "Guard against duplicate player names in club games"
```

---

### Task 4: One-row, horizontally-scrollable roster chips

**Files:**
- Modify: `src/index.css` (add a `.no-scrollbar` utility)
- Modify: `src/components/PlayerSetup.tsx` (the `pickable` chips container + chip class)

**Interfaces:**
- Consumes: nothing new.
- Produces: a reusable `.no-scrollbar` class.

- [ ] **Step 1: Add the `.no-scrollbar` utility**

Append to the end of `src/index.css`:

```css
/* Hide the scrollbar on horizontally-scrolling chip rows (visual only; the row
   still scrolls by touch/wheel/keyboard). */
.no-scrollbar {
  scrollbar-width: none;
}
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
```

- [ ] **Step 2: Make the roster chips one scrollable row**

In `src/components/PlayerSetup.tsx`, change the `pickable` chips container from the wrapping flex row to a non-wrapping scrollable row. Replace:

```tsx
                <div className="flex flex-wrap gap-2">
```

with:

```tsx
                <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
```

(The `-mx-1 px-1` bleed keeps `active:scale`/focus rings from clipping at the row edges.)

- [ ] **Step 3: Keep each chip from shrinking/wrapping**

In that same `pickable.map(...)` chip button, add `shrink-0 whitespace-nowrap` to its className. Replace:

```tsx
                      className="min-h-[44px] rounded-full bg-overlay/10 px-4 text-sm font-medium hover:bg-overlay/15 active:scale-95"
```

with:

```tsx
                      className="min-h-[44px] shrink-0 whitespace-nowrap rounded-full bg-overlay/10 px-4 text-sm font-medium hover:bg-overlay/15 active:scale-95"
```

- [ ] **Step 4: Gate + commit**

Run: `npm run build && npm run test:run`
Expected: both succeed.

Then manually verify (`npm run dev`, club active with several roster players): the `+ Name` chips stay on one row and scroll horizontally instead of wrapping; no visible scrollbar.

```bash
git add src/index.css src/components/PlayerSetup.tsx
git commit -m "Make club roster suggestion chips a single scrollable row"
```

---

## Self-Review

**Spec coverage:**
- Roster chips → one scrollable row → Task 4. ✅
- Block starting a club game with same-named players → Task 3 Step 6 (Start guard). ✅
- Block typing a name already in the roster; suggest that exact roster player or a rename → Task 3 Steps 4–5 (`'roster'` → quick-add button; `'player'` → rename hint). ✅
- Club-only scope; non-club unrestricted → `clash`/`dupName` computed only when `club != null` (Task 3 Step 2). ✅
- Name matching mirrors the server → `nameKey` (Task 1). ✅
- Prevention only; no leaderboard/server changes → no such tasks. ✅
- Localized en+ru → Task 2. ✅

**Placeholder scan:** No TBD/TODO; every code step shows complete code. ✅

**Type consistency:** `classifyTypedName`/`duplicatePlayerName`/`NameClash` signatures defined in Task 1 match their use in Task 3. `clash.player` is a `RosterPlayer`, accepted by `pickRoster({ id, name })`. The three i18n keys defined in Task 2 match the calls in Task 3. ✅
