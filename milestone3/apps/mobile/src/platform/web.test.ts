import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'
import { createApiClient, RequestError } from './api'
import { probeWaymark, resolveApiBase } from './apiBase'
import {
  authorizeUrl, beginWebLogin, createPkce, finishLogin, loadPendingLogin, loadSession, msUntilExpiry, readAuthCallback, shouldPersistSlide, slideSession,
  type Entropy, type KeyValue,
} from './auth'
import { readDestination, readLink } from './destination'
import { accessProblem, describeFailure } from './failure'
import { sha256 } from './sha256'
import { isPastTrip, loadLastTrip, orderTrips, pickInitialTrip, saveLastTrip, todayIn, tripMeta } from './trips'
import { browserStorages, createWebStore } from './webstore'

const entropy: Entropy = { randomBytes: (count) => randomBytes(count), sha256: async (data) => createHash('sha256').update(data).digest() }
const origin = 'https://waymark.example'
const hour = 3_600_000

function memoryStore(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, async get(key) { return data.get(key) ?? null }, async set(key, value) { data.set(key, value) }, async remove(key) { data.delete(key) } }
}

// ---- Web sign-in -------------------------------------------------------------------------------------------------------------------

test('the web sign-in URL asks the server to return to the web app', async () => {
  const pkce = await createPkce(entropy)
  const url = new URL(authorizeUrl(origin, pkce, 'web'))
  assert.equal(url.origin + url.pathname, `${origin}/api/v1/auth/discord`)
  assert.deepEqual(Object.fromEntries(url.searchParams), { state: pkce.state, code_challenge: pkce.challenge, code_challenge_method: 'S256', return: 'web' })
  // The phone URL is unchanged.
  assert.equal(new URL(authorizeUrl(origin, pkce)).searchParams.has('return'), false)
})

test('the web callback is read only on the page\'s own origin and path', () => {
  const state = 'a'.repeat(32)
  assert.deepEqual(readAuthCallback(`${origin}/auth/callback?state=${state}&code=abc`, origin), { state, code: 'abc' })
  assert.deepEqual(readAuthCallback(`${origin}/auth/callback?state=${state}&error=access_denied`, origin), { state, error: 'access_denied' })
  // Without a web origin, on another origin or path, with extra fields or a fragment, it is not a callback.
  assert.equal(readAuthCallback(`${origin}/auth/callback?state=${state}&code=abc`), null)
  assert.equal(readAuthCallback(`https://evil.example/auth/callback?state=${state}&code=abc`, origin), null)
  assert.equal(readAuthCallback(`${origin}/elsewhere?state=${state}&code=abc`, origin), null)
  assert.equal(readAuthCallback(`${origin}/auth/callback?state=${state}&code=abc&next=/x`, origin), null)
  assert.equal(readAuthCallback(`${origin}/auth/callback?state=${state}&code=abc#frag`, origin), null)
  assert.equal(readAuthCallback(`${origin}/auth/callback?state=short&code=abc`, origin), null)
  assert.deepEqual(readLink(`${origin}/auth/callback?state=${state}&code=abc`, origin, origin), { kind: 'auth', callback: { state, code: 'abc' } })
  assert.equal(readDestination(`${origin}/auth/callback?state=${state}&code=abc`, origin), null)
})

test('web sign-in: state and verifier wait in the store, the callback is exchanged at /auth/exchange, the session is saved', async () => {
  const now = Date.now()
  const store = memoryStore()
  let navigated = ''
  const outcome = await beginWebLogin({ store, entropy, now: () => now }, origin, (url) => { navigated = url })
  assert.deepEqual(outcome, { kind: 'redirected' })
  const start = new URL(navigated)
  assert.equal(start.searchParams.get('return'), 'web')
  const pending = await loadPendingLogin(store, now)
  assert.equal(pending?.state, start.searchParams.get('state'))
  assert.equal(createHash('sha256').update(pending!.verifier).digest('base64url'), start.searchParams.get('code_challenge'))

  const calls: { url: string; body: { code: string; code_verifier: string } }[] = []
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify({ tokenType: 'Bearer', accessToken: 'web-token', expiresAt: new Date(now + 7 * 24 * hour).toISOString() }), { status: 200 })
  }) as typeof fetch
  const done = await finishLogin({ store, http, now: () => now, webOrigin: origin }, `${origin}/auth/callback?state=${pending!.state}&code=one-time`)
  assert.equal(done.kind, 'signed-in')
  assert.deepEqual(calls.map((call) => call.url), [`${origin}/api/v1/auth/exchange`])
  assert.deepEqual(calls[0].body, { code: 'one-time', code_verifier: pending!.verifier })
  assert.equal(await loadPendingLogin(store, now), null)
  assert.equal((await loadSession(store, now))?.accessToken, 'web-token')
  // The same callback cannot be replayed.
  assert.equal((await finishLogin({ store, http, now: () => now, webOrigin: origin }, `${origin}/auth/callback?state=${pending!.state}&code=one-time`)).kind, 'ignored')
  assert.equal(calls.length, 1)
})

