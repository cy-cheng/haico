import assert from 'node:assert/strict'
import test from 'node:test'
import type { Mode, PlanRequest, RoutesPort } from '@waymark/contracts'
import { openDatabase, readTrip, seedDemo } from '../db/index.js'
import { change, output } from './fixtures.js'
import { readOutput } from './schema.js'
import { estimateTravel } from './travel.js'
import { createPlanValidator } from './validate.js'

// The user study: a road trip was still timed by bus and on foot, and asking the AI to "drive" changed nothing.

function trip() {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const view = readTrip(db, 'taipei')!
  db.close()
  return view
}

function fakeRoutes(asked: Mode[][]): RoutesPort {
  return {
    async options(_from, _to, _at, modes) {
      asked.push([...modes])
      return [{ id: 'r', minutes: 7, fare: null, transfers: 0, steps: [{ mode: modes[0], label: '', minutes: 7 }] }]
    },
  }
}

test('legs are timed and shown in the trip\'s travel mode', async () => {
  const view = trip()
  view.trip.details = { cities: [], stay: null, flights: null, pace: [], transport: 'drive' }
  const preview = structuredClone(view.accepted!.itinerary)
  const day = preview.days.find(item => item.stops.length > 1 && item.legs.length > 0)!
  for (const leg of day.legs) { leg.minutes = null; delete leg.route }
  const asked: Mode[][] = []
  await estimateTravel(view, null, preview, fakeRoutes(asked))
  assert.ok(asked.length > 0)
  assert.ok(asked.every(modes => modes.length === 1 && modes[0] === 'drive'), JSON.stringify(asked))
  assert.ok(day.legs.every(leg => leg.mode === 'drive'))
})

test('a new travel mode re-times every leg, also on days the plan did not touch', async () => {
  const view = trip()
  const preview = structuredClone(view.accepted!.itinerary)
  const asked: Mode[][] = []
  await estimateTravel(view, view.accepted!.itinerary, preview, fakeRoutes(asked), undefined, undefined, 'drive', true)
  // Every leg now carries the driving route Waymark picked: the itinerary shows the real way, and a member opens it to pick another.
  const legs = preview.days.flatMap(day => day.legs)
  assert.ok(legs.length > 0 && legs.every(leg => leg.mode === 'drive' && leg.auto && leg.route?.steps.every(step => step.mode === 'drive')), JSON.stringify(legs))
  assert.ok(asked.length > 0 && asked.every(modes => modes[0] === 'drive'))
})

test('the planner may answer only with a new travel mode, and the proposal carries it', () => {
  const view = trip()
  const request: PlanRequest = { kind: 'revise', instruction: '我們改成自駕' }
  const validate = createPlanValidator({ view, base: view.accepted!.itinerary, request, facts: new Map(),
    sourceIds: new Set(view.memory.sources.map(source => source.id)), allowClarify: true })
  const verdict = validate(output({ kind: 'patch', sourceIds: [], changes: [], travel: 'drive' }))
  assert.ok(verdict.ok, JSON.stringify(verdict))
  assert.equal(verdict.ok && verdict.value.kind === 'proposal' && verdict.value.travel, 'drive')
  // The same mode the trip already has is no change.
  const same = validate(output({ kind: 'patch', sourceIds: [], changes: [change({ kind: 'retime_day', date: '2026-11-20', departAt: '2026-11-20T08:30:00+08:00' })], travel: 'transit' }))
  assert.ok(same.ok && same.value.kind === 'proposal' && same.value.travel === undefined)
  // An older answer without the field still reads.
  const { travel: _travel, ...old } = output({ kind: 'patch', sourceIds: [], changes: [], warnings: [{ code: 'X', message: 'ok', stopId: null }] }) as Record<string, unknown>
  assert.ok(readOutput(old).ok)
})

test('Waymark picks the fastest way, but with public transport a short walk wins when it is about as fast', async () => {
  const { pickRoute } = await import('./travel.js')
  const walk = (minutes: number) => ({ id: 'w' + minutes, minutes, fare: null, transfers: null, steps: [{ mode: 'walk' as const, label: 'Walk', minutes }] })
  const bus = (minutes: number) => ({ id: 'b' + minutes, minutes, fare: null, transfers: 0, steps: [{ mode: 'walk' as const, label: 'Walk', minutes: 2 }, { mode: 'bus' as const, label: '307', minutes: minutes - 2 }] })
  assert.equal(pickRoute([bus(7), walk(10)], 'transit')?.id, 'w10', 'nobody waits for a bus to save three minutes')
  assert.equal(pickRoute([bus(10), walk(25)], 'transit')?.id, 'b10')
  assert.equal(pickRoute([bus(5), walk(12)], 'transit')?.id, 'b5', 'a walk much slower than the bus is not taken')
  assert.equal(pickRoute([bus(7), walk(10)], 'drive')?.id, 'b7', 'other modes take the fastest')
  assert.equal(pickRoute([], 'transit'), null)
})

test('a leg longer than the gap shows the way and its time, without claiming the minutes fit', async () => {
  const view = trip()
  view.trip.details = { cities: [], stay: null, flights: null, pace: [], transport: 'drive' }
  const preview = structuredClone(view.accepted!.itinerary)
  const day = preview.days.find(item => item.stops.length > 1 && item.legs.length > 0)!
  for (const leg of day.legs) { leg.minutes = null; delete leg.route }
  const slow = { async options() { return [{ id: 'slow', minutes: 600, fare: null, transfers: 0, steps: [{ mode: 'drive' as const, label: 'Drive', minutes: 600 }] }] } }
  const warnings = await estimateTravel(view, null, preview, slow)
  assert.ok(day.legs.every(leg => leg.route?.minutes === 600 && leg.minutes === null && leg.auto))
  assert.ok(warnings.some(warning => warning.code === 'TRAVEL_TIGHT'))
})

test('a new travel mode keeps a route a member chose when it still fits, and picks again for Waymark\'s', async () => {
  const view = trip()
  const preview = structuredClone(view.accepted!.itinerary)
  const [mine, waymarks] = preview.days.flatMap(day => [...day.legs, ...(day.split?.branches.flatMap(branch => branch.legs) ?? [])])
  assert.ok(mine && waymarks)
  mine.route = { id: 'mine', minutes: 12, fare: null, transfers: 0, steps: [{ mode: 'drive', label: 'Drive', minutes: 12 }] }
  delete mine.auto
  waymarks.route = { id: 'old', minutes: 14, fare: null, transfers: 0, steps: [{ mode: 'drive', label: 'Drive', minutes: 14 }] }
  waymarks.auto = true
  await estimateTravel(view, view.accepted!.itinerary, preview, fakeRoutes([]), undefined, undefined, 'drive', true)
  assert.equal(mine.route?.id, 'mine')
  assert.notEqual(waymarks.route?.id, 'old')
})
