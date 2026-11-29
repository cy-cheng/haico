import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'
import { RequestError } from './api'
import {
  authCallbackUrl, authorizeUrl, base64url, beginLogin, clearPendingLink, createPkce, exchangeCode, finishLogin, loadPendingLink,
  loadPendingLogin, loadSession, revokeSession, saveSession, savePendingLink, sessionValid, type Entropy, type KeyValue, type LoginDeps,
} from './auth'

const entropy: Entropy = {
  randomBytes: (count) => randomBytes(count),
  sha256: async (data) => createHash('sha256').update(data).digest(),
}

function memoryStore(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    async get(key) { return data.get(key) ?? null },
    async set(key, value) { data.set(key, value) },
    async remove(key) { data.delete(key) },
  }
}

const hour = 60 * 60_000
const session = (now: number, origin = 'https://waymark.example') => ({
  tokenType: 'Bearer', accessToken: 'session-token', expiresAt: new Date(now + 24 * hour).toISOString(), origin,
})

// A server that issues one session for the code it was given and checks the PKCE verifier like the real one.
function fakeServer(now: number, challenges: Map<string, string>) {
  const calls: { url: string; body: unknown }[] = []
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url: String(input), body })
    if (String(input).endsWith('/api/v1/auth/mobile/exchange')) {
      const challenge = challenges.get(body.code)
      const proven = challenge && createHash('sha256').update(body.code_verifier).digest('base64url') === challenge
      return proven
        ? new Response(JSON.stringify(session(now)), { status: 200 })
        : new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'The sign-in code is invalid, used or expired. Sign in again.' } }), { status: 401 })
    }
    return new Response(null, { status: 204 })
  }) as typeof fetch
  return { http, calls }
}

test('base64url matches the RFC 4648 encoding without padding', () => {
  for (const bytes of [[], [0xfb], [0xfb, 0xff], [0xfb, 0xff, 0xfe], [1, 2, 3, 4, 5, 6, 7]]) {
    assert.equal(base64url(Uint8Array.from(bytes)), Buffer.from(bytes).toString('base64url'))
  }
})

