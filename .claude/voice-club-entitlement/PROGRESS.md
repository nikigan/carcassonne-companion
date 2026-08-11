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
     supplemented). **Superseded 2026-08-11** — the finding about `deploy`
     failing is correct and still holds, but the response changed: rather than
     satisfy the requirement before merge, the requirement was dropped (see
     *Secret made optional*). No placeholder needed.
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
  production needs `npx wrangler secret put VOICE_CLUBS` run by hand (paste the
  comma-separated club codes) before any club can use voice. This is **no
  longer a merge blocker** — see *Secret made optional* below. Until it is run,
  voice is simply off for everyone, which is a valid shipped state.

## Follow-ups — all done (2026-08-11)

The rotate button is hidden behind `SHOW_ROTATE = false`
(`src/components/ClubModal.tsx`); see the `TODO(rotate)` there for the two fixes
it needs. The route, the hook and the recovery flow all stay live.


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

## Merged
Merged into `nikigan/voice-assistant` on 2026-08-11 as a fast-forward (22
commits, `784a047`..`1312596`), with `npm run build` and `npm run test:run`
(324 tests) green on the merged tree. Not pushed, and not merged to `main`.

## Shipped (2026-08-11)
PR #5 merged to `main` as `63a285f` (113 commits, 60 files, ~14k insertions)
and auto-deployed by Cloudflare Workers Builds — check run
`Workers Builds: carcassonne-companion` → **success**.

Deployed **dark**: `VOICE_CLUBS` was never set, so no club has voice. Verified
against `https://carcassonne.gankin.xyz` right after the deploy — `GET /` →
`200`, `POST /api/voice` (no credential) → `401`, `POST /api/voice?club=NOPE`
with a bogus bearer → `401`, `GET /api/voice` → `405`, `GET
/api/club/ZZZZZZ` → `404`. Those were the first production requests
`/api/voice` has ever served.

The successful deploy is itself the proof that dropping `secrets.required`
worked: with the declaration in place and the secret unset, this build would
have failed outright.

Still true after shipping: nothing behind the gate has run in production, and
nothing at all has been exercised in a browser.

## Secret made optional (2026-08-11, after the merge)
`VOICE_CLUBS` is no longer declared under `wrangler.jsonc`'s
`secrets.required`, so an unset secret no longer fails `wrangler deploy` — it
just means no club has voice, which `voiceClubs()` already guaranteed and
`entitlement.test.ts` already pinned as its first case. **This removes the
merge blocker:** the branch can reach `main` with the secret unset, voice
simply stays off for everyone until `npx wrangler secret put VOICE_CLUBS` is
run. No `NONE` placeholder needed any more.

Why it was required in the first place: only to get `VOICE_CLUBS` into the
generated `Env`. Wrangler's schema (`config-schema.json`, wrangler 4.105.0)
accepts *only* `required` under `secrets` — `additionalProperties: false`,
there is no optional list — so "make it optional" means removing the entry and
declaring the name by hand. New file `src/server/env.d.ts` does that
(`VOICE_CLUBS?: string`), picked up automatically since `tsconfig.worker.json`
already includes `src/server`.

Verified, not assumed:
- Both deploy-time throw sites in `wrangler-dist/cli.js` are gated on
  `config.secrets?.required` — `addRequiredSecretsInheritBindings` returns
  early on an empty list — so dropping the entry removes the failure path.
- `npx wrangler types` **with** `.dev.vars` present still emits `VOICE_CLUBS:
  string` (inferred from that file) and the regenerated output is byte-identical
  to the previously committed one; **without** `.dev.vars` it omits the member
  entirely. Both states compile with `env.d.ts` in place (`tsc -b --force`,
  exit 0 each way) — which is why the hand-written declaration is needed at
  all: CI and fresh clones have no `.dev.vars`.
- The committed `worker-configuration.d.ts` is now the no-`.dev.vars` version,
  so it matches what a clean checkout generates.
- `npm run build` and `npm run test:run` (324) green after the change.

## Still unverified in a browser (see docs/voice.md for the full list)
Nothing in this feature has been exercised through a real UI. The three club
screens added or changed here — the session-expired banner, the one-tap
re-auth field, and the mic's presence/absence across solo / unlisted-club /
entitled-club — were verified by type-checking and by reading the render
conditions, never by rendering them.

## Notes
- `VOICE_CLUBS` is set in production with `npx wrangler secret put VOICE_CLUBS`
  (comma-separated club codes), whenever voice should be turned on for a club.
  Unset = nobody, by design, and since the secret is no longer declared
  required, unset no longer blocks the deploy. See *Secret made optional*.
