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
  const legs = preview.days.flatMap(day => day.legs).filter(leg => !leg.route)
  assert.ok(legs.length > 0 && legs.every(leg => leg.mode === 'drive'))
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
