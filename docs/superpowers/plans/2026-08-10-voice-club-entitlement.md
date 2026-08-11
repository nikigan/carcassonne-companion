# Voice Club Entitlement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/api/voice` refuse every caller who is not holding the current write token of a club named in a `VOICE_CLUBS` secret.

**Architecture:** Voice becomes a capability of the existing club system rather than a new identity system. The `Club` Durable Object already holds a shared `writeToken`; it gains an `authorizeVoice(token)` RPC method that also checks its own code against an allow-list secret, and reports the same fact as `voice: boolean` on the client-facing `ClubView` so the UI knows whether to render the mic. `handleVoice` calls that RPC before it buffers the request body. Two hardening changes travel with it: a rate limit on club password auth, and a write-token rotation endpoint.

**Tech Stack:** Cloudflare Workers + Durable Objects (SQLite), Workers AI bindings, Rate Limiting bindings, React 19 + TypeScript, Vitest.

Spec: [`docs/superpowers/specs/2026-08-10-voice-club-entitlement-design.md`](../specs/2026-08-10-voice-club-entitlement-design.md)

## Global Constraints

- **The gate before every commit is `npm run build` (tsc -b + vite build) AND `npm run test:run` green.** No linter is configured; these two are the whole gate.
- **Every user-facing string needs both `en` and `ru`** in `src/i18n.ts`. The `Strings` interface makes this a type error if you skip one. Russian uses official Carcassonne rulebook terms.
- **Fail closed.** An unset or empty `VOICE_CLUBS` means *no club has voice*. Never the inverse.
- **Workers AI has no local emulation.** `npm run dev` bills the real account for any request that reaches STT or the LLM. Every verification step below that returns a `200` from `/api/voice` costs real money — the `401`/`403` checks do not, which is why they come first.
- **Never mention Claude, AI assistance, or yourself in commit messages, comments, or code.**
- After each task, update `.claude/voice-club-entitlement/PROGRESS.md` (created in Task 1) with what landed and what is next.
- Use the existing semantic Tailwind tokens (`bg-surface`, `text-fg`, `border-line/N`, `bg-overlay/N`) for any new markup — never raw `bg-gray-*` or `text-white` for neutrals.
- Commit after each task. Do not create PRs.

## File Structure

| File | Responsibility | Task |
| --- | --- | --- |
| `wrangler.jsonc` | declare the `VOICE_CLUBS` secret name + the `CLUB_AUTH_LIMITER` binding | 1 |
| `.dev.vars` (new, gitignored) | local value of `VOICE_CLUBS` | 1 |
| `src/server/entitlement.ts` (new) | pure: parse the allow-list secret, fail closed | 1 |
| `src/server/entitlement.test.ts` (new) | the fail-closed invariant | 1 |
| `src/server/club.ts` | token comparison in one place, entitlement, `authorizeVoice` RPC, rotation | 2, 3 |
| `src/types.ts` | `ClubView.voice` | 2 |
| `src/useClub.ts` | cache the flag, rotate, distinguish a stale token, expose the voice credential | 2, 5 |
| `src/server/index.ts` | rate-limit club auth before it reaches the DO | 4 |
| `src/useGame.ts` | pass the new club members through | 5 |
| `src/components/ClubModal.tsx` | the rotate control + the two new error strings | 5 |
| `src/i18n.ts` | new keys, `en` + `ru` | 4, 5, 6 |
| `src/useVoice.ts` | send the credential, read `401`/`403` | 6 |
| `src/components/VoiceButton.tsx` | labels for the two new failures | 6 |
| `src/App.tsx` | render the mic only for an entitled club | 6 |
| `scripts/voice-bench.ts` | authenticate, or refuse to run | 7 |
| `src/server/voice.ts` | enforce the gate; fix the comments that claim the endpoint is open | 8 |
| `docs/voice.md`, `CLAUDE.md` | document the access model | 9 |

---

### Task 1: Config and the fail-closed allow-list

**Files:**
- Create: `src/server/entitlement.ts`
- Test: `src/server/entitlement.test.ts`
- Create: `.dev.vars`
- Create: `.claude/voice-club-entitlement/PROGRESS.md`
- Modify: `wrangler.jsonc` (the `ratelimits` array, and a new `secrets` block)
- Modify: `.gitignore`
- Regenerate: `worker-configuration.d.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `voiceClubs(raw: string | undefined): Set<string>` from `src/server/entitlement.ts`. `Env.VOICE_CLUBS: string` and `Env.CLUB_AUTH_LIMITER: RateLimit` become available to Tasks 2 and 4.

- [ ] **Step 1: Write the failing test**

Create `src/server/entitlement.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { voiceClubs } from './entitlement'

