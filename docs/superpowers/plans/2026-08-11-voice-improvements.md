# Voice Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an opt-in "apply voice instantly" toggle, a live recording waveform pill, a larger microphone button, and an enter transition for new score-log rows — with every visual change eased rather than snapped.

**Architecture:** Four independent slices over the existing voice surface. A device-local preference module feeds a header-menu toggle that lets `App.tsx` apply a proposal without rendering the confirmation card. `useVoice` — which already owns the microphone — gains a Web Audio analyser and exposes a polled `getLevel()`, which a new `VoiceWave` component samples at ~14Hz so no high-frequency re-render escapes it. `VoiceButton` becomes a right-aligned row of a collapsible pill plus the button. The scoreboard's existing FLIP animation is extracted into a shared hook and applied to the score log as well as the player cards. Nothing touches `/api/voice`, the JSON schema, the prompt, or the pure `src/voice/` core.

**Tech Stack:** React 19, TypeScript (strict), Vite 6, Tailwind CSS v4, Vitest (node environment, no DOM test setup), Web Audio `AnalyserNode`.

**Design spec:** `docs/superpowers/specs/2026-08-11-voice-improvements-design.md`

## Global Constraints

- **The gate before every commit is `npm run build` (strict type-check + build) AND `npm run test:run` green.** No linter is configured.
- **No hard-coded user-facing strings.** Every new string is a key on the `Strings` interface in `src/i18n.ts` with **both** an `en` and a `ru` value — TypeScript enforces completeness. Russian uses official Carcassonne rule terms.
- **Neutral colors use semantic tokens only** — `bg-surface`, `bg-canvas`, `text-fg`, `bg-overlay/N`, `border-line/N`, `ring-line/N`, `bg-scrim/N`, `bg-field`. Never raw `bg-gray-*` / `text-white` / `white|black/N` for neutrals. Saturated accents (`bg-red-500`, `bg-emerald-500`) keep literal `text-white`.
- **There is no DOM/component test setup.** Vitest runs in the node environment. Only pure functions get unit tests; components are verified by `npm run build` plus a manual pass in the browser.
- **Never mention the assistant** in commits, comments, or anywhere else.
- **Progress tracking:** every task's commit also updates `.claude/voice-improvements/PROGRESS.md` (note the lowercase `.md` — the tracked filename, despite CLAUDE.md spelling it `PROGRESS.MD`; a `PROGRESS.MD` write silently no-ops `git add` on macOS's case-insensitive filesystem).
- **Papercuts:** on hitting any small friction (a retried tool call, a confusing step, a misleading error), append one line to `PAPERCUTS.md` in the repo root:
  `echo "- $(date +%F) [<model>] <what you were doing>: <what got in the way>" >> PAPERCUTS.md`
- **Reduced motion** is honoured everywhere a transition is added: either a `motion-reduce:transition-none` variant or the existing `prefersReducedMotion()` check.
- **Voice is dark in production** (`VOICE_CLUBS` unset) and the button additionally requires `game.club?.voice`. Nothing in this plan spends Workers AI time as long as no clip is sent.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `src/voiceSettings.ts` | **new** — the device-local "apply instantly" flag: pure parse, load/save, `useVoiceAuto()` hook |
| `src/voiceSettings.test.ts` | **new** — `parseVoiceAuto` defaults |
| `src/useVoice.ts` | gains the analyser graph, `rmsLevel` (pure, exported), `getLevel()`, and their teardown |
| `src/useVoice.test.ts` | **new** — `rmsLevel` over synthetic buffers |
| `src/components/VoiceWave.tsx` | **new** — the pill's contents: elapsed clock + scrolling bar history |
| `src/components/VoiceButton.tsx` | pill row, md+ sizing, `scale-125`, pure `hitBox` |
| `src/components/VoiceButton.test.ts` | **new** — `hitBox` |
| `src/components/VoiceConfirmModal.tsx` | export `isZero` |
| `src/components/useFlipList.ts` | **new** — the FLIP + enter animation, extracted from `Scoreboard.tsx` |
| `src/components/Scoreboard.tsx` | uses `useFlipList` for the player cards *and* the score log |
| `src/App.tsx` | menu toggle, `applyVoiceRows`, auto-apply effect, modal render guard, `getLevel` wiring |
| `src/i18n.ts` | `voiceAutoApply` (en + ru) |
| `CLAUDE.md`, `docs/voice.md` | record that the confirmation card is now conditional |

---

### Task 1: The persisted auto-apply preference

**Files:**
- Create: `src/voiceSettings.ts`
- Create: `src/voiceSettings.test.ts`
- Create: `.claude/voice-improvements/PROGRESS.md`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `VOICE_AUTO_KEY: string`
  - `parseVoiceAuto(raw: string | null): boolean`
  - `useVoiceAuto(): [boolean, (on: boolean) => void]`

- [ ] **Step 1: Write the failing test**

Create `src/voiceSettings.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { parseVoiceAuto } from './voiceSettings'

describe('parseVoiceAuto', () => {
  // This flag removes the last human gate before a spoken sentence changes
  // scores. Every reading that isn't an explicit opt-in must stay off.
  it('is off when nothing is stored', () => {
    expect(parseVoiceAuto(null)).toBe(false)
  })

  it('is off for anything that is not the literal "on"', () => {
    expect(parseVoiceAuto('')).toBe(false)
    expect(parseVoiceAuto('off')).toBe(false)
    expect(parseVoiceAuto('true')).toBe(false)
    expect(parseVoiceAuto('ON')).toBe(false)
    expect(parseVoiceAuto(' on ')).toBe(false)
  })

  it('is on only for "on"', () => {
    expect(parseVoiceAuto('on')).toBe(true)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/voiceSettings.test.ts`
