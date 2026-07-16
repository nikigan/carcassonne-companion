# Endgame phase — design

**Date:** 2026-07-11
**Status:** Approved, ready for implementation plan

## Problem

When a Carcassonne game ends, scoring switches from *completed* features
(scored as they close during play) to the *incomplete* features left on the
board, and several in-play mechanics stop applying. The companion app's scoring
forms are tuned for mid-game play — e.g. cities default to "completed", and The
Messengers keep firing notifications — which makes end-of-game scoring fiddly and
noisy.

We want a single **endgame phase** switch that retunes the UX for final scoring:
"completed" toggles default off, message notifications go silent, and a few
in-play-only controls are hidden. It must not change scoring *math* — only
defaults and visibility — so a scorer can always override for the odd feature
that closes right at the end.

## Scope (approved)

Included:

- **Cities** — `completed` defaults **off** in endgame.
- **Roads** — `completed` defaults **off** in endgame (mirror of cities).
- **Messages** — suppress notifications (chime / toast / badge detection); hide
  the 📜 feature button from the Features grid; clear any pending badges on
  entering endgame.
- **Fairy** (Princess & Dragon) — hide the **+1 "start of turn"** bonus; keep
  only the **+3 "feature scores"** bonus.
- **Gating** — in a multiplayer room, only the **host** can toggle endgame.

Explicitly *not* included:

- Cloister default (left as-is — the incomplete count varies too much to pick a
  sensible default).
- Any change to scoring math. The phase only changes form defaults and which
  controls are visible; every value remains overridable.

## Approach

Model endgame as a synced `endgame: boolean` on `GameState`, exactly like the
existing `started` / `pendingMessages` fields. This gives three things for free:

1. **Persistence** — solo play saves it to `localStorage` via the existing
   `saveGame`.
2. **Sync** — in a room it rides the snapshot + action stream; a late joiner and
   every connected client see the same phase.
3. **Single source of truth** — the pure reducer owns the transition, so the
   client and the Worker (`src/server/index.ts`) agree.

The toggle is a host-gated header-menu item; a header pill advertises the active
phase to everyone. Score forms and the message-alert hook read `state.endgame`
to change their defaults / behavior.

## Changes by file

