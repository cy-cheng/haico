import assert from 'node:assert/strict'
import test from 'node:test'
import type { Me, Member, MobileSession } from '@waymark/contracts'
import { discordChannelAccess } from './discord.js'
import { s256 } from './store.js'
import { bearer, fakeDiscord, pkce, publicUrl, signIn, testConfig, testServer, type DiscordCall } from '../http/test-support.js'

const start = (state: string, challenge: string, extra: Record<string, string> = {}) =>
  '/api/v1/auth/discord?' + new URLSearchParams({ state, code_challenge: challenge, code_challenge_method: 'S256', ...extra })

test('signing in with Discord ends in a session that identifies the member, lasts 7 days unused and can be revoked', async t => {
  const calls: DiscordCall[] = []
  let clock = Date.parse('2026-12-01T00:00:00Z')
  const api = testServer(t, { fetch: fakeDiscord(calls), now: () => clock })
  const login = pkce()
  const begin = await api.app.inject({ url: start(login.state, login.challenge) })
  assert.equal(begin.statusCode, 302)
  const authorize = new URL(String(begin.headers.location))
  assert.equal(authorize.origin + authorize.pathname, 'https://discord.com/oauth2/authorize')
  assert.equal(authorize.searchParams.get('client_id'), 'client-id')
  assert.equal(authorize.searchParams.get('redirect_uri'), publicUrl + '/api/v1/auth/discord/callback')
  assert.equal(authorize.searchParams.get('scope'), 'identify')
  const oauthState = authorize.searchParams.get('state')!
  assert.notEqual(oauthState, login.state, 'Discord gets its own one-time state, not the app state')
  const cookie = String(begin.headers['set-cookie'])
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Lax/)
  assert.match(cookie, /Secure/)

  const back = await api.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: oauthState, code: 'code-111' }), headers: { cookie: cookie.split(';')[0] },
  })
  assert.equal(back.statusCode, 302)
  const landing = new URL(String(back.headers.location))
  assert.equal(landing.protocol + '//' + landing.host + landing.pathname, 'waymark://auth/callback')
  assert.equal(landing.searchParams.get('state'), login.state)
  const code = landing.searchParams.get('code')!
  assert.deepEqual(calls.map(call => call.url), ['https://discord.com/api/v10/oauth2/token', 'https://discord.com/api/v10/users/@me'])
  assert.doesNotMatch(landing.href, /discord-token/)

  const exchange = await api.app.inject({ method: 'POST', url: '/api/v1/auth/mobile/exchange', payload: { code, code_verifier: login.verifier } })
  assert.equal(exchange.statusCode, 200, exchange.body)
  const session = exchange.json<MobileSession>()
  assert.equal(session.tokenType, 'Bearer')
  assert.equal(Date.parse(session.expiresAt), clock + 7 * 24 * 60 * 60 * 1000)

  const me = await api.app.inject({ url: '/api/v1/me', headers: bearer(session) })
  assert.deepEqual(me.json<Member>(), { id: '111', name: 'Mia', expiresAt: session.expiresAt })
  assert.equal((await api.app.inject({ url: '/api/v1/trips', headers: bearer(session) })).statusCode, 200)

  clock += 7 * 24 * 60 * 60 * 1000 + 1
  assert.equal((await api.app.inject({ url: '/api/v1/me', headers: bearer(session) })).statusCode, 401)
})

test('a session is revoked on logout, and the stored credentials are hashes', async t => {
  const api = testServer(t)
  const session = await signIn(api, 'code-222')
  assert.equal((await api.app.inject({ url: '/api/v1/me', headers: bearer(session) })).json<Member>().name, 'alex')
  const logout = await api.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: bearer(session) })
  assert.equal(logout.statusCode, 204)
  assert.equal((await api.app.inject({ url: '/api/v1/me', headers: bearer(session) })).statusCode, 401)
  assert.equal((await api.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: bearer(session) })).statusCode, 401)
  assert.equal((await api.app.inject({ method: 'POST', url: '/api/v1/auth/logout' })).statusCode, 401)
  const stored = JSON.stringify(api.db.prepare('SELECT * FROM sessions').all())
  assert.ok(!stored.includes(session.accessToken))
  assert.ok(api.db.prepare('SELECT revoked_at FROM sessions').get()?.revoked_at)
})

