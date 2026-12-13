import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AcceptedPlan } from '@waymark/contracts'
import { noPlanYet, scheduleControls } from './schedule'

const accepted = {} as AcceptedPlan
const resolved = { state: 'resolved' }
const unresolved = { state: 'unresolved' }

test('before the trip has an accepted itinerary the sheet offers the first plan instead of the days', () => {
  assert.deepEqual(scheduleControls({ accepted: null }, resolved, false, true), { kind: 'no-plan', canAsk: true })
  assert.deepEqual(scheduleControls({ accepted: null }, resolved, false, false), { kind: 'no-plan', canAsk: false })
  assert.deepEqual(scheduleControls({ accepted: null }, unresolved, false, true), { kind: 'none' })
  assert.equal(noPlanYet, "There's no plan yet. Ask Waymark for a first plan, then add this place to a day.")
})

test('with an accepted itinerary the days are offered for a place that has a location or is already scheduled', () => {
  assert.deepEqual(scheduleControls({ accepted }, resolved, false, true), { kind: 'days' })
  assert.deepEqual(scheduleControls({ accepted }, unresolved, true, true), { kind: 'days' })
  assert.deepEqual(scheduleControls({ accepted }, unresolved, false, true), { kind: 'none' })
})
