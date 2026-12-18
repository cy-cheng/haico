import assert from 'node:assert/strict'
import test from 'node:test'
import type { Proposal } from '@waymark/contracts'
import { allCapabilities, createApiClient, inviteBase, noCapabilities, publicServerUrl, RequestError, serverOrigin } from './api'
import { featuresFor } from './capabilities'
import { createDemoClient } from './demo'

test('the client limits cleartext HTTP to loopback and private numeric addresses', () => {
  for (const url of ['http://127.bad.example', 'http://10.xyz', 'http://192.168.attacker.test', 'http://example.com']) {
    assert.throws(() => serverOrigin(url), /HTTPS/)
  }
  assert.throws(() => serverOrigin('https://tester:secret@waymark.example'), /credentials/)
  assert.throws(() => serverOrigin('https://waymark.example/trips/taipei'), /trip path/)
  assert.equal(serverOrigin('http://10.0.2.2:3000/api/v1/'), 'http://10.0.2.2:3000')
  assert.equal(serverOrigin('https://waymark.example/api/v1'), 'https://waymark.example')
})

test('typed request sends the configured session and stable command key', async () => {
  let endpoint = ''
  let request: RequestInit | undefined
  const client = createApiClient('https://waymark.example', { accessToken: () => 'test-session' },
    async (input, init) => { endpoint = String(input); request = init; return new Response('{}', { status: 200 }) })
  const command = { kind: 'decide', proposalId: 'p7', action: 'apply' } as const
  await client.command('one/two', command, 'request-1')
  assert.equal(endpoint, 'https://waymark.example/api/v1/trips/one%2Ftwo/commands')
  assert.equal(request?.method, 'POST')
  const headers = new Headers(request?.headers)
  assert.equal(headers.get('Authorization'), 'Bearer test-session')
  assert.equal(headers.get('Idempotency-Key'), 'request-1')
  assert.deepEqual(JSON.parse(String(request?.body)), command)
})

test('unauthorized and stale API errors stay machine-readable', async () => {
  let expired: string | undefined
  const client = createApiClient('https://waymark.example', {
    accessToken: () => 'test-session', onUnauthorized: (token) => { expired = token },
  }, async () => new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Expired' } }), { status: 401 }))
  await assert.rejects(() => client.me(), (err: unknown) =>
    err instanceof RequestError && err.status === 401 && err.detail.code === 'UNAUTHENTICATED')
  assert.equal(expired, 'test-session')
})

test('Day 3 review changes no accepted data before Apply and preserves the meetup', async () => {
  const client = createDemoClient()
  const before = await client.view('taipei')
  const preview = await client.proposal('taipei', 'p7')
  assert.equal(preview.status, 'pending')
  assert.equal(before.accepted?.version, 1)
  assert.deepEqual(preview.preview.days.slice(0, 2), before.accepted?.itinerary.days.slice(0, 2))
  const originalDay = before.accepted?.itinerary.days[2]
  const revised = preview.preview.days[2]
  assert.equal(revised.departAt.slice(11, 16), '11:00')
  assert.ok(!revised.stops.some((stop) => stop.candidateId === 'memorial'))
  assert.deepEqual(revised.split, originalDay?.split)
  const result = await client.command('taipei', { kind: 'decide', action: 'apply', proposalId: 'p7' }, 'decide-1')
  assert.equal(result.accepted?.version, 2)
  assert.deepEqual(result.accepted?.confirmedBy, [])
  assert.deepEqual(await client.command('taipei', { kind: 'decide', action: 'apply', proposalId: 'p7' }, 'decide-1'), result)
  const confirmed = await client.command('taipei', { kind: 'confirm', planVersion: 2 }, 'confirm-1')
  assert.deepEqual(confirmed.accepted?.confirmedBy, ['alex'])
  assert.match(await client.calendar('taipei', 2), /BEGIN:VCALENDAR/)
})

test('Dadaocheng preview and Keep original leave the saved poll and accepted plan unchanged', async () => {
  const client = createDemoClient()
  const before = await client.view('taipei')
  const { jobId } = await client.command('taipei', {
    kind: 'plan',
    base: { planVersion: 1, memoryRevision: 4 },
    request: { kind: 'revise', instruction: 'Plan Dadaocheng', context: { date: '2026-11-21', selectedOption: { summaryId: 'sum2', pollId: 'poll2', optionId: 'dadaocheng' } } },
  }, 'plan-1')
  const job = await client.job('taipei', jobId)
  assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal')
  const proposal: Proposal = await client.proposal('taipei', job.result.proposalId)
  assert.deepEqual(proposal.preview.days[0], before.accepted?.itinerary.days[0])
  assert.deepEqual(proposal.preview.days[2], before.accepted?.itinerary.days[2])
  assert.deepEqual((await client.view('taipei')).accepted, before.accepted)
  const rejected = await client.command('taipei', { kind: 'decide', action: 'reject', proposalId: proposal.id }, 'reject-1')
  assert.deepEqual(rejected.accepted, before.accepted)
  assert.deepEqual(rejected.memory.summaries, before.memory.summaries)
})

function recorder(body: unknown = {}, status = 200) {
  const seen: { url: string; init?: RequestInit }[] = []
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(input), init })
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return { seen, http }
}