test('a Waymark code works once, only with its verifier, and only for 60 seconds', async t => {
  let clock = 1_800_000_000_000
  const api = testServer(t, { now: () => clock })
  async function codeFor(login = pkce()) {
    const begin = await api.app.inject({ url: start(login.state, login.challenge) })
    const back = await api.app.inject({
      url: '/api/v1/auth/discord/callback?' + new URLSearchParams({
        state: new URL(String(begin.headers.location)).searchParams.get('state')!, code: 'code-111',
      }), headers: { cookie: String(begin.headers['set-cookie']).split(';')[0] },
    })
    return { login, code: new URL(String(back.headers.location)).searchParams.get('code')! }
  }
  const exchange = (code: string, code_verifier: string) =>
    api.app.inject({ method: 'POST', url: '/api/v1/auth/mobile/exchange', payload: { code, code_verifier } })

  const first = await codeFor()
  assert.equal((await exchange(first.code, first.login.verifier)).statusCode, 200)
  const replay = await exchange(first.code, first.login.verifier)
  assert.equal(replay.statusCode, 401)
  assert.equal(replay.json().error.code, 'UNAUTHENTICATED')

  const second = await codeFor()
  const wrong = pkce().verifier
  assert.equal((await exchange(second.code, wrong)).statusCode, 401)
  assert.equal((await exchange(second.code, second.login.verifier)).statusCode, 401, 'a wrong verifier also burns the code')

  const third = await codeFor()
  clock += 61_000
  assert.equal((await exchange(third.code, third.login.verifier)).statusCode, 401)

  assert.equal((await exchange('x', 'short')).statusCode, 422)
  assert.equal((await api.app.inject({ method: 'POST', url: '/api/v1/auth/mobile/exchange', payload: { code: 'x', code_verifier: wrong, extra: 1 } })).statusCode, 422)
  assert.equal(s256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
})

test('cancelling at Discord returns access_denied with the app state, and a bad state ends in the browser', async t => {
  const api = testServer(t)
  const login = pkce()
  const begin = await api.app.inject({ url: start(login.state, login.challenge) })
  const cookie = String(begin.headers['set-cookie']).split(';')[0]
  const oauthState = new URL(String(begin.headers.location)).searchParams.get('state')!

  // The same state from a different browser has no cookie, so it neither redirects nor spends the state.
  const stranger = await api.app.inject({ url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: oauthState, error: 'access_denied' }) })
  assert.equal(stranger.statusCode, 400)
  assert.match(stranger.headers['content-type'] as string, /text\/html/)
  assert.equal(stranger.headers.location, undefined)
  const forged = await api.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: 'not-a-state', code: 'code-111' }), headers: { cookie },
  })
  assert.equal(forged.statusCode, 400)

  const denied = await api.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: oauthState, error: 'access_denied' }), headers: { cookie },
  })
  assert.equal(denied.statusCode, 302)
  const landing = new URL(String(denied.headers.location))
  assert.equal(landing.searchParams.get('error'), 'access_denied')
  assert.equal(landing.searchParams.get('state'), login.state)
  assert.equal(landing.searchParams.get('code'), null)
  // The OAuth state is one-time.
  const again = await api.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: oauthState, code: 'code-111' }), headers: { cookie },
  })
  assert.equal(again.statusCode, 400)
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM auth_codes').get()?.n, 0)
})

test('a failed token exchange with Discord returns access_denied and creates no code or user', async t => {
  const api = testServer(t)
  const login = pkce()
  const begin = await api.app.inject({ url: start(login.state, login.challenge) })
  const back = await api.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({
      state: new URL(String(begin.headers.location)).searchParams.get('state')!, code: 'rejected',
    }), headers: { cookie: String(begin.headers['set-cookie']).split(';')[0] },
  })
  assert.equal(new URL(String(back.headers.location)).searchParams.get('error'), 'access_denied')
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM users').get()?.n, 0)
})

test('the start of sign-in validates the app parameters and requires Discord settings', async t => {
  const api = testServer(t)
  const ok = pkce()
  for (const query of [
    start(ok.state, ok.challenge, { code_challenge_method: 'plain' }),
    start('short', ok.challenge),
    start(ok.state, 'too-short'),
    '/api/v1/auth/discord',
  ]) {
    const result = await api.app.inject({ url: query })
    assert.equal(result.statusCode, 422, query)
    assert.equal(result.json().error.code, 'INVALID_INPUT')
  }
  const unconfigured = testServer(t, { config: testConfig({ discord: { clientId: null, clientSecret: null, botToken: null } }) })
  const result = await unconfigured.app.inject({ url: start(ok.state, ok.challenge) })
  assert.equal(result.statusCode, 503)
  assert.equal(result.json().error.code, 'AUTH_NOT_CONFIGURED')
})

