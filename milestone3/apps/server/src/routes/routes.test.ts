import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Job, Mode, Proposal, RouteOption, TripView } from '@waymark/contracts'
import { localConfig } from '../config.js'
import { openDatabase, seedDemo } from '../db/index.js'
import { buildServer } from '../http/server.js'
import { JobQueue } from '../jobs/queue.js'
import { replayFetch, type ReplayStep } from '../model/fixtures.js'
import type { ProviderAttempt, ProviderFetch } from '../model/provider.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { createGoogleRoutes, ROUTES_URL, withGoogleKey } from './index.js'
import { driveRoute, noRoute, replayRoutes, routesFixtureNow, routesUnavailable, transitRoutes, walkRoute } from './fixtures.js'
import { tripUsage, recordProviderAttempts } from '../usage/index.js'
import { createRouteService } from './service.js'

const departAt = '2026-11-21T14:00:00+08:00'
const everyMode: Mode[] = ['walk', 'rail', 'bus', 'taxi', 'bike', 'drive']

function recording(...steps: ReplayStep[]) {
  const replay = replayFetch(...steps)
  const requests: { headers: Headers; body: Record<string, unknown> }[] = []
  const fetch: ProviderFetch = (url, init) => {
    requests.push({ headers: new Headers(init.headers), body: JSON.parse(String(init.body)) })
    return replay(url, init)
  }
  return { fetch, requests }
}

