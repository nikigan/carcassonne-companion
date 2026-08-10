# Voice club entitlement — progress

Plan: docs/superpowers/plans/2026-08-10-voice-club-entitlement.md
Spec: docs/superpowers/specs/2026-08-10-voice-club-entitlement-design.md

## Done
- Task 1: `voiceClubs()` + tests; `VOICE_CLUBS` secret declared; `CLUB_AUTH_LIMITER`
  binding added; `.dev.vars` created and gitignored; Worker types regenerated.

## Next
- Task 2: `Club` DO reports and enforces the entitlement.

## Notes
- `VOICE_CLUBS` must be set in production with `npx wrangler secret put VOICE_CLUBS`
  before voice works there. Unset = nobody, by design.