test('web sign-in: a refusal on Discord, an unknown state and a rejected code each end cleanly', async () => {
  const now = Date.now()
  const store = memoryStore()
  const deps = { store, now: () => now, webOrigin: origin, http: (async () => new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'The sign-in code is invalid, used or expired. Sign in again.' } }), { status: 401 })) as typeof fetch }
  await beginWebLogin({ store, entropy, now: () => now }, origin, () => undefined)
  const first = (await loadPendingLogin(store, now))!
  assert.deepEqual(await finishLogin(deps, `${origin}/auth/callback?state=${first.state}&error=access_denied`), { kind: 'denied' })
  assert.equal(await loadPendingLogin(store, now), null)

  assert.equal((await finishLogin(deps, `${origin}/auth/callback?state=${'z'.repeat(32)}&code=x`)).kind, 'ignored')

  await beginWebLogin({ store, entropy, now: () => now }, origin, () => undefined)
  const second = (await loadPendingLogin(store, now))!
  const failed = await finishLogin(deps, `${origin}/auth/callback?state=${second.state}&code=used`)
  assert.equal(failed.kind, 'failed')
  assert.equal(await loadSession(store, now), null)
})

test('a login that cannot start (bad server address, no crypto) reports a failure and navigates nowhere', async () => {
  let navigated = false
  const bad = await beginWebLogin({ store: memoryStore(), entropy }, 'http://waymark.example', () => { navigated = true })
  assert.equal(bad.kind, 'failed')
  const broken = await beginWebLogin({ store: memoryStore(), entropy: { randomBytes: () => { throw new Error('no crypto') }, sha256: entropy.sha256 } }, origin, () => { navigated = true })
  assert.equal(broken.kind, 'failed')
  assert.equal(navigated, false)
})

test('the script SHA-256 matches the platform digest, including block-size edges', () => {
  for (const size of [0, 1, 3, 43, 55, 56, 57, 63, 64, 65, 119, 120, 1000]) {
    const data = randomBytes(size)
    assert.equal(Buffer.from(sha256(data)).toString('hex'), createHash('sha256').update(data).digest('hex'), `${size} bytes`)
  }
  assert.equal(Buffer.from(sha256(new TextEncoder().encode('abc'))).toString('hex'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

// ---- Web storage -------------------------------------------------------------------------------------------------------------------

function fakeStorage(): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, get length() { return data.size }, clear: () => data.clear(), key: (i) => [...data.keys()][i] ?? null,
    getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value) }, removeItem: (key) => { data.delete(key) } }
}

test('web storage: the session and last trip go to localStorage, the sign-in attempt and link to sessionStorage', async () => {
  const local = fakeStorage()
  const session = fakeStorage()
  const store = createWebStore({ local: () => local, session: () => session })
  await store.set('waymark.session', 'S')
  await store.set('waymark.lastTrip', 'trip-1')
  await store.set('waymark.login', 'L')
  await store.set('waymark.link', 'K')
  assert.deepEqual([...local.data.keys()].sort(), ['waymark.lastTrip', 'waymark.session'])
  assert.deepEqual([...session.data.keys()].sort(), ['waymark.link', 'waymark.login'])
  assert.equal(await store.get('waymark.session'), 'S')
  await store.remove('waymark.session')
  assert.equal(await store.get('waymark.session'), null)
  assert.equal(local.data.has('waymark.session'), false)
})