Expected: FAIL — `Failed to resolve import "./voiceSettings"`.

- [ ] **Step 3: Write the implementation**

Create `src/voiceSettings.ts`:

```ts
import { useCallback, useState } from 'react'

export const VOICE_AUTO_KEY = 'carcassonne-companion:voice-auto'

/**
 * Whether a stored value means "apply spoken commands without confirmation".
 *
 * Pure, so the decision is testable without a DOM, and deliberately strict:
 * only the literal 'on' enables it. Absent, empty, or a value from some older
 * shape all read as off, because this flag removes the last human gate before
 * a spoken sentence changes scores — the safe reading of anything unexpected
 * is "keep asking".
 */
export function parseVoiceAuto(raw: string | null): boolean {
  return raw === 'on'
}

function load(): boolean {
  try {
    return parseVoiceAuto(localStorage.getItem(VOICE_AUTO_KEY))
  } catch {
    return false
  }
}

/**
 * The device-local "apply voice instantly" preference.
 *
 * Deliberately NOT part of GameState: it gates a microphone that is itself
 * per-device, and a synced flag would let one player in a room disarm every
 * other player's confirmation card. Mirrors the sound preference in
 * useMessageAlerts, which is per-device for the same reason.
 *
 * Default OFF — see parseVoiceAuto.
 */
export function useVoiceAuto(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(load)
  const set = useCallback((next: boolean) => {
    setOn(next)
    try {
      localStorage.setItem(VOICE_AUTO_KEY, next ? 'on' : 'off')
    } catch {
      // Private-mode Safari refuses the write; the in-memory choice still holds
      // for this session, which is better than throwing out of a menu tap.
    }
  }, [])
  return [on, set]
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/voiceSettings.test.ts`
Expected: PASS — 3 tests.

- [ ] **Step 5: Create the progress file**

Create `.claude/voice-improvements/PROGRESS.md`:

```markdown
# Voice improvements — progress

Spec: `docs/superpowers/specs/2026-08-11-voice-improvements-design.md`
Plan: `docs/superpowers/plans/2026-08-11-voice-improvements.md`

Four slices: auto-apply toggle, recording waveform pill, bigger mic button,
score-log enter transition.

## Status

- [x] Task 1 — `src/voiceSettings.ts` + test (device-local auto-apply flag, default off)
- [ ] Task 2 — menu toggle + auto-apply wiring in App.tsx
- [ ] Task 3 — analyser + `getLevel()` in useVoice
- [ ] Task 4 — `VoiceWave` component
- [ ] Task 5 — `VoiceButton` pill, sizing, `hitBox`
- [ ] Task 6 — `useFlipList` + score-log enter transition
- [ ] Task 7 — docs + manual verification pass

## Notes

Nothing here spends Workers AI time — no clip is ever sent by these changes.
Voice is dark in production (`VOICE_CLUBS` unset) and the button needs
`game.club?.voice`, so seeing any of this in a browser needs that gate
temporarily forced open under `npm run dev`.
```

- [ ] **Step 6: Run the full gate**

Run: `npm run build && npm run test:run`
Expected: build clean, all tests pass.

- [ ] **Step 7: Commit**

```bash
git add src/voiceSettings.ts src/voiceSettings.test.ts .claude/voice-improvements/PROGRESS.md docs/superpowers/plans/2026-08-11-voice-improvements.md
git commit -m "Add the device-local auto-apply voice preference"
```

---

### Task 2: The menu toggle and the auto-apply path

**Files:**
- Modify: `src/i18n.ts` (the `// Voice assistant` block of `Strings`, and both the `en` and `ru` tables)
- Modify: `src/components/VoiceConfirmModal.tsx:56` — `function isZero` → `export function isZero`
- Modify: `src/App.tsx` — imports, `useVoiceAuto`, `applyVoiceRows`, the auto-apply effect, the menu item, the modal render guard
- Modify: `.claude/voice-improvements/PROGRESS.md`

**Interfaces:**
- Consumes: `useVoiceAuto()` from Task 1; `isZero(row: NormalizedCommand): boolean`; `NormalizedCommand` from `src/voice/normalize.ts`; `VoiceProposal` from `src/useVoice.ts`.
- Produces: nothing later tasks depend on.

- [ ] **Step 1: Add the localized string**

In `src/i18n.ts`, in the `Strings` interface, add as the **first** entry of the `// Voice assistant` block (immediately above `voiceHold: string`):

```ts
  voiceAutoApply: string
```

In the `en` table, immediately above `voiceHold: 'Hold to speak',`:

```ts
  voiceAutoApply: 'Apply voice instantly',
```

In the `ru` table, immediately above `voiceHold: 'Удерживайте, чтобы говорить',`:

```ts
  voiceAutoApply: 'Применять голос сразу',
```

- [ ] **Step 2: Verify the type-check catches nothing missing**

Run: `npm run build`
Expected: clean. (If a language table is missing the key, `tsc -b` fails here — that is the completeness guarantee doing its job.)