test('joining sends an empty POST with the same Idempotency-Key and bearer token', async () => {
  const { seen, http } = recorder({})
  const client = createApiClient('https://waymark.example', { accessToken: () => 'session-1' }, http)
  await client.join('taipei', 'join-key-1')
  assert.equal(seen[0].url, 'https://waymark.example/api/v1/trips/taipei/join')
  assert.equal(seen[0].init?.method, 'POST')
  assert.equal(seen[0].init?.body, undefined)
  const headers = new Headers(seen[0].init?.headers)
  assert.equal(headers.get('Idempotency-Key'), 'join-key-1')
  assert.equal(headers.get('Authorization'), 'Bearer session-1')
})

test('place search and routes use the live endpoints with encoded query values', async () => {
  const { seen, http } = recorder([])
  const client = createApiClient('https://waymark.example', { accessToken: () => 'session-1' }, http)
  await client.search('taipei', 'Café & bar?')
  await client.routes('taipei', 2, 's1', 's/2', ['rail', 'bus'])
  assert.equal(seen[0].url, 'https://waymark.example/api/v1/trips/taipei/places/search?q=Caf%C3%A9%20%26%20bar%3F')
  assert.equal(seen[0].init?.method, 'GET')
  const url = new URL(seen[1].url)
  assert.equal(url.pathname, '/api/v1/trips/taipei/routes')
  assert.deepEqual(Object.fromEntries(url.searchParams), { version: '2', from: 's1', to: 's/2', modes: 'rail,bus' })
})

test('capabilities are read without a session; an older server without the endpoint reports nothing available', async () => {
  const ok = recorder({ planner: true, routes: 'yes', placeSearch: true, extra: true })
  const client = createApiClient('https://waymark.example', { accessToken: () => null }, ok.http)
  const caps = await client.capabilities()
  assert.equal(ok.seen[0].url, 'https://waymark.example/api/v1/capabilities')
  assert.equal(new Headers(ok.seen[0].init?.headers).get('Authorization'), null)
  assert.deepEqual(caps, { ...noCapabilities, planner: true, placeSearch: true })
  const old = createApiClient('https://waymark.example', { accessToken: () => null }, recorder({ error: { code: 'NOT_FOUND', message: 'Route not found.' } }, 404).http)
  assert.deepEqual(await old.capabilities(), noCapabilities)
  const down = createApiClient('https://waymark.example', { accessToken: () => null }, recorder({}, 500).http)
  await assert.rejects(() => down.capabilities(), (err: unknown) => err instanceof RequestError && err.status === 500)
  assert.deepEqual(await createDemoClient().capabilities(), allCapabilities)
})

test('a signed-out request fails before the network and a 401 reports which token ended', async () => {
  const { seen, http } = recorder({})
  const client = createApiClient('https://waymark.example', { accessToken: () => null }, http)
  await assert.rejects(() => client.trips(), (err: unknown) => err instanceof RequestError && err.status === 401)
  assert.equal(seen.length, 0)
})

