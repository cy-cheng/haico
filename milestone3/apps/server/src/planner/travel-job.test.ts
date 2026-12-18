import assert from 'node:assert/strict'
import test from 'node:test'
import type { Itinerary, Mode, RoutesPort, TripView } from '@waymark/contracts'
import { openDatabase, readTrip, saveTrip, seedDemo } from '../db/index.js'
import { testServer } from '../http/test-support.js'

// The user study: a road trip had to be switched to the car leg by leg, and each leg's filter forgot the last choice. One command now
// switches the whole trip, keeps the version and its confirmations, and drops bus routes chosen for the old mode.

const legsOf = (itinerary: Itinerary) => itinerary.days.flatMap(day => [...day.legs, ...(day.split?.branches.flatMap(branch => branch.legs) ?? [])])

test('set_travel switches every leg of the plan and of pending proposals to the new mode, without a new version', async t => {
  const db = openDatabase(':memory:')
  seedDemo(db)
  t.after(() => db.close())
  // A bus route a member chose on one leg: it does not fit driving and is dropped.
  const seeded = readTrip(db, 'taipei')!
  const chosen = legsOf(seeded.accepted!.itinerary)[0]
  chosen.route = { id: 'bus-1', minutes: 25, fare: null, transfers: 0, steps: [{ mode: 'bus', label: 'Bus 307', minutes: 25 }] }
  seeded.accepted!.confirmedBy = ['alex']
  saveTrip(db, seeded)
  const asked: Mode[][] = []
  const routes: RoutesPort = { async options(_from, _to, _at, modes) { asked.push([...modes]); return [{ id: 'car', minutes: 9, fare: null, transfers: 0, steps: [{ mode: 'drive', label: 'Drive', minutes: 9 }] }] } }
  const api = testServer(t, { db, demoSessions: new Map([['demo-alex', { memberId: 'alex', expiresAt: Date.now() + 60_000 }]]), travelRoutes: () => routes })
  const headers = { authorization: 'Bearer demo-alex', 'idempotency-key': 'travel-1' }
  const sent = await api.app.inject({ method: 'POST', url: '/api/v1/trips/taipei/commands', headers, payload: { kind: 'set_travel', travel: 'drive' } })
  assert.equal(sent.statusCode, 202, sent.body)
  api.queue.start()
  await api.queue.drain()
  const view = (await api.app.inject({ url: '/api/v1/trips/taipei', headers: { authorization: 'Bearer demo-alex' } })).json<TripView>()
  assert.equal(view.trip.details?.transport, 'drive')
  assert.equal(view.accepted!.version, seeded.accepted!.version, 'stops did not move, so the version stays')
  assert.deepEqual(view.accepted!.confirmedBy, ['alex'], 'and so do its confirmations')
  const legs = legsOf(view.accepted!.itinerary)
  assert.ok(legs.length > 0 && legs.every(leg => leg.mode === 'drive' && leg.auto && leg.route?.steps.every(step => step.mode === 'drive')), JSON.stringify(legs))
  assert.ok(legs.some(leg => leg.minutes === 9))
  assert.ok(asked.length > 0 && asked.every(modes => modes.length === 1 && modes[0] === 'drive'))
  for (const proposal of view.pending) assert.ok(legsOf(proposal.preview).every(leg => leg.route || leg.mode === 'drive'))
  const chat = (await api.app.inject({ url: '/api/v1/trips/taipei/chat', headers: { authorization: 'Bearer demo-alex' } })).json<{ entries: { kind: string; notes?: string[] }[] }>()
  assert.match(chat.entries.at(-1)!.notes![0], /car/)
})

test('set_travel refuses a mode it does not know', async t => {
  const db = openDatabase(':memory:')
  seedDemo(db)
  t.after(() => db.close())
  const api = testServer(t, { db, demoSessions: new Map([['demo-alex', { memberId: 'alex', expiresAt: Date.now() + 60_000 }]]) })
  const sent = await api.app.inject({ method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { authorization: 'Bearer demo-alex', 'idempotency-key': 'k' }, payload: { kind: 'set_travel', travel: 'boat' } })
  assert.equal(sent.statusCode, 422)
})