test('six modes: transit once for rail and bus, walk, bike and drive, and no request for taxi', async () => {
  const { fetch, requests } = recording(transitRoutes, walkRoute, noRoute, driveRoute)
  const attempts: ProviderAttempt[] = []
  const routes = createGoogleRoutes({ fetch, now: routesFixtureNow, observe: attempt => { attempts.push(attempt) } })
  const options = await routes.options('ChIJkf3MYFilQjQRxSE-z1AbDKQ', 'ChIJ3bYX0KipQjQR6Q_UrbthM_8', departAt, everyMode)
  assert.equal(requests.length, 4)
  assert.deepEqual(requests.map(request => request.body.travelMode), ['TRANSIT', 'WALK', 'BICYCLE', 'DRIVE'])
  const [transit] = requests
  assert.deepEqual(transit.body.origin, { placeId: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ' })
  assert.deepEqual(transit.body.destination, { placeId: 'ChIJ3bYX0KipQjQR6Q_UrbthM_8' })
  assert.equal(transit.body.departureTime, '2026-11-21T06:00:00Z')
  assert.deepEqual(transit.body.transitPreferences, { allowedTravelModes: ['RAIL', 'BUS'] })
  assert.equal(transit.body.computeAlternativeRoutes, true)
  assert.ok(transit.headers.get('x-goog-fieldmask')?.includes('routes.travelAdvisory.transitFare'))
  // Only transit may carry a time or transit preferences, and walking asks for neither.
  assert.equal(requests[1].body.departureTime, undefined)
  assert.equal(requests[1].body.transitPreferences, undefined)

  const subway = options[0]
  assert.equal(subway.minutes, 21)
  assert.deepEqual(subway.fare, { amount: 25, currency: 'TWD' })
  assert.equal(subway.transfers, 0)
  assert.deepEqual(subway.steps.map(step => [step.mode, step.minutes]), [['walk', 4], ['rail', 13], ['walk', 4]])
  assert.equal(subway.steps[1].label, 'BL: Taipei Main Station to Ximen')
  const bus = options[1]
  assert.equal(bus.fare, null)
  assert.equal(bus.transfers, 1)
  assert.deepEqual(bus.steps.map(step => step.mode), ['bus', 'bus', 'walk'])
  const walking = options[2]
  assert.equal(walking.minutes, 19)
  assert.equal(walking.transfers, null)
  assert.deepEqual(walking.steps, [{ mode: 'walk', label: 'Walk', minutes: 19 }])
  assert.equal(options.length, 4)
  assert.equal(options[3].steps[0].mode, 'drive')
  assert.equal(new Set(options.map(option => option.id)).size, 4)
  assert.deepEqual(attempts.map(attempt => [attempt.provider, attempt.operation, attempt.status]), Array(4).fill(['google_routes', 'compute', 'ok']))
})

test('a mode Google cannot do comes back empty, not as an error', async () => {
  const never: ProviderFetch = async () => { throw new Error('No request is expected.') }
  const routes = createGoogleRoutes({ fetch: never, now: routesFixtureNow })
  assert.deepEqual(await routes.options('a', 'b', departAt, ['taxi']), [])
  assert.deepEqual(await routes.options('a', 'b', departAt, []), [])
  const bicycling = createGoogleRoutes({ fetch: replayFetch(noRoute), now: routesFixtureNow })
  assert.deepEqual(await bicycling.options('a', 'b', departAt, ['bike']), [])
})

test('transit outside Google\'s window is asked for the same weekday and time next week and marked as an estimate', async () => {
  // The fixture clock is Thursday 2026-11-19 12:00Z. 2027-04-17 is a Saturday 150 days ahead, 10:30 in Taipei (02:30Z).
  const far = '2027-04-17T10:30:00+08:00'
  const { fetch, requests } = recording(transitRoutes, walkRoute)
  const routes = createGoogleRoutes({ fetch, now: routesFixtureNow })
  const options = await routes.options('ChIJkf3MYFilQjQRxSE-z1AbDKQ', 'ChIJ3bYX0KipQjQR6Q_UrbthM_8', far, ['rail', 'bus', 'walk'])
  assert.deepEqual(requests.map(request => request.body.travelMode), ['TRANSIT', 'WALK'])
  const sent = new Date(String(requests[0].body.departureTime))
  const clock = routesFixtureNow().getTime()
  // 1 to 8 days from now, a Saturday at 02:30Z, whole weeks from the real departure.
  assert.ok(sent.getTime() >= clock + 86_400_000 && sent.getTime() <= clock + 8 * 86_400_000, sent.toISOString())
  assert.equal(sent.toISOString(), '2026-11-21T02:30:00.000Z')
  assert.equal((Date.parse(far) - sent.getTime()) % (7 * 86_400_000), 0)
  assert.equal(requests[1].body.departureTime, undefined)
  const transit = options.filter(option => option.steps.some(step => step.mode === 'rail' || step.mode === 'bus'))
  assert.ok(transit.length >= 2)
  assert.ok(transit.every(option => option.estimated === true && option.basis === 'typical_week'))
  assert.equal(options.find(option => option.steps.every(step => step.mode === 'walk'))!.estimated, undefined)
  assert.equal(new Set(options.map(option => option.id)).size, options.length)

  // The IDs do not depend on the day the estimate is made: the proxy moves, the departure that was asked for does not.
  const later = recording(transitRoutes, walkRoute)
  const next = await createGoogleRoutes({ fetch: later.fetch, now: () => new Date('2026-11-22T12:00:00Z') })
    .options('ChIJkf3MYFilQjQRxSE-z1AbDKQ', 'ChIJ3bYX0KipQjQR6Q_UrbthM_8', far, ['rail', 'bus', 'walk'])
  assert.equal(later.requests[0].body.departureTime, '2026-11-28T02:30:00Z')
  assert.deepEqual(next.map(option => option.id), options.map(option => option.id))

  // A departure inside the window is sent as it is and is not an estimate.
  const inside = recording(transitRoutes)
  const exact = await createGoogleRoutes({ fetch: inside.fetch, now: routesFixtureNow }).options('a', 'b', departAt, ['rail'])
  assert.equal(inside.requests[0].body.departureTime, '2026-11-21T06:00:00Z')
  assert.ok(exact.every(option => option.estimated === undefined))
  // So is a departure in the past, which is estimated from next week the same way.
  const past = recording(transitRoutes)
  const old = await createGoogleRoutes({ fetch: past.fetch, now: routesFixtureNow }).options('a', 'b', '2026-10-01T09:00:00+08:00', ['rail'])
  assert.equal(past.requests[0].body.departureTime, '2026-11-26T01:00:00Z')
  assert.ok(old.every(option => option.estimated === true))
})

test('one failing mode does not hide the others, and a total failure is an upstream error', async () => {
  const partial = createGoogleRoutes({ fetch: replayFetch(routesUnavailable, walkRoute), now: routesFixtureNow })
  const options = await partial.options('a', 'b', departAt, ['rail', 'walk'])
  assert.deepEqual(options.map(option => option.steps[0].mode), ['walk'])
  const failing = createGoogleRoutes({ fetch: replayFetch(routesUnavailable), now: routesFixtureNow })
  await assert.rejects(failing.options('a', 'b', departAt, ['rail']), { code: 'UPSTREAM_UNAVAILABLE', httpStatus: 503 })
  const malformed = createGoogleRoutes({ fetch: replayFetch(replayRoutes({ routes: 'nope' })), now: routesFixtureNow })
  await assert.rejects(malformed.options('a', 'b', departAt, ['walk']), { code: 'UPSTREAM_UNAVAILABLE', reason: 'invalid_response' })
})

test('the key is added by the injected fetch and never by the adapter', async () => {
  const seen: Headers[] = []
  const base = (async (_url: string | URL | Request, init?: RequestInit) => {
    seen.push(new Headers(init?.headers))
    return Response.json({})
  }) as typeof fetch
  await createGoogleRoutes({ fetch: withGoogleKey('secret-key', base), now: routesFixtureNow }).options('a', 'b', departAt, ['walk'])
  assert.equal(seen[0].get('x-goog-api-key'), 'secret-key')
  assert.equal(seen[0].get('x-goog-fieldmask')?.includes('routes.duration'), true)
  const adapter = recording(noRoute)
  await createGoogleRoutes({ fetch: adapter.fetch, now: routesFixtureNow }).options('a', 'b', departAt, ['walk'])
  assert.equal(adapter.requests[0].headers.get('x-goog-api-key'), null)
  assert.equal(ROUTES_URL, 'https://routes.googleapis.com/directions/v2:computeRoutes')
})

const root = '/api/v1/trips/taipei'
const token = { authorization: 'Bearer member' }

function server(t: TestContext, steps: ReplayStep[], opts: { withRoutes?: boolean } = {}) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const expiresAt = Date.now() + 60_000
  const { fetch, requests } = recording(...steps)
  const queue = new JobQueue(db)
  const built = buildServer(db, {
    config: localConfig({ devSessions: true }), queue,
    demoSessions: new Map([['member', { memberId: 'alex', expiresAt }], ['outsider', { memberId: 'guest', expiresAt }]]),
    routes: opts.withRoutes === false ? undefined : createRouteService({ db, routes: tripId => createGoogleRoutes({ fetch, now: routesFixtureNow, observe: recordProviderAttempts(db)(tripId) }) }),
  })
  t.after(async () => { await queue.stop(); await built.app.close(); db.close() })
  const get = (path: string, headers: Record<string, string> = token) => built.app.inject({ url: root + path, headers })
  const post = (payload: object, key: string) => built.app.inject({ method: 'POST', url: root + '/commands', headers: { ...token, 'idempotency-key': key }, payload })
  async function manual(changes: object[], key: string, replaces?: string) {
    const response = await post({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual', changes },
      ...(replaces && { replacesProposalId: replaces }) }, key)
    assert.equal(response.statusCode, 202, response.body)
    return (await get('/jobs/' + response.json<{ jobId: string }>().jobId)).json<Job>()
  }
  return { db, get, post, manual, requests }
}

test('the routes endpoint returns the options for one leg and refuses non-members', async t => {
  const api = server(t, [transitRoutes])
  const response = await api.get('/routes?version=1&from=sMemorial&to=sLunch')
  assert.equal(response.statusCode, 200, response.body)
  const options = response.json<RouteOption[]>()
  assert.deepEqual(options.map(option => option.minutes), [21, 30])
  assert.ok(options.every(option => option.id.startsWith('ro-')))
  // The default is Rail + Bus, as one transit request that starts when the first stop ends.
  assert.deepEqual(api.requests[0].body.transitPreferences, { allowedTravelModes: ['RAIL', 'BUS'] })
  assert.equal(api.requests[0].body.departureTime, '2026-11-22T03:30:00Z')
  assert.deepEqual(api.requests[0].body.origin, { placeId: 'ChIJTamiuZ2pQjQRsmnfkkID6UM' })

  // Every request to Google is a recorded attempt, so it counts in the trip's Routes usage next to chat, transcription and Places.
  assert.equal(tripUsage(api.db, 'taipei').routes.attempts, api.requests.length)
  assert.ok(tripUsage(api.db, 'taipei').routes.attempts > 0)
  assert.equal(tripUsage(api.db, 'taipei').places.attempts, 0)

  assert.equal((await api.get('/routes?version=1&from=sMemorial&to=sLunch', {})).statusCode, 401)
  assert.equal((await api.get('/routes?version=1&from=sMemorial&to=sLunch', { authorization: 'Bearer outsider' })).statusCode, 403)
  assert.equal((await api.get('/routes?version=2&from=sMemorial&to=sLunch')).statusCode, 404)
  for (const query of ['', 'version=x&from=sMemorial&to=sLunch', 'version=1&from=sMemorial', 'version=1&from=sMemorial&to=nope',
    'version=1&from=sMemorial&to=sLunch&modes=boat', 'version=1&from=s1&to=sLunch']) {
    const bad = await api.get('/routes?' + query)
    assert.equal(bad.statusCode, 422, query)
    assert.equal(bad.json().error.code, 'INVALID_INPUT')
  }
})

test('the routes endpoint answers every mode and an empty list for the unsupported ones', async t => {
  const api = server(t, [transitRoutes, walkRoute, noRoute, driveRoute, noRoute, routesUnavailable])
  const all = (await api.get('/routes?version=1&from=sMemorial&to=sLunch&modes=walk,rail,bus,taxi,bike,drive')).json<RouteOption[]>()
  assert.equal(all.length, 4)
  assert.deepEqual((await api.get('/routes?version=1&from=sMemorial&to=sLunch&modes=taxi')).json(), [])
  assert.deepEqual((await api.get('/routes?version=1&from=sMemorial&to=sLunch&modes=bike')).json(), [])
  const down = await api.get('/routes?version=1&from=sMemorial&to=sLunch&modes=rail')
  assert.equal(down.statusCode, 502)
  assert.equal(down.json().error.code, 'UPSTREAM_UNAVAILABLE')
})

test('without a Routes provider the endpoint and choose_route stay unavailable', async t => {
  const api = server(t, [], { withRoutes: false })
  assert.equal((await api.get('/routes?version=1&from=sMemorial&to=sLunch')).statusCode, 404)
  const response = await api.post({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual',
    changes: [{ kind: 'choose_route', fromStopId: 'sMemorial', toStopId: 'sLunch', optionId: 'x' }] } }, 'k')
  assert.equal(response.statusCode, 422)
  assert.equal(response.json().error.code, 'UNSUPPORTED_COMMAND')
})

