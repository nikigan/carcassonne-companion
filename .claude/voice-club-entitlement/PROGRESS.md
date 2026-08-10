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
- Task 6: `useVoice` now takes a `credential: () => { code; token } | null`
  getter, mirrored into a `credentialRef` next to `getStateRef` for the same
  reason (`send` runs from a `MediaRecorder` `onstop` closed over a stale
  render). `send` reads the credential at dispatch time, bails with
  `error: 'unauthorized'` and no request when it is `null`, and otherwise
  sends `POST /api/voice?club=<CODE>` (URL-encoded) with `Authorization:
  Bearer <token>` and no `Content-Type` (FormData sets its own multipart
  boundary). `VoiceError` gained `'unauthorized' | 'locked'`, mapped from the
  new `401`/`403` branches beside the existing `429`. `VoiceButton.tsx`'s
  `errorLabel` gained the two cases; `i18n.ts` gained
  `voiceErrorUnauthorized`/`voiceErrorLocked` (en/ru). `App.tsx` passes
  `game.voiceCredential` into `useVoice` and the mic's render gate now reads
  `state.started && !state.finishedAt && game.club?.voice` — solo play and a
  club without the entitlement render no mic button at all, no locked-state
  UI. `npm run build && npm run test:run` both green. The server does not
  yet enforce anything (Task 8), and the four live checks (no mic solo, no
  mic on `OTHER-CLUB`, mic present on `TEST-CLUB`, a real spoken clip) were
  not run — they need a browser and, for the last one, spend real Workers AI
  neurons; deferred to a manual pass.

- Task 7: `scripts/voice-bench.ts` now requires `VOICE_BENCH_CLUB`/
  `VOICE_BENCH_TOKEN`, checked at module level right after `BASE` — before any
  request, so a missing credential prints usage and exits 1 rather than
  running fourteen fixtures to a wall of misses. `post()` builds the request
  URL with `new URL(...)` + `searchParams.set('club', CLUB)` (correct whether
  or not `query` already has a leading `?`) and attaches `Authorization:
  Bearer <TOKEN>` to every call. Header usage example updated to show both
  vars. Verified live: the no-credential guard fired (usage message, exit 1,
  no requests); a pinned dev server on port 5199 plus a fresh `TEST-CLUB`
  token took a single `VOICE_BENCH_ONLY=ru-01 VOICE_BENCH_ARMS=20b-low
  VOICE_BENCH_INPUT=said` run to `match=1/1` — one paid call instead of the
  brief's full 28. The full bench run (Step 5 as written) was deliberately
  skipped: the server does not enforce the credential until Task 8, so a
  green full run now would only prove "the bench still works," not that
  auth is honored — and it would need repeating after Task 8 anyway.

## Next
- Task 8: wire `authorizeVoice` into `/api/voice` so it actually refuses —
  this is also what will exercise Task 6's wire format for real, and is what
  finally proves Task 7's credential is accepted, not just sent.

## Notes
- `VOICE_CLUBS` must be set in production with `npx wrangler secret put VOICE_CLUBS`
  before voice works there. Unset = nobody, by design.