- [ ] **Step 3: Export `isZero`**

In `src/components/VoiceConfirmModal.tsx`, change the declaration (it sits under the long doc comment about rows that would do nothing):

```ts
export function isZero(row: NormalizedCommand): boolean {
```

Append one sentence to that function's existing doc comment, after the last paragraph:

```
 *
 * Exported because the auto-apply path in App.tsx drops exactly these rows
 * before dispatching — the card is not rendered to catch them there.
```

- [ ] **Step 4: Wire the preference into App.tsx**

In `src/App.tsx`:

Change the `VoiceConfirmModal` import to pull in the helper too:

```tsx
import { VoiceConfirmModal, isZero } from './components/VoiceConfirmModal'
```

Add these imports:

```tsx
import { useVoiceAuto } from './voiceSettings'
import type { NormalizedCommand } from './voice/normalize'
```

and extend the existing `react` import to include `useCallback`.

Inside `App()`, next to the other `useState` calls (after `const [resultsDismissed, setResultsDismissed] = useState(false)`):

```tsx
  const [voiceAuto, setVoiceAuto] = useVoiceAuto()

  /** The one place a vetted voice row becomes game state — shared by the
   *  confirmation card's Apply and by the auto-apply path below, so the two
   *  cannot dispatch differently. */
  const applyVoiceRows = useCallback((rows: NormalizedCommand[]) => {
    for (const r of rows) {
      if (r.action === 'score') for (const id of r.playerIds) game.addScore(id, r.amount, r.desc)
      else for (const id of r.playerIds) game.recordTokens(id, r.delta)
    }
    // The two actions, not `game`: useGame returns a fresh object every render,
    // which would re-create this callback — and re-run the effect below — on
    // every render. Both are useCallbacks over the stable dispatch seam.
  }, [game.addScore, game.recordTokens])

  /** Auto-apply: dispatch a proposal the moment it lands, without the card.
   *
   *  Rows that would do nothing (`isZero`) and commands normalize.ts rejected
   *  are dropped silently — the score log is the feedback, and a new row there
   *  animates in. The ref makes double-application impossible even if this
   *  effect were re-entered with the same proposal object. */
  const appliedProposal = useRef<VoiceProposal | null>(null)
  useEffect(() => {
    const p = voice.proposal
    if (!p || !voiceAuto || appliedProposal.current === p) return
    appliedProposal.current = p
    applyVoiceRows(p.commands.filter((r) => !isZero(r)))
    voice.dismiss()
  }, [voice.proposal, voice.dismiss, voiceAuto, applyVoiceRows])
```

Add `VoiceProposal` to the `useVoice` import:

```tsx
import { useVoice, type VoiceProposal } from './useVoice'
```

- [ ] **Step 5: Add the menu item**

In `src/App.tsx`, immediately **after** the existing sound `MenuItem` (the one labelled `${alerts.soundOn ? '🔔' : '🔕'} ${t.soundLabel}`), still inside the `{state.started && (…)}` block:

```tsx
                      {/* Only where the mic itself renders: a club without the
                          voice entitlement gets no switch for a capability it
                          does not have. Leaves the menu open, like the sound
                          toggle above, so several can be flipped at once. */}
                      {game.club?.voice && !isFinished && (
                        <MenuItem
                          label={`🎙 ${t.voiceAutoApply}${voiceAuto ? ' ✓' : ''}`}
                          onClick={() => setVoiceAuto(!voiceAuto)}
                        />
                      )}
```

- [ ] **Step 6: Guard the modal and route Apply through the shared helper**

In `src/App.tsx`, replace the whole `{voice.proposal && (…)}` block with:

```tsx
      {/* Not rendered at all when auto-apply is on — the guard and the effect
          above commit together, so the card cannot flash for a frame. */}
      {voice.proposal && !voiceAuto && (
        <VoiceConfirmModal
          proposal={voice.proposal}
          players={state.players}
          expansions={state.expansions}
          endgame={state.endgame}
          onApply={(rows) => {
            applyVoiceRows(rows)
            voice.dismiss()
          }}
          onCancel={voice.dismiss}
        />
      )}
```

- [ ] **Step 7: Run the full gate**

Run: `npm run build && npm run test:run`
Expected: build clean, all tests pass.

- [ ] **Step 8: Update progress and commit**

Tick Task 2 in `.claude/voice-improvements/PROGRESS.md`.

```bash
git add src/i18n.ts src/App.tsx src/components/VoiceConfirmModal.tsx .claude/voice-improvements/PROGRESS.md
git commit -m "Let a club apply spoken commands without the confirmation card"
```

---

### Task 3: Microphone level from the live stream

**Files:**
- Modify: `src/useVoice.ts`
- Create: `src/useVoice.test.ts`
- Modify: `.claude/voice-improvements/PROGRESS.md`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `rmsLevel(samples: Uint8Array): number` — exported pure function, 0..1
  - `useVoice(…)` return value gains `getLevel: () => number`

- [ ] **Step 1: Write the failing test**

