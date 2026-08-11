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