test('the PKCE values satisfy what the server checks, and the challenge is the SHA-256 of the verifier', async () => {
  const pkce = await createPkce(entropy)
  assert.match(pkce.state, /^[A-Za-z0-9._~-]{16,200}$/)
  assert.match(pkce.verifier, /^[A-Za-z0-9._~-]{43,128}$/)
  assert.match(pkce.challenge, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(pkce.challenge, createHash('sha256').update(pkce.verifier).digest('base64url'))
  const url = new URL(authorizeUrl('https://waymark.example/', pkce))
  assert.equal(url.origin + url.pathname, 'https://waymark.example/api/v1/auth/discord')
  assert.deepEqual(Object.fromEntries(url.searchParams), { state: pkce.state, code_challenge: pkce.challenge, code_challenge_method: 'S256' })
  assert.throws(() => authorizeUrl('http://waymark.example', pkce), /HTTPS/)
})

test('sign-in: browser, callback, exchange; the session is saved and the verifier is gone', async () => {
  const now = Date.now()
  const store = memoryStore()
  const challenges = new Map<string, string>()
  const server = fakeServer(now, challenges)
  let opened = ''
  const deps: LoginDeps = {
    store, entropy, http: server.http, now: () => now, settleMs: 0, sleep: async () => undefined,
    async openAuth(url, redirect) {
      opened = url
      assert.equal(redirect, authCallbackUrl)
      const query = new URL(url).searchParams
      challenges.set('one-time-code', query.get('code_challenge')!)
      return { type: 'success', url: `${redirect}?state=${query.get('state')}&code=one-time-code` }
    },
  }
  const outcome = await beginLogin(deps, 'https://waymark.example')
  assert.equal(outcome.kind, 'signed-in')
  assert.ok(opened.startsWith('https://waymark.example/api/v1/auth/discord?'))
  assert.equal(server.calls.length, 1)
  assert.equal(await loadPendingLogin(store, now), null)
  assert.deepEqual(await loadSession(store, now), outcome.kind === 'signed-in' ? outcome.session : null)
  assert.equal((await loadSession(store, now))?.origin, 'https://waymark.example')
})

test('a callback with another state, no login waiting or a repeated use is ignored; refusal ends the attempt', async () => {
  const now = Date.now()
  const store = memoryStore()
  const server = fakeServer(now, new Map())
  const deps = { store, http: server.http, now: () => now }
  assert.equal((await finishLogin(deps, 'waymark://auth/callback?state=' + 'c'.repeat(32) + '&code=x')).kind, 'ignored')
  assert.equal((await finishLogin(deps, 'waymark://trips/taipei')).kind, 'ignored')

  let state = ''
  const login: LoginDeps = { ...deps, entropy, settleMs: 0, sleep: async () => undefined,
    async openAuth(url, redirect) { state = new URL(url).searchParams.get('state')!; return { type: 'success', url: `${redirect}?state=${state}&error=access_denied` } } }
  assert.deepEqual(await beginLogin(login, 'https://waymark.example'), { kind: 'denied' })
  assert.equal(await loadPendingLogin(store, now), null)
  // The same callback again, or one with a state we never started, must not sign anyone in.
  assert.equal((await finishLogin(deps, `waymark://auth/callback?state=${state}&code=x`)).kind, 'ignored')
  assert.equal(server.calls.length, 0)
  assert.equal(await loadSession(store, now), null)
})

test('a callback for a different state does not use up the waiting login', async () => {
  const now = Date.now()
  const store = memoryStore()
  const server = fakeServer(now, new Map())
  const login: LoginDeps = { store, entropy, http: server.http, now: () => now, settleMs: 0, sleep: async () => undefined,
    openAuth: async () => ({ type: 'cancel' }) }
  const pending = await createPkce(entropy)
  await store.set('waymark.login', JSON.stringify({ state: pending.state, verifier: pending.verifier, origin: 'https://waymark.example', startedAt: now }))
  assert.equal((await finishLogin(login, 'waymark://auth/callback?state=' + 'd'.repeat(32) + '&code=x')).kind, 'ignored')
  assert.equal((await loadPendingLogin(store, now))?.state, pending.state)
})

test('closing the browser drops the verifier and state; the saved destination stays for a retry', async () => {
  const now = Date.now()
  const store = memoryStore()
  await savePendingLink(store, 'waymark://trips/taipei/proposals/p7')
  const deps: LoginDeps = { store, entropy, now: () => now, settleMs: 0, sleep: async () => undefined, openAuth: async () => ({ type: 'cancel' }) }
  assert.deepEqual(await beginLogin(deps, 'https://waymark.example'), { kind: 'cancelled' })
  assert.equal(await loadPendingLogin(store, now), null)
  assert.equal(await loadPendingLink(store), 'waymark://trips/taipei/proposals/p7')
  await clearPendingLink(store)
  assert.equal(await loadPendingLink(store), null)
})

test('a wrong verifier or a used code comes back as a clear sign-in failure, not a session', async () => {
  const now = Date.now()
  const store = memoryStore()
  const challenges = new Map([['code-1', createHash('sha256').update('some-other-verifier').digest('base64url')]])
  const server = fakeServer(now, challenges)
  const deps: LoginDeps = { store, entropy, http: server.http, now: () => now, settleMs: 0, sleep: async () => undefined,
    openAuth: async (url, redirect) => ({ type: 'success', url: `${redirect}?state=${new URL(url).searchParams.get('state')}&code=code-1` }) }
  const outcome = await beginLogin(deps, 'https://waymark.example')
  assert.equal(outcome.kind, 'failed')
  assert.equal(await loadSession(store, now), null)
  await assert.rejects(() => exchangeCode('https://waymark.example', 'code-1', 'x'.repeat(43), server.http), (err: unknown) => err instanceof RequestError && err.status === 401)
})

test('sessions expire: an old or damaged one is dropped on load, and expiry leaves a safety margin', async () => {
  const now = Date.now()
  const store = memoryStore()
  await saveSession(store, { accessToken: 't', expiresAt: new Date(now + hour).toISOString(), origin: 'https://waymark.example' })
  assert.equal((await loadSession(store, now))?.accessToken, 't')
  assert.equal(await loadSession(store, now + 2 * hour), null)
  assert.equal(store.data.has('waymark.session'), false)
  store.data.set('waymark.session', '{not json')
  assert.equal(await loadSession(store, now), null)
  assert.equal(sessionValid({ expiresAt: new Date(now + 10_000).toISOString() }, now), false)
  assert.equal(sessionValid({ expiresAt: new Date(now + hour).toISOString() }, now), true)
  assert.equal(sessionValid(null, now), false)
})

test('logging out sends the bearer token and never throws, even offline', async () => {
  let seen: { url: string; auth: string | null; method?: string } | null = null
  await revokeSession({ accessToken: 'tok', expiresAt: '', origin: 'https://waymark.example' }, (async (input: string | URL | Request, init?: RequestInit) => {
    seen = { url: String(input), auth: new Headers(init?.headers).get('Authorization'), method: init?.method }
    return new Response(null, { status: 204 })
  }) as typeof fetch)
  assert.deepEqual(seen, { url: 'https://waymark.example/api/v1/auth/logout', auth: 'Bearer tok', method: 'POST' })
  await revokeSession({ accessToken: 'tok', expiresAt: '', origin: 'https://waymark.example' }, (async () => { throw new Error('offline') }) as typeof fetch)
})
