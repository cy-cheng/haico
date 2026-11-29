import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { TestContext } from 'node:test'
import type { MobileSession } from '@waymark/contracts'
import { testDatabase } from '../db/index.js'
import { localConfig, type ServerConfig } from '../config.js'
import type { ChannelAccess } from '../auth/discord.js'
import { ensureInvite } from '../trip/invite.js'
import { buildServer, type DemoSession, type ServerDeps } from './server.js'

export const publicUrl = 'https://waymark.example.test'

// A Discord that knows users by the code they present: "code-<id>" signs in user <id>.
export const discordUsers: Record<string, { username: string; global_name?: string }> = {
  '111': { username: 'mia', global_name: 'Mia' },
  '222': { username: 'alex' },
  '333': { username: 'ben', global_name: 'Ben' },
}

export type DiscordCall = { url: string; method: string; body: string; authorization: string | null }

export function fakeDiscord(calls: DiscordCall[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body ? String(init.body) : ''
    const headers = new Headers(init?.headers)
    calls.push({ url, method: init?.method ?? 'GET', body, authorization: headers.get('authorization') })
    const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
    if (url === 'https://discord.com/api/v10/oauth2/token') {
      const form = new URLSearchParams(body)
      const id = /^code-(\d+)$/.exec(form.get('code') ?? '')?.[1]
      if (form.get('client_id') !== 'client-id' || form.get('client_secret') !== 'client-secret' || form.get('grant_type') !== 'authorization_code'
        || form.get('redirect_uri') !== publicUrl + '/api/v1/auth/discord/callback' || !id) return reply(400, { error: 'invalid_grant' })
      return reply(200, { access_token: 'discord-token-' + id, token_type: 'Bearer' })
    }
    if (url === 'https://discord.com/api/v10/users/@me') {
      const id = /^Bearer discord-token-(\d+)$/.exec(headers.get('authorization') ?? '')?.[1]
      return id && discordUsers[id] ? reply(200, { id, ...discordUsers[id] }) : reply(401, { message: '401: Unauthorized' })
    }
    return reply(404, {})
  }) as typeof fetch
}

export type Readable = Record<string, string[]>

// Channel access from a table: channel id -> user ids who can read it.
export function fakeChannels(readable: Readable): ChannelAccess {
  return { async read(userId, channelId) { return readable[channelId]?.includes(userId) ? { name: 'channel-' + channelId } : null } }
}

export const testConfig = (overrides: Partial<ServerConfig> = {}): ServerConfig => localConfig({
  publicUrl, allowLocalOrigins: false, devSessions: false,
  discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: null },
  ...overrides,
})

export function testServer(t: TestContext, deps: Partial<ServerDeps> & { db?: DatabaseSync } = {}) {
  const db = deps.db ?? testDatabase()
  const server = buildServer(db, {
    config: testConfig(), fetch: fakeDiscord(), channelAccess: fakeChannels({}),
    queue: undefined, ...deps,
  })
  t.after(async () => {
    await server.queue.stop()
    await server.app.close()
    if (!deps.db) db.close()
  })
  return { db, ...server }
}

export const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url'), state: randomBytes(16).toString('base64url') }
}

type Inject = { inject: (options: object) => Promise<{ statusCode: number; headers: Record<string, unknown>; json: <T>() => T; body: string }> }

// Runs the whole sign-in as the app would: browser to Discord and back, then the code exchange.
export async function signIn(server: { app: Inject }, discordCode: string): Promise<MobileSession> {
  const login = pkce()
  const start = await server.app.inject({
    url: '/api/v1/auth/discord?' + new URLSearchParams({ state: login.state, code_challenge: login.challenge, code_challenge_method: 'S256' }),
  })
  const cookie = String(start.headers['set-cookie']).split(';')[0]
  const oauthState = new URL(String(start.headers.location)).searchParams.get('state')!
  const back = await server.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: oauthState, code: discordCode }), headers: { cookie },
  })
  const code = new URL(String(back.headers.location)).searchParams.get('code')!
  const exchange = await server.app.inject({ method: 'POST', url: '/api/v1/auth/mobile/exchange', payload: { code, code_verifier: login.verifier } })
  if (exchange.statusCode !== 200) throw new Error('Sign-in failed: ' + exchange.body)
  return exchange.json<MobileSession>()
}

export const bearer = (session: MobileSession) => ({ authorization: 'Bearer ' + session.accessToken })

export const demoTokens = (): Map<string, DemoSession> =>
  new Map([['demo-alex', { memberId: 'alex', expiresAt: Date.now() + 60_000 }]])

// The invite token a test passes when it joins a trip: read straight from the database, as a member would copy it from the app.
export const inviteFor = (db: DatabaseSync, tripId: string): string | undefined =>
  db.prepare('SELECT 1 FROM trips WHERE id = ?').get(tripId) ? ensureInvite(db, tripId) : undefined