test('choose_route records the chosen option on the leg and shows it as a change', async t => {
  const api = server(t, [transitRoutes])
  const options = (await api.get('/routes?version=1&from=sMemorial&to=sLunch')).json<RouteOption[]>()
  const view = (await api.get('')).json<TripView>()
  const job = await api.manual([{ kind: 'choose_route', fromStopId: 'sMemorial', toStopId: 'sLunch', optionId: options[0].id }], 'use-subway')
  assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal')
  const proposal = (await api.get('/proposals/' + job.result.proposalId)).json<Proposal>()
  const leg = proposal.preview.days[2].legs.find(item => item.fromStopId === 'sMemorial')!
  assert.deepEqual(leg.route, options[0])
  assert.equal(leg.minutes, 21)
  assert.equal(leg.mode, 'transit')
  assert.deepEqual(proposal.differences, ['Day 3 · Use walk + rail + walk (21 min) from Chiang Kai-shek Memorial Hall to Ximending · Lunch'])
  // The member's own choice is applied at once, as the next version, with the route on the leg.
  assert.equal(proposal.status, 'accepted')
  const after = (await api.get('')).json<TripView>()
  assert.equal(view.accepted?.version, 1)
  assert.equal(after.accepted?.version, 2)
  assert.deepEqual(after.accepted?.itinerary, proposal.preview)
})

