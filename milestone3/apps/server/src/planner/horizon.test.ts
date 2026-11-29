import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripView } from '@waymark/contracts'
import fixture from '../../../../fixtures/trip-view.json' with { type: 'json' }
import { localConfig } from '../config.js'
import { openDatabase, seedDemo } from '../db/index.js'
import { buildServer } from '../http/server.js'
import { JobQueue } from '../jobs/queue.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { buildItinerary } from './build.js'
import { collectFacts } from './facts.js'
import { registerPlanner } from './handlers.js'
import { maxTripDays, tripDates } from './time.js'

const view = fixture as TripView

test('planning covers every day of a trip up to the 90 days a trip may span, and no more', () => {
  assert.equal(tripDates('2026-11-20', '2026-11-22').length, 3)
  assert.equal(tripDates('2026-11-20', '2026-12-20').length, 31)
  // The old limit was 31: a 60-day trip lost its last 29 days. A 90-day trip (the longest create_trip and update_trip accept) is whole.
  const sixty = tripDates('2026-11-20', '2027-01-18')
  assert.equal(sixty.length, 60)
  assert.equal(sixty.at(-1), '2027-01-18')
  assert.equal(tripDates('2026-11-20', '2027-02-17').length, maxTripDays)
  assert.equal(maxTripDays, 90)
  // A span that could not have been created is cut at the limit rather than walked in full.
  assert.equal(tripDates('2026-01-01', '2030-01-01').length, maxTripDays)
})

test('a drafted itinerary for a 60-day trip keeps all 60 days, and a day past the 31st is a day of the trip', () => {
  const trip = { ...view.trip, firstDate: '2026-11-20', lastDate: '2027-01-18' }
  const drafted = tripDates(trip.firstDate, trip.lastDate).map(date => ({ date, departAt: `${date}T09:00:00+08:00`, stops: [], split: null }))
  const built = buildItinerary(trip, null, drafted)
  assert.deepEqual(built.errors, [])
  assert.equal(built.itinerary.days.length, 60)
  const outside = buildItinerary(trip, null, [...drafted, { date: '2027-01-19', departAt: '2027-01-19T09:00:00+08:00', stops: [], split: null }])
  assert.match(outside.errors[0], /2027-01-19 is not a day of this trip/)
})

test('a plan request about a day beyond the 31st is accepted on a long trip', async t => {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const queue = new JobQueue(db, { onError: () => {} })
  registerPlanner(queue, { db, services: { model: { generate: async () => { throw new Error('no model in this test') } } } })
  const app = buildServer(db, {
    config: localConfig({ devSessions: true }), queue, demoSessions: new Map([['member', { memberId: 'alex', expiresAt: Date.now() + 60_000 }]]),
  }).app
  t.after(async () => { await queue.stop(); await app.close(); db.close() })
  const headers = { authorization: 'Bearer member' }
  const post = (payload: object, key: string) => app.inject({ method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { ...headers, 'idempotency-key': key }, payload })
  assert.equal((await post({ kind: 'update_trip', lastDate: '2027-01-08' }, 'longer')).statusCode, 200)
  const request = (date: string) => ({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'revise', instruction: 'Keep it light.', context: { date } } })
  const accepted = await post(request('2026-12-31'), 'day-42')
  assert.equal(accepted.statusCode, 202, accepted.body)
  await queue.drain()
  const outside = await post(request('2027-01-09'), 'day-51')
  assert.equal(outside.statusCode, 422)
  assert.equal(outside.json().error.code, 'INVALID_INPUT')
})

test('opening-hours lookups go day by day, so a long trip leaves its later days unchecked, not its first', async () => {
  const asked: string[] = []
  const dates = tripDates('2026-11-20', '2027-01-18')
  const facts = await collectFacts(view, dates, async (placeId, date) => { asked.push(date); return { placeId, openingIntervals: null } })
  const resolved = view.memory.candidates.filter(candidate => candidate.state === 'resolved' && candidate.place?.id).length
  assert.equal(asked.length, 60, 'at most 60 lookups per plan')
  assert.equal(facts.size, 60)
  assert.deepEqual([...new Set(asked)], dates.slice(0, Math.ceil(60 / resolved)))
})
