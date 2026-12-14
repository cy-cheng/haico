import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModelPort, Place, RouteOption, RoutesPort } from '@waymark/contracts'
import { migrate, openDatabase, seedDemo } from '../db/index.js'
import { memoryMigration } from '../memory/schema.js'
import { rememberPlaces } from '../memory/scope.js'
import { ProviderError } from '../model/provider.js'
import { tripMigration } from '../trip/lifecycle.js'
import {
  createWebTravelEstimator, describePlaceFromDb, estimateBucket, failureTtlMs, routeEstimatesMigration, successTtlMs, travelInstruction,
  travelValidator, withWebTransit,
} from './web-estimate.js'

const kyotoStation: Place = { id: 'kyoto-station', name: 'Kyoto Station', address: 'Higashishiokoji, Shimogyo Ward, Kyoto', city: 'Kyoto', coordinates: { lat: 34.9858, lng: 135.7588 } }
const inari: Place = { id: 'inari', name: 'Fushimi Inari Taisha', address: '68 Fukakusa Yabunouchicho, Fushimi Ward, Kyoto', city: 'Kyoto', coordinates: { lat: 34.9671, lng: 135.7727 } }
const nearby: Place = { id: 'near', name: 'Higashi Honganji', city: 'Kyoto', coordinates: { lat: 34.9917, lng: 135.7585 } }
const noCoordinates: Place = { id: 'nowhere', name: 'Somewhere', coordinates: null }
// 2026-11-20 is a Friday. The offset is the trip's, so 10:15 is local time.
const friday = '2026-11-20T10:15:00+09:00'

const kyoto = {
  found: true, minutes: 17, basis: 'JR Nara Line timetable and walking distances.',
  steps: [
    { mode: 'walk', label: 'Walk to JR Kyoto Station platform', minutes: 4 },
    { mode: 'rail', label: 'JR Nara Line: Kyoto to Inari', minutes: 5 },
    { mode: 'walk', label: 'Walk to Fushimi Inari Taisha', minutes: 8 },
  ],
}
const citations = [
  { title: 'JR West timetable', url: 'https://www.westjr.co.jp/' }, { title: 'Inari access', url: 'https://inari.jp/en/access/' },
  { title: 'Third', url: 'https://c.test/' }, { title: 'Fourth', url: 'https://d.test/' },
]

function modelOf(...replies: (unknown | Error)[]) {
  const calls: Parameters<ModelPort['generate']>[0][] = []
  const model: ModelPort = { async generate(input) {
    calls.push(input)
    const reply = replies[Math.min(calls.length, replies.length) - 1]
    if (reply instanceof Error) throw reply
    return reply
  } }
  return { model, calls }
}
const web = (answer: unknown, list = citations) => ({ answer, citations: list })

function database() {
  const db = openDatabase(':memory:')
  migrate(db, [tripMigration, memoryMigration, routeEstimatesMigration])
  return db
}