test('choose_route refuses an option that is unknown, for another leg, or too slow for the time between the stops', async t => {
  const api = server(t, [transitRoutes, transitRoutes, transitRoutes])
  const first = (await api.get('/routes?version=1&from=sMemorial&to=sLunch')).json<RouteOption[]>()
  const refused = async (change: object, key: string) => {
    const job = await api.manual([change], key)
    assert.ok(job.status === 'failed', key)
    assert.equal(job.error.code, 'INFEASIBLE')
    return job.error.message
  }
  assert.match(await refused({ kind: 'choose_route', fromStopId: 'sMemorial', toStopId: 'sLunch', optionId: 'ro-unknown' }, 'unknown'), /route options/)
  // Options belong to the leg they were fetched for.
  const other = (await api.get('/routes?version=1&from=sLunch&to=sMeet')).json<RouteOption[]>()
  assert.match(await refused({ kind: 'choose_route', fromStopId: 'sMemorial', toStopId: 'sLunch', optionId: other[0].id }, 'other-leg'), /route options/)
  // Not neighbours: the memorial and the meetup have the lunch stop between them.
  const far = (await api.get('/routes?version=1&from=sMemorial&to=sMeet')).json<RouteOption[]>()
  assert.ok(far.length)
  assert.match(await refused({ kind: 'choose_route', fromStopId: 'sMemorial', toStopId: 'sMeet', optionId: far[0].id }, 'far'), /neighbouring/)
  assert.equal(first.length, 2)
})

test('choose_route rejects a route that does not fit between the stops', async t => {
  const slow = replayRoutes({ routes: [{ duration: '5400s', legs: [{ steps: [{ travelMode: 'WALK', staticDuration: '5400s' }] }] }] })
  const api = server(t, [slow])
  const [option] = (await api.get('/routes?version=1&from=sMemorial&to=sLunch&modes=walk')).json<RouteOption[]>()
  assert.equal(option.minutes, 90)
  const job = await api.manual([{ kind: 'choose_route', fromStopId: 'sMemorial', toStopId: 'sLunch', optionId: option.id }], 'slow')
  assert.ok(job.status === 'failed')
  assert.equal(job.error.code, 'INFEASIBLE')
  assert.match(job.error.message, /not enough time/i)
})
