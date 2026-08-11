# Voice improvements — auto-apply, waveform, sizing, log motion

**Date:** 2026-08-11
**Status:** design approved

Four changes to the voice assistant's surface. None of them touch the
`/api/voice` contract, `src/voice/`'s pure core, or the club entitlement gate.

1. An opt-in "apply voice instantly" toggle in the header menu, which skips
   the confirmation card.
2. A live, messenger-style waveform pill while recording.
3. A larger mic button on md+ screens.
4. A visible growth on the button while recording, and an enter transition for
   new score-log rows — so nothing on screen snaps into place.

---

## 1. Auto-apply

### Storage

New `src/voiceSettings.ts`, shaped like `src/theme.ts`:

```ts
export const VOICE_AUTO_KEY = 'carcassonne-companion:voice-auto'
export function loadVoiceAuto(): boolean      // default false
export function saveVoiceAuto(on: boolean): void
export function useVoiceAuto(): [boolean, (on: boolean) => void]
```

Device-local, **not** synced into `GameState`. Two reasons: it gates a
microphone that is itself per-device, and a room-wide flag would let one
player disarm every other player's confirmation card.

**Default off.** The card is the last human gate before a spoken sentence
changes scores; removing it is a choice a player makes, not one they inherit.
A read that throws (Safari private mode) falls back to `false`, matching
`loadSoundPref`'s defensive read.

### The menu item

Rendered under exactly the gate that renders the mic itself —
`state.started && !state.finishedAt && game.club?.voice` — so a club without
the voice entitlement never sees a switch for a capability it does not have.
Placed directly after the `🔔 Sound` row: both are device-local toggles, and
both deliberately leave the menu open when tapped so a player can flip several
without reopening.

Label uses this repo's existing boolean-menu idiom, a trailing `✓` (as
`🏁 ${t.endgamePhase}${state.endgame ? ' ✓' : ''}` already does):

```
🎙 Apply voice instantly ✓
🎙 Применять голос сразу ✓
```

New `Strings` key `voiceAutoApply`, both languages, per the i18n convention.

### Behaviour

`App.tsx` grows one helper both paths call:

```ts
const applyVoiceRows = (rows: NormalizedCommand[]) => {
  for (const r of rows) {
    if (r.action === 'score') for (const id of r.playerIds) game.addScore(id, r.amount, r.desc)
    else for (const id of r.playerIds) game.recordTokens(id, r.delta)
  }
}
```

`VoiceConfirmModal`'s `onApply` calls it. When auto-apply is on, an effect on
`voice.proposal` calls it with `proposal.commands.filter((r) => !isZero(r))`
and then `voice.dismiss()`.

The modal's render is guarded by the same flag
(`{voice.proposal && !autoApply && <VoiceConfirmModal …>}`), so it cannot
flash for a frame before the effect runs — the guard and the effect commit
together.

**Rejected commands and zero-priced rows are dropped silently.** No toast, no
fallback to the card. That is the decision: the score log is the feedback, and
§4 makes a new row visible. `isZero` moves from module-private to exported in
`VoiceConfirmModal.tsx`, next to the already-exported `tokenEntries`.

**Known gap, accepted for now:** `recordTokens` writes no log entry, so an
auto-applied token award ("Насте бочка вина") shows only as a changed goods
chip on the player card. Deferred — token awards will get their own log
entries in later work, which fixes this for free.

---

## 2. Recording waveform pill

### Level source

`useVoice` already owns the microphone, so it owns the audio graph. After
`getUserMedia` succeeds and before the recorder is armed:

```
AudioContext → createMediaStreamSource(stream) → AnalyserNode
```

`fftSize: 512` — the sample count `getByteTimeDomainData` fills.
`smoothingTimeConstant` is deliberately left alone: it applies only to
frequency data, and the smoothing that matters here comes from the component
holding a history of levels. The hook exposes:

```ts
getLevel: () => number   // 0..1, RMS over getByteTimeDomainData, curved
```

Constraints that matter:

- The entire graph is built inside a `try`/`catch`. **A failed visualiser must
  never break a recording** — on any throw the analyser stays null and
  `getLevel` returns 0, which renders as a flat pill.
- `AudioContext` is resolved as `window.AudioContext ?? window.webkitAudioContext`
  and `resume()`d, since iOS Safari can hand back a suspended context.
- Torn down in both `cleanup()` and the unmount effect, alongside the existing
  track stop — an open `AudioContext` is as much a leak as an open mic.
- `getLevel` is a stable `useCallback` reading a ref, so it never re-renders
  anything by identity change.

### `src/components/VoiceWave.tsx`

Props: `{ getLevel: () => number; cancelArmed: boolean }`.

Samples `getLevel` every 50ms (≈20Hz — enough to read as live speech, far
below a per-frame loop) into a rolling 28-slot array. Newest bar sits nearest
the microphone; older bars scroll left. It also owns the `m:ss` elapsed timer,
counting from its own mount, which is the moment recording starts.

It is a **separate component** specifically so a 20Hz re-render never touches
`VoiceButton`, `App`, or the scoreboard.

Bars carry a short `height` transition so a level change eases rather than
snaps. Under `prefers-reduced-motion` the bars still update — that is data,
not decoration — but the transitions are dropped.

### Layout

`VoiceButton`'s body becomes a right-aligned `flex items-center gap-2` row
holding the pill and the button, so the pill grows leftward and **the button
never moves**.