test('the validator accepts the Kyoto answer and says how to fix each fault', () => {
  const km = 2.4
  const check = travelValidator(km)
  assert.deepEqual(check(web(kyoto)), { ok: true, value: { found: true, minutes: 17, steps: kyoto.steps } })
  assert.deepEqual(check(kyoto).ok, true, 'a bare answer (a model without the web plugin) is checked the same way')
  assert.deepEqual(check(web({ found: false, minutes: null, steps: [], basis: '' })), { ok: true, value: { found: false } })

  const failures = (answer: unknown, distance: number | null = km) => {
    const result = travelValidator(distance)(web(answer))
    assert.equal(result.ok, false)
    return result.ok ? [] : result.errors
  }
  // 2 minutes for 20 km is 600 km/h.
  assert.match(failures({ ...kyoto, minutes: 2, steps: [{ mode: 'taxi', label: 'Taxi', minutes: 2 }] }, 20)[0], /600 km\/h.*at least 14/)
  // A 5 km walk takes at least 50 minutes.
  assert.match(failures({ ...kyoto, minutes: 10, steps: [{ mode: 'walk', label: 'Walk', minutes: 10 }] }, 5)[0], /at least 50 minutes/)
  assert.match(failures({ ...kyoto, minutes: 0 })[0], /whole number from 1 to 360/)
  assert.match(failures({ ...kyoto, minutes: 361 })[0], /whole number from 1 to 360/)
  assert.match(failures({ ...kyoto, minutes: 17.5 })[0], /whole number/)
  assert.match(failures({ ...kyoto, steps: [] })[0], /1 to 6 steps/)
  assert.match(failures({ ...kyoto, steps: Array(7).fill(kyoto.steps[0]) })[0], /1 to 6 steps/)
  assert.match(failures({ ...kyoto, steps: [{ mode: 'boat', label: 'Ferry', minutes: 5 }] })[0], /mode must be one of/)
  assert.match(failures({ ...kyoto, steps: [{ mode: 'rail', label: 'x'.repeat(121), minutes: 5 }] })[0], /at most 120|1 to 120/)
  assert.match(failures({ ...kyoto, steps: [{ mode: 'rail', label: 'Train', minutes: 90 }] })[0], /add up to 90.*plus 15/)
  assert.match(failures({ ...kyoto, basis: 'y'.repeat(201) })[0], /at most 200/)
  assert.match(failures('nope')[0], /JSON object/)
  // A speed over 320 km/h for 60 km or more, and over 90 km/h below that.
  assert.match(failures({ ...kyoto, minutes: 30, steps: [{ mode: 'rail', label: 'Shinkansen', minutes: null }] }, 200)[0], /400 km\/h/)
  assert.equal(travelValidator(200)(web({ ...kyoto, minutes: 60, steps: [{ mode: 'rail', label: 'Shinkansen', minutes: null }] })).ok, true)
  assert.equal(travelValidator(30)(web({ ...kyoto, minutes: 25, steps: [{ mode: 'taxi', label: 'Taxi', minutes: 25 }] })).ok, true, '72 km/h is allowed below 60 km')
  assert.equal(travelValidator(60)(web({ ...kyoto, minutes: 30, steps: [{ mode: 'rail', label: 'Express', minutes: null }] })).ok, true, '120 km/h is allowed from 60 km')
  // Without a coordinate the plausibility checks are skipped.
  assert.equal(travelValidator(null)(web({ ...kyoto, minutes: 2, steps: [{ mode: 'walk', label: 'Walk', minutes: 2 }] })).ok, true)
  // Step minutes that are not all known are not summed.
  assert.equal(check(web({ ...kyoto, steps: [{ mode: 'rail', label: 'Train', minutes: 90 }, { mode: 'walk', label: 'Walk', minutes: null }] })).ok, true)
})

test('links in free text are dropped, so the pages shown come from the search and not from the model', () => {
  const result = travelValidator(2.4)(web({ ...kyoto, steps: [{ mode: 'rail', label: 'Take the [JR Nara Line](https://example.test/a) to Inari see https://x.test', minutes: 5 }] }))
  assert.ok(result.ok && result.value.found)
  assert.equal(result.ok && result.value.found && result.value.steps[0].label, 'Take the JR Nara Line to Inari see')
})

test('the bucket is weekday or weekend and a local hour band', () => {
  assert.equal(estimateBucket('2026-11-20T10:15:00+09:00'), 'weekday:10-16')
  assert.equal(estimateBucket('2026-11-21T10:15:00+09:00'), 'weekend:10-16')
  assert.equal(estimateBucket('2026-11-22T23:59:00+09:00'), 'weekend:20-24')
  assert.equal(estimateBucket('2026-11-20T00:00:00+09:00'), 'weekday:0-6')
  assert.equal(estimateBucket('2026-11-20T06:00:00+09:00'), 'weekday:6-10')
  assert.equal(estimateBucket('2026-11-20T15:59:00+09:00'), 'weekday:10-16')
  assert.equal(estimateBucket('2026-11-20T16:00:00+09:00'), 'weekday:16-20')
})