test('demo tokens work only when the server is given them, and never for a deployed config', async t => {
  const demo = new Map([['demo-token', { memberId: 'alex', expiresAt: Date.now() + 60_000 }]])
  const withDemo = testServer(t, { demoSessions: demo })
  assert.equal((await withDemo.app.inject({ url: '/api/v1/trips', headers: { authorization: 'Bearer demo-token' } })).statusCode, 200)
  const without = testServer(t)
  assert.equal((await without.app.inject({ url: '/api/v1/trips', headers: { authorization: 'Bearer demo-token' } })).statusCode, 401)
})

test('channel access follows Discord permissions: roles, then channel overwrites, with the owner and administrators allowed', async t => {
  const VIEW = 1 << 10
  const HISTORY = 1 << 16
  const roles = [
    { id: 'g1', permissions: String(VIEW | HISTORY) }, // @everyone
    { id: 'staff', permissions: '8' },
    { id: 'muted', permissions: '0' },
  ]
  type Overwrite = { id: string; type: number; allow: string; deny: string }
  function access(overwrites: Overwrite[], members: Record<string, string[]>) {
    return discordChannelAccess('bot-token', (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/api/v10', '')
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bot bot-token')
      const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
      if (path === '/channels/555') return reply({ guild_id: 'g1', name: 'taipei', permission_overwrites: overwrites })
      if (path === '/channels/556') return reply({ name: 'dm' })
      if (path === '/channels/557') return reply({}, 404)
      if (path === '/guilds/g1') return reply({ owner_id: '900', name: 'Trip crew' })
      if (path === '/guilds/g1/roles') return reply(roles)
      const member = /^\/guilds\/g1\/members\/(\d+)$/.exec(path)?.[1]
      if (member) return members[member] ? reply({ roles: members[member] }) : reply({}, 404)
      return reply({}, 404)
    }) as typeof fetch)
  }
  const members = { '1': [], '2': ['muted'], '3': ['staff'], '900': [], '4': ['muted'] }
  const hidden: Overwrite[] = [
    { id: 'g1', type: 0, allow: '0', deny: String(VIEW) }, // @everyone cannot see
    { id: 'muted', type: 0, allow: String(VIEW), deny: '0' },
  ]
  const open = access([], members)
  assert.deepEqual(await open.read('1', '555'), { name: 'taipei', guildName: 'Trip crew' })
  assert.equal(await open.read('7', '555'), null, 'not a guild member')
  assert.equal(await open.read('1', '556'), null, 'direct messages are not trips')
  assert.equal(await open.read('1', '557'), null)
  assert.equal(await open.read('1', 'not-a-number'), null)
  const restricted = access(hidden, members)
  assert.equal(await restricted.read('1', '555'), null, 'the @everyone overwrite hides the channel')
  assert.ok(await restricted.read('2', '555'), 'a role overwrite grants it back')
  assert.ok(await restricted.read('3', '555'), 'administrators read everything')
  assert.ok(await restricted.read('900', '555'), 'the guild owner reads everything')
  const denied = access([{ id: '4', type: 1, allow: '0', deny: String(HISTORY) }], members)
  assert.equal(await denied.read('4', '555'), null, 'a member overwrite can remove history access')
  const down = discordChannelAccess('bot-token', (async () => new Response('', { status: 500 })) as typeof fetch)
  await assert.rejects(down.read('1', '555'), (error: { status: number }) => error.status === 503)
  t.diagnostic('channel access cases checked')
})

test('starting a sign-in is rate limited per client, answering 429 with Retry-After and writing nothing more', async t => {
  let clock = Date.parse('2026-12-01T00:00:00Z')
  const api = testServer(t, { now: () => clock })
  const rows = () => Number(api.db.prepare('SELECT count(*) AS n FROM auth_logins').get()!.n)
  const login = pkce()
  const hit = (ip = '10.0.0.1') => api.app.inject({ url: start(login.state, login.challenge), remoteAddress: ip })
  for (let n = 0; n < 20; n++) assert.equal((await hit()).statusCode, 302, 'attempt ' + (n + 1))
  const limited = await hit()
  assert.equal(limited.statusCode, 429)
  assert.equal(limited.json().error.code, 'RATE_LIMITED')
  assert.equal(Number(limited.headers['retry-after']), 3)
  assert.equal(rows(), 20, 'a refused attempt stores nothing')
  assert.equal((await hit('10.0.0.2')).statusCode, 302, 'another client is not affected')
  clock += 3000
  assert.equal((await hit()).statusCode, 302, 'a token is earned back')
  assert.equal((await hit()).statusCode, 429)
})