test('features follow the capabilities: unknown keeps providers off, the offline demo keeps everything on', () => {
  const publicUrl = 'https://waymark.example'
  const live = { ...noCapabilities, planner: true, routes: false, placeSearch: true, imports: false, suggestions: true }
  assert.deepEqual(featuresFor({ capabilities: live, offline: false, publicUrl, member: true }),
    { planning: true, routes: false, reanalyze: false, placeLookup: true, invite: true, suggestions: true })
  assert.deepEqual(featuresFor({ capabilities: null, offline: false, publicUrl, member: true }),
    { planning: false, routes: false, reanalyze: false, placeLookup: false, invite: true, suggestions: false })
  assert.deepEqual(featuresFor({ capabilities: noCapabilities, offline: true, publicUrl: null, member: false }),
    { planning: true, routes: true, reanalyze: true, placeLookup: true, invite: false, suggestions: false }, 'the offline demo has no web search')
  assert.deepEqual(featuresFor({ capabilities: allCapabilities, offline: false, publicUrl: null, member: true }),
    { planning: true, routes: true, reanalyze: true, placeLookup: true, invite: false, suggestions: true })
})

test('the Invite button needs a public https server and a member of the trip', () => {
  assert.equal(publicServerUrl('https://waymark.example/'), 'https://waymark.example')
  assert.equal(publicServerUrl('https://waymark.example:8443/api/v1'), 'https://waymark.example:8443')
  for (const value of ['http://waymark.example', 'http://127.0.0.1:3000', 'https://localhost', 'https://192.168.1.5', 'https://intranet', 'https://mac.local', '', null, undefined, 'nonsense']) {
    assert.equal(publicServerUrl(value), null, String(value))
  }
  const caps = allCapabilities
  assert.equal(featuresFor({ capabilities: caps, offline: false, publicUrl: publicServerUrl('https://waymark.example'), member: false }).invite, false)
})

test('joining with an invite token sends it in the body; without one nothing is sent', async () => {
  const { seen, http } = recorder({})
  const client = createApiClient('https://waymark.example', { accessToken: () => 'session-1' }, http)
  await client.join('taipei', 'join-key-2', 'AbCdEf0123456789_-xyz1')
  assert.deepEqual(JSON.parse(String(seen[0].init?.body)), { invite: 'AbCdEf0123456789_-xyz1' })
  assert.equal(new Headers(seen[0].init?.headers).get('Content-Type'), 'application/json')
  assert.equal(new Headers(seen[0].init?.headers).get('Idempotency-Key'), 'join-key-2')
})

test('an invalid invite is a 403 INVITE_INVALID the app can recognise', async () => {
  const client = createApiClient('https://waymark.example', { accessToken: () => 's' },
    async () => new Response(JSON.stringify({ error: { code: 'INVITE_INVALID', message: 'This invite link is not valid.' } }), { status: 403 }))
  await assert.rejects(() => client.join('taipei', 'k'), (err: unknown) => err instanceof RequestError && err.status === 403 && err.detail.code === 'INVITE_INVALID')
})

test('the shared chat is read from the newest page or from before an entry', async () => {
  const { seen, http } = recorder({ entries: [], hasMore: false, revision: 0 })
  const client = createApiClient('https://waymark.example', { accessToken: () => 's' }, http)
  await client.chat('taipei')
  await client.chat('taipei', { before: '41', limit: 20 })
  assert.equal(seen[0].url, 'https://waymark.example/api/v1/trips/taipei/chat')
  assert.equal(seen[1].url, 'https://waymark.example/api/v1/trips/taipei/chat?before=41&limit=20')
  assert.equal(seen[0].init?.method, 'GET')
})

test('leaving and deleting are ordinary commands that answer with a TripExit', async () => {
  const { seen, http } = recorder({ tripId: 'taipei', exit: 'left' })
  const client = createApiClient('https://waymark.example', { accessToken: () => 's' }, http)
  const exit = await client.command('taipei', { kind: 'leave_trip' }, 'leave-1')
  assert.deepEqual(exit, { tripId: 'taipei', exit: 'left' })
  await client.command('taipei', { kind: 'delete_trip', confirmName: 'Taipei Fall Trip' }, 'delete-1')
  assert.deepEqual(JSON.parse(String(seen[1].init?.body)), { kind: 'delete_trip', confirmName: 'Taipei Fall Trip' })
  assert.equal(new Headers(seen[1].init?.headers).get('Idempotency-Key'), 'delete-1')
})

test('invite links are offered on a public address, and on a test connection\'s own address', () => {
  assert.equal(inviteBase('https://waymark.example', false), 'https://waymark.example')
  assert.equal(inviteBase('http://127.0.0.1:3009', false), null)
  assert.equal(inviteBase('http://127.0.0.1:3009', true), 'http://127.0.0.1:3009')
  assert.equal(inviteBase(undefined, true), null)
})
