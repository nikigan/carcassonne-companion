# Voice access: gate `/api/voice` on a club entitlement

**Status:** shipped 2026-08-11 (implemented 2026-08-10). The gate is live in
production and refusing; `VOICE_CLUBS` is unset, so it refuses everyone.

## Problem

`/api/voice` is open. Anyone who finds the path can spend Workers AI GPU time on
this account, and the only thing in the way is `VOICE_LIMITER` — which the
handler's own comment calls "permissive by design and … a cost guardrail against
a stray script, not a security boundary" (`src/server/voice.ts:306`). Per-colo
and eventually consistent, keyed on `CF-Connecting-IP`.

Two things need to become true:

1. **Now:** voice works for a small, named set of people and nobody else.
2. **Later:** the same gate can carry a paid "Pro" entitlement without the
   mechanism being rebuilt.

## Decision

**Voice is a club capability.** A request may spend GPU time only when all three
hold:

| Fact | Checked against |
| --- | --- |
| the club exists | the `Club` Durable Object for that code |
| the caller holds its current write token | `ClubData.writeToken` |
| the club is entitled | the `VOICE_CLUBS` Worker secret |

Consequences accepted deliberately:

- **Solo play — the app's default mode — loses the mic entirely,** as does every
  club not on the list. The button is not rendered: no locked state, no error, no
  upsell. Nothing else about solo or room play changes.
- Voice access is therefore exactly "knows a club's password", which is a
  *shared* secret across that club's members. That is the intended granularity
  for a friend group; it is not per-person accounting.
- In a room, each phone posts its own audio with its own credential, so a guest
  at the table who is not in the club cannot voice-score. Coherent, and it falls
  out of the design rather than needing its own rule.

### Why the DO is asked on every call

Three mechanisms were weighed:

| Approach | Verdict |
| --- | --- |
| **Ask the `Club` DO per call** | **Chosen.** One extra round trip (~5–20ms) on a request that already spends 1–3s of GPU — invisible. Revocation is immediate. The check lives inside the object that would later hold a call counter or an expiry date. |
| HMAC-signed pass minted at `/auth`, verified statelessly | Rejected *for now*. No added latency, but entitlement freezes at mint time: removing a club does nothing until the pass expires, and fixing that needs a revocation list — state again, plus a signing secret to manage. The right shape at Pro scale; strictly more machinery today for worse revocation. |
| Club code only, no token check | Rejected. A club code is not a secret — it is in the join URL, the QR, and typed by every member. |

### Why the allow-list is a secret, not stored state

`VOICE_CLUBS="MYCLUB"` — comma-separated codes, set with `wrangler secret put`,
changed without a code deploy. The alternative (a `voice` flag persisted in each
`Club` DO, flipped through an admin-secret-guarded endpoint) is what self-serve
billing will eventually need, because a secret string cannot record *who* paid,
*when* it expires, or scale to hundreds of rows. It buys nothing while the answer
is "one club", so it is not built.

The name was originally declared in `wrangler.jsonc` so it would be validated
and typed without the value entering git:

```jsonc
"secrets": { "required": ["VOICE_CLUBS"] }
```

Per Cloudflare's Wrangler configuration docs this feeds the generated `Env` in
`worker-configuration.d.ts`, and on `npx wrangler types` it did — `VOICE_CLUBS:
string`, no fallback needed.

**Spec defect, caught in the final whole-branch review, not here at design
time:** this section originally also claimed a missing required secret merely
*warns* at deploy. That is wrong — the typing half above was verified and
stands, but the warning half was never checked and doesn't hold. Wrangler
4.105.0 (`node_modules/wrangler/wrangler-dist/cli.js`) has two throw sites for
`The following required secrets have not been set:`, plus a
`handleMissingSecretsError`; only *local dev* degrades to a warning.

**Superseded (2026-08-11): the declaration was removed.** Requiring the secret
meant that merging before it was set would fail every deploy of the whole app,
not just voice — an optional feature holding the deploy pipeline hostage. The
requirement also bought nothing the code did not already provide: `voiceClubs()`
fails closed on `undefined`, so an unset secret means no club has voice, which
is exactly the state the deploy-time check was defending. Both throw sites are
gated on `config.secrets?.required` (`addRequiredSecretsInheritBindings` returns
early on an empty list), so dropping the entry removes the failure mode. Voice
now ships dark by default and the secret is set whenever a club should get it —
no `NONE` placeholder needed.

What that costs, and how it is paid: without a `secrets.required` entry,
`wrangler types` infers secret names from `.dev.vars` (gitignored), so CI or a
fresh clone would regenerate types with no `VOICE_CLUBS` and fail to compile
`src/server/club.ts`. The fallback this section originally described as a
contingency is therefore the deliberate mechanism — a committed
`src/server/env.d.ts` declaring `VOICE_CLUBS?: string`, optional because it
genuinely may be absent. Both generation states compile.