Create `src/useVoice.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { rmsLevel } from './useVoice'

/** getByteTimeDomainData centres silence on 128. */
const buf = (fill: number, n = 512) => new Uint8Array(n).fill(fill)

describe('rmsLevel', () => {
  it('is zero for digital silence', () => {
    expect(rmsLevel(buf(128))).toBe(0)
  })

  it('is zero for an empty buffer rather than NaN', () => {
    expect(rmsLevel(new Uint8Array(0))).toBe(0)
  })

  it('saturates at 1 for a full-scale signal', () => {
    expect(rmsLevel(buf(255))).toBe(1)
    expect(rmsLevel(buf(0))).toBe(1)
  })

  it('reads a quiet signal as a small but non-zero level', () => {
    // ±4/128 ≈ 0.031 RMS — comfortably inside the range, well above zero.
    const level = rmsLevel(buf(132))
    expect(level).toBeGreaterThan(0)
    expect(level).toBeLessThan(0.2)
  })

  it('grows with amplitude', () => {
    expect(rmsLevel(buf(160))).toBeGreaterThan(rmsLevel(buf(140)))
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/useVoice.test.ts`
Expected: FAIL — `rmsLevel is not a function` / no matching export.

- [ ] **Step 3: Add the pure level function**

In `src/useVoice.ts`, immediately below the existing `pickMime` helper:

```ts
/** Gain applied to the raw RMS before clamping. Ordinary speech at arm's
 *  length sits near 0.1 RMS, which would draw as a flat line. */
const LEVEL_GAIN = 3.5

/**
 * Loudness of a block of time-domain samples, 0..1.
 *
 * RMS over the waveform, not the frequency bins: it is the measure that tracks
 * how loud a voice actually is. `getByteTimeDomainData` centres silence on 128,
 * so each sample is re-centred to ±1 before squaring.
 */
export function rmsLevel(samples: Uint8Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) {
    const v = (samples[i] - 128) / 128
    sum += v * v
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * LEVEL_GAIN)
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/useVoice.test.ts`
Expected: PASS — 5 tests.

- [ ] **Step 5: Build the analyser graph inside the hook**

In `src/useVoice.ts`, add these refs next to the existing `recorder` / `chunks` refs:

```ts
  /** The visualiser's tap on the live stream. Entirely optional: everything
   *  below is best-effort, and a null analyser just draws a flat pill. */
  const audioCtx = useRef<AudioContext | null>(null)
  const analyser = useRef<AnalyserNode | null>(null)
  const levelBuf = useRef<Uint8Array | null>(null)
```

Add this callback above `cleanup`:

```ts
  /**
   * Taps the recording stream for a loudness reading the waveform can draw.
   *
   * Every step is guarded: a browser without Web Audio, a context that refuses
   * to start, a source node that throws — none of them may break a recording,
   * which is the thing the player actually asked for. On any failure the
   * analyser stays null and getLevel returns 0.
   */
  const attachAnalyser = useCallback((stream: MediaStream) => {
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return
      const ctx = new Ctor()
      // iOS Safari can hand back a suspended context even for a stream source.
      void ctx.resume().catch(() => {})
      const node = ctx.createAnalyser()
      node.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(node)
      audioCtx.current = ctx
      analyser.current = node
      levelBuf.current = new Uint8Array(node.fftSize)
    } catch {
      audioCtx.current = null
      analyser.current = null
      levelBuf.current = null
    }
  }, [])

  /** Current input loudness, 0..1 — polled by the waveform, never subscribed
   *  to: a subscription would drive re-renders at the audio graph's cadence
   *  rather than at the one the pill actually draws. Stable identity, so it
   *  never re-triggers the sampler's effect. */
  const getLevel = useCallback((): number => {
    const node = analyser.current
    const buf = levelBuf.current
    if (!node || !buf) return 0
    node.getByteTimeDomainData(buf)
    return rmsLevel(buf)
  }, [])
```

- [ ] **Step 6: Tear the graph down everywhere the mic is torn down**

In `cleanup`, after the existing track-stopping lines and before `chunks.current = []`:

```ts
    analyser.current = null
    levelBuf.current = null
    // An open AudioContext is as much a leak as an open mic.
    void audioCtx.current?.close().catch(() => {})
    audioCtx.current = null
```

In the unmount `useEffect` teardown, after `recorder.current?.stream.getTracks().forEach((t) => t.stop())`:

```ts
      analyser.current = null
      levelBuf.current = null
      void audioCtx.current?.close().catch(() => {})
      audioCtx.current = null
```

- [ ] **Step 7: Attach it once recording is actually going ahead**

In `start`, inside the inner `try`, immediately **after** the `if (cancelled.current || stopRequested.current) { … return }` bail and **before** `const mime = pickMime()`:

```ts
        // After the bail, never before: a press that was already cancelled
        // must not leave an AudioContext behind either.
        attachAnalyser(stream)
```

Add `attachAnalyser` to `start`'s dependency array: `[attachAnalyser, cleanup, send, status]`.

- [ ] **Step 8: Expose it**

Change the hook's return to include `getLevel`:

```ts
  return { status, error, proposal, getLevel, start, stop, cancel, dismiss }
```

- [ ] **Step 9: Run the full gate**

Run: `npm run build && npm run test:run`
Expected: build clean, all tests pass.

- [ ] **Step 10: Update progress and commit**

Tick Task 3 in `.claude/voice-improvements/PROGRESS.md`.

```bash
git add src/useVoice.ts src/useVoice.test.ts .claude/voice-improvements/PROGRESS.md
git commit -m "Expose live microphone loudness from the voice hook"
```

---

### Task 4: The waveform component

**Files:**
- Create: `src/components/VoiceWave.tsx`
- Modify: `.claude/voice-improvements/PROGRESS.md`