test('web storage that throws (private window, blocked site data) falls back to memory without failing', async () => {
  const hostile = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } } as unknown as Storage
  for (const storages of [{ local: () => hostile, session: () => hostile }, { local: () => null, session: () => null }, { local: () => { throw new Error('denied') }, session: () => { throw new Error('denied') } }]) {
    const store = createWebStore(storages)
    await store.set('waymark.session', 'S')
    assert.equal(await store.get('waymark.session'), 'S')
    await store.remove('waymark.session')
    assert.equal(await store.get('waymark.session'), null)
  }
  // Outside a browser the page storages are simply absent.
  assert.equal(browserStorages.local(), null)
})

// ---- API base ----------------------------------------------------------------------------------------------------------------------

const capabilitiesBody = JSON.stringify({ planner: true, routes: false, placeSearch: false, imports: false, summaries: false, transcription: false, discordBot: true, discordLogin: true })
const json = (body: string, status = 200, type = 'application/json') => new Response(body, { status, headers: { 'content-type': type } })

test('a phone uses the configured address; the web build uses its own origin when told so or when a Waymark server answers', async () => {
  const never = (async () => { throw new Error('should not be probed') }) as typeof fetch
  assert.equal(await resolveApiBase({ web: false, apiUrl: '', waymarkUrl: origin }), origin)
  assert.equal(await resolveApiBase({ web: false, apiUrl: 'https://api.example', waymarkUrl: origin }), 'https://api.example')
  // EXPO_PUBLIC_API_URL always wins on the web.
  assert.equal(await resolveApiBase({ web: true, apiUrl: 'https://api.example', sameOrigin: true, pageOrigin: origin, http: never }), 'https://api.example')
  assert.equal(await resolveApiBase({ web: true, sameOrigin: true, pageOrigin: origin, http: never }), origin)
  const probed: string[] = []
  const waymark = (async (input: string | URL | Request) => { probed.push(String(input)); return json(capabilitiesBody) }) as typeof fetch
  assert.equal(await resolveApiBase({ web: true, pageOrigin: 'http://localhost:3000', http: waymark }), 'http://localhost:3000')
  assert.deepEqual(probed, ['http://localhost:3000/api/v1/capabilities'])
})

test('the Expo dev server and other sites are not mistaken for a Waymark server: the app stays on the offline demo', async () => {
  const dev = { web: true, pageOrigin: 'http://localhost:8081' }
  // Metro answers unknown paths with the app's HTML page, or a 404.
  assert.equal(await resolveApiBase({ ...dev, http: (async () => json('<!doctype html><html></html>', 200, 'text/html')) as typeof fetch }), '')
  assert.equal(await resolveApiBase({ ...dev, http: (async () => json('{}', 404)) as typeof fetch }), '')
  assert.equal(await resolveApiBase({ ...dev, http: (async () => json('{"hello":"world"}')) as typeof fetch }), '')
  assert.equal(await resolveApiBase({ ...dev, http: (async () => { throw new Error('offline') }) as typeof fetch }), '')
  // A public page on plain http would be refused as an API address anyway.
  assert.equal(await resolveApiBase({ web: true, pageOrigin: 'http://waymark.example', sameOrigin: true }), '')
  assert.equal(await resolveApiBase({ web: true }), '')
  assert.equal(await probeWaymark('http://localhost:1', (async () => json('[]')) as typeof fetch), false)
})