Local dev reads the value from `.dev.vars`, which must be added to `.gitignore`
— the existing `*.local` pattern does **not** match it.

Note that the checked-in `worker-configuration.d.ts` is already stale: it types
`VOICE_STT` as the literal `"nova3"` while `wrangler.jsonc` has said `"whisper"`
since the STT switch. Regenerating types is therefore part of this work, not an
afterthought, and the regenerated file is expected to carry that unrelated fix
with it.

**Fail closed.** Unset, empty, or whitespace means *nobody* — never everybody.
This is the one invariant with a unit test, because getting it backwards costs
money silently and looks like success.

## Components

### `src/server/entitlement.ts` (new, pure)

```ts
export function voiceClubs(raw: string | undefined): Set<string>
```

Splits on commas, trims, upper-cases, drops empties. Tested in Vitest alongside
the other pure server modules (`crypto`, `roster`): `undefined` → empty set,
`''` → empty set, `' a , b '` → `{A, B}`, `'a,,b'` → `{A, B}`.

### `src/server/club.ts` — `Club` DO

**`matchesToken(token: string): boolean`** (new, private). The one place the
write-token comparison lives. The existing `authed(request)` (line 44) switches
to calling it after extracting the bearer, so there is no second copy. Keeps the
current `===` comparison: the token is 192 random bits, and `verifyPassword`
already does the constant-time work where it matters.

**`entitled(): boolean`** (new, private) — `voiceClubs(this.env.VOICE_CLUBS).has(this.data.code)`.

**`authorizeVoice(token: string): Promise<VoiceAuth>`** (new, public RPC), where
`export type VoiceAuth = 'ok' | 'unauthorized' | 'not-entitled'` is exported from
this module. A real RPC method, not a synthetic `fetch` sub-route: the generated
types already say `CLUB: DurableObjectNamespace<import("./src/server/index").Club>`
(verified in `worker-configuration.d.ts:10`), so the call type-checks end to end.
It returns a discriminated string rather than a boolean because the three
failures need different words from the UI:

| Return | Condition | `/api/voice` responds |
| --- | --- | --- |
| `'ok'` | exists, token matches, entitled | continues |
| `'unauthorized'` | no club, or token mismatch | `401` |
| `'not-entitled'` | token matches, code not on the list | `403` |

**`view()` gains `voice: boolean`** from `entitled()`, so `POST /api/club/<code>`,
`POST …/auth` and `GET …` all tell the client whether to render the mic. One
source of truth — the DO — read by both the gate and the UI.

**`POST /api/club/<code>/rotate`** (new). Requires the current token; mints via
the existing `randomToken()`, persists, returns `{ token, club }` in the same
shape `auth` does. Every other member's stored token dies instantly and the
password lets them back in — the leak-recovery lever.

Stated plainly: clubs have **no owner**, so *any* member can rotate and log the
others out. Acceptable for a friend group, and the blast radius is one re-entry
of a password they already know. Revisit if clubs ever get roles.

### `src/server/index.ts` — routing

Before the club route dispatches, `POST` to a `…/auth` path takes a limiter:

```jsonc
{ "name": "CLUB_AUTH_LIMITER", "namespace_id": "1002", "simple": { "limit": 10, "period": 60 } }
```

Keyed on the **club code**, not the IP. Rationale: once the club password buys
GPU time, that endpoint is worth guessing, and a distributed guesser defeats an
IP key entirely. What needs protecting is the password and the DO's CPU — each
guess is 100k PBKDF2 iterations (`src/server/crypto.ts:7`), so unlimited guessing
is also a cheap way to wedge one club's object. Enforced in the Worker rather
than the DO so a rejected guess never reaches that CPU.

The trade-off, accepted: a stranger can burn your club's auth budget and stall
legitimate joins for up to a minute. A per-code failed-attempt counter with
backoff in the DO is the stronger answer and is **not** built now — 10/60s stops
a script, and this is a handful of friends. Add it if abuse is ever observed.

### `src/server/voice.ts` — `handleVoice`

Order is the design, because each step costs more than the one before it:

| # | Step | Why here |
| --- | --- | --- |
| 1 | `POST` check | free |
| 2 | `VOICE_LIMITER.limit({ key: 'ip:' + ip })` | unchanged, still first — the only guard against a caller with no token at all |
| 3 | read `?club=CODE` + `Authorization: Bearer …`; missing → `401` | free |
| 4 | `env.CLUB.getByName(CODE).authorizeVoice(token)` → `401` / `403` | one DO hop |
| 5 | `VOICE_LIMITER.limit({ key: 'club:' + CODE })` | makes the **club** the unit of spend, not the NAT |
| 6 | `request.formData()`, size caps, STT, LLM | unchanged |

The club code travels in the **query string** and the token in a **header**
specifically so steps 3–5 complete before a 1 MB body is buffered. The code is
not secret (it is in the join QR); the token is, and headers are not query-logged.