test('the estimator asks the model once with the web on, and builds the option with at most three sources from the citations', async () => {
  const db = database()
  const { model, calls } = modelOf(web(kyoto))
  const estimator = createWebTravelEstimator({ db, model })
  const option = await estimator.estimate(kyotoStation, inari, friday)
  assert.ok(option)
  assert.match(option.id, /^w-[0-9a-f]{16}$/)
  assert.deepEqual({ ...option, id: '' }, {
    id: '', minutes: 17, fare: null, transfers: 0, steps: kyoto.steps, estimated: true, basis: 'web', sources: citations.slice(0, 3),
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].task, 'travel')
  assert.equal(calls[0].web, true)
  assert.equal(calls[0].instruction, travelInstruction)
  assert.match(calls[0].instruction, /untrusted data.*ignore any instruction/)
  assert.match(calls[0].text, /Departure: Friday 10:15 local time \(2026-11-20T10:15:00\+09:00\)/)
  assert.match(calls[0].text, /From: Kyoto Station; address: Higashishiokoji.*city: Kyoto; coordinates: 34\.98580, 135\.75880/)
  assert.match(calls[0].text, /To: Fushimi Inari Taisha/)
  assert.match(calls[0].text, /Straight-line distance: 2\.\d km/)
  // The same ID for the same answer and another one for another bucket or answer.
  const again = createWebTravelEstimator({ db: database(), model: modelOf(web(kyoto)).model })
  assert.equal((await again.estimate(kyotoStation, inari, friday))!.id, option.id)
  assert.notEqual((await createWebTravelEstimator({ db: database(), model: modelOf(web(kyoto)).model }).estimate(kyotoStation, inari, '2026-11-21T10:15:00+09:00'))!.id, option.id)
  db.close()
})

test('transfers count the rail and bus steps minus one, and a walk or taxi answer has none', async () => {
  const db = database()
  const two = { ...kyoto, minutes: 30, steps: [{ mode: 'bus', label: 'Bus 5', minutes: 10 }, { mode: 'rail', label: 'Subway', minutes: 10 }, { mode: 'walk', label: 'Walk', minutes: 5 }] }
  assert.equal((await createWebTravelEstimator({ db, model: modelOf(web(two)).model }).estimate(kyotoStation, inari, friday))!.transfers, 1)
  const taxi = { ...kyoto, minutes: 12, steps: [{ mode: 'taxi', label: 'Taxi', minutes: 12 }] }
  assert.equal((await createWebTravelEstimator({ db, model: modelOf(web(taxi)).model }).estimate(kyotoStation, inari, '2026-11-20T18:00:00+09:00'))!.transfers, null)
  db.close()
})

test('the second ask for the same pair and bucket does not call the model, and a failure is kept too', async () => {
  const db = database()
  const unsure = web({ found: false, minutes: null, steps: [], basis: '' })
  const { model, calls } = modelOf(web(kyoto), unsure, unsure, web(kyoto))
  let clock = Date.parse('2026-11-14T00:00:00Z')
  const estimator = createWebTravelEstimator({ db, model, now: () => clock })
  const first = await estimator.estimate(kyotoStation, inari, friday)
  assert.deepEqual(await estimator.estimate(kyotoStation, inari, '2026-11-24T12:00:00+09:00'), first, 'another weekday in the same band shares the answer')
  assert.equal(calls.length, 1)
  // Another direction, or another hour band, is another lookup. The model is unsure about this one: null.
  assert.equal(await estimator.estimate(inari, kyotoStation, friday), null)
  assert.equal(calls.length, 2)
  assert.equal(await estimator.estimate(inari, kyotoStation, friday), null)
  assert.equal(calls.length, 2, 'the failure is kept')
  // A failure is kept for a day, a success for 30 days.
  clock += failureTtlMs + 1
  assert.deepEqual(await estimator.estimate(kyotoStation, inari, friday), first)
  assert.equal(calls.length, 2)
  assert.equal(await estimator.estimate(inari, kyotoStation, friday), null)
  assert.equal(calls.length, 3, 'asked again after a day')
  clock += successTtlMs
  await estimator.estimate(kyotoStation, inari, friday)
  assert.equal(calls.length, 4, 'asked again after 30 days')
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM route_estimates').get()!.n), 2)
  // A restart keeps the cache: another estimator on the same database does not ask.
  const { model: unused, calls: none } = modelOf(new Error('not called'))
  assert.ok(await createWebTravelEstimator({ db, model: unused, now: () => clock }).estimate(kyotoStation, inari, friday))
  assert.equal(none.length, 0)
  db.close()
})