test('the probe gives up on a server that never answers', async () => {
  const hang = ((_: unknown, init?: RequestInit) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as typeof fetch
  assert.equal(await probeWaymark('http://localhost:1', hang, 20), false)
})

// ---- Session expiry ----------------------------------------------------------------------------------------------------------------

test('the client follows the expiry the server sends, from the header and from /me', async () => {
  const slid: [string, string][] = []
  const ends = new Date(Date.now() + 7 * 24 * hour).toISOString()
  const client = createApiClient(origin, { accessToken: () => 'tok', onExpires: (token, at) => slid.push([token, at]) }, (async (input: string | URL | Request) =>
    String(input).endsWith('/me')
      ? new Response(JSON.stringify({ id: 'alex', name: 'Alex', expiresAt: ends }), { status: 200, headers: { 'X-Session-Expires-At': ends } })
      : new Response('[]', { status: 200, headers: { 'X-Session-Expires-At': ends } })) as typeof fetch)
  await client.trips()
  assert.deepEqual(slid, [['tok', ends]])
  assert.equal((await client.me()).expiresAt, ends)
  assert.equal(slid.length, 3)
  // An error response says it too; a response without the header says nothing.
  const quiet: string[] = []
  const plain = createApiClient(origin, { accessToken: () => 'tok', onExpires: (token) => quiet.push(token) }, (async () => new Response('[]', { status: 200 })) as typeof fetch)
  await plain.trips()
  assert.deepEqual(quiet, [])
})

test('sliding the session: the new expiry replaces the old, bad values are ignored, and storage is written only when it moved', () => {
  const now = Date.parse('2026-12-01T00:00:00Z')
  const session = { accessToken: 't', origin, expiresAt: new Date(now + 7 * 24 * hour).toISOString() }
  assert.equal(slideSession(session, session.expiresAt), null)
  assert.equal(slideSession(session, 'not a date'), null)
  assert.equal(slideSession(session, null), null)
  const later = slideSession(session, new Date(now + 7 * 24 * hour + 60_000).toISOString())!
  assert.equal(later.expiresAt, new Date(now + 7 * 24 * hour + 60_000).toISOString())
  assert.equal(later.accessToken, 't')
  assert.equal(shouldPersistSlide(session, later), false)
  assert.equal(shouldPersistSlide(session, slideSession(session, new Date(now + 7 * 24 * hour + 10 * 60_000).toISOString())!), true)
  // The server cut the session short (the 30-day cap): that is always kept.
  assert.equal(shouldPersistSlide(session, slideSession(session, new Date(now + hour).toISOString())!), true)
  assert.equal(msUntilExpiry({ expiresAt: new Date(now + hour).toISOString() }, now), hour - 30_000)
  assert.ok(msUntilExpiry({ expiresAt: new Date(now + 10_000).toISOString() }, now) <= 0)
})

// ---- Links ------------------------------------------------------------------------------------------------------------------------

test('the server\'s "continue in your browser" links (web=1) open the same trip or form', () => {
  assert.deepEqual(readDestination(`${origin}/trips/t1?web=1`, origin), { tripId: 't1' })
  assert.deepEqual(readDestination(`${origin}/trips/t1?join=1&web=1`, origin), { tripId: 't1', join: true })
  assert.deepEqual(readDestination(`${origin}/trips/t1/proposals/p7?web=1`, origin), { tripId: 't1', proposalId: 'p7' })
  assert.deepEqual(readDestination(`${origin}/trips/new?guild=g1&channel=c1&web=1`, origin), { newTrip: { guildId: 'g1', channelId: 'c1' } })
  assert.equal(readDestination(`${origin}/trips/t1?web=2`, origin), null)
  assert.equal(readDestination(`${origin}/trips/t1?web=1&token=x`, origin), null)
  assert.equal(readDestination(`${origin}/trips/new?channel=c1&web=0`, origin), null)
})

// ---- Trips ------------------------------------------------------------------------------------------------------------------------

const trip = (id: string, firstDate: string, lastDate: string, extra: Record<string, unknown> = {}) =>
  ({ id, name: id, channelId: `c-${id}`, timezone: 'Asia/Taipei', firstDate, lastDate, ...extra })

test('trips are ordered upcoming first, then past ones latest-ending first, in each trip\'s own time zone', () => {
  const now = Date.parse('2026-12-10T04:00:00Z')
  const ids = (list: ReturnType<typeof trip>[]) => orderTrips(list, now).map((entry) => entry.id)
  assert.deepEqual(ids([trip('old', '2026-10-01', '2026-10-05'), trip('later', '2027-01-10', '2027-01-12'), trip('recent', '2026-12-01', '2026-12-09'),
    trip('now', '2026-12-08', '2026-12-12'), trip('soon', '2026-12-20', '2026-12-22')]), ['now', 'soon', 'later', 'recent', 'old'])
  assert.deepEqual(ids([]), [])
  // 20:00 UTC on 1 December is already 2 December in Taipei but still 1 December in Los Angeles.
  const evening = Date.parse('2026-12-01T20:00:00Z')
  assert.equal(todayIn('Asia/Taipei', evening), '2026-12-02')
  assert.equal(todayIn('America/Los_Angeles', evening), '2026-12-01')
  assert.equal(todayIn('Not/AZone', evening), '2026-12-01')
  assert.equal(isPastTrip({ lastDate: '2026-12-01', timezone: 'Asia/Taipei' }, evening), true)
  assert.equal(isPastTrip({ lastDate: '2026-12-01', timezone: 'America/Los_Angeles' }, evening), false)
})

test('the picker line shows member count and channel, and leaves out what the list does not know', () => {
  assert.equal(tripMeta({ memberCount: 3, channelName: 'taipei-trip' }), '3 members · #taipei-trip')
  assert.equal(tripMeta({ memberCount: 1, channelName: undefined }), '1 member')
  assert.equal(tripMeta({ memberCount: undefined, channelName: 'plans' }), '#plans')
  assert.equal(tripMeta({}), '')
})

test('launch opens the last trip when it is still listed, else the first', async () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.equal(pickInitialTrip(list, 'c'), 'c')
  assert.equal(pickInitialTrip(list, 'gone'), 'a')
  assert.equal(pickInitialTrip(list, null), 'a')
  assert.equal(pickInitialTrip([], 'c'), undefined)
  const store = memoryStore()
  assert.equal(await loadLastTrip(store), null)
  await saveLastTrip(store, 'trip-9')
  assert.equal(await loadLastTrip(store), 'trip-9')
  store.data.set('waymark.lastTrip', '../../x y')
  assert.equal(await loadLastTrip(store), null)
  const broken: KeyValue = { get: async () => { throw new Error('locked') }, set: async () => { throw new Error('locked') }, remove: async () => { throw new Error('locked') } }
  assert.equal(await loadLastTrip(broken), null)
  await saveLastTrip(broken, 'x')
})

