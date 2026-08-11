# Voice improvements — progress

Spec: `docs/superpowers/specs/2026-08-11-voice-improvements-design.md`
Plan: `docs/superpowers/plans/2026-08-11-voice-improvements.md`

Four slices: auto-apply toggle, recording waveform pill, bigger mic button,
score-log enter transition.

## Status

- [x] Task 1 — `src/voiceSettings.ts` + test (device-local auto-apply flag, default off)
- [x] Task 2 — menu toggle + auto-apply wiring in App.tsx
- [x] Task 3 — analyser + `getLevel()` in useVoice
- [x] Task 4 — `VoiceWave` component
- [x] Task 5 — `VoiceButton` pill, sizing, `hitBox`
- [x] Task 6 — `useFlipList` + score-log enter transition
- [x] Task 7 — docs + manual verification pass

## Notes

Nothing here spends Workers AI time — no clip is ever sent by these changes.
Voice is dark in production (`VOICE_CLUBS` unset) and the button needs
`game.club?.voice`, so seeing any of this in a browser needs that gate
temporarily forced open under `npm run dev`.

## Task 7 — what was actually checked

A manual pass ran against `npm run dev` in Chrome with the render gate in
`src/App.tsx` temporarily changed to `state.started && !state.finishedAt` (the
`game.club?.voice` clause dropped) to make the mic visible without a real
entitlement. The edit was reverted before anything was committed — the working
tree carries no `src/App.tsx` diff.

**Verified in that pass:**
- md+ mic is 80×80 idle; grows to 100px (`scale: 1.25`) and turns red while
  recording.
- The pill is always mounted and `aria-hidden`; it opens from 0 to 288px and
  holds 28 bars.
- The clock resets to `0:00` for each recording and ticks; the last frame is
  retained after stop so it fades out with the pill.
- The bars are genuinely live: 3px at silence, reaching the 22px maximum when
  a tone was injected into the app's own `AnalyserNode` — proving the
  analyser → `rmsLevel` → bar-height path.
- Dragging off the button switches the icon to ✕, returns the scale to 1, and
  cross-fades the bars out.
- Releasing outside cancels cleanly: the pill collapses, no request is made,
  no error appears.
- The menu toggle sits under the sound row, flips its ✓, persists `on`/`off`,
  and leaves the menu open.

**NOT verified, and `docs/voice.md`'s unverified list says so:**
- The narrow-viewport (base 56px) button size — the automation window would
  not resize.
- The FLIP animations *visually* — the automation tab was permanently
  `visibilityState: hidden`, so `requestAnimationFrame` never fired. That is
  also how the hidden-document skip in `useFlipList` was found.
- Anything against a real microphone on iOS Safari — in particular whether
  the `AudioContext` resumes there for a `getUserMedia` stream source.
- No audio clip was ever sent to `/api/voice`, so no Workers AI time was
  spent and the end-to-end voice round trip remains as unverified as it was
  before this branch.
- The actual entitlement gate: the pass saw the mic by editing the gate away,
  not by satisfying `game.club?.voice`, so whether that condition ever
  evaluates true in a browser is still unchecked.