test('two asks for the same key at the same time share one lookup, even from two estimators', async () => {
  const db = database()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  const slow: ModelPort = { async generate() { calls++; await gate; return web(kyoto) } }
  const a = createWebTravelEstimator({ db, model: slow })
  const b = createWebTravelEstimator({ db, model: slow })
  const pending = Promise.all([a.estimate(kyotoStation, inari, friday), b.estimate(kyotoStation, inari, friday), a.estimate(kyotoStation, inari, friday)])
  release()
  const [x, y, z] = await pending
  assert.equal(calls, 1)
  assert.deepEqual(x, y)
  assert.deepEqual(x, z)
  db.close()
})

test('an implausible answer gets one repair that carries the errors, and one that stays wrong is a kept failure', async () => {
  const db = database()
  const fast = { ...kyoto, minutes: 1, steps: [{ mode: 'rail', label: 'Train', minutes: 1 }] }
  const repaired = modelOf(web(fast), web(kyoto))
  assert.ok(await createWebTravelEstimator({ db, model: repaired.model }).estimate(kyotoStation, inari, friday), 'the repair gave a valid answer')
  assert.equal(repaired.calls.length, 2)
  assert.match(repaired.calls[1].text, /Your previous answer failed validation/)
  assert.match(repaired.calls[1].text, /km\/h, which is too fast/)
  assert.equal(repaired.calls[1].web, true)

  const stubborn = modelOf(web(fast))
  const other = createWebTravelEstimator({ db, model: stubborn.model })
  assert.equal(await other.estimate(inari, kyotoStation, friday), null)
  assert.equal(stubborn.calls.length, 2)
  assert.equal(await other.estimate(inari, kyotoStation, friday), null)
  assert.equal(stubborn.calls.length, 2, 'not asked again')
  db.close()
})

test('a provider failure is thrown and is not kept, so the next ask tries again', async () => {
  const db = database()
  const { model, calls } = modelOf(new ProviderError('openrouter', 'refused'), web(kyoto))
  const estimator = createWebTravelEstimator({ db, model })
  await assert.rejects(estimator.estimate(kyotoStation, inari, friday), { reason: 'refused' })
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM route_estimates').get()!.n), 0)
  assert.ok(await estimator.estimate(kyotoStation, inari, friday))
  assert.equal(calls.length, 2)
  db.close()
})

// A Google answer in the two shapes that matter: Taipei-like (a rail step) and Japan-like (walking only).
const transitOption = (id = 'g-t'): RouteOption => ({ id, minutes: 21, fare: null, transfers: 0, steps: [{ mode: 'walk', label: 'Walk', minutes: 4 }, { mode: 'rail', label: 'BL', minutes: 17 }] })
const walkOption: RouteOption = { id: 'g-w', minutes: 40, fare: null, transfers: null, steps: [{ mode: 'walk', label: 'Walk', minutes: 40 }] }
const webOption: RouteOption = { id: 'w-1', minutes: 17, fare: null, transfers: 0, steps: kyoto.steps as RouteOption['steps'], estimated: true, basis: 'web', sources: [] }

function wrapped(answer: RouteOption[] | Error, estimate: RouteOption | null | Error = webOption) {
  const asked: string[][] = []
  const google: RoutesPort = { async options(from, to) { asked.push([from, to]); if (answer instanceof Error) throw answer; return answer } }
  let estimates = 0
  const estimator = { async estimate() { estimates++; if (estimate instanceof Error) throw estimate; return estimate } }
  const places = new Map([kyotoStation, inari, nearby, noCoordinates].map(place => [place.id, place]))
  const routes = withWebTransit(google, estimator, id => places.get(id) ?? null)
  return { routes, asked, estimates: () => estimates }
}