// ---- Failures ---------------------------------------------------------------------------------------------------------------------

test('a refused request shows the server\'s message with a next step; a network problem or 5xx can be retried', () => {
  const refused = (status: number, message: string) => new RequestError(status, { code: `HTTP_${status}`, message })
  const stale = describeFailure(refused(409, 'The trip changed. Review the latest version and try again'))
  assert.equal(stale.message, 'The trip changed. Review the latest version and try again.')
  assert.match(stale.hint ?? '', /reloaded/)
  assert.equal(stale.retryable, false)
  const invalid = describeFailure(refused(422, 'There is already a plan for this afternoon.'))
  assert.equal(invalid.message, 'There is already a plan for this afternoon.')
  assert.match(invalid.hint ?? '', /Change what you asked for/)
  assert.equal(invalid.retryable, false)
  // A manual change with no accepted plan: plain words, no "change what you asked for".
  const noPlan = describeFailure(refused(422, 'An accepted itinerary is needed for a manual change.'))
  assert.deepEqual(noPlan, { message: "There's no plan yet. Ask Waymark for a first plan, then add this place to a day.", retryable: false })
  assert.equal(describeFailure(refused(503, 'The planner is unavailable.')).retryable, true)
  // A plan job the model could not answer reaches the app as a 422 with UPSTREAM_UNAVAILABLE: worth another try, not "change what you asked".
  const planner = describeFailure(new RequestError(422, { code: 'UPSTREAM_UNAVAILABLE', message: 'The planning model did not return a valid plan, even after one correction. Try again.' }))
  assert.deepEqual([planner.hint, planner.retryable], ['Try again, or say it in other words.', true])
  assert.equal(describeFailure(refused(429, 'Slow down.')).retryable, true)
  assert.deepEqual(describeFailure(new Error('Could not reach the trip server.')), { message: 'Could not reach the trip server.', retryable: true })
  assert.equal(describeFailure('odd').message, 'Something went wrong. Try again.')
})

test('losing access to a trip is explained and names the trip and channel', () => {
  const forbidden = new RequestError(403, { code: 'FORBIDDEN', message: 'no' })
  const text = accessProblem(forbidden, { name: 'Taipei Fall Trip', channelName: 'taipei-trip' })
  assert.match(text, /“Taipei Fall Trip”/)
  assert.match(text, /#taipei-trip/)
  assert.match(text, /Switch to another trip/)
  assert.match(accessProblem(forbidden), /this trip/)
  assert.match(accessProblem(new RequestError(404, { code: 'NOT_FOUND', message: 'x' }), { name: 'Gone' }), /“Gone” is no longer available/)
})
