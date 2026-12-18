import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { FastifyInstance } from 'fastify'
import type { AsyncCommand, Place, RouteOption, SyncCommand } from '@waymark/contracts'
import { createApiClient, RequestError } from '../apps/mobile/src/platform/api.js'
import { openDatabase, seedDemo } from '../apps/server/src/db/index.js'
import { buildServer } from '../apps/server/src/http/server.js'
import { readCommand } from '../apps/server/src/http/commands.js'
import { localConfig } from '../apps/server/src/config.js'
import type { MemoryService } from '../apps/server/src/memory/index.js'
import { seedReviewDemo } from '../apps/server/src/review/seed-proposal.js'
import type { RouteService } from '../apps/server/src/routes/service.js'

// The mobile client against the real Fastify routes: what it sends for search, routes and capabilities is what the server reads.
function transport(app: FastifyInstance): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init)
    const { pathname, search } = new URL(request.url)
    const response = await app.inject({
      method: request.method as 'GET' | 'POST', url: pathname + search, headers: Object.fromEntries(request.headers),
      payload: request.body ? await request.text() : undefined,
    })
    return new Response(response.body, { status: response.statusCode, headers: { 'Content-Type': String(response.headers['content-type']) } })
  }
}

const cafe: Place = { id: 'places/cafe', name: 'Riverside Café', address: '1 Riverside, Taipei', coordinates: { lat: 25.05, lng: 121.51 } }
const route: RouteOption = { id: 'route-1', minutes: 12, steps: [{ mode: 'rail', label: 'JR', minutes: 12 }], transfers: 0, fare: null }

function start(t: TestContext, features: { search?: boolean; routes?: boolean } = {}) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const token = randomUUID()
  const seen: { query?: string; route?: unknown[] } = {}
  const memory = features.search ? {
    canSearch: true,
    async searchPlaces(_actor: unknown, _trip: string, query: string) { seen.query = query; return [cafe] },
    register() {}, port: {},
  } as unknown as MemoryService : undefined
  const routes: RouteService | undefined = features.routes
    ? { async options(_view, version, from, to, modes) { seen.route = [version, from, to, [...modes]]; return [route] } } : undefined
  const { app, queue } = buildServer(db, {
    config: localConfig({ devSessions: true }), demoSessions: new Map([[token, { memberId: 'alex', expiresAt: Date.now() + 60_000 }]]), memory, routes,
  })
  t.after(async () => { await queue.stop(); await app.close(); db.close() })
  const client = createApiClient('http://127.0.0.1', { accessToken: () => token }, transport(app))
  const anonymous = createApiClient('http://127.0.0.1', { accessToken: () => null }, transport(app))
  return { client, anonymous, seen }
}

test('capabilities need no session and match what the server registered', async t => {
  const off = start(t)
  assert.deepEqual(await off.anonymous.capabilities(), {
    planner: false, routes: false, placeSearch: false, imports: false, summaries: false, suggestions: false, transcription: false, discordBot: false, discordLogin: false,
  })
  const on = start(t, { search: true, routes: true })
  const caps = await on.anonymous.capabilities()
  assert.equal(caps.routes, true)
  assert.equal(caps.placeSearch, true)
  assert.equal(caps.planner, false)
})

test('client.search and client.routes reach the live endpoints with the parameters the server reads', async t => {
  const { client, seen } = start(t, { search: true, routes: true })
  assert.deepEqual(await client.search('taipei', 'Riverside café & bar'), [cafe])
  assert.equal(seen.query, 'Riverside café & bar')
  assert.deepEqual(await client.routes('taipei', 1, 'o1', 'o2', ['rail', 'bus']), [route])
  assert.deepEqual(seen.route, [1, 'o1', 'o2', ['rail', 'bus']])
})

