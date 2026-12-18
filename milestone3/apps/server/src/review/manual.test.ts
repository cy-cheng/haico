import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripView } from '@waymark/contracts'
import fixture from '../../../../fixtures/trip-view.json' with { type: 'json' }
import { manualPreview } from './manual.js'
import { TripError } from './service.js'

const view = fixture as TripView
const local = (time: string) => '2026-11-22T' + time + ':00+08:00'
const infeasible = (error: unknown) => error instanceof TripError && error.code === 'INFEASIBLE'

test('a shared stop cannot be inserted while both groups are on their own outings', () => {
  assert.throws(() => manualPreview(view, view.accepted!.itinerary, [{
    kind: 'add_stop', date: '2026-11-22', candidateId: 'memorial', start: local('13:15'), end: local('13:45'),
  }]), infeasible)
})

test('retiming a branch stop allows for the known journey back to the meetup', () => {
  const itinerary = structuredClone(view.accepted!.itinerary)
  itinerary.days[2].split!.branches[0].legs[1].minutes = 45
  assert.throws(() => manualPreview(view, itinerary, [{
    kind: 'retime', stopId: 's101', start: local('14:30'), end: local('15:30'),
  }]), infeasible)
  assert.equal(itinerary.days[2].split!.branches[0].stops[0].end, local('14:30'))
})

test('adding an intermediate stop drops the old direct leg and gives the new stop a leg each side, preserving the accepted itinerary', () => {
  const itinerary = view.accepted!.itinerary
  const result = manualPreview(view, itinerary, [{
    kind: 'add_stop', date: '2026-11-22', candidateId: 'bopiliao', start: local('11:35'), end: local('11:45'),
  }])
  const day = result.preview.days[2]
  const added = day.stops.find(stop => stop.candidateId === 'bopiliao')!
  const old = itinerary.days[2].legs[0]
  assert.ok(!day.legs.some(leg => leg.fromStopId === old.fromStopId && leg.toStopId === old.toStopId), 'the old direct leg goes')
  assert.deepEqual(day.legs.map(leg => [leg.fromStopId === added.id || leg.toStopId === added.id, leg.minutes, !!leg.route]), [[true, null, false], [true, null, false]])
  assert.deepEqual(result.preview.days[2].split, itinerary.days[2].split)
  assert.equal(itinerary.days[2].legs.length, 1)
})
