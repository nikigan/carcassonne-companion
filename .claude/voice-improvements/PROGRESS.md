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
- [ ] Task 7 — docs + manual verification pass

## Notes

Nothing here spends Workers AI time — no clip is ever sent by these changes.
Voice is dark in production (`VOICE_CLUBS` unset) and the button needs
`game.club?.voice`, so seeing any of this in a browser needs that gate
temporarily forced open under `npm run dev`.