**Interfaces:**
- Consumes: `getLevel: () => number` from Task 3; `useI18n` and the existing `t.voiceReleaseCancels` string.
- Produces: `VoiceWave({ getLevel, active, cancelArmed }: Props)` — a React component. `active` starts/stops sampling and resets the history and clock; `cancelArmed` cross-fades the bars out for the release-to-cancel warning.

- [ ] **Step 1: Write the component**

Create `src/components/VoiceWave.tsx`:

```tsx
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'

/** Bars held in the pill — about two seconds of history at PERIOD. */
const BARS = 28
/** Sampling period (ms). ~14Hz reads as live speech without a per-frame loop
 *  and keeps the re-render cost of this component negligible. */
const PERIOD = 70
/** Bar heights (px) at silence and at full scale. The floor is deliberately
 *  non-zero: a row of dots says "the mic is open and hearing nothing", where
 *  zero-height bars say "nothing is running". */
const MIN_BAR = 3
const MAX_BAR = 22

interface Props {
  /** Current input loudness, 0..1. Polled, not subscribed to. */
  getLevel: () => number
  /** Recording is in progress: sample, and reset the history and clock on the
   *  transition into it. Going false leaves the last frame on screen so it can
   *  fade out with the pill instead of vanishing mid-collapse. */
  active: boolean
  /** The pointer has left the button, so the release will cancel. */
  cancelArmed: boolean
}

/**
 * The recording pill's contents: an elapsed clock and a scrolling bar history
 * of microphone loudness, newest bar nearest the microphone.
 *
 * Split out of VoiceButton deliberately. It re-renders ~14 times a second
 * while recording; the button, App, and the whole scoreboard must not.
 */
export function VoiceWave({ getLevel, active, cancelArmed }: Props) {
  const { t } = useI18n()
  const [levels, setLevels] = useState<number[]>(() => new Array(BARS).fill(0))
  const [elapsed, setElapsed] = useState(0)
  const startedAt = useRef(0)

  useEffect(() => {
    if (!active) return
    setLevels(new Array(BARS).fill(0))
    setElapsed(0)
    startedAt.current = Date.now()
    const id = window.setInterval(() => {
      const level = getLevel()
      setLevels((prev) => [...prev.slice(1), level])
      setElapsed(Date.now() - startedAt.current)
    }, PERIOD)
    return () => clearInterval(id)
  }, [active, getLevel])

  const seconds = Math.floor(elapsed / 1000)
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <div className="flex w-full items-center gap-3">
      <span className="shrink-0 text-xs font-semibold tabular-nums text-fg/60">{clock}</span>
      {/* Both states stay mounted and cross-fade: swapping the children
          outright would snap, which is exactly what this work removes. */}
      <div className="relative h-6 min-w-0 flex-1">
        <span
          aria-hidden
          className={`absolute inset-0 flex items-center justify-end gap-[3px] transition-opacity duration-200 motion-reduce:transition-none ${
            cancelArmed ? 'opacity-0' : 'opacity-100'
          }`}
        >
          {levels.map((v, i) => (
            <span
              key={i}
              className="w-[3px] shrink-0 rounded-full bg-red-500 transition-[height] duration-75 ease-out motion-reduce:transition-none"
              style={{ height: `${MIN_BAR + v * (MAX_BAR - MIN_BAR)}px` }}
            />
          ))}
        </span>
        <span
          className={`absolute inset-0 flex items-center truncate text-xs font-medium text-fg/70 transition-opacity duration-200 motion-reduce:transition-none ${
            cancelArmed ? 'opacity-100' : 'opacity-0'
          }`}
        >
          ← {t.voiceReleaseCancels}
        </span>
      </div>
    </div>
  )
}
```

- [ ] **Step 2: Verify it type-checks**

Run: `npm run build`
Expected: clean. (The component is unused at this point — that is fine; `tsc -b` does not flag an unused export.)

- [ ] **Step 3: Run the full gate**

Run: `npm run test:run`
Expected: all tests pass (unchanged count).

- [ ] **Step 4: Update progress and commit**

Tick Task 4 in `.claude/voice-improvements/PROGRESS.md`.

```bash
git add src/components/VoiceWave.tsx .claude/voice-improvements/PROGRESS.md
git commit -m "Add the recording waveform: elapsed clock and scrolling levels"
```

---

### Task 5: The pill, the sizing, and the hit box

**Files:**
- Modify: `src/components/VoiceButton.tsx`
- Create: `src/components/VoiceButton.test.ts`
- Modify: `src/App.tsx` (pass `getLevel` through)
- Modify: `.claude/voice-improvements/PROGRESS.md`

**Interfaces:**
- Consumes: `VoiceWave` from Task 4; `getLevel` from Task 3.
- Produces:
  - `interface Rect { left: number; top: number; right: number; bottom: number }`
  - `hitBox(rect: Rect, scale: number): Rect`
  - `VoiceButton` props gain `getLevel: () => number`

- [ ] **Step 1: Write the failing test**

