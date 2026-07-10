import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword, randomToken } from './crypto'

describe('password hashing', () => {
  it('round-trips the correct password and rejects a wrong one', async () => {
    const { salt, hash } = await hashPassword('correct horse')
    expect(await verifyPassword('correct horse', salt, hash)).toBe(true)
    expect(await verifyPassword('wrong', salt, hash)).toBe(false)
  })

  it('uses a fresh salt each time', async () => {
    const a = await hashPassword('same')
    const b = await hashPassword('same')
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
  })

  it('randomToken returns a non-empty, varying string', () => {
    expect(randomToken().length).toBeGreaterThan(0)
    expect(randomToken()).not.toBe(randomToken())
  })
})