The pill is **always mounted**, at `w-0 opacity-0`, transitioning to
`w-[min(60vw,18rem)] opacity-100` while recording. Mounting it only during
recording would give it no exit animation, which is exactly the snapping this
work is meant to remove. `overflow-hidden` clips the contents during the
width transition.

Styling uses the semantic tokens: `bg-surface`, `ring-1 ring-line/20`,
`shadow-lg`, `rounded-full`. Bars are `bg-red-500` while recording inside the
button, neutral `bg-fg/30` once cancel is armed.

`pointer-events-none` — the pill must never eat a tap meant for the scoreboard
underneath, matching the existing error pill. `aria-hidden`, because the
button's `aria-label` already announces recording/cancel state and a screen
reader gains nothing from a bar chart.

Cancel-armed cross-fades the bars out for `t.voiceReleaseCancels`, which the
button label already uses.

---

## 3. Button sizing

Idle: `h-14 w-14 text-2xl` gains `md:h-20 md:w-20 md:text-3xl`.

Recording: `scale-110` → `scale-125`, on a 200ms ease-out. `transform` is
already in Tailwind's `transition` property set, so the growth eases in both
directions with no extra class.

### The hit-test consequence

`VoiceButton` caches the button's rect once per press at `pointerdown`,
*before* the recording transform applies, and hit-tests pointer moves against
that cached rect. Today that makes the button ~2.8px stricter per side than it
draws. At scale 1.25 on an 80px button it becomes ~10px — enough for a player
to release inside the visible circle and have it read as a cancel.

Fix without reintroducing a layout read per pointer event: a pure, exported

```ts
export function hitBox(rect: Rect, scale: number): Rect  // inflate about center
```

The cached rect is inflated by `(scale - 1) / 2` of its width/height per side
(`transform-origin` is center). Unit-tested over plain objects in a new
`src/components/VoiceButton.test.ts` — no DOM needed.

`RECORDING_SCALE = 1.25` is a module constant pinned by comment to the
`scale-125` class, since Tailwind requires a static class name.

Note the asymmetry, which is deliberate: while cancel is armed the button
renders unscaled but is still tested against the inflated box, so the region
to re-enter is slightly larger than drawn. Both directions err toward "stay
inside", the forgiving one.

---

## 4. Score-log enter transition

`Scoreboard.tsx` already contains a FLIP animation for the player cards.
Extract it to **`src/components/useFlipList.ts`** (alongside the existing
`useDragScroll.ts`):

```ts
useFlipList(ids: string[]): { register: (id: string) => (el: HTMLElement | null) => void }
```

On an ids change it inverts-and-plays `translateY` for every element whose top
moved, and fades elements it has never seen in from `-8px`. Timing matches the
existing cards: `350ms cubic-bezier(0.2, 0, 0, 1)`. `prefers-reduced-motion`
opts out entirely, as today.

The ref callback `register` hands back must return `undefined` — React 19
treats a returned function as a ref cleanup, so the existing
`if (el) map.set(…) else map.delete(…)` body is kept as a statement body, not
an expression one.

Used for **both** the log rows and the player cards. The cards' copy of this
logic is the code being extracted and lives in the same file, so leaving two
copies behind would be the worse outcome. Each keeps its current trigger: the
cards key off the debounced `orderIds`, the log off `state.log`'s ids.

Result: a new entry fades in at the top of the log while the rows below glide
down, instead of every row jumping by one row height.

---

## Files touched

| File | Change |
| --- | --- |
| `src/voiceSettings.ts` | new — persisted auto-apply flag + hook |
| `src/useVoice.ts` | analyser graph, `getLevel`, teardown |
| `src/components/VoiceWave.tsx` | new — bars + elapsed timer |
| `src/components/VoiceButton.tsx` | pill row, md+ sizing, `scale-125`, `hitBox` |
| `src/components/VoiceButton.test.ts` | new — `hitBox` |
| `src/components/VoiceConfirmModal.tsx` | export `isZero` |
| `src/components/useFlipList.ts` | new — extracted FLIP |
| `src/components/Scoreboard.tsx` | use `useFlipList` for cards + log |
| `src/App.tsx` | menu item, `applyVoiceRows`, auto-apply effect + render guard |
| `src/i18n.ts` | `voiceAutoApply` (en + ru) |
| `src/voiceSettings.test.ts` | new — load/save defaults |

## Verification

`npm run build` and `npm run test:run` are the gate, per CLAUDE.md. New unit
tests cover `hitBox` and the settings load/save defaults.

The pill and the mic sizing cannot be *seen* without voice enabled locally —
it is dark (`VOICE_CLUBS` unset) and the button additionally requires
`game.club?.voice`. Plan: temporarily force that gate open under `npm run dev`
to eyeball the pill, the sizing, and the log motion, then revert before
committing. Nothing in this work spends Workers AI time as long as no clip is
actually sent.

## Explicitly out of scope

- Any change to `/api/voice`, the schema, the prompt, or `src/voice/`'s core.
- Undo affordances for an auto-applied **scoring** command — the log's
  per-entry cancel already exists and is unchanged. This does NOT cover
  token awards: `recordTokens` writes no log entry, and the Goods form's
  `NumberField` clamps at `min = 0` with no override, so there is no negative
  delta to apply even if there were a row. A mis-heard token award is
  therefore unrecoverable short of `resetScores`/`newGame` — accepted
  deliberately, not an oversight.
- A toast or any other notification on auto-apply.
- Log entries for token awards (deferred, see §1).