Create `src/components/VoiceButton.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { hitBox } from './VoiceButton'

/** A 56px button (h-14 w-14) at the bottom-right of a 390×844 phone. */
const button = { left: 318, top: 730, right: 374, bottom: 786 }

describe('hitBox', () => {
  it('is the rect itself at scale 1', () => {
    expect(hitBox(button, 1)).toEqual(button)
  })

  it('inflates about the centre by half the growth per side', () => {
    // 56 × 0.25 = 14px of growth, 7px per side.
    expect(hitBox(button, 1.25)).toEqual({
      left: 311,
      top: 723,
      right: 381,
      bottom: 793,
    })
  })

  it('keeps the centre fixed', () => {
    const scaled = hitBox(button, 1.25)
    expect((scaled.left + scaled.right) / 2).toBe((button.left + button.right) / 2)
    expect((scaled.top + scaled.bottom) / 2).toBe((button.top + button.bottom) / 2)
  })

  it('scales the larger md+ button by the same proportion', () => {
    // 80px (md:h-20) × 0.25 = 20px of growth, 10px per side.
    expect(hitBox({ left: 0, top: 0, right: 80, bottom: 80 }, 1.25)).toEqual({
      left: -10,
      top: -10,
      right: 90,
      bottom: 90,
    })
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/components/VoiceButton.test.ts`
Expected: FAIL — no export named `hitBox`.

- [ ] **Step 3: Add the constant and the pure helper**

In `src/components/VoiceButton.tsx`, add below the imports (and add `VoiceWave` to the imports: `import { VoiceWave } from './VoiceWave'`):

```ts
/** How much the button grows while recording. Pinned by hand to the
 *  `scale-125` class below — Tailwind needs a static class name, so the two
 *  cannot be derived from one another. Change both or neither. */
const RECORDING_SCALE = 1.25

export interface Rect { left: number; top: number; right: number; bottom: number }

/**
 * The button's on-screen rectangle at a given transform scale.
 *
 * The rect is cached once per press at `pointerdown`, before the recording
 * transform applies, so the cached box is the UNSCALED one while the button
 * on screen is 25% bigger. Inflating about the centre — which is the
 * transform origin — recovers what the player actually sees, without a layout
 * read on every `pointermove`.
 *
 * While cancel is armed the button renders unscaled but is still tested
 * against the inflated box, so the region to re-enter is a little larger than
 * drawn. Both directions therefore err towards "stay inside", the forgiving
 * one.
 */
export function hitBox(rect: Rect, scale: number): Rect {
  const dx = ((rect.right - rect.left) * (scale - 1)) / 2
  const dy = ((rect.bottom - rect.top) * (scale - 1)) / 2
  return {
    left: rect.left - dx,
    top: rect.top - dy,
    right: rect.right + dx,
    bottom: rect.bottom + dy,
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/components/VoiceButton.test.ts`
Expected: PASS — 4 tests.

- [ ] **Step 5: Use the inflated box for the press**

In `src/components/VoiceButton.tsx`, change the `rect` ref's type and its long comment. Replace the entire existing comment block above `const rect = useRef<DOMRect | null>(null)` and the declaration itself with:

```ts
  /** The button's hit rectangle, read once per press at `pointerdown` and
   *  inflated to the size the recording transform will draw (see `hitBox`).
   *  Cached rather than re-read on every `pointermove` so a press costs one
   *  layout read, not one per pointer event. */
  const rect = useRef<Rect | null>(null)
```

In `onPointerDown`, replace `rect.current = e.currentTarget.getBoundingClientRect()` with:

```ts
          rect.current = hitBox(e.currentTarget.getBoundingClientRect(), RECORDING_SCALE)
```

- [ ] **Step 6: Take `getLevel` as a prop**

Add to the `Props` interface in `src/components/VoiceButton.tsx`, after `disabled`:

```ts
  /** Current microphone loudness, 0..1 — polled by the waveform. */
  getLevel: () => number
```

and to the destructured parameter list:

```ts
export function VoiceButton({ status, error, disabled, getLevel, onStart, onStop, onCancel }: Props) {
```

- [ ] **Step 7: Restructure the layout around the pill**

In `src/components/VoiceButton.tsx`, keep the outer `<div className="flex flex-col items-end gap-2">` and the `{failed && (<p …/>)}` paragraph exactly as they are. Wrap the existing `<button>` in a new row that also holds the pill: insert this between the `{failed && …}` block and the `<button` line —

```tsx
      <div className="flex items-center justify-end gap-2">
        {/* Always mounted, at zero width: rendering it only while recording
            would leave it no exit animation, which is the snapping this is
            meant to remove. The inner box keeps its full width at all times so
            the contents never reflow mid-transition — the outer box is a mask
            that opens leftward from the microphone. */}
        <div
          aria-hidden
          className={[
            'pointer-events-none relative h-11 overflow-hidden rounded-full bg-surface shadow-lg ring-1 ring-line/20 md:h-14',
            'transition-[width,opacity] duration-300 ease-out motion-reduce:transition-none',
            recording ? 'w-[min(60vw,18rem)] opacity-100' : 'w-0 opacity-0',
          ].join(' ')}
        >
          <div className="absolute right-0 top-0 flex h-11 w-[min(60vw,18rem)] items-center px-4 md:h-14">
            <VoiceWave getLevel={getLevel} active={recording} cancelArmed={outside} />
          </div>
        </div>
        <button
```

— then close the new wrapper immediately after the button's closing tag, and re-indent the button's own lines by one level:

```tsx
        </button>
      </div>
    </div>
  )
```

- [ ] **Step 8: Grow the button**

In the same file, replace the button's `className` array's first entry and the recording branch:

