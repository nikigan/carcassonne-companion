// VOICE_CLUBS is a secret the Worker reads but does not require, so it is
// declared by hand here rather than in wrangler.jsonc's `secrets.required`.
//
// Two reasons it is not required there. A required secret that is unset FAILS
// `wrangler deploy` outright, and since `main` auto-deploys via Cloudflare
// Workers Builds, that would take down deploys of the whole app over a feature
// that is optional by design. And the guard is redundant anyway: voiceClubs()
// (src/server/entitlement.ts) fails closed on `undefined`, so an unset secret
// already means "no club has voice" — the same end state the deploy-time check
// was protecting, reached without breaking everything else.
//
// Declaring the name here rather than leaving it to `wrangler types`: without
// `secrets.required`, generation infers secret names from `.dev.vars`, which is
// gitignored. A machine without one — CI, a fresh clone — would generate types
// with no VOICE_CLUBS at all and fail to compile src/server/club.ts. This file
// is committed, so the name is always in the program either way.
//
// Optional, not `string`, because it genuinely may be absent at runtime; that
// is why voiceClubs() takes `string | undefined`.
interface Env {
  VOICE_CLUBS?: string
}
