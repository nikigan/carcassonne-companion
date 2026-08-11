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

- Task 8: `handleVoice`'s opening now runs, in order: method check; the IP rate
  limiter (`VOICE_LIMITER`, key `ip:<addr>`, unchanged in spirit but now keyed
  `ip:` rather than bare, since the key space is shared with the new
  per-club limit); read `?club=` (upper-cased) and the `Authorization: Bearer
  <token>` header, `401` if either is missing, before the body is ever read;
  `env.CLUB.getByName(code).authorizeVoice(token)` over RPC — `401` on
  `unauthorized`, `403` on `not-entitled`; a second `VOICE_LIMITER.limit`
  keyed `club:<code>` (no new binding — counters are per-key). Only after all
  of that does `request.formData()` run. Deleted the now-duplicate `const url
  = new URL(request.url)` that used to sit just above `provider`. Rewrote the
  three comments that asserted the endpoint was open: `MAX_TEXT_CHARS`'s
  doc-comment, the `LLM_ARMS` doc block's opening line, and `wrangler.jsonc`'s
  comment above the `ratelimits` array (now describes both `VOICE_LIMITER` and
  `CLUB_AUTH_LIMITER` without calling either endpoint open;
  `CLUB_AUTH_LIMITER`'s own inline comment untouched). `npm run build &&
  npm run test:run` both green. Verified live on a pinned dev server (port
  5199): all four refusals (`no-cred`, `no-token`, `bad-token` → `401`;
  `not-entitled` against a valid `OTHER-CLUB` token, which exists locally but
  is outside `VOICE_CLUBS` → `403`) and the `llm=off` success case (`200`,
  transcript echoed, `commands: []`, `meta.llm: "off"`, non-zero
  `promptChars`). Then one paid end-to-end check —
  `VOICE_BENCH_CLUB=TEST-CLUB VOICE_BENCH_TOKEN=<token> VOICE_BENCH_INPUT=said
  VOICE_BENCH_ARMS=20b-low VOICE_BENCH_ONLY=ru-01 npm run voice:bench` against
  the same pinned server — `match=1/1`, proving an authenticated caller gets
  all the way through the gate to a real extraction call.

- Task 9: documentation. Added an *Access* section to `docs/voice.md` (entitlement
  model, request shape, `handleVoice`'s order of operations, both rate limiters
  and their key choices, rotation, the bench's env vars) and renumbered/expanded
  the Worker-endpoint section's order-of-operations list and status codes
  (`401`/`403` were missing) to match. Recorded three facts this work discovered
  in the *What's unverified* list, as a new "Resolved" bullet: `"secrets": {
  "required": [...] }` does generate `VOICE_CLUBS: string` in
  `worker-configuration.d.ts` under wrangler 4.105.0 (no hand-written
  `src/env.d.ts` needed), that same file had already drifted before this work
  touched it (`VOICE_STT` still typed as `"nova3"`) and `npx wrangler types`
  isn't wired into `npm run build`, and Cloudflare Rate Limiting bindings — unlike
  the `AI` binding sitting next to them — **are** enforced under local
  `wrangler dev`, which the existing "Workers AI has no local emulation" note
  invites the wrong assumption about. Added three new still-unverified items,
  unsoftened: no browser has confirmed the mic button's render gate (solo → no
  mic, an unlisted club → no mic, an entitled club → mic present — none run);
  no clip has been spoken through the gated endpoint (only an authenticated
  `text=` `200` and one `match=1/1` bench call are proven); and the
  two-browser-profile rotation UI test has not been run (only the endpoint's
  `401`-after-rotation behavior was checked, by curl). Corrected `CLAUDE.md`'s
  "Voice assistant" section (the endpoint is no longer open; the mic's render
  gate has a third condition; named `src/server/entitlement.ts` + its test,
  `authorizeVoice`, the rotate route, `CLUB_AUTH_LIMITER`, `VOICE_CLUBS`) and its
  "Clubs" section (rotation, the auth rate limit). Set the spec's status line to
  `implemented 2026-08-10`. `npm run build && npm run test:run` both green.

- Final fix wave (whole-branch review, after Task 9): three findings, all
  gaps in the plan rather than in any single task's execution.
  1. **Docs correction.** `wrangler.jsonc`, `CLAUDE.md`, the design spec, and
     `docs/voice.md` all claimed a missing `secrets.required` entry merely
     *warns* at deploy. Verified against wrangler 4.105.0
     (`wrangler-dist/cli.js` has two throw sites for `The following required
     secrets have not been set:`) that it **fails** `wrangler deploy`
     outright — only local dev degrades to a warning. Since `main`
     auto-deploys via Cloudflare Workers Builds, `VOICE_CLUBS` must be set
     with `npx wrangler secret put VOICE_CLUBS` **before** this branch
     merges, not merely "before voice works." Documented the
     `VOICE_CLUBS=NONE` placeholder as the way to keep voice off without
     blocking deploys (see the corrected "Next"/"Notes" below — the old
     wording here was itself wrong and has been replaced, not just
     supplemented).
  2. **Rotation recovery UI.** `ClubModal.tsx`'s `ClubContent` (rendered for
     every device with a cached club, which is exactly the device a rotation
     leaves behind) had no error line and no way back in — `clubSessionExpired`
     was unreachable. Lifted `errText` to module scope (one `Record<ErrKey,
     string>`, shared with `AuthForms`); `ClubContent` now shows that error
     line always, and, only when the error is `clubSessionExpired`, a password
     field + confirm button that calls `onJoin(club.code, password)` — the
     code comes from the cached club, never retyped. Added
     `disabled={props.busy}` to the rotate and leave buttons (a double-click
     on rotate previously fired two overlapping requests). New i18n keys
     `clubReauthHeading`/`clubReauthButton`, en+ru.
  3. **Mount refresh.** `active.voice` was cached and only updated by
     create/join/rotate/a write or opening the club menu, so a club newly
     added to `VOICE_CLUBS` stayed invisible to an already-joined member
     until they happened to open that screen. `useClub.ts` now calls
     `refresh()` once on mount (via a `useRef` guard, safe under
     `<StrictMode>`'s dev double-invoke) when a club is cached; a failed
     background refresh (the common case: this is an offline-capable PWA)
     calls `clearError()` immediately so it can never pop a banner the user
     didn't ask for.
  `npm run build && npm run test:run` both green. Verified live on a pinned
  dev server (port 5199): `GET /api/club/TEST-CLUB` with the latest known
  token returns `voice: true` — the exact request the mount refresh issues.
  Full report: `.superpowers/sdd/2026-08-10-voice-club-entitlement/final-fix-report.md`.

## Next
- No further tasks in this plan — the final fix wave above closes it out.
- **Outstanding, manual, deliberately not part of this or any commit:**
  production still needs `npx wrangler secret put VOICE_CLUBS` run by hand
  (paste the comma-separated club codes) **before this branch merges** — a
  missing required secret fails `wrangler deploy` for the whole app, it does
  not just leave voice off. If voice should stay off at first without
  blocking deploys, set it to a placeholder matching no club, e.g. `NONE`.

## The rotate button is hidden (2026-08-11)

`SHOW_ROTATE = false` in `src/components/ClubModal.tsx` — the control is built,
wired and server-verified, but not rendered. Two reasons, both in the comment
beside the flag: a successful rotation is **silent** (only failures surface, via
the error line), and the label "Sign out other devices" understates it, since a
club-wide token also signs out other *people* (the confirm text is accurate; the
label is what gets read first). Flip the flag once those are fixed.

Nothing else is gated: `POST /api/club/<code>/rotate`, `useClub.rotateToken`, and
the `clubSessionExpired` recovery block all remain live, so a token rotated by
any other means still lands a member in the re-auth flow correctly.

## Follow-ups — all done (2026-08-11)

The parked mount-refresh race is **fixed**, along with every Minor the final
whole-branch review had triaged as "fine to carry". Four commits:

- **`293e664`** — the mount-refresh race. `authedFetch` gained an internal
  `quiet` parameter that suppresses only its `setError` calls; the mount effect
  uses it and no longer set-then-clears, so a late-resolving background refresh
  can no longer wipe a `clubSessionExpired` a concurrent user action produced
  (which also unmounted the re-auth field mid-typing). A successful quiet call
  still persists the fresh view — folding `voice` into the cache is the whole
  point of the mount refresh — and `refresh()` keeps its public signature and
  its error-setting behaviour, which is what makes the recovery banner reachable
  when the user opens the club menu. `quiet` is not on the `UseClub` interface.
- **`a3d93e0`** — four server items. Club **creation** was hashing a password
  with no limiter while `/auth` had one: the same 100k PBKDF2 iterations, equally
  unauthenticated. Both password doors now share one `auth:<code>` budget, since
  what needs bounding is total PBKDF2 spend against a code. `createClub` gained a
  `429` branch reusing `clubRateLimited`. The club check now **fails closed** on a
  throw (logs, `502`) while the limiters **fail open** (log and proceed) — the
  check is the boundary, the limiters are cost guardrails, and both directions are
  argued in comments. `rotate` rejects extra path segments like `auth` already
  did, and `index.ts` parses the pathname once.
- **`3d50955`** — `docs/clubs.md` brought back in line with the club API
  (`/rotate`, the limiter on both doors, `ClubView.voice`, the changed hook
  surface, the quiet refresh), plus `maxLength={64}` on the club-code input so an
  over-long code cannot be created into a state where everything works except the
  microphone, and a stale fixture count corrected to the measured fourteen.
- **`66bf781`** — review corrections. `docs/clubs.md` had claimed the club
  limiter *predates* `VOICE_LIMITER`; it is the reverse (`f530980` precedes
  `784a047`) and the limiter exists *because* a club password buys GPU time, so a
  maintainer removing voice would have kept it for a reason that was never true.
  Two comments claimed every create hashes a password, when a create against an
  existing club returns `409` before `hashPassword` — so a rejected create spends
  a limiter slot for free, which makes stalling a club's joins cheaper than the
  PBKDF2 framing implied. `limiterAllows`'s fail-open direction is now pinned by
  three unit tests (suite 321 → 324).

Reviewed by a fresh agent across all four; no Critical, and the only Important
was the false provenance claim, fixed in `66bf781`.

## Still unverified in a browser (see docs/voice.md for the full list)
Nothing in this feature has been exercised through a real UI. The three club
screens added or changed here — the session-expired banner, the one-tap
re-auth field, and the mic's presence/absence across solo / unlisted-club /
entitled-club — were verified by type-checking and by reading the render
conditions, never by rendering them.

## Notes
- `VOICE_CLUBS` must be set in production with `npx wrangler secret put VOICE_CLUBS`
  **before merge** — a missing required secret fails the deploy, it does not
  warn. Unset = nobody, by design, but unset also means the deploy itself
  fails once `secrets.required` names it. Use `NONE` as a safe placeholder if
  voice should stay off at first.