test('expired sign-in rows are purged on a timer, not only when the next login starts', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let clock = Date.parse('2026-12-01T00:00:00Z')
  const api = testServer(t, { now: () => clock })
  const login = pkce()
  for (const ip of ['10.0.0.1', '10.0.0.2', '10.0.0.3']) {
    assert.equal((await api.app.inject({ url: start(login.state, login.challenge), remoteAddress: ip })).statusCode, 302)
  }
  const rows = () => Number(api.db.prepare('SELECT count(*) AS n FROM auth_logins').get()!.n)
  assert.equal(rows(), 3)
  clock += 30 * 60 * 1000
  t.mock.timers.tick(10 * 60 * 1000)
  assert.equal(rows(), 0, 'nobody logged in again, yet the abandoned rows are gone')
})

const hour = 60 * 60 * 1000
const day = 24 * hour

test('a session slides: use extends it to 7 days from now, at most once an hour, and never past 30 days from sign-in', async t => {
  let clock = Date.parse('2026-12-01T00:00:00Z')
  const api = testServer(t, { now: () => clock })
  const session = await signIn(api, 'code-111')
  const signedIn = clock
  const stored = () => Number(api.db.prepare('SELECT expires_at FROM sessions').get()!.expires_at)
  const me = async () => {
    const response = await api.app.inject({ url: '/api/v1/me', headers: bearer(session) })
    assert.equal(response.statusCode, 200)
    return response
  }
  assert.equal(stored(), signedIn + 7 * day)

  // Within the hour nothing is written.
  clock += 30 * 60 * 1000
  await me()
  assert.equal(stored(), signedIn + 7 * day)

  // An hour later the use pushes the end to a week from now. /me and the response header both report it.
  clock = signedIn + 3 * day
  const response = await me()
  assert.equal(stored(), clock + 7 * day)
  assert.equal(response.json<Me>().expiresAt, new Date(clock + 7 * day).toISOString())
  assert.equal(response.headers['x-session-expires-at'], new Date(clock + 7 * day).toISOString())
  // Other authenticated routes carry the header too; the write is throttled, the answer is the same.
  clock += 10 * 60 * 1000
  const trips = await api.app.inject({ url: '/api/v1/trips', headers: bearer(session) })
  assert.equal(trips.headers['x-session-expires-at'], new Date(signedIn + 10 * day).toISOString())
  assert.equal(stored(), signedIn + 10 * day)

  // Used every few days, it keeps going, but the 30th day after sign-in is the end.
  for (let at = 6; at <= 26; at += 3) { clock = signedIn + at * day; await me() }
  assert.equal(stored(), signedIn + 30 * day)
  clock = signedIn + 29 * day
  assert.equal((await me()).json<Me>().expiresAt, new Date(signedIn + 30 * day).toISOString())
  clock = signedIn + 30 * day + 1
  const gone = await api.app.inject({ url: '/api/v1/me', headers: bearer(session) })
  assert.equal(gone.statusCode, 401)
  assert.equal(gone.headers['x-session-expires-at'], undefined)
})

test('an unused session ends 7 days after its last use, and a revoked session is not revived by a request', async t => {
  let clock = Date.parse('2026-12-01T00:00:00Z')
  const api = testServer(t, { now: () => clock })
  const first = await signIn(api, 'code-111')
  clock += 2 * day
  assert.equal((await api.app.inject({ url: '/api/v1/me', headers: bearer(first) })).statusCode, 200)
  clock += 7 * day - 1
  assert.equal((await api.app.inject({ url: '/api/v1/me', headers: bearer(first) })).statusCode, 200)
  clock += 7 * day + 1
  assert.equal((await api.app.inject({ url: '/api/v1/me', headers: bearer(first) })).statusCode, 401)

  const second = await signIn(api, 'code-222')
  assert.equal((await api.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: bearer(second) })).statusCode, 204)
  clock += 3 * day
  assert.equal((await api.app.inject({ url: '/api/v1/me', headers: bearer(second) })).statusCode, 401)
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM sessions WHERE revoked_at IS NOT NULL AND expires_at > ?').get(clock)?.n, 1)
})

