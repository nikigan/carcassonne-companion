import { readFileSync } from 'node:fs'
import type { GameState } from '../../src/types'
import { emptyGoods } from '../../src/types'
import { DEFAULT_COLORS } from '../../src/colors'
import { EXPANSIONS, type ExpansionConfig } from '../../src/expansions'
import type { VoiceContext } from '../../src/voice/context'

/**
 * Loading the bench answer key, shared by the two things that read it: the
 * bench script and `src/voice/fixtures.test.ts`, which validates it on every
 * `npm run test:run`.
 *
 * It lives here rather than in `src/` because it is fixture plumbing, not app
 * code — nothing the client or the Worker ships imports it.
 */

export interface Fixture {
  /** Basename only — the recording's extension is whatever the phone produced. */
  clip: string
  lang: string
  /** Why this fixture exists, printed beside a MISS so a failure names the
   *  regression it belongs to instead of just a clip number. */
  guards: string
  said: string
  context: VoiceContext
  /** The flat, pre-normalize shape the LLM step emits. */
  expect: Record<string, unknown>[]
}

export const loadFixtures = (path = 'fixtures/voice/expected.json'): Fixture[] =>
  JSON.parse(readFileSync(path, 'utf8')) as Fixture[]

const HEX = new Map<string, string>(DEFAULT_COLORS.map((c) => [c.key, c.hex]))

/**
 * The `GameState` a fixture's context describes.
 *
 * `normalizeCommands` takes state rather than a `VoiceContext` — it is the
 * client-side half — and the two are tied together by `buildVoiceContext`:
 * refs are positional, `p1` being `players[0]`. Rebuilding state in fixture
 * order therefore reproduces exactly the mapping the Worker was given.
 */
export function stateFor(ctx: VoiceContext): GameState {
  const expansions = Object.fromEntries(
    EXPANSIONS.map((e) => [e.id, ctx.expansions.includes(e.id)]),
  ) as ExpansionConfig
  return {
    players: ctx.players.map((p, i) => ({
      id: `id${i + 1}`,
      name: p.name,
      // A fixture's color is a palette key or, for a custom color, the hex
      // itself — the same two shapes `buildVoiceContext` produces.
      color: (p.color && (HEX.get(p.color) ?? p.color)) || '#123456',
      score: 0,
      goods: emptyGoods(),
      gold: 0,
    })),
    log: [],
    started: true,
    endgame: ctx.endgame,
    expansions,
    pendingMessages: [],
  }
}
