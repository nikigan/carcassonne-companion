import { describe, expect, it } from 'vitest'
import { DEFAULT_COLORS } from '../colors'
import { EXPANSIONS } from '../expansions'
import { VOICE_KINDS, type VoiceKind } from './fields'
import { activeFields, activeKinds } from './schema'
import { normalizeCommands } from './normalize'
import { isCustomColor } from './context'
import { loadFixtures, stateFor } from '../../fixtures/voice/load'

/**
 * `fixtures/voice/expected.json` is the answer key for `npm run voice:bench`,
 * and the bench is the one thing in this repo that cannot be run for free:
 * every clip costs a live Workers AI call per arm against a real account. A
 * typo in the answer key is therefore not a cheap mistake — it is a paid run
 * spent measuring nothing, and it presents as a model failure.
 *
 * So the key is checked against the same code the runtime uses. Every `expect`
 * row is pushed through `normalizeCommands` under its own fixture's context: a
 * kind that does not exist, a magnitude out of its declared bounds, an enum
 * value that is not an option, or a field belonging to another kind all come
 * back as a rejection here rather than as a MISS deep into a paid run.
 *
 * What this canNOT check is whether a fixture's `said` text actually means what
 * `expect` claims. That is a human's job, once.
 */

const fixtures = loadFixtures()

const HEX = new Map<string, string>(DEFAULT_COLORS.map((c) => [c.key, c.hex]))
const EXPANSION_IDS = new Set<string>(EXPANSIONS.map((e) => e.id))

describe('voice bench fixtures', () => {
  it('has fixtures to run', () => {
    expect(fixtures.length).toBeGreaterThan(0)
  })

  // The bench resolves `fixtures/audio/<clip>.<any extension>` from this
  // basename, so a duplicate would silently make two fixtures share one clip.
  it('gives every fixture a unique, extension-free clip name', () => {
    const clips = fixtures.map((f) => f.clip)
    expect(new Set(clips).size).toBe(clips.length)
    for (const clip of clips) expect(clip).toMatch(/^(ru|en)-\d{2}$/)
  })

  it('says what each fixture is for, and what to say', () => {
    for (const f of fixtures) {
      expect(f.guards.length, f.clip).toBeGreaterThan(20)
      expect(f.said.trim().length, f.clip).toBeGreaterThan(0)
      expect(f.lang, f.clip).toBe(f.context.lang)
    }
  })

  it('describes a context the app could actually be in', () => {
    for (const f of fixtures) {
      expect(f.context.players.length, f.clip).toBeGreaterThan(0)
      f.context.players.forEach((p, i) => {
        // Positional, per `buildVoiceContext` — a hand-written `p3` on the
        // second player would resolve to the wrong human.
        expect(p.ref, f.clip).toBe(`p${i + 1}`)
        // A misspelled color is invisible at runtime: the player simply drops
        // out of the prompt's color list and can only be addressed by name.
        // Either shape is legal — a palette key, or the `#rrggbb` of a custom
        // color, which `buildVoiceContext` passes through for the model to read.
        if (p.color !== null) {
          if (isCustomColor(p.color)) {
            expect(p.color, f.clip).toMatch(/^#[0-9a-f]{6}$/)
          } else {
            expect(HEX.has(p.color), `${f.clip}: ${p.color}`).toBe(true)
          }
        }
      })
      for (const id of f.context.expansions) {
        expect(EXPANSION_IDS.has(id), `${f.clip}: ${id}`).toBe(true)
      }
    }
  })

  // The heart of it: the answer key has to be an answer the app can accept.
  it('normalizes every expected row without a single rejection', () => {
    for (const f of fixtures) {
      const { commands, rejected } = normalizeCommands({ commands: f.expect }, stateFor(f.context))
      expect(rejected.map((r) => r.reason), `${f.clip}: ${JSON.stringify(rejected)}`).toEqual([])
      expect(commands.length, f.clip).toBe(f.expect.length)
    }
  })

  /**
   * `normalize.ts` ignores a key it does not recognise, so a field that is
   * gated off in this fixture's context — or simply belongs to another kind —
   * passes the check above untouched. The model cannot emit it (the schema
   * never offered it), so the bench would score a permanent MISS with nothing
   * to point at.
   */
  it('uses only fields the schema actually offers for that kind and context', () => {
    for (const f of fixtures) {
      const kinds = new Set(activeKinds(f.context.expansions))
      for (const row of f.expect) {
        const kind = row.kind as VoiceKind
        expect(kinds.has(kind), `${f.clip}: kind ${kind}`).toBe(true)
        const allowed = new Set([
          'players', 'kind',
          ...activeFields(kind, f.context.expansions).map((x) => x.key),
        ])
        for (const key of Object.keys(row)) {
          expect(allowed.has(key), `${f.clip}: ${kind}.${key}`).toBe(true)
        }
      }
    }
  })

  /**
   * Hygiene, not correctness — the bench normalizes both sides now, so a
   * defaulted field written out is no longer a MISS. It used to be: the first
   * run scored six false failures purely on gpt-oss writing `magic: "none"`
   * where the key left it off. What this keeps is the key's readability. Every
   * field an `expect` row states should be one the sentence actually says,
   * otherwise the row stops showing what the fixture is asserting.
   */
  it('states a defaulted field only when the spoken text mentions it', () => {
    const stated = fixtures.flatMap((f) =>
      f.expect.flatMap((row) => {
        const kind = row.kind as VoiceKind
        return VOICE_KINDS[kind].fields
          .filter((x) => x.default !== undefined && x.key in row)
          .map((x) => `${f.clip}: ${kind}.${x.key}`)
      }),
    )
    // Each of these is deliberate and audible in `said`; anything else added
    // here should be justified the same way or dropped from `expect`.
    expect(stated).toEqual([
      'ru-06: road.inn',      // «с трактиром»
      'ru-09: field.mode',    // «амбар»
      'ru-10: road.magic',    // «ведьма»
      'ru-14: field.pig',     // «была свинья» — and only on Nikita's row
    ])
  })
})
