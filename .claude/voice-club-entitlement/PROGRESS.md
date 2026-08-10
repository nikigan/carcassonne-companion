# Voice club entitlement — progress

Plan: docs/superpowers/plans/2026-08-10-voice-club-entitlement.md
Spec: docs/superpowers/specs/2026-08-10-voice-club-entitlement-design.md

## Done
- Task 1: `voiceClubs()` + tests; `VOICE_CLUBS` secret declared; `CLUB_AUTH_LIMITER`
  binding added; `.dev.vars` created and gitignored; Worker types regenerated.
- Task 2: `ClubView.voice` added; `Club` DO gained `matchesToken`/`entitled`
  private helpers, a rewritten `authed` that calls `matchesToken`, `view().voice`,
  and the `authorizeVoice(token): Promise<VoiceAuth>` RPC method. Client cache
  (`ActiveClub.voice?`) and the four `useClub.ts` call sites (`createClub`,
  `joinClub`, `authedFetch`, the `club` projection) carry the flag through,
  `?? false` fail-closed on a pre-voice cache. Verified live against a dev
  server: `TEST-CLUB` → `voice: true`, `OTHER-CLUB` → `voice: false`.
- Task 3: `POST /api/club/<code>/rotate` added to `Club.fetch`, behind `authed`,
  immediately after the `GET` handler. Mints a fresh `writeToken` via
  `randomToken()`, persists, returns `{ token, club }`. Verified live: rotating
  with the current token returns a new one, the old token then 401s, the new
  token 200s, and `/auth` with the password now returns the newly minted token.
- Task 4: the router in `src/server/index.ts` now checks `env.CLUB_AUTH_LIMITER`
  (keyed on `auth:<CODE>`, not IP) for `POST .../auth` before forwarding to the
  `Club` DO, returning `429 { error: 'rate limited' }` on trip. Client:
  `useClub.ts`'s `ErrKey` gained `clubRateLimited` and `joinClub` maps a `429`
  response to it; `i18n.ts` gained the `clubRateLimited` string (en/ru);
  `ClubModal.tsx`'s `ErrKey` union and `errText` map extended to match.
  Verified live: twelve `POST /auth` with a wrong password against `TEST-CLUB`
  on a pinned dev port produced `401 401 401 401 401 401 401 401 401 429 429
  429` (the limiter is enforced in local `wrangler dev`/vite-plugin
  emulation), and a correct password 200s again after the 60s window clears.
- Task 5: client plumbing for rotation and a stale token. `useClub.ts`'s
  `ErrKey` gained `clubSessionExpired`; `authedFetch` now maps a `401` to it
  and specifically does not clear the cached club. Added `rotateToken()`
  (mints via `POST .../rotate`, persists the new token + refreshed view — does
  not reuse `authedFetch`, since that keeps the old token) and
  `voiceCredential()` (a getter over the ref returning `{ code, token }` or
  `null` for an un-entitled club, read by Task 6's `useVoice`). Both
  threaded through `useGame` as `rotateClubToken`/`voiceCredential`.
  `ClubModal.tsx` gained a "Sign out other devices" button (secondary
  styling, above the destructive leave button) and the matching error copy;
  `App.tsx` wires it to `game.rotateClubToken`. `i18n.ts` gained
  `clubSessionExpired`/`rotateClubToken`/`rotateClubTokenConfirm` (en/ru).
  Verified live on a pinned dev port: rotating `TEST-CLUB`'s token returned a
  new one, the superseded token then 401s a club read, and the new token
  200s. The two-profile browser check (join in two profiles, rotate in one,
  watch the other report a stale session) was not run — needs a manual pass.

## Next
- Task 6: wire the voice button to `voiceCredential()`.
- Task 8: wire `authorizeVoice` into `/api/voice` so it actually refuses.

## Notes
- `VOICE_CLUBS` must be set in production with `npx wrangler secret put VOICE_CLUBS`
  before voice works there. Unset = nobody, by design.
