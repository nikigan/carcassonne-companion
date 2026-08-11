import { afterEach, describe, expect, it, vi } from 'vitest'
import { commandsFrom, limiterAllows } from './voice'

/**
 * `strict` is off on the json_schema response format — OpenAI's strict mode
 * demands `additionalProperties: false` plus every property in `required`,
 * which the deliberately flat command schema cannot satisfy. So the envelope
 * is a hint the model is free to ignore, and reading only `.commands` threw
 * away a correct answer as "nothing to score".
 */
describe('commandsFrom', () => {
  it('reads the documented {commands: [...]} envelope', () => {
    expect(commandsFrom('{"commands":[{"kind":"city"}]}')).toEqual([{ kind: 'city' }])
  })

  // Verbatim from a live gpt-oss-20b reply to «Никита закрыл город на четыре
  // клетки»: a perfectly formed row, no wrapper.
  it('reads a bare array, which is what gpt-oss-20b actually returned', () => {
    const raw = '[\n  {\n    "kind": "city",\n    "tiles": 4,\n    "completed": true,\n    "players": ["p1"]\n  }\n]'
    expect(commandsFrom(raw)).toEqual([
      { kind: 'city', tiles: 4, completed: true, players: ['p1'] },
    ])
  })

  it('yields nothing for an empty envelope or an empty array', () => {
    expect(commandsFrom('{"commands":[]}')).toEqual([])
    expect(commandsFrom('[]')).toEqual([])
  })

  it('yields nothing for a third shape rather than inventing commands', () => {
    expect(commandsFrom('{"result":{"kind":"city"}}')).toEqual([])
    expect(commandsFrom('{"commands":"city"}')).toEqual([])
    expect(commandsFrom('null')).toEqual([])
    expect(commandsFrom('"city"')).toEqual([])
  })

  // The caller turns a throw into `parse failed`, which is a different error
  // from a reply that parsed but carried no commands.
  it('throws on invalid JSON so the caller can report it separately', () => {
    expect(() => commandsFrom('')).toThrow()
    expect(() => commandsFrom('{oops')).toThrow()
  })

  /**
   * Two ways a reply can be correct JSON and still fail `JSON.parse`. Both
   * matter most for a bench arm: a model that produced a perfect command list
   * inside a fence would be recorded as `parse failed` and read as unable to do
   * the task, which is the wrong conclusion to draw from three backticks.
   */
  describe('wrappers', () => {
    it('drops a leading think block', () => {
      expect(commandsFrom('<think>the road is 4 long</think>{"commands":[{"kind":"road"}]}'))
        .toEqual([{ kind: 'road' }])
      expect(commandsFrom('\n<think>\nhmm\n</think>\n\n[{"kind":"road"}]'))
        .toEqual([{ kind: 'road' }])
    })

    it('unwraps a fenced block, labelled or not', () => {
      expect(commandsFrom('```json\n{"commands":[{"kind":"city"}]}\n```'))
        .toEqual([{ kind: 'city' }])
      expect(commandsFrom('```\n[{"kind":"city"}]\n```'))
        .toEqual([{ kind: 'city' }])
    })

    it('handles both at once', () => {
      expect(commandsFrom('<think>ok</think>\n```json\n{"commands":[{"kind":"field"}]}\n```'))
        .toEqual([{ kind: 'field' }])
    })

    // Narrow on purpose. A reply that buries JSON in prose ignored the schema,
    // and that is a real result about the model — not noise to be cleaned up
    // until the bench reports it as a pass.
    it('does not go hunting for JSON inside prose', () => {
      expect(() => commandsFrom('Sure! Here you go: {"commands":[]}')).toThrow()
    })
  })
})

/**
 * A minimal stand-in for the Workers `RateLimit` binding — its whole surface
 * is the one `limit()` method (`worker-configuration.d.ts`), so an object
 * literal shaped that way satisfies the type structurally and needs no cast.
 */
const fakeLimiter = (run: () => Promise<{ success: boolean }>): RateLimit => ({ limit: run })

describe('limiterAllows', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // The load-bearing case: a limiter that throws must fail OPEN, because the
  // limiters guard cost (PBKDF2/GPU spend), not access — the club check right
  // after is the real boundary, and a caller with no credential at all still
  // meets that regardless of what this returns. Silencing console.error here
  // (rather than leaving it to print) keeps a passing suite's output clean;
  // asserting it was still called pins that the failure is logged, not lost.
  it('fails open when the limiter throws, and logs it', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const limiter = fakeLimiter(() => { throw new Error('boom') })
    await expect(limiterAllows(limiter, 'k', 'test')).resolves.toBe(true)
    expect(spy).toHaveBeenCalledOnce()
  })

  it('returns false when the limiter reports failure', async () => {
    const limiter = fakeLimiter(async () => ({ success: false }))
    await expect(limiterAllows(limiter, 'k', 'test')).resolves.toBe(false)
  })

  it('returns true when the limiter reports success', async () => {
    const limiter = fakeLimiter(async () => ({ success: true }))
    await expect(limiterAllows(limiter, 'k', 'test')).resolves.toBe(true)
  })
})