```tsx
        className={[
          'pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl shadow-lg transition duration-200 ease-out md:h-20 md:w-20 md:text-3xl',
          'select-none touch-none disabled:opacity-40',
          recording
            ? outside
              ? 'scale-100 bg-overlay/20 text-fg ring-4 ring-line/30'
              : 'scale-125 bg-red-500 text-white ring-4 ring-red-500/30'
            : failed
              ? 'bg-surface text-fg ring-2 ring-amber-500/50'
              : 'bg-surface text-fg ring-1 ring-line/20',
        ].join(' ')}
```

- [ ] **Step 9: Pass `getLevel` from App**

In `src/App.tsx`, add the prop to the `<VoiceButton …>` element:

```tsx
            getLevel={voice.getLevel}
```

- [ ] **Step 10: Run the full gate**

Run: `npm run build && npm run test:run`
Expected: build clean, all tests pass.

- [ ] **Step 11: Update progress and commit**

Tick Task 5 in `.claude/voice-improvements/PROGRESS.md`.

```bash
git add src/components/VoiceButton.tsx src/components/VoiceButton.test.ts src/App.tsx .claude/voice-improvements/PROGRESS.md
git commit -m "Grow the mic button and open a waveform pill while recording"
```

---

### Task 6: Shared FLIP and the score-log enter transition

**Files:**
- Create: `src/components/useFlipList.ts`
- Modify: `src/components/Scoreboard.tsx`
- Modify: `.claude/voice-improvements/PROGRESS.md`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `useFlipList(ids: string[]): { register: (id: string) => (el: HTMLElement | null) => void }`

- [ ] **Step 1: Write the hook**

Create `src/components/useFlipList.ts`:

```ts
import { useCallback, useLayoutEffect, useRef } from 'react'

const DURATION = 350
const EASE = 'cubic-bezier(0.2, 0, 0, 1)'

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * FLIP for a keyed list: whenever `ids` changes, every registered element that
 * moved slides from where it was to where it now is, and every element seen
 * for the first time fades in from just above its resting place.
 *
 * Shared by the scoreboard's player cards — which reorder on a debounced
 * re-rank — and its score log, which gains a row at the top on every score.
 * Those were the same twenty-odd lines written once for the cards; a second
 * copy in the same file would have been the worse outcome.
 *
 * The first run paints the list as-is. Without that, every row of a restored
 * game would fly in on load.
 */
export function useFlipList(ids: string[]) {
  const els = useRef<Map<string, HTMLElement>>(new Map())
  const prevTops = useRef<Map<string, number>>(new Map())
  const primed = useRef(false)

  // Keyed on the joined ids, not the array: callers build a fresh array every
  // render, which would otherwise re-run this effect on every render.
  const key = ids.join('|')

  useLayoutEffect(() => {
    const nextTops = new Map<string, number>()
    els.current.forEach((el, id) => nextTops.set(id, el.getBoundingClientRect().top))

    if (primed.current && !prefersReducedMotion()) {
      els.current.forEach((el, id) => {
        const next = nextTops.get(id)
        if (next == null) return
        const prev = prevTops.current.get(id)
        if (prev == null) {
          // New to the list: fade in from slightly above rather than pop.
          el.style.transition = 'none'
          el.style.opacity = '0'
          el.style.transform = 'translateY(-8px)'
          requestAnimationFrame(() => {
            el.style.transition = `transform ${DURATION}ms ${EASE}, opacity ${DURATION}ms ${EASE}`
            el.style.opacity = ''
            el.style.transform = ''
          })
          return
        }
        if (prev === next) return
        // Invert: jump back to the old spot with no transition…
        el.style.transition = 'none'
        el.style.transform = `translateY(${prev - next}px)`
        // …then play: animate to the natural position on the next frame.
        requestAnimationFrame(() => {
          el.style.transition = `transform ${DURATION}ms ${EASE}`
          el.style.transform = ''
        })
      })
    }

    primed.current = true
    prevTops.current = nextTops
  }, [key])

  /** Ref callback factory. Returns undefined on purpose — React 19 treats a
   *  value returned from a ref callback as a cleanup function. */
  const register = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (el) els.current.set(id, el)
      else els.current.delete(id)
    },
    [],
  )

  return { register }
}
```

- [ ] **Step 2: Replace the cards' inline FLIP with the hook**

In `src/components/Scoreboard.tsx`:

Add the import:

```ts
import { useFlipList } from './useFlipList'
```

Delete the `prefersReducedMotion` helper (it now lives in the hook and has no other caller in this file), and delete the whole block from the `// FLIP animation:` comment through the end of its `useLayoutEffect`, including the `cardRefs` and `prevTops` refs. Remove `useLayoutEffect` from the `react` import if nothing else in the file uses it.

In its place, next to `orderedPlayers`:

```ts
  const cards = useFlipList(orderIds)
```

Replace the player card's `ref` prop:

```tsx
              ref={cards.register(p.id)}
```

- [ ] **Step 3: Animate new score-log rows**

In `src/components/Scoreboard.tsx`, hoist the sliced log so it is computed once, next to `recentFeatures`:

```ts
  // The log is rendered newest-first and capped; the same slice drives both the
  // rows and their FLIP keys, so the two can never disagree.
  const visibleLog = state.log.slice(0, 50)
```

and below it:

```ts
  const logRows = useFlipList(visibleLog.map((e) => e.id))
```