### `src/types.ts`
Add `endgame: boolean` to the `GameState` interface (document it like the other
fields: "Whether the game is in end-of-game scoring — retunes scoring-form
defaults and silences The Messengers.").

### `src/game/reducer.ts`
- `emptyGame` gains `endgame: false`.
- New action variant: `{ type: 'setEndgame'; on: boolean }`.
- New case `setEndgame`:
  - Sets `endgame: action.on`.
  - **When turning on** (`action.on === true`), also clear `pendingMessages: []`
    — the badges are meaningless in endgame and this propagates the clear to the
    whole room. When turning off, leave `pendingMessages` untouched (it is
    already empty in practice, since detection was suppressed).
- `resetScores` case: add `endgame: false` (a fresh scoring pass starts in play).
- `newGame` already returns `{ ...emptyGame, expansions: s.expansions }`, so it
  inherits `endgame: false` from `emptyGame` — no change needed, but verify.
- Keep the exhaustiveness `satisfies never` default arm compiling.

### `src/game/protocol.ts`
Add `'setEndgame'` to `HOST_ONLY_ACTIONS`. This makes the Durable Object reject a
non-host's `setEndgame` (matching the reset / new-game gating), so gating is
enforced server-side and not merely hidden in the client UI.

### `src/storage.ts`
In `loadGame`, add `endgame: Boolean(parsed.endgame)` to the returned state
(old saves lack the field → `false`). No per-player or per-entry field is added,
so `migratePlayer` / `migrateEntry` are untouched.

### `src/useGame.ts`
Add `setEndgame = useCallback((on: boolean) => dispatch({ type: 'setEndgame', on }), [dispatch])`
and return it. `state.endgame` is already exposed via the returned `state`.

### `src/App.tsx`
- **Menu item** — inside the `state.started` block, gated the same way as the
  nuclear actions (`(!room || room.isHost)`), rendered at the **top** of the
  in-game actions (before Share / Edit players) since it reframes everything
  below it. Label: `` `🏁 ${t.endgamePhase}${state.endgame ? ' ✓' : ''}` ``.
  `onClick`: `game.setEndgame(!state.endgame)` then `setMenuOpen(false)`.
  Reuse the existing `MenuItem` component.
- **Header pill** — when `state.endgame`, render a small non-interactive pill
  near the room code / menu button: `🏁 {t.endgameBadge}`. Amber/among the
  existing header controls; shown to host and non-host alike. Use semantic
  tokens (no raw `bg-gray-*`), consistent with the room-code chip styling.

### `src/components/Scoreboard.tsx`
Pass `endgame={state.endgame}` into `<ScoreModal>`.

### `src/components/ScoreModal.tsx`
- Add `endgame: boolean` to `Props`; thread it into `PresetForms`.
- **`PresetForms`** — features list drops `'message'` when endgame:
  `...(expansions.messages && !endgame ? (['message'] as const) : [])`. The
  existing `features.includes(feature) ? feature : 'road'` fallback already
  guards a stale `initialFeature='message'`.
- **`CityForm`** — accept `endgame`; `const [completed, setCompleted] = useState(!endgame)`.
- **`RoadForm`** — accept `endgame`; `const [completed, setCompleted] = useState(!endgame)`.
  (The completed toggle only renders when `inn` is on; an incomplete inn-road
  scoring 0 is the correct game-end value.)
- **`FairyForm`** — accept `endgame`; when `endgame`, render only the +3
  "feature scores" button (full width) and omit the +1 "turn" bonus. When not
  endgame, unchanged 2-up grid.

### `src/useMessageAlerts.ts`
Change `const enabled = state.expansions.messages` to
`const enabled = state.expansions.messages && !state.endgame`. This suppresses
the chime, toast, and `earnMessage` detection during endgame. The effect still
maintains `seen` / `prevLen` while disabled, so toggling endgame back off does
not replay historical notifications. Badges are already cleared by the reducer on
entry; no separate local clear is required.

### `src/i18n.ts`
Add to the `Strings` interface and both `en` / `ru` tables (TypeScript enforces
completeness):

| key            | en             | ru                  |
| -------------- | -------------- | ------------------- |
| `endgamePhase` | Endgame phase  | Финальный подсчёт   |
| `endgameBadge` | Endgame        | Финал               |

Russian uses the rulebook's final-scoring wording. Group the keys near the other
menu strings (`editPlayers` / `resetScores` / `newGame`).

## Data flow

```
host taps "🏁 Endgame phase"
  → game.setEndgame(true)
  → dispatch { type: 'setEndgame', on: true }
      solo:  applyAction locally → endgame=true, pendingMessages=[]
      room:  optimistic apply + send; DO checks hostToken (HOST_ONLY_ACTIONS),
             applies authoritatively, broadcasts → every client sets endgame=true
  → re-render:
      • header shows 🏁 Endgame pill (everyone)
      • useMessageAlerts.enabled=false → no chime/toast/detection
      • badges gone (pendingMessages cleared, synced)
      • ScoreModal: city/road completed default off; 📜 hidden; fairy +1 hidden
```

## Edge cases

- **Non-host in a room** — never sees the menu toggle, but receives the synced
  `endgame` flag and therefore all the effects (defaults, hidden controls, pill).
- **Toggle endgame off again** — messages re-enable; `pendingMessages` is empty;
  detection resumes for genuinely new moves only (no replay).
- **Stale `initialFeature='message'`** while endgame is on — `PresetForms` falls
  back to `'road'`; no crash.
- **Old save / pre-existing room** without the field — `endgame` reads falsy
  everywhere; the reducer sets it explicitly on first `setEndgame`.
- **Incomplete city + cathedral / road + inn** in endgame — score 0, which is the
  correct game-end value; the scorer can flip `completed` on for the rare feature
  that actually closed at the end.

## Testing

Automated (`src/game/reducer.test.ts` — pure reducer, the covered layer):

- `setEndgame { on: true }` sets `endgame` and clears a populated
  `pendingMessages`.
- `setEndgame { on: false }` clears the flag and leaves `pendingMessages`.
- `resetScores` resets `endgame` to `false`.
- `newGame` yields `endgame: false`.

Manual (`npm run dev` — hooks/components have no DOM test harness here):

- Toggle endgame → city & road `completed` default off in the score sheet.
- The 📜 feature button is absent; the fairy sheet shows only +3.
- A qualifying score fires no chime/toast; existing badges vanish on entry.
- Header pill appears; in a two-window room the phase and effects sync, and a
  non-host cannot toggle it.

Gate before commit (per `CLAUDE.md`): `npm run build` clean **and**
`npm run test:run` green.

## Out of scope / future

- Cloister incomplete default (deferred — no clear default count).
- Auto-detecting endgame (kept manual; too magic).
- Promoting the end-game token actions (trade goods / gold) into a more
  prominent "final scoring" flow.