describe('voiceClubs', () => {
  // The invariant that matters: getting this backwards opens a paid endpoint
  // to everyone and looks exactly like working software.
  it('is empty when the secret is unset', () => {
    expect(voiceClubs(undefined).size).toBe(0)
  })

  it('is empty for an empty, whitespace, or comma-only secret', () => {
    expect(voiceClubs('').size).toBe(0)
    expect(voiceClubs('   ').size).toBe(0)
    expect(voiceClubs(',,').size).toBe(0)
  })

  it('trims and upper-cases every code', () => {
    expect(voiceClubs(' friday-knights , other ')).toEqual(
      new Set(['FRIDAY-KNIGHTS', 'OTHER']),
    )
  })

  it('drops empty entries between commas', () => {
    expect(voiceClubs('a,,b')).toEqual(new Set(['A', 'B']))
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/server/entitlement.test.ts`
Expected: FAIL — `Failed to resolve import "./entitlement"`.

- [ ] **Step 3: Write the implementation**

Create `src/server/entitlement.ts`:

```ts
/**
 * Which clubs may spend Workers AI time on /api/voice.
 *
 * Read from the `VOICE_CLUBS` secret — a comma-separated list of club codes —
 * on every call rather than cached, so removing a code takes effect on the next
 * request instead of on the next eviction.
 *
 * FAIL CLOSED: unset, empty, or all separators means NOBODY. The inverse
 * default is the one mistake here that spends real money while looking exactly
 * like success, so it is the case with a test.
 */
export function voiceClubs(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((code) => code.trim().toUpperCase())
      .filter(Boolean),
  )
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/server/entitlement.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Declare the secret and the new limiter in `wrangler.jsonc`**

Add a `secrets` block after the `vars` block. Declaring the *name* (never the value) is what gets it validated and typed:

> **Superseded 2026-08-11 — do not restore this block.** It was added as written, then removed: a required-but-unset secret *fails* `wrangler deploy` (it does not warn, as the comment below claims), which on an auto-deploying `main` lets an optional feature break deploys of the whole app. `voiceClubs()` already fails closed on `undefined`, so the requirement guarded nothing. The name is now declared by the committed `src/server/env.d.ts` instead. See `.claude/voice-club-entitlement/PROGRESS.md`, *Secret made optional*.

```jsonc
  // Which club codes may use /api/voice, comma-separated — e.g.
  // "FRIDAY-KNIGHTS,SUNDAY-ABBOTS". The NAME is declared here so it is
  // type-generated and a missing secret warns at deploy; the VALUE is set with
  // `npx wrangler secret put VOICE_CLUBS` and never enters git.
  //
  // Unset means NO club has voice. See src/server/entitlement.ts.
  "secrets": { "required": ["VOICE_CLUBS"] },
```

Then extend the existing `ratelimits` array with a second entry (keep `VOICE_LIMITER` exactly as it is):

```jsonc
  "ratelimits": [
    { "name": "VOICE_LIMITER", "namespace_id": "1001", "simple": { "limit": 30, "period": 60 } },
    // Club password auth. A separate namespace_id, so it keeps its own
    // counters: once the club password buys GPU time, guessing it is worth
    // someone's while, and each guess costs the DO 100k PBKDF2 iterations.
    { "name": "CLUB_AUTH_LIMITER", "namespace_id": "1002", "simple": { "limit": 10, "period": 60 } }
  ],
```

- [ ] **Step 6: Create `.dev.vars` and gitignore it**

`.dev.vars` (this is the local-dev value; `wrangler dev` and the vite plugin read it):

```
VOICE_CLUBS=TEST-CLUB
```

Append to `.gitignore` — the existing `*.local` pattern does **not** match `.dev.vars`:

```
# Local secret values for `wrangler dev` (VOICE_CLUBS). Never committed.
.dev.vars
```

- [ ] **Step 7: Regenerate the Worker types**

Run: `npx wrangler types`

Expected: `worker-configuration.d.ts` now contains `VOICE_CLUBS: string;` and `CLUB_AUTH_LIMITER: RateLimit;`.

Two things to check rather than assume:

1. If `VOICE_CLUBS` is **absent** from the generated file, this wrangler (^4.105.0) does not type `secrets.required`. Fall back to a hand-written declaration — create `src/env.d.ts` with:
   ```ts
   // `secrets.required` in wrangler.jsonc did not produce this type, so declare
   // it by hand. Declaration merging, so it survives `wrangler types`.
   declare global {
     interface Env { VOICE_CLUBS: string }
   }
   export {}
   ```
2. The regenerated file will also change `VOICE_STT: "nova3"` to `VOICE_STT: "whisper"`. That is a pre-existing drift being corrected — the committed types were stale against `wrangler.jsonc`. Commit it; do not revert it.

- [ ] **Step 8: Create the progress file**

`.claude/voice-club-entitlement/PROGRESS.md`:

```markdown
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
```

- [ ] **Step 9: Verify the full gate and commit**

Run: `npm run build && npm run test:run`
Expected: both green.

```bash
git add src/server/entitlement.ts src/server/entitlement.test.ts wrangler.jsonc \
  .gitignore worker-configuration.d.ts .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Add the voice allow-list, closed by default

An unset VOICE_CLUBS means no club has voice rather than every club, so
the test for the empty cases is the point of the module."
```

(`.dev.vars` is gitignored and must not appear in the commit.)

---

### Task 2: The club reports and can answer for its entitlement

**Files:**
- Modify: `src/server/club.ts`
- Modify: `src/types.ts` (the `ClubView` interface, ~line 167)
- Modify: `src/useClub.ts` (`ActiveClub`, `createClub`, `joinClub`, `authedFetch`, the `club` projection)

**Interfaces:**
- Consumes: `voiceClubs()` from Task 1.
- Produces: `export type VoiceAuth = 'ok' | 'unauthorized' | 'not-entitled'` and `Club.authorizeVoice(token: string): Promise<VoiceAuth>` (used by Task 8); `ClubView.voice: boolean` (used by Tasks 5 and 6).

`authorizeVoice` is an RPC method, not an HTTP route, so it cannot be curl'd. This task's observable deliverable is `voice` appearing in the club view; the RPC is exercised in Task 8.

- [ ] **Step 1: Add `voice` to the client-facing projection**

In `src/types.ts`, extend `ClubView`:

```ts
/** The client-facing projection of a club (never carries hashes or the token). */
export interface ClubView {
  code: string
  name: string
  roster: RosterPlayer[]
  history: FinishedGame[]
  /** Whether this club may use /api/voice. Computed by the DO from the
   *  VOICE_CLUBS secret — the client renders the mic on this and nothing else. */
  voice: boolean
}
```

- [ ] **Step 2: Run the build to see every place that breaks**

Run: `npm run build`
Expected: FAIL — `src/useClub.ts` no longer satisfies `ClubView` (the `club` projection near line 126 is missing `voice`). That list is the work for Steps 3–5.

- [ ] **Step 3: Teach the DO about tokens and entitlement**

In `src/server/club.ts`, add the import and the exported type at the top:

```ts
import { voiceClubs } from './entitlement'

/** Why a voice request was allowed or refused. Three-way rather than a boolean:
 *  "your token is stale" and "your club isn't on the list" need different words
 *  from the UI, and conflating them sends a player off to re-enter a password
 *  that was never the problem. */
export type VoiceAuth = 'ok' | 'unauthorized' | 'not-entitled'
```

Add two private helpers and rewrite `authed` to use the first, so the token comparison exists in exactly one place:

```ts
  /** The one place the write-token comparison lives. */
  private matchesToken(token: string): boolean {
    return this.data.writeToken !== '' && token === this.data.writeToken
  }

  /** Whether this club is on the VOICE_CLUBS allow-list. Read per call, so
   *  removing a code takes effect on the next request rather than on the next
   *  eviction of this object. */
  private entitled(): boolean {
    return this.data.code !== '' && voiceClubs(this.env.VOICE_CLUBS).has(this.data.code)
  }

  private authed(request: Request): boolean {
    const m = (request.headers.get('Authorization') ?? '').match(/^Bearer (.+)$/)
    return m ? this.matchesToken(m[1]) : false
  }
```

Extend `view()`:

```ts
  private view(): ClubView {
    return {
      code: this.data.code,
      name: this.data.name,
      roster: this.data.roster,
      history: this.data.history,
      voice: this.entitled(),
    }
  }
```

- [ ] **Step 4: Add the RPC method**

Still in `src/server/club.ts`, as a public method on the class (put it directly above `fetch`):

```ts
  /**
   * Whether this caller may spend Workers AI time. Called by `handleVoice`
   * over RPC on every voice request — one round trip against 1–3s of GPU, in
   * exchange for revocation that takes effect immediately.
   */
  async authorizeVoice(token: string): Promise<VoiceAuth> {
    if (!this.matchesToken(token)) return 'unauthorized'
    return this.entitled() ? 'ok' : 'not-entitled'
  }
```

- [ ] **Step 5: Cache the flag on the client**

In `src/useClub.ts`, add the field to `ActiveClub` — **optional**, because saves written before this change exist in `localStorage`:

```ts
export interface ActiveClub {
  code: string
  name: string
  token: string
  roster: RosterPlayer[]
  history: FinishedGame[]
  /** Optional on purpose: a cache written before voice existed has no value
   *  here, and `?? false` below fails it closed until the next refresh. */
  voice?: boolean
}
```

In `createClub`, add `voice` to the `persist` call:

```ts
      persist({ code: data.club.code, name: data.club.name, token: data.token, roster: data.club.roster, history: data.club.history, voice: data.club.voice })
```

The same addition in `joinClub`:

```ts
      persist({ code: data.club.code, name: data.club.name, token: data.token, roster: data.club.roster, history: data.club.history, voice: data.club.voice })
```

And in `authedFetch`, which folds a fresh view into the cache:

```ts
      persist({ ...a, name: data.club.name, roster: data.club.roster, history: data.club.history, voice: data.club.voice })
```

Finally the projection near line 126 — `?? false` is the fail-closed bridge from a pre-voice cache:

```ts
  const club: ClubView | null = active
    ? {
      code: active.code, name: active.name,
      roster: active.roster, history: active.history,
      voice: active.voice ?? false,
    }
    : null
```

- [ ] **Step 6: Verify the build and the suite**

Run: `npm run build && npm run test:run`
Expected: both green.

- [ ] **Step 7: Verify the flag end to end against a dev server**

In terminal 1: `npm run dev`

In terminal 2 — the entitled club (`TEST-CLUB` is what `.dev.vars` lists):

```bash
curl -s -X POST http://localhost:5173/api/club/TEST-CLUB \
  -H 'Content-Type: application/json' -d '{"name":"Test","password":"pw"}' | jq '.club.voice, .token'
```
Expected: `true`, then a base64 token. Save that token — later tasks reuse it.

Now a club that is *not* on the list:

```bash
curl -s -X POST http://localhost:5173/api/club/OTHER-CLUB \
  -H 'Content-Type: application/json' -d '{"name":"Other","password":"pw"}' | jq '.club.voice'
```
Expected: `false`.

(Drop `| jq` if you don't have it — the raw JSON is readable.)

- [ ] **Step 8: Update PROGRESS.md and commit**

```bash
git add src/server/club.ts src/types.ts src/useClub.ts .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Let a club answer for its own voice entitlement

The write-token comparison moves into one private helper so the new RPC
and the existing header check cannot drift, and the view reports the flag
so the client has one source of truth for whether to show the mic."
```

---

### Task 3: Write-token rotation

**Files:**
- Modify: `src/server/club.ts` (a new sub-route inside `fetch`)

**Interfaces:**
- Consumes: `matchesToken`/`view` from Task 2, `randomToken()` from `src/server/crypto.ts` (already imported by this file).
- Produces: `POST /api/club/<code>/rotate` → `{ token: string, club: ClubView }`, consumed by Task 5's `rotateToken()`.

- [ ] **Step 1: Add the route**

In `src/server/club.ts`, immediately after the `GET` handler (`if (request.method === 'GET' && sub.length === 0)`) and therefore already behind the `authed(request)` gate:

```ts
    // ROTATE the write token — the recovery path for a leaked one. Every other
    // device's stored token dies immediately and the club password lets it back
    // in.
    //
    // Any member holding the current token may do this, because clubs have no
    // owner. Deliberate: the blast radius is one re-entry of a password those
    // members already know. Revisit if clubs ever grow roles.
    if (request.method === 'POST' && sub[0] === 'rotate') {
      this.data = { ...this.data, writeToken: randomToken() }
      this.persist()
      return Response.json({ token: this.data.writeToken, club: this.view() })
    }
```

- [ ] **Step 2: Verify the build**

Run: `npm run build`
Expected: green.

- [ ] **Step 3: Verify rotation against a dev server**

With `npm run dev` running, using `$TOK` from Task 2 Step 7 (or create the club again if the DO was wiped):

```bash
TOK='<token from task 2>'
# Rotating with the current token succeeds and returns a different token.
NEW=$(curl -s -X POST http://localhost:5173/api/club/TEST-CLUB/rotate \
  -H "Authorization: Bearer $TOK" | jq -r '.token')
echo "$NEW"

# The old token is now dead.
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5173/api/club/TEST-CLUB \
  -H "Authorization: Bearer $TOK"
# Expected: 401

# The new one works.
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5173/api/club/TEST-CLUB \
  -H "Authorization: Bearer $NEW"
# Expected: 200

# The password still gets you a token — the one just minted.
curl -s -X POST http://localhost:5173/api/club/TEST-CLUB/auth \
  -H 'Content-Type: application/json' -d '{"password":"pw"}' | jq -r '.token'
# Expected: the same value as $NEW
```

- [ ] **Step 4: Update PROGRESS.md and commit**

```bash
git add src/server/club.ts .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Add club write-token rotation

A leaked token had no recovery short of recreating the club. Any member
can rotate, since clubs have no owner — the cost is that everyone else
re-enters a password they already know."
```

---

### Task 4: Rate-limit club password auth

**Files:**
- Modify: `src/server/index.ts` (the club route in the default export, ~line 157)
- Modify: `src/useClub.ts` (`joinClub` — a `429` branch)
- Modify: `src/i18n.ts` (one new key, `en` + `ru`)
- Modify: `src/components/ClubModal.tsx` (the `ErrKey` union and the error map, lines 7 and 69–72)

**Interfaces:**
- Consumes: `Env.CLUB_AUTH_LIMITER` from Task 1.
- Produces: `429 { error: 'rate limited' }` from `POST /api/club/<code>/auth`; the `clubRateLimited` error key.

- [ ] **Step 1: Enforce the limit in the router**

In `src/server/index.ts`, replace the one-line club route:

```ts
    const club = url.pathname.match(/^\/api\/club\/([A-Za-z0-9-]+)(?:\/.*)?$/)
    if (club) return env.CLUB.getByName(club[1].toUpperCase()).fetch(request)
```

with:

```ts
    const club = url.pathname.match(/^\/api\/club\/([A-Za-z0-9-]+)(?:\/.*)?$/)
    if (club) {
      const code = club[1].toUpperCase()
      // Password guessing buys GPU time now that a club password is what
      // unlocks /api/voice, so cap it BEFORE the DO spends 100k PBKDF2
      // iterations on a guess (src/server/crypto.ts).
      //
      // Keyed on the CLUB CODE, not the IP: a distributed guesser walks
      // straight through an IP key, and what needs protecting is this club's
      // password and this object's CPU. The cost of that choice, accepted: a
      // stranger can spend the budget and stall legitimate joins for up to a
      // minute.
      // Parsed the same way the Club DO parses it (`sub[0] === 'auth'` over
      // split('/').filter(Boolean)), NOT with a pathname suffix test: a
      // trailing slash makes `endsWith('/auth')` false while the DO still
      // treats the request as a full password verification, which would skip
      // this limiter on exactly the request it exists to cap.
      const parts = url.pathname.split('/').filter(Boolean)
      if (request.method === 'POST' && parts[3] === 'auth') {
        const { success } = await env.CLUB_AUTH_LIMITER.limit({ key: `auth:${code}` })
        if (!success) return Response.json({ error: 'rate limited' }, { status: 429 })
      }
      return env.CLUB.getByName(code).fetch(request)
    }
```

- [ ] **Step 2: Give the client words for it**

In `src/useClub.ts`, extend the `ErrKey` union:

```ts
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubRateLimited' | 'clubError'
```

and add the branch in `joinClub`, above the existing `!res.ok` catch-all:

```ts
      if (res.status === 404) { setError('clubNotFound' as ErrKey); return false }
      if (res.status === 401) { setError('wrongPassword' as ErrKey); return false }
      if (res.status === 429) { setError('clubRateLimited' as ErrKey); return false }
      if (!res.ok) { setError('clubError' as ErrKey); return false }
```

Without this, ten wrong passwords in a row produce "Couldn't reach the club" — which sends the player to check their connection instead of waiting a minute.

- [ ] **Step 3: Add the string in both languages**

In `src/i18n.ts`, add to the `Strings` interface next to `clubNotFound` (~line 239):

```ts
  clubRateLimited: string
```

In the `en` table, next to `clubNotFound`:

```ts
  clubRateLimited: 'Too many attempts — wait a minute and try again.',
```

In the `ru` table:

```ts
  clubRateLimited: 'Слишком много попыток — подождите минуту.',
```

- [ ] **Step 4: Map it in the modal**

In `src/components/ClubModal.tsx` line 7:

```ts
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubRateLimited' | 'clubError'
```

and in `AuthForms`'s `errText` map (~line 69):

```ts
    const map: Record<ErrKey, string> = {
      clubCodeTaken: t.clubCodeTaken, clubNotFound: t.clubNotFound, wrongPassword: t.wrongPassword,
      clubRateLimited: t.clubRateLimited, clubError: t.clubError,
    }
```

- [ ] **Step 5: Verify the build and the suite**

Run: `npm run build && npm run test:run`
Expected: both green.

- [ ] **Step 6: Verify the limit trips**

With `npm run dev` running:

```bash
for i in $(seq 1 12); do
  printf '%s ' "$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    http://localhost:5173/api/club/TEST-CLUB/auth \
    -H 'Content-Type: application/json' -d '{"password":"wrong"}')"
done; echo
```
Expected: a run of `401`s, then `429`s once the tenth attempt in the window is past. Rate-limit counters are eventually consistent, so the exact changeover index may vary by one or two — the `429` appearing at all is the pass condition.

Then confirm a correct password still works after the window (wait ~60s):

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:5173/api/club/TEST-CLUB/auth \
  -H 'Content-Type: application/json' -d '{"password":"pw"}'
# Expected: 200
```

- [ ] **Step 7: Update PROGRESS.md and commit**

```bash
git add src/server/index.ts src/useClub.ts src/i18n.ts src/components/ClubModal.tsx \
  .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Cap club password guesses before they reach the object

Keyed on the club code rather than the IP: a distributed guesser ignores
an IP key, and each guess costs the object 100k PBKDF2 iterations. The
trade is that a stranger can stall one club's joins for a minute."
```

---

### Task 5: Client club plumbing — the flag, rotation, and a stale token

**Files:**
- Modify: `src/useClub.ts` (`UseClub` interface, `authedFetch`, new `rotateToken`, new `voiceCredential`, the return object)
- Modify: `src/useGame.ts` (the returned object, ~line 130–140)
- Modify: `src/components/ClubModal.tsx` (`Props`, `ClubContent`'s footer, the error map)
- Modify: `src/App.tsx` (the `ClubModal` call site, ~line 336)
- Modify: `src/i18n.ts` (three new keys, `en` + `ru`)

**Interfaces:**
- Consumes: `POST …/rotate` from Task 3; `ClubView.voice` from Task 2.
- Produces: `UseClub.rotateToken(): Promise<boolean>` and `UseClub.voiceCredential(): { code: string; token: string } | null`, re-exported from `useGame` as `rotateClubToken` and `voiceCredential` — Task 6 consumes the latter.

- [ ] **Step 1: Add the two new error keys and the strings**

In `src/useClub.ts`, extend `ErrKey` again:

```ts
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubRateLimited' | 'clubSessionExpired' | 'clubError'
```

In `src/i18n.ts`, add to the `Strings` interface (near the other club keys):

```ts
  clubSessionExpired: string
  rotateClubToken: string
  rotateClubTokenConfirm: string
```

`en`:

```ts
  clubSessionExpired: 'Your club session expired — enter the password again.',
  rotateClubToken: 'Sign out other devices',
  rotateClubTokenConfirm: 'Everyone else will have to enter the club password again. Continue?',
```

`ru`:

```ts
  clubSessionExpired: 'Сессия клуба истекла — введите пароль клуба заново.',
  rotateClubToken: 'Выйти на других устройствах',
  rotateClubTokenConfirm: 'Остальным придётся снова ввести пароль клуба. Продолжить?',
```

- [ ] **Step 2: Distinguish a stale token in `authedFetch`**

In `src/useClub.ts`, inside `authedFetch`, add the `401` branch above the catch-all:

```ts
      // A 401 here means the stored token is no longer the club's — someone
      // rotated it. Say so, and specifically do NOT clear the cached club:
      // losing the code because a token went stale is a worse bug than the one
      // being reported.
      if (res.status === 401) { setError('clubSessionExpired' as ErrKey); return false }
      if (!res.ok) { setError('clubError' as ErrKey); return false }
```

- [ ] **Step 3: Add `rotateToken` and `voiceCredential`**

Still in `src/useClub.ts`. `rotateToken` cannot reuse `authedFetch`, because it has to replace the stored token as well as the view:

```ts
  const rotateToken = useCallback(async (): Promise<boolean> => {
    const a = ref.current
    if (!a) return false
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/club/${a.code}/rotate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` },
      })
      if (res.status === 401) { setError('clubSessionExpired' as ErrKey); return false }
      if (!res.ok) { setError('clubError' as ErrKey); return false }
      const data = (await res.json()) as { token: string; club: ClubView }
      persist({
        ...a, token: data.token, name: data.club.name,
        roster: data.club.roster, history: data.club.history, voice: data.club.voice,
      })
      return true
    } catch { setError('clubError' as ErrKey); return false }
    finally { setBusy(false) }
  }, [persist])

  /**
   * The credential /api/voice needs, or null when this device has none.
   *
   * A getter over the ref, not a value: `send` in useVoice runs from a
   * MediaRecorder `onstop` handler that closed over an older render, and after
   * a rotation a stale token is a guaranteed 401. Returns null for an
   * un-entitled club too, so the request is never made rather than being made
   * and refused.
   */
  const voiceCredential = useCallback((): { code: string; token: string } | null => {
    const a = ref.current
    if (!a || !(a.voice ?? false)) return null
    return { code: a.code, token: a.token }
  }, [])
```

Add both to the `UseClub` interface:

```ts
  rotateToken: () => Promise<boolean>
  voiceCredential: () => { code: string; token: string } | null
```

and to the returned object:

```ts
  return { club, busy, error, clearError, leaderboard, createClub, joinClub, leaveClub, refresh, renamePlayer, deletePlayer, recordFinish, rotateToken, voiceCredential }
```

- [ ] **Step 4: Pass them through `useGame`**

In `src/useGame.ts`, in the returned object's `// Clubs` block:

```ts
    renamePlayer: club.renamePlayer,
    deletePlayer: club.deletePlayer,
    rotateClubToken: club.rotateToken,
    voiceCredential: club.voiceCredential,
```

- [ ] **Step 5: Add the control to `ClubModal`**

In `src/components/ClubModal.tsx`, extend `Props`:

```ts
  onRotate: () => Promise<boolean>
```

Extend the `ErrKey` union and the `errText` map in `AuthForms` with the new key:

```ts
type ErrKey = 'clubCodeTaken' | 'clubNotFound' | 'wrongPassword' | 'clubRateLimited' | 'clubSessionExpired' | 'clubError'
```

```ts
    const map: Record<ErrKey, string> = {
      clubCodeTaken: t.clubCodeTaken, clubNotFound: t.clubNotFound, wrongPassword: t.wrongPassword,
      clubRateLimited: t.clubRateLimited, clubSessionExpired: t.clubSessionExpired, clubError: t.clubError,
    }
```

In `ClubContent`'s footer, put the rotate button above the leave button — a secondary action, so it does not take the red treatment:

```tsx
      <div className="flex flex-col gap-2 border-t border-line/10 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => { if (confirm(t.rotateClubTokenConfirm)) void props.onRotate() }}
          className="w-full rounded-xl bg-overlay/5 py-2.5 text-sm font-semibold text-fg/70 hover:bg-overlay/10"
        >
          {t.rotateClubToken}
        </button>
        <button
          type="button"
          onClick={() => { if (confirm(t.leaveClubConfirm)) { props.onLeave(); props.onClose() } }}
          className="w-full rounded-xl bg-overlay/5 py-2.5 text-sm font-semibold text-red-400 hover:bg-overlay/10"
        >
          {t.leaveClub}
        </button>
      </div>
```

(The wrapper gains `flex flex-col gap-2`; the leave button itself is unchanged.)

- [ ] **Step 6: Wire the call site**

In `src/App.tsx`, add to the `ClubModal` props (~line 336, alongside `onRename`/`onDelete`):

```tsx
          onRotate={game.rotateClubToken}
```

- [ ] **Step 7: Verify the build and the suite**

Run: `npm run build && npm run test:run`
Expected: both green.

- [ ] **Step 8: Verify in the app**

With `npm run dev` running, in a browser at `http://localhost:5173`:

1. Open the club menu, join `TEST-CLUB` with password `pw`.
2. Open a second browser profile (or a private window) and join the same club.
3. In the first, press **Sign out other devices** and confirm.
4. In the second, do something that writes to the club — rename a roster player, or reopen the club modal so `refresh()` fires. Expected: "Your club session expired — enter the password again."
5. Re-join with the password in the second window. Expected: works again.

- [ ] **Step 9: Update PROGRESS.md and commit**

```bash
git add src/useClub.ts src/useGame.ts src/components/ClubModal.tsx src/App.tsx src/i18n.ts \
  .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Surface rotation and a stale club token in the UI

A 401 on an authed club call now says the session expired rather than
'couldn't reach the club', and the cached club survives it so nobody
loses their code over a rotated token."
```

---

### Task 6: The mic asks for permission and only appears when it has it

**Files:**
- Modify: `src/useVoice.ts` (the hook signature, a new ref, `send`)
- Modify: `src/components/VoiceButton.tsx` (`errorLabel`, ~line 17)
- Modify: `src/App.tsx` (the `useVoice` call at line 28, the render gate at line 375)
- Modify: `src/i18n.ts` (two new keys, `en` + `ru`)

**Interfaces:**
- Consumes: `game.voiceCredential` from Task 5; `game.club?.voice` from Task 2.
- Produces: requests to `POST /api/voice?club=<CODE>` carrying `Authorization: Bearer <token>` — what Task 8 enforces against. `VoiceError` gains `'unauthorized' | 'locked'`.

- [ ] **Step 1: Add the two strings**

In `src/i18n.ts`, `Strings` interface next to `voiceErrorUpstream`:

```ts
  voiceErrorUnauthorized: string
  voiceErrorLocked: string
```

`en`:

```ts
  voiceErrorUnauthorized: 'Voice needs a club sign-in — enter your club password again',
  voiceErrorLocked: "Voice isn't enabled for this club",
```

`ru`:

```ts
  voiceErrorUnauthorized: 'Для голоса нужен вход в клуб — введите пароль клуба заново',
  voiceErrorLocked: 'Голос не подключён для этого клуба',
```

- [ ] **Step 2: Take the credential in `useVoice`**

In `src/useVoice.ts`, extend the error union (single lowercase words, matching the existing vocabulary):

```ts
export type VoiceError = 'mic' | 'insecure' | 'offline' | 'rate' | 'unauthorized' | 'locked' | 'upstream' | 'generic'
```

Change the hook signature:

```ts
export function useVoice({ getState, lang, credential }: {
  getState: () => GameState
  lang: Lang
  credential: () => { code: string; token: string } | null
}) {
```

Add a ref mirror next to the existing `getStateRef` (same reasoning, and the comment there already explains why):

```ts
  /** Mirrored for the same reason as getState above: `send` runs from an
   *  onstop handler closed over an older render, and a token rotated in the
   *  meantime is a guaranteed 401. */
  const credentialRef = useRef(credential)
  credentialRef.current = credential
```

- [ ] **Step 3: Send it, and read the two new statuses**

In `send`, take the credential before building the request and bail if there is none:

```ts
  const send = useCallback(async (blob: Blob) => {
    const gen = generation.current
    const state = getStateRef.current()
    // No credential means no club, or a club without voice. The button is
    // hidden in that case, so this is the belt to that braces — and it fails
    // without spending a request.
    const cred = credentialRef.current()
    if (!cred) { setError('unauthorized'); setStatus('error'); return }
    const form = new FormData()
    form.append('audio', blob)
    form.append('context', JSON.stringify(buildVoiceContext(state, lang)))
    const ac = new AbortController()
    controller.current = ac
    setStatus('thinking')
    try {
      // The club code rides in the query and the token in a header, matching
      // what the Worker checks before it buffers the body — so an unauthorized
      // clip is refused rather than uploaded. No Content-Type: FormData sets
      // its own multipart boundary.
      const res = await fetch(`/api/voice?club=${encodeURIComponent(cred.code)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cred.token}` },
        body: form,
        signal: ac.signal,
      })
```

and add the two branches beside the existing `429`:

```ts
      if (res.status === 429) { setError('rate'); setStatus('error'); return }
      if (res.status === 401) { setError('unauthorized'); setStatus('error'); return }
      if (res.status === 403) { setError('locked'); setStatus('error'); return }
      if (!res.ok) { setError('upstream'); setStatus('error'); return }
```

- [ ] **Step 4: Label them on the button**

In `src/components/VoiceButton.tsx`, `errorLabel`:

```ts
    case 'rate': return t.voiceErrorRate
    case 'unauthorized': return t.voiceErrorUnauthorized
    case 'locked': return t.voiceErrorLocked
    case 'upstream': return t.voiceErrorUpstream
```

- [ ] **Step 5: Pass the credential and gate the render**

In `src/App.tsx` line 28:

```ts
  const voice = useVoice({ getState: () => game.state, lang, credential: game.voiceCredential })
```

and the render gate at ~line 375:

```tsx
      {state.started && !state.finishedAt && game.club?.voice && (
```

Solo play and every club without the entitlement now have no mic at all — no locked state and no message, which is the decision recorded in the spec.

- [ ] **Step 6: Verify the build and the suite**

Run: `npm run build && npm run test:run`
Expected: both green.

- [ ] **Step 7: Verify the button's presence and absence**

With `npm run dev` running, at `http://localhost:5173` — note the mic needs a secure context, so use `localhost`, not a LAN IP:

1. Start a solo game with no club. Expected: **no mic button.**
2. Join `OTHER-CLUB` (password `pw`, created in Task 2) and start a game. Expected: **no mic button** — it is not in `VOICE_CLUBS`.
3. Join `TEST-CLUB` and start a game. Expected: **the mic button is there.**
4. Hold it and say a scoring line. Expected: the confirmation card, as before. **This spends real Workers AI neurons** — one clip is enough.

- [ ] **Step 8: Update PROGRESS.md and commit**

```bash
git add src/useVoice.ts src/components/VoiceButton.tsx src/App.tsx src/i18n.ts \
  .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Send the club credential with every voice clip

The code goes in the query and the token in a header so the Worker can
refuse before buffering a megabyte of audio, and the button renders only
for a club that has voice."
```

---

### Task 7: Teach the bench to authenticate

**Files:**
- Modify: `scripts/voice-bench.ts` (the header comment, the config block near line 35, `post` at line 273)

**Interfaces:**
- Consumes: the same credential shape Task 6 sends.
- Produces: nothing other tasks depend on. This task exists *before* Task 8 so the bench is never broken by the enforcement it is about to face.

- [ ] **Step 1: Require the credential up front**

In `scripts/voice-bench.ts`, directly after the `BASE` constant (~line 35):

```ts
// /api/voice is gated on a club entitlement, so the bench needs a credential
// like any other caller. Checked here rather than at the first request: an
// unauthenticated run would report fourteen misses and read as a model
// regression, which is the most expensive way to learn you forgot an env var.
const CLUB = (process.env.VOICE_BENCH_CLUB ?? '').trim().toUpperCase()
const TOKEN = (process.env.VOICE_BENCH_TOKEN ?? '').trim()
if (!CLUB || !TOKEN) {
  console.error(
    'VOICE_BENCH_CLUB and VOICE_BENCH_TOKEN are required.\n\n' +
    '  VOICE_BENCH_CLUB   a club code listed in the VOICE_CLUBS secret\n' +
    '                     (.dev.vars for a local run)\n' +
    "  VOICE_BENCH_TOKEN  that club's write token — read it in the app's\n" +
    "                     devtools with:\n" +
    "                       JSON.parse(localStorage['carcassonne-companion:club']).token\n",
  )
  process.exit(1)
}
```

- [ ] **Step 2: Attach it to every request**

In `post` (~line 273), replace the `fetch` line:

```ts
    const res = await fetch(`${BASE}/api/voice${query}`, { method: 'POST', body })
```

with an explicit URL build, so the club parameter merges correctly whether or not `query` already carries one:

```ts
    const url = new URL(`${BASE}/api/voice${query}`)
    url.searchParams.set('club', CLUB)
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}` },
      body,
    })
```

- [ ] **Step 3: Document it in the script's own header**

In the usage block at the top of the file, replace the two-line invocation example with:

```ts
//   npm run dev                                                # terminal 1
//   VOICE_BENCH_URL=http://localhost:5173 \
//     VOICE_BENCH_CLUB=TEST-CLUB VOICE_BENCH_TOKEN=<token> \
//     npm run voice:bench                                      # terminal 2
```

- [ ] **Step 4: Verify the guard fires**

Run: `npm run voice:bench`
Expected: the usage message above, exit code 1, no requests made.

- [ ] **Step 5: Verify a real run still works**

With `npm run dev` running and a token for `TEST-CLUB` in hand:

```bash
VOICE_BENCH_URL=http://localhost:5173 VOICE_BENCH_CLUB=TEST-CLUB \
  VOICE_BENCH_TOKEN='<token>' VOICE_BENCH_INPUT=said npm run voice:bench
```
Expected: the usual per-fixture output and totals line. `VOICE_BENCH_INPUT=said` skips STT; the parsing leg still spends real neurons.

- [ ] **Step 6: Verify the build and commit**

Run: `npm run build && npm run test:run`
Expected: both green.

```bash
git add scripts/voice-bench.ts .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Give the bench a credential, or stop it before it runs

An unauthenticated run against the gated endpoint would report every
fixture as a miss, which reads exactly like a model regression."
```

---

### Task 8: Enforce the gate

**Files:**
- Modify: `src/server/voice.ts` (`handleVoice`'s opening, ~lines 302–341; plus the three comments that assert the endpoint is open, at ~lines 22–24, 29–33 and 305–306)

**Interfaces:**
- Consumes: `Club.authorizeVoice` from Task 2, `ClubView`-less — the RPC only.
- Produces: `401`/`403` on `/api/voice`, which Task 6's client already reads.

- [ ] **Step 1: Add the credential check ahead of the body**

In `src/server/voice.ts`, replace the opening of `handleVoice` — everything from the method check down to and including the rate-limit block:

```ts
export async function handleVoice(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })

  // Cost guardrail. Per-colo and eventually consistent — permissive by design,
  // and not a security boundary.
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  const { success } = await env.VOICE_LIMITER.limit({ key: ip })
  if (!success) return Response.json({ error: 'rate limited' }, { status: 429 })
```

with:

```ts
export async function handleVoice(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })

  // FIRST, and still keyed on IP, because this is the only guard against a
  // caller holding no credential at all — it has to reject before anything
  // more expensive than a string comparison happens. Per-colo and eventually
  // consistent, so it is a cost guardrail rather than a boundary; the club
  // check below is the boundary.
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  const byIp = await env.VOICE_LIMITER.limit({ key: `ip:${ip}` })
  if (!byIp.success) return Response.json({ error: 'rate limited' }, { status: 429 })

  const url = new URL(request.url)

  // The credential is read and checked BEFORE the body: the club code rides in
  // the query string and the token in a header precisely so an unauthorized
  // 1MB upload is refused without ever being buffered. The code is not a secret
  // (it is in the join URL and the QR); the token is, which is why it is a
  // header and not a query parameter.
  const code = (url.searchParams.get('club') ?? '').toUpperCase()
  const token = (request.headers.get('Authorization') ?? '').match(/^Bearer (.+)$/)?.[1] ?? ''
  if (!code || !token) return Response.json({ error: 'unauthorized' }, { status: 401 })
  // One DO round trip (~5-20ms) against the 1-3s of GPU below, in exchange for
  // revocation that takes effect on the next request. `authorizeVoice` answers
  // three ways so 'your token is stale' and 'your club is not on the list' can
  // be told apart by the player, who has different work to do in each case.
  const auth = await env.CLUB.getByName(code).authorizeVoice(token)
  if (auth === 'unauthorized') return Response.json({ error: 'unauthorized' }, { status: 401 })
  if (auth === 'not-entitled') return Response.json({ error: 'not entitled' }, { status: 403 })

  // Now that the club is known it becomes the unit of spend, rather than the
  // NAT that five phones at one table share. Same binding, different key
  // space: rate-limit counters are per-key within a namespace, so this needs
  // no second binding — at the cost of sharing the 30/60s configuration.
  const byClub = await env.VOICE_LIMITER.limit({ key: `club:${code}` })
  if (!byClub.success) return Response.json({ error: 'rate limited' }, { status: 429 })
```

- [ ] **Step 2: Delete the now-duplicate `url`**

Further down (~line 340) the function currently declares:

```ts
  const url = new URL(request.url)
  const provider = providerFor(url.searchParams.get('stt') ?? env.VOICE_STT)
```

Delete the `const url = ...` line — it is now declared above, and leaving it is a redeclaration error. Keep the `provider` line.

- [ ] **Step 3: Fix the comments that now assert something false**

Three places claim the endpoint is open. Each needs its premise updated without losing the reasoning it was recording.

`MAX_TEXT_CHARS` (~line 22) — replace:

```ts
/** A transcript handed over instead of audio (`text=` on the form) is capped
 *  well above anything a 15-second clip produces. It exists for the bench, and
 *  the endpoint is open, so it gets a bound like everything else. */
```

with:

```ts
/** A transcript handed over instead of audio (`text=` on the form) is capped
 *  well above anything a 15-second clip produces. It exists for the bench, and
 *  every input here gets a bound whether or not a credential got it this far. */
```

The `LLM_ARMS` doc block (~line 29) — replace:

```ts
 * The extraction arms `?llm=` may select. An ALLOW-LIST, not a pass-through
 * model name: `/api/voice` is open and unauthenticated, and a raw `?llm=`
 * would make it a proxy for every model on the account.
```

with:

```ts
 * The extraction arms `?llm=` may select. An ALLOW-LIST, not a pass-through
 * model name: a raw `?llm=` would make this endpoint a proxy for every model on
 * the account. The club gate in `handleVoice` narrows *who* can ask; it is not
 * a reason to widen *what* they can ask for.
```

- [ ] **Step 4: Verify the build and the suite**

Run: `npm run build && npm run test:run`
Expected: both green.

- [ ] **Step 5: Verify every refusal — none of these spend GPU**

With `npm run dev` running. The `context` field must be a **complete**
`VoiceContext` — all four of `lang`, `endgame`, `players`, `expansions`, and a
`color` that is a real palette key (`src/voice/context.ts`). `buildVocabulary`
and `buildSystemPrompt` read every one of them, so a partial context throws past
the gate and returns a `500`, which is easy to misread as a refusal:

```bash
CTX='{"lang":"ru","endgame":false,"players":[{"ref":"p1","name":"Красный","color":"red"}],"expansions":[]}'
V='http://localhost:5173/api/voice'

# No credential at all.
curl -s -o /dev/null -w 'no-cred: %{http_code}\n' -X POST "$V" \
  -F 'text=привет' -F "context=$CTX"
# Expected: 401

# A club code with no token.
curl -s -o /dev/null -w 'no-token: %{http_code}\n' -X POST "$V?club=TEST-CLUB" \
  -F 'text=привет' -F "context=$CTX"
# Expected: 401

# A wrong token.
curl -s -o /dev/null -w 'bad-token: %{http_code}\n' -X POST "$V?club=TEST-CLUB" \
  -H 'Authorization: Bearer nonsense' -F 'text=привет' -F "context=$CTX"
# Expected: 401

# A VALID token for a club that is not in VOICE_CLUBS. Get OTHER-CLUB's with:
#   curl -s -X POST http://localhost:5173/api/club/OTHER-CLUB/auth \
#     -H 'Content-Type: application/json' -d '{"password":"pw"}' | jq -r .token
curl -s -o /dev/null -w 'not-entitled: %{http_code}\n' -X POST "$V?club=OTHER-CLUB" \
  -H 'Authorization: Bearer <other-club-token>' -F 'text=привет' -F "context=$CTX"
# Expected: 403
```

All four must fail. A `200` on any of them means the gate is not closed — and a
`500` means the context above is malformed, not that the gate worked.

- [ ] **Step 6: Verify the allowed path opens**

```bash
CTX='{"lang":"ru","endgame":false,"players":[{"ref":"p1","name":"Красный","color":"red"}],"expansions":[]}'
curl -s -X POST 'http://localhost:5173/api/voice?club=TEST-CLUB&llm=off' \
  -H 'Authorization: Bearer <test-club-token>' \
  -F 'text=красный закрыл дорогу на 6 клеток' -F "context=$CTX" | jq
# Expected: 200, the transcript echoed back, commands: [], and
#           meta.llm == "off" with a non-zero meta.promptChars
```

`llm=off` keeps this to the cheapest possible success: it proves the gate opens, and with `text=` replacing `audio` it neither transcribes nor extracts, so this particular check spends nothing.

- [ ] **Step 7: Update PROGRESS.md and commit**

```bash
git add src/server/voice.ts .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Refuse voice without an entitled club

The credential is read from the query and a header so the check completes
before a megabyte of audio is buffered, and the club becomes the unit of
spend once it is known. Comments that called the endpoint open no longer
describe it."
```

---

### Task 9: Documentation

**Files:**
- Modify: `docs/voice.md`
- Modify: `CLAUDE.md` (the "Voice assistant" section)
- Modify: `docs/superpowers/specs/2026-08-10-voice-club-entitlement-design.md` (status line)
- Modify: `.claude/voice-club-entitlement/PROGRESS.md`

- [ ] **Step 1: Add an access section to `docs/voice.md`**

Add a section covering, in prose matching that file's existing voice:

- Voice requires an **entitled club**: the club exists, the caller holds its current write token, and the code is in the `VOICE_CLUBS` secret. All three.
- Solo play and unlisted clubs have **no mic at all** — the button is not rendered, by decision.
- `VOICE_CLUBS` is set with `npx wrangler secret put VOICE_CLUBS` (comma-separated codes) and locally in `.dev.vars`. **Unset means nobody**, and `src/server/entitlement.test.ts` is what holds that line.
- The two request-shape facts: club code in `?club=`, token in `Authorization: Bearer`, checked before the body is buffered.
- Rate limits: `VOICE_LIMITER` now runs twice per request (`ip:` then `club:`, one binding, independent counters); `CLUB_AUTH_LIMITER` caps club password auth at 10/60s keyed on the club code, with the stall-a-join trade-off named.
- Rotation: `POST /api/club/<code>/rotate`, any member, everyone else re-enters the password.
- The bench now needs `VOICE_BENCH_CLUB` and `VOICE_BENCH_TOKEN` and refuses to run without them — with the `localStorage` one-liner for finding a token.

- [ ] **Step 2: Update the still-unverified list in `docs/voice.md`**

Add: whether `"secrets": { "required": [...] }` in this wrangler version actually types `VOICE_CLUBS` in `worker-configuration.d.ts` (and if a hand-written `src/env.d.ts` was needed instead, record that it was). Remove nothing else from that list — the STT and container questions are untouched by this work.

- [ ] **Step 3: Update `CLAUDE.md`**

In the "Voice assistant" section: the feature is no longer an open endpoint. State that `/api/voice` requires an entitled club, that the button renders only for one, that solo play has no voice, and name the new files (`src/server/entitlement.ts`, the `authorizeVoice` RPC, the rotate route, `CLUB_AUTH_LIMITER`, `VOICE_CLUBS`). Correct the existing sentence that describes `VOICE_LIMITER` as protecting "the open `/api/voice` endpoint".

In the "Clubs" section: add rotation and the auth rate limit.

- [ ] **Step 4: Mark the spec implemented**

Change the spec's status line to:

```markdown
**Status:** implemented 2026-08-10.
```

- [ ] **Step 5: Final verification and commit**

Run: `npm run build && npm run test:run`
Expected: both green.

```bash
git add docs/voice.md CLAUDE.md docs/superpowers/specs/2026-08-10-voice-club-entitlement-design.md \
  .claude/voice-club-entitlement/PROGRESS.md
git commit -m "Document the voice access model"
```

- [ ] **Step 6: Note what production still needs**

Voice will not work in production until `VOICE_CLUBS` is set there:

```bash
npx wrangler secret put VOICE_CLUBS
# then paste the comma-separated club codes
```

This is deliberately a manual step and not part of any commit. Record in `PROGRESS.md` that it is outstanding until done — deploying without it is safe (the gate fails closed), it just means nobody has voice.

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
| --- | --- |
| Entitlement model, fail closed | 1 |
| `secrets.required` declaration, `.dev.vars`, stale types | 1 |
| `src/server/entitlement.ts` + tests | 1 |
| `matchesToken`, `entitled`, `view().voice` | 2 |
| `authorizeVoice` + `VoiceAuth` | 2 |
| `POST …/rotate` | 3 |
| `CLUB_AUTH_LIMITER`, keyed on the code | 1 (binding), 4 (enforcement) |
| `/api/voice` order of operations | 8 |
| Per-club limiter on the shared binding | 8 |
| Comment debt | 8 |
| `ClubView.voice`, `useClub`, `useGame`, `ClubModal` | 2, 5 |
| `useVoice` credential, `VoiceButton`, `App` gating | 6 |
| i18n keys, both languages | 4, 5, 6 |
| Bench credentials | 7 |
| Testing (unit + by-hand) | 1 (unit), 2–8 (by hand) |
| Docs | 9 |

**Additions beyond the spec, both small and both deliberate:** the `clubRateLimited` string and its `429` branch in `joinClub` (Task 4) — without it, ten wrong passwords produce "Couldn't reach the club", which sends the player to check their connection; and `voiceCredential` returning `null` for an un-entitled club (Task 5), so the client never makes a request it knows will be refused.

**Type consistency:** `VoiceAuth` is `'ok' | 'unauthorized' | 'not-entitled'` (server, hyphenated) throughout Tasks 2 and 8. `VoiceError` gains `'unauthorized' | 'locked'` (client, single lowercase words) in Task 6 and is consumed under those names in `VoiceButton`. `voiceCredential` has the same name in `useClub` and is re-exported unchanged from `useGame`; `rotateToken` is exported from `useClub` and re-exported as `rotateClubToken` — that rename is intentional and used consistently in Tasks 5 and 6. `ActiveClub.voice` is optional; `ClubView.voice` is required; `?? false` bridges them in exactly one place.

**Placeholder scan:** the only bracketed values are `<token>`-style placeholders in shell commands, which are values the operator supplies at runtime, not unwritten plan content.