Docs updated: `CLAUDE.md` (*Voice assistant* section — the confirmation-card
clause now describes auto-apply, plus the two new files in *Key files*) and
`docs/voice.md` (new *Auto-apply, the waveform, and the bigger mic* section,
plus the *What's unverified* list folded in above rather than duplicated).
Gate: `npm run build && npm run test:run`, both green (336 tests).

## Task 8 — final-review fixes

Four items from the whole-branch review, all applied:

- [x] **`src/components/useFlipList.ts` — stale FLIP baseline (the real
  defect).** `prevTops` used to be written only inside the keyed effect, so a
  layout shift that moves rows without changing the id list (a first token
  award revealing `GoodsRow`, a message badge appearing) left the baseline
  stale and the next FLIP inverted from the wrong `prev` — a visible snap.
  Fixed by (a) measuring with `el.offsetTop` instead of
  `getBoundingClientRect().top` in both passes (transform-immune, so an
  in-flight invert can't poison the reading), and (b) adding a second,
  dependency-less `useLayoutEffect` declared *after* the keyed one that is now
  the sole writer of `prevTops`, so it re-baselines on every render/commit
  regardless of whether the id list changed. Verified by reasoning about React's
  guaranteed per-component hook-order (declared-first runs first, always) plus
  `tsc -b` — not by a browser or a DOM test; there is no component test
  harness in this repo and none was added.
- [x] **`src/components/VoiceButton.tsx` — reduced motion ignored on the mic
  button.** Added `motion-reduce:transition-none` next to the
  `transition duration-200 ease-out` this branch added (and paired with the
  `scale-110 → scale-125` growth bump). The pill and `VoiceWave` already had
  the guard; only the button itself was missing it.
- [x] **`CLAUDE.md` — auto-apply sentence omitted the token carve-out.** Added
  "except for a token award: `recordTokens` writes no log entry, so an
  auto-applied one produces no row and no other feedback" next to the
  "score log is the feedback" sentence in the *Voice assistant* section, to
  match the carve-out `docs/voice.md` already had.
- [x] **`docs/voice.md` — reduced motion missing from *What's unverified*.**
  Added a bullet next to the FLIP-animations one: `prefersReducedMotion()` in
  `useFlipList` and every `motion-reduce:` variant added this branch have not
  been run with the OS-level setting on.

Gate: `npm run build && npm run test:run`, both green (336 tests, unchanged
count — none of these fixes is unit-testable here).

## Task 9 — docs-only: an auto-applied token award cannot be undone

Owner decision, post-review: ship the token-award gap as-is (no card
carve-out, no negative-delta affordance) and instead make the docs state the
sharper truth plainly — it is not just a missing feedback signal, it is
unrecoverable. Three legs verified by reading before writing anything:
`recordTokens` (`src/game/reducer.ts`) is purely additive and appends nothing
to `log`; `NumberField` (`src/components/ScoreFields.tsx`) defaults `min = 0`
and clamps both its stepper and its input at `Math.max(min, …)`; `GoodsFields`
(`src/components/ScoreForms.tsx`) passes no `min` override. So the Goods form
structurally cannot produce a negative delta, and with no log row there is no
per-entry cancel to reach it either — a mis-heard token award is permanent
short of `resetScores`/`newGame`, and with Traders & Builders can flip a
majority at game end.

Docs-only, three files:

- [x] `docs/superpowers/specs/2026-08-11-voice-improvements-design.md` — the
  *Explicitly out of scope* bullet on undo affordances now distinguishes
  scoring rows (log cancel exists, unchanged) from token rows (no log entry,
  no negative delta, no undo short of a reset — accepted deliberately).
- [x] `docs/voice.md` — the auto-apply section's token paragraph now names
  the mechanism (additive `recordTokens`, no log entry, steppers clamped at
  `min = 0`) and the consequence (permanent short of a reset; can flip a
  Traders & Builders majority), not just the feedback gap it said before.
- [x] `CLAUDE.md` — the Finding-3 carve-out clause extended in place: "…no
  row, no other feedback, and — since the Goods steppers clamp at `min = 0`
  — no undo short of a reset." Kept to the same sentence; section stays dense.

No source file touched. Gate: `npm run build && npm run test:run`, both
green (336 tests, unchanged).

## Follow-up: FAB spinner + haptics (2026-08-11)

- [x] `src/haptics.ts` + `src/haptics.test.ts` — guarded `navigator.vibrate`
      wrapper. Four patterns (start / threshold / commit / error). Swallows
      everything: absent on iOS, spec'd to throw in some engines, and it runs
      inside the press-and-hold handlers, where a throw would abort the
      gesture and cost the recording. The test pins exactly that.
- [x] `VoiceButton` — orbiting-arc spinner replaces the static `…` while
      uploading/thinking; 🎙 stays at 40% underneath. `motion-safe:` so an
      endless spin is suppressed under prefers-reduced-motion (a static arc
      remains). Dimming moved off the `disabled:` variant onto a conditional
      so the *offline* case still fades while the *busy* case keeps the
      spinner legible.
- [x] Haptics wired: start + error from a status-transition effect (the mic
      lags the press by a permission round-trip, so buzzing on pointerdown
      would promise a recording the browser may refuse); threshold from the
      pointermove edge crossing, both directions; commit on release-inside,
      gated on `recording` so a sub-MIN_MS tap that sends nothing stays quiet.
- [x] Gate green: `npm run build` clean, `npm run test:run` 342/342 (25 files).
- [x] Visual check in Chrome at 414px (gate + busy temporarily forced, both
      reverted, tree clean): arc 56×56 on the rim, `spin 1s infinite`, button
      opacity 1 while busy, icon 0.4, aria-label `Разбираю…`.
      **This also closed the narrow-viewport gap: 56×56 at 414px** vs the
      80×80 measured earlier at 1728px.

Still unverified: haptics on any real device (no vibration motor was
involved), and the reduced-motion rendering of the spinner. Both are in
`docs/voice.md`'s *What's unverified*.