Step 5 reuses the *existing* `VOICE_LIMITER` binding with a different key prefix.
Per Cloudflare's rate-limit docs, counters are per-key within a namespace, so two
key spaces on one binding are independent — no second binding, at the cost of
sharing the 30/60s configuration. That is a reasonable per-club ceiling for a
game where one person speaks at a time.

Known and bounded: `getByName` on a bogus code instantiates an empty DO, so an
unauthenticated caller can create empty objects. Already true of every existing
club route; step 2 caps it at 30/min per IP.

**Comment debt.** The `LLM_ARMS` doc block and the rate-limit note both assert
`/api/voice` "is open and unauthenticated" as the reason the arm list is an
allow-list. That premise becomes false and the comments must be rewritten. The
allow-list itself **stays**: an entitled club should not become a proxy for every
model on the account either.

### Client

| File | Change |
| --- | --- |
| `src/types.ts` | `ClubView` gains `voice: boolean` |
| `src/useClub.ts` | expose `voice`; add `rotateToken()`; `authedFetch` maps `401` to a new `clubSessionExpired` error key instead of the blanket `clubError` |
| `src/useVoice.ts` | new `credential: () => { code: string; token: string } \| null` option; `send` appends `?club=` and the bearer header; new `VoiceError` kinds `'unauthorized'` and `'locked'` from `401` / `403` (single lowercase words, matching the existing `mic`/`insecure`/`rate`/`upstream` vocabulary) |
| `src/App.tsx:377` | render `VoiceButton` only when `state.started && !state.finishedAt && club?.voice` |
| `src/components/VoiceButton.tsx:18` | two cases in `errorLabel` |
| `src/i18n.ts` | new keys, **both** `en` and `ru` |

`useVoice`'s `credential` is a getter for the same reason `getState` is
(`src/useVoice.ts:67`): `send` runs from an `onstop` handler that closed over
whatever the `start()` call captured, which can be seconds stale — and after a
rotation, a stale token is a guaranteed `401`.

On `clubSessionExpired` the cached club is **not** cleared. Losing the code
because a token went stale would be a worse bug than the one being fixed; the
club screen asks for the password again.

New i18n keys, following the existing `voice*` / `club*` naming:

| Key | `en` |
| --- | --- |
| `voiceErrorUnauthorized` | Voice needs a club sign-in — re-enter your club password |
| `voiceErrorLocked` | Voice isn't enabled for this club |
| `clubSessionExpired` | Your club session expired — enter the password again. |
| `rotateClubToken` | Sign out other devices |
| `rotateClubTokenConfirm` | Everyone else will have to enter the club password again. Continue? |

Russian follows the rulebook-terminology convention already in force (Клуб).

### `scripts/voice-bench.ts`

The bench breaks the moment the gate lands, and it is how every fix in this
feature has been measured — an unauthenticated run would report fourteen misses
and read as a model regression. It has one outbound call site (`post()`, line
273), so: read `VOICE_BENCH_CLUB` and `VOICE_BENCH_TOKEN` from the environment,
attach them exactly as the client does, and **exit with a usage hint if either is
absent** rather than running. Documented in `docs/voice.md` next to the existing
`VOICE_BENCH_URL` / `VOICE_BENCH_INPUT` notes.

## Testing

Vitest has no DOM setup, so the split is the repo's usual one:

- **Unit:** `src/server/entitlement.test.ts` — the fail-closed cases above.
- **By running the app** (`npm run dev`, real Workers AI, real spend): mic absent
  in solo play; mic absent in a non-listed club; mic present and working in the
  listed club; `/api/voice` without a token → `401`; with a token for an
  unlisted club → `403`; after `rotate`, a second browser's next authed call →
  `clubSessionExpired`, and re-entering the password restores both club writes
  and voice.
- **Bench:** one `VOICE_BENCH_INPUT=said` run to confirm the credential path
  works end to end without spending STT.

The gate before committing is unchanged: `npm run build` and `npm run test:run`
both green.

## Out of scope

Named so the boundary is explicit, not because these are unimportant:

- Any billing, checkout, or subscription state. The Pro refit is a change of
  *issuer* — a persisted per-club entitlement with an expiry, flipped by a
  payment webhook instead of by `wrangler secret put` — reaching the same
  `authorizeVoice` seam. Nothing here forecloses it.
- Per-person identity or per-person usage accounting; the credential is
  club-wide by construction.
- A per-club daily or monthly call budget. The per-club limiter is a rate cap,
  not a spend cap. The DO is where a counter would live when it is needed.
- A DO-side failed-attempt counter with backoff (see the auth limiter above).
- Token expiry or automatic rotation.

## Docs to update

- `docs/voice.md` — the access model, the two new env vars for the bench, and
  the still-unverified list (the `secrets.required` typing question joins it).
- `CLAUDE.md` — the voice section's "open endpoint" framing, and the new files.
- `.claude/voice-club-entitlement/PROGRESS.md` — created at implementation start.
