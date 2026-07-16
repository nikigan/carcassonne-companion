import { DurableObject } from 'cloudflare:workers'
import type { ClubView, FinishedGame, RosterPlayer } from '../types'
import { hashPassword, verifyPassword, randomToken } from './crypto'
import { mergeRoster } from './roster'

interface ClubData {
  code: string
  name: string
  pwSalt: string
  pwHash: string
  writeToken: string
  createdAt: number
  roster: RosterPlayer[]
  history: FinishedGame[]
}

const EMPTY: ClubData = {
  code: '', name: '', pwSalt: '', pwHash: '', writeToken: '', createdAt: 0, roster: [], history: [],
}

export class Club extends DurableObject<Env> {
  private data: ClubData = EMPTY

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS club (k TEXT PRIMARY KEY, v TEXT NOT NULL)`)
      const row = ctx.storage.sql.exec<{ v: string }>(`SELECT v FROM club WHERE k = 'data'`).toArray()[0]
      if (row) this.data = JSON.parse(row.v) as ClubData
    })
  }

  private persist() {
    this.ctx.storage.sql.exec(
      `INSERT INTO club (k, v) VALUES ('data', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`,
      JSON.stringify(this.data),
    )
  }

  private view(): ClubView {
    return { code: this.data.code, name: this.data.name, roster: this.data.roster, history: this.data.history }
  }

  private authed(request: Request): boolean {
    const m = (request.headers.get('Authorization') ?? '').match(/^Bearer (.+)$/)
    return this.data.writeToken !== '' && m?.[1] === this.data.writeToken
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const parts = url.pathname.split('/').filter(Boolean) // ['api','club','<code>', ...sub]
    const code = decodeURIComponent(parts[2] ?? '').toUpperCase()
    const sub = parts.slice(3) // [] | ['auth'] | ['games'] | ['roster', '<id>']
    const exists = this.data.code !== ''

    // CREATE — only on an empty DO.
    if (request.method === 'POST' && sub.length === 0) {
      if (exists) return Response.json({ error: 'exists' }, { status: 409 })
      const body = (await request.json().catch(() => null)) as { name?: unknown; password?: unknown } | null
      const password = typeof body?.password === 'string' ? body.password : ''
      if (password.length < 1) return Response.json({ error: 'bad request' }, { status: 400 })
      const { salt, hash } = await hashPassword(password)
      const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : code
      this.data = {
        code, name, pwSalt: salt, pwHash: hash, writeToken: randomToken(),
        createdAt: Date.now(), roster: [], history: [],
      }
      this.persist()
      return Response.json({ token: this.data.writeToken, club: this.view() })
    }

    if (!exists) return Response.json({ error: 'not found' }, { status: 404 })

    // AUTH — unlock/join with the password.
    if (request.method === 'POST' && sub[0] === 'auth') {
      const body = (await request.json().catch(() => null)) as { password?: unknown } | null
      const password = typeof body?.password === 'string' ? body.password : ''
      const ok = await verifyPassword(password, this.data.pwSalt, this.data.pwHash)
      if (!ok) return Response.json({ error: 'unauthorized' }, { status: 401 })
      return Response.json({ token: this.data.writeToken, club: this.view() })
    }

    // Everything below requires the write token.
    if (!this.authed(request)) return Response.json({ error: 'unauthorized' }, { status: 401 })

    if (request.method === 'GET' && sub.length === 0) {
      return Response.json({ club: this.view() })
    }

    // APPEND a finished game (idempotent by game id; merges the roster).
    if (request.method === 'POST' && sub[0] === 'games') {
      const body = (await request.json().catch(() => null)) as { game?: FinishedGame } | null
      const game = body?.game
      if (!game || typeof game.id !== 'string' || !Array.isArray(game.standings)) {
        return Response.json({ error: 'bad request' }, { status: 400 })
      }
      if (this.data.history.some((g) => g.id === game.id)) return Response.json({ club: this.view() })
      const now = Date.now()
      let counter = 0
      const { roster, resolved } = mergeRoster(this.data.roster, game.standings, {
        now, genId: () => `${game.id}-r${counter++}`,
      })
      const stored: FinishedGame = {
        id: game.id, playedAt: game.playedAt || now, expansions: game.expansions, standings: resolved,
      }
      this.data = { ...this.data, roster, history: [...this.data.history, stored] }
      this.persist()
      return Response.json({ club: this.view() })
    }

    // RENAME a roster player.
    if (request.method === 'PATCH' && sub[0] === 'roster' && sub[1]) {
      const id = decodeURIComponent(sub[1])
      const body = (await request.json().catch(() => null)) as { name?: unknown } | null
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      if (!name) return Response.json({ error: 'bad request' }, { status: 400 })
      this.data = { ...this.data, roster: this.data.roster.map((p) => (p.id === id ? { ...p, name } : p)) }
      this.persist()
      return Response.json({ club: this.view() })
    }

    // SOFT-DELETE a roster player (history untouched).
    if (request.method === 'DELETE' && sub[0] === 'roster' && sub[1]) {
      const id = decodeURIComponent(sub[1])
      this.data = {
        ...this.data,
        roster: this.data.roster.map((p) => (p.id === id ? { ...p, deletedAt: Date.now() } : p)),
      }
      this.persist()
      return Response.json({ club: this.view() })
    }

    return Response.json({ error: 'not found' }, { status: 404 })
  }
}