test('without the Maps providers the endpoints answer in a way the app can tell apart from a crash', async t => {
  const { client } = start(t)
  await assert.rejects(() => client.search('taipei', 'x'), (err: unknown) => err instanceof RequestError && err.status === 422 && err.detail.code === 'UNSUPPORTED_COMMAND')
  await assert.rejects(() => client.routes('taipei', 1, 'o1', 'o2', ['rail']), (err: unknown) => err instanceof RequestError && err.status === 404)
})

// The commands the chat, Map, Trip and Manage screens send (App.tsx), checked against the server's parser.
test('every command the app sends is read by the server exactly as the app meant it', () => {
  const base = { planVersion: 1, memoryRevision: 4 }
  const context = {
    date: '2026-11-21', window: { start: '2026-11-21T13:15:00+08:00', end: '2026-11-21T17:30:00+08:00' },
    selectedOption: { summaryId: 'sum2', pollId: 'poll2', optionId: 'dadaocheng' },
  }
  const commands: (SyncCommand | AsyncCommand)[] = [
    { kind: 'plan', base, request: { kind: 'draft', instruction: 'Plan our 3 days' } },
    { kind: 'plan', base, request: { kind: 'draft', instruction: 'Plan Day 2', context } },
    { kind: 'plan', base, request: { kind: 'revise', instruction: 'Switch to Dadaocheng instead.', context }, replacesProposalId: 'p8' },
    { kind: 'plan', base, request: { kind: 'manual', changes: [{ kind: 'choose_route', fromStopId: 's1', toStopId: 's2', optionId: 'route-1' }] } },
    { kind: 'answer', jobId: 'j1', optionId: 'dadaocheng' },
    { kind: 'answer', jobId: 'j1', text: 'Dadaocheng please' },
    { kind: 'retry_import', sourceId: 'demo-failed' },
    { kind: 'collect', scope: { mode: 'from_now' } },
    { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'resolve', candidateId: 'riverside', placeId: 'places/cafe' } },
    { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'exclude', candidateId: 'riverside' } },
    { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'edit_note', summaryId: 'sum1', noteId: 'n1', text: 'Updated' } },
  ]
  for (const command of commands) {
    // Over the wire only JSON survives: undefined fields (such as an absent replacesProposalId) drop out.
    const sent = JSON.parse(JSON.stringify(command))
    assert.deepEqual(readCommand(sent, { routes: true }), sent)
  }
})

// The bot's button and the app's link reader are pinned to the same URL in cards.test.ts and destination.test.ts.
test('what the Create trip form sends creates the trip once, whatever the retries', async t => {
  const { client } = start(t)
  const trip = {
    name: 'Taipei in 3 days', channelId: '700000000000000002', timezone: 'Asia/Taipei', firstDate: '2026-12-05', lastDate: '2026-12-07',
    details: { cities: ['New Taipei', 'Taipei'], stay: null, flights: null, pace: ['Relaxed'] },
  }
  const first = await client.create(trip, 'create-1')
  assert.deepEqual([first.name, first.channelId, first.timezone, first.creatorId], ['Taipei in 3 days', '700000000000000002', 'Asia/Taipei', 'alex'])
  assert.deepEqual(first.details, trip.details)
  // A retry after a dropped answer repeats the key and gets the same trip back.
  assert.equal((await client.create(trip, 'create-1')).id, first.id)
  const opened = await client.view(first.id)
  assert.deepEqual([opened.trip.id, opened.members.map(member => member.id), opened.collection], [first.id, ['alex'], 'inactive'])

  // The channel is taken now: a second try is refused with the code the form words in plain language.
  const again = await client.create(trip, 'create-2').catch(err => err)
  assert.ok(again instanceof RequestError && again.status === 409 && again.detail.code === 'CHANNEL_ALREADY_BOUND')
  const reused = await client.create({ ...trip, name: 'Other' }, 'create-1').catch(err => err)
  assert.ok(reused instanceof RequestError && reused.detail.code === 'KEY_REUSED')
  const invalid = await client.create({ ...trip, channelId: 'x y' }, 'create-3').catch(err => err)
  assert.ok(invalid instanceof RequestError && invalid.status === 422)
})