test('a session created before sliding existed (24 hours) is lengthened on its next use', async t => {
  let clock = Date.parse('2026-12-01T00:00:00Z')
  const api = testServer(t, { now: () => clock })
  const session = await signIn(api, 'code-111')
  api.db.prepare('UPDATE sessions SET expires_at = ?').run(clock + day)
  clock += 20 * hour
  const me = await api.app.inject({ url: '/api/v1/me', headers: bearer(session) })
  assert.equal(me.json<Me>().expiresAt, new Date(clock + 7 * day).toISOString())
})

test('demo sessions keep their fixed expiry and report it', async t => {
  const expiresAt = Date.parse('2026-12-01T02:00:00Z')
  let clock = Date.parse('2026-12-01T00:00:00Z')
  const api = testServer(t, { now: () => clock, demoSessions: new Map([['demo-token', { memberId: 'alex', expiresAt }]]) })
  api.db.prepare('INSERT INTO users (id, name, created_at) VALUES (?, ?, ?)').run('alex', 'Alex', 0)
  const ask = () => api.app.inject({ url: '/api/v1/me', headers: { authorization: 'Bearer demo-token' } })
  clock += hour
  const response = await ask()
  assert.equal(response.json<Me>().expiresAt, new Date(expiresAt).toISOString())
  assert.equal(response.headers['x-session-expires-at'], new Date(expiresAt).toISOString())
  clock = expiresAt
  assert.equal((await ask()).statusCode, 401)
})

test('a browser sign-in with return=web comes back to the public origin, never to an address the caller names', async t => {
  const api = testServer(t)
  const login = pkce()
  const begin = await api.app.inject({ url: start(login.state, login.challenge, { return: 'web' }) })
  assert.equal(begin.statusCode, 302)
  const cookie = String(begin.headers['set-cookie']).split(';')[0]
  const oauthState = new URL(String(begin.headers.location)).searchParams.get('state')!
  const back = await api.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: oauthState, code: 'code-111' }), headers: { cookie },
  })
  assert.equal(back.statusCode, 302)
  const landing = new URL(String(back.headers.location))
  assert.equal(landing.origin + landing.pathname, publicUrl + '/auth/callback')
  assert.equal(landing.searchParams.get('state'), login.state)
  // The web app finishes with the same exchange as the phone app, under either name.
  const exchange = await api.app.inject({ method: 'POST', url: '/api/v1/auth/exchange', payload: { code: landing.searchParams.get('code'), code_verifier: login.verifier } })
  assert.equal(exchange.statusCode, 200, exchange.body)
  assert.equal((await api.app.inject({ url: '/api/v1/me', headers: bearer(exchange.json<MobileSession>()) })).json<Me>().name, 'Mia')

  // A user who denies access on Discord is sent back to the web app with error=access_denied.
  const second = pkce()
  const again = await api.app.inject({ url: start(second.state, second.challenge, { return: 'web' }) })
  const denied = await api.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: new URL(String(again.headers.location)).searchParams.get('state')!, error: 'access_denied' }),
    headers: { cookie: String(again.headers['set-cookie']).split(';')[0] },
  })
  const deniedLanding = new URL(String(denied.headers.location))
  assert.equal(deniedLanding.origin + deniedLanding.pathname, publicUrl + '/auth/callback')
  assert.equal(deniedLanding.searchParams.get('error'), 'access_denied')
  assert.equal(deniedLanding.searchParams.get('code'), null)

  // The phone app's default is unchanged, and anything but app or web is refused (no open redirect).
  const third = pkce()
  const phone = await api.app.inject({ url: start(third.state, third.challenge, { return: 'app' }) })
  const phoneBack = await api.app.inject({
    url: '/api/v1/auth/discord/callback?' + new URLSearchParams({ state: new URL(String(phone.headers.location)).searchParams.get('state')!, error: 'access_denied' }),
    headers: { cookie: String(phone.headers['set-cookie']).split(';')[0] },
  })
  assert.match(String(phoneBack.headers.location), /^waymark:\/\/auth\/callback\?/)
  for (const value of ['https://evil.example/steal', '//evil.example', 'WEB', '']) {
    const fourth = pkce()
    const refused = await api.app.inject({ url: start(fourth.state, fourth.challenge, { return: value }) })
    assert.equal(refused.statusCode, 422, value)
    assert.equal(refused.json().error.code, 'INVALID_INPUT')
  }
})