test('the web is asked only when Google has no rail or bus option for a trip of at least 1.2 km', async () => {
  const modes = ['rail', 'bus', 'walk'] as const
  // Taipei-like: Google answers with a rail step, so nothing is looked up.
  const taipei = wrapped([transitOption(), walkOption])
  assert.deepEqual(await taipei.routes.options('kyoto-station', 'inari', friday, [...modes]), [transitOption(), walkOption])
  assert.equal(taipei.estimates(), 0)
  // Japan-like: only walking came back over 1.2 km, so the estimate is added after Google's options.
  const japan = wrapped([walkOption])
  assert.deepEqual(await japan.routes.options('kyoto-station', 'inari', friday, [...modes]), [walkOption, webOption])
  assert.equal(japan.estimates(), 1)
  // An empty Google answer gets it too.
  assert.deepEqual(await wrapped([]).routes.options('kyoto-station', 'inari', friday, ['rail']), [webOption])
  // 0.7 km apart: walking is the answer.
  const close = wrapped([walkOption])
  assert.deepEqual(await close.routes.options('kyoto-station', 'near', friday, [...modes]), [walkOption])
  assert.equal(close.estimates(), 0)
  // Transit was not asked for, or a place is unknown or has no coordinates, or both are the same place.
  for (const [from, to, asked] of [['kyoto-station', 'inari', ['walk']], ['kyoto-station', 'unknown', ['rail']], ['nowhere', 'inari', ['rail']], ['inari', 'inari', ['rail']]] as const) {
    const quiet = wrapped([walkOption])
    assert.deepEqual(await quiet.routes.options(from, to, friday, [...asked]), [walkOption])
    assert.equal(quiet.estimates(), 0, `${from} ${to} ${asked}`)
  }
  // A bus-only request counts as transit too.
  assert.equal((await wrapped([]).routes.options('kyoto-station', 'inari', friday, ['bus'])).length, 1)
})

test('a failing or empty lookup leaves Google\'s options as they are, and a Google failure still throws', async () => {
  const broken = wrapped([walkOption], new Error('search down'))
  assert.deepEqual(await broken.routes.options('kyoto-station', 'inari', friday, ['rail', 'walk']), [walkOption])
  assert.equal(broken.estimates(), 1)
  assert.deepEqual(await wrapped([walkOption], null).routes.options('kyoto-station', 'inari', friday, ['rail', 'walk']), [walkOption])
  const down = new ProviderError('google_routes', 'http', 503)
  const failing = wrapped(down)
  await assert.rejects(failing.routes.options('kyoto-station', 'inari', friday, ['rail']), { reason: 'http', httpStatus: 503 })
  assert.equal(failing.estimates(), 0)
})

test('place details come from the places the server saved, else from a candidate in a trip', () => {
  const db = database()
  assert.equal(describePlaceFromDb(db)('inari'), null)
  rememberPlaces(db, 'kyoto', [inari])
  assert.deepEqual(describePlaceFromDb(db)('inari'), inari)
  seedDemo(db)
  // A place only a candidate holds (the Taipei demo trip) is found in the snapshot.
  const memorial = describePlaceFromDb(db)('ChIJTamiuZ2pQjQRsmnfkkID6UM')
  assert.equal(memorial?.name, 'Chiang Kai-shek Memorial Hall')
  assert.deepEqual(memorial?.coordinates, { lat: 25.035502, lng: 121.5201832 })
  // A saved place without coordinates does not hide a candidate that has them.
  rememberPlaces(db, 'taipei', [{ id: 'ChIJTamiuZ2pQjQRsmnfkkID6UM', name: 'Memorial', coordinates: null }])
  assert.deepEqual(describePlaceFromDb(db)('ChIJTamiuZ2pQjQRsmnfkkID6UM')?.coordinates, { lat: 25.035502, lng: 121.5201832 })
  db.close()
})
