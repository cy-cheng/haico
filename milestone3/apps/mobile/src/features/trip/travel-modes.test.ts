import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startModes, travelOfModes } from './travel-modes'

test('every leg opens with the trip\'s own way of getting around', () => {
  assert.deepEqual(startModes('drive'), ['drive'])
  assert.deepEqual(startModes(undefined), ['rail', 'bus'])
  assert.deepEqual(startModes('walk'), ['walk'])
})

test('a filter that names one way of getting around can become the trip\'s, a mixed one cannot', () => {
  assert.equal(travelOfModes(['drive']), 'drive')
  assert.equal(travelOfModes(['rail', 'bus']), 'transit')
  assert.equal(travelOfModes(['bus', 'walk']), 'transit')
  assert.equal(travelOfModes(['walk']), 'walk')
  assert.equal(travelOfModes(['rail', 'drive']), null)
  assert.equal(travelOfModes(['taxi']), null)
})