Change the map to iterate the hoisted slice:

```tsx
            {visibleLog.map((e) => {
```

and give each `<li>` its ref:

```tsx
                <li
                  key={e.id}
                  ref={logRows.register(e.id)}
                  className="flex items-center gap-2.5 rounded-lg bg-overlay/5 px-1 text-sm"
                >
```

- [ ] **Step 4: Run the full gate**

Run: `npm run build && npm run test:run`
Expected: build clean, all tests pass.

- [ ] **Step 5: Verify the card animation did not regress**

Run: `npm run dev`, start a game with three players, and score points so the ranking changes. Confirm the cards still slide (not jump) into their new order after the 3s re-sort delay, and that a new log row now fades in at the top while the rows below glide down.

- [ ] **Step 6: Update progress and commit**

Tick Task 6 in `.claude/voice-improvements/PROGRESS.md`.

```bash
git add src/components/useFlipList.ts src/components/Scoreboard.tsx .claude/voice-improvements/PROGRESS.md
git commit -m "Ease new score-log rows in and share the list animation"
```

---

### Task 7: Manual verification and documentation

**Files:**
- Modify: `CLAUDE.md` (the *Voice assistant* section)
- Modify: `docs/voice.md`
- Modify: `.claude/voice-improvements/PROGRESS.md`

**Interfaces:**
- Consumes: everything above.
- Produces: nothing.

- [ ] **Step 1: Force the voice gate open for a local look**

The mic renders only when `state.started && !state.finishedAt && game.club?.voice`, and voice is dark in production. To see any of this, temporarily change that condition in `src/App.tsx` to:

```tsx
      {state.started && !state.finishedAt && (
```

Run `npm run dev`, start a game, and check, **in both light and dark themes**:

1. The mic is visibly larger at a desktop width (md+) than on a narrow one, and the change is a clean reflow, not a layout jump.
2. Press-and-hold: the button eases up to 125% and the pill opens leftward with the clock and live bars. Speaking moves the bars; silence leaves a row of low dots, not a flat line.
3. Dragging off the button cross-fades the bars out for "← Release to cancel" and drops the red. Dragging back restores them.
4. Releasing closes the pill smoothly rather than snapping to nothing.
5. `Menu → 🎙 Apply voice instantly` toggles a `✓` and survives a page reload.

**Revert that edit before committing.** `git diff src/App.tsx` must be empty at the end of this step.

- [ ] **Step 2: Record any friction**

If anything in step 1 needed a retry, a workaround, or read as a misleading error, append a line to `PAPERCUTS.md`:

```bash
echo "- $(date +%F) [<model>] <what you were doing>: <what got in the way>" >> PAPERCUTS.md
```

- [ ] **Step 3: Update CLAUDE.md**

In the *Voice assistant* section, this clause is now conditional:

> shown on an editable `VoiceConfirmModal` before anything is dispatched through the existing `addScore`/`recordTokens`.

Replace it with:

> shown by default on an editable `VoiceConfirmModal` before anything is dispatched through the existing `addScore`/`recordTokens`. That card is skippable: a device-local **Apply voice instantly** toggle in the header menu (`src/voiceSettings.ts`, `carcassonne-companion:voice-auto`, default **off**, rendered only under the same gate as the mic) dispatches a proposal the moment it lands, silently dropping rejected commands and rows that price to zero — the score log is the feedback, and a new row there now eases in (`src/components/useFlipList.ts`). It is per-device on purpose: a synced flag would let one player in a room disarm every other player's card.

Add `src/voiceSettings.ts` and `src/components/VoiceWave.tsx` to that section's **Key files** list.

- [ ] **Step 4: Update docs/voice.md**

Add a short subsection covering:

- The auto-apply toggle: what it skips, that it is per-device and not synced (a synced flag would let one player disarm everyone else's card), that it defaults off, and that rejected/zero rows vanish silently — with the score log's new enter animation as the only feedback.
- The waveform: `useVoice` owns the analyser because it owns the mic; `getLevel()` is polled at ~14Hz by `VoiceWave` rather than subscribed to; the whole graph is best-effort and a failure draws a flat pill rather than breaking the recording.
- The hit-box inflation: why the cached `pointerdown` rect is scaled by `RECORDING_SCALE` instead of re-read per `pointermove`.
- Under **still unverified**: none of this has been exercised against a real microphone on iOS Safari — in particular whether the `AudioContext` resumes there for a `getUserMedia` stream source.

- [ ] **Step 5: Run the full gate one last time**

Run: `npm run build && npm run test:run`
Expected: build clean, all tests pass.

- [ ] **Step 6: Update progress and commit**

Mark every task done in `.claude/voice-improvements/PROGRESS.md`, and record what was actually eyeballed versus what remains unverified.

```bash
git add CLAUDE.md docs/voice.md .claude/voice-improvements/PROGRESS.md PAPERCUTS.md
git commit -m "Document the auto-apply toggle and the recording waveform"
```

---

## Out of scope

- Any change to `/api/voice`, the JSON schema, the prompt, or `src/voice/`'s pure core.
- Undo affordances for an auto-applied command — the log's per-entry cancel already exists and is unchanged.
- A toast or any other notification on auto-apply.
- Log entries for token awards. `recordTokens` writes nothing to the log, so an auto-applied token award shows only as a changed goods chip on the player card. Accepted for now; per-token log entries are separate later work that fixes it for free.
