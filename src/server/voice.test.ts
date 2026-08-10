import { describe, expect, it } from 'vitest'
import { commandsFrom } from './voice'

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
})
