import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadGame } from './storage'
import { EXPANSIONS } from './expansions'

/**
 * The expansion config a save comes back with.
 *
 * `normalizeConfig` fills any key a stored config is missing from a fallback,
 * and there are two very different reasons a key can be missing: the save
 * predates the expansion picker entirely (every key absent — that game really
 * did have everything available), or the save predates one NEW expansion.
 * Defaulting the second case to on would switch a feature on in a game whose
 * players never chose it, which is what these cover.
 */

const KEY = 'carcassonne-companion:game'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v) },
    removeItem: (k: string) => { data.delete(k) },
    clear: () => { data.clear() },
    key: () => null,
    length: 0,
  }
}

let store: ReturnType<typeof memoryStorage>

beforeEach(() => {
  store = memoryStorage()
  vi.stubGlobal('localStorage', store)
})

afterEach(() => { vi.unstubAllGlobals() })

/** Write a save whose expansion config is exactly `expansions`. */
const save = (expansions: unknown) => {
  store.setItem(KEY, JSON.stringify({
    players: [], log: [], started: true, expansions,
  }))
}

describe('loadGame expansion migration', () => {
  it('leaves a new expansion OFF in a save written before it existed', () => {
    // Every expansion the previous release knew about, explicitly chosen.
    const before = Object.fromEntries(
      EXPANSIONS.filter((e) => e.id !== 'tower').map((e) => [e.id, true]),
    )
    save(before)
    expect(loadGame().expansions.tower).toBe(false)
  })

  it('does not disturb the choices that save already recorded', () => {
    save({ innsCathedrals: true, circus: false })
    const { expansions } = loadGame()
    expect(expansions.innsCathedrals).toBe(true)
    expect(expansions.circus).toBe(false)
  })

  it('keeps The Tower on once a player has actually turned it on', () => {
    save({ tower: true })
    expect(loadGame().expansions.tower).toBe(true)
  })

  // The other kind of missing key: a save from before the picker shipped, when
  // every implemented expansion was simply available.
  it('still turns the older expansions on for a save with no config at all', () => {
    store.setItem(KEY, JSON.stringify({ players: [], log: [], started: true }))
    const { expansions } = loadGame()
    expect(expansions.innsCathedrals).toBe(true)
    expect(expansions.abbeyMayor).toBe(true)
    expect(expansions.tower).toBe(false)
  })
})
