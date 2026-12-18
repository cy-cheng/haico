import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RouteOption } from '@waymark/contracts'
import { groupByWay, legWay, mapsMode, wayOf } from './travel-modes'

const option = (id: string, minutes: number, ...modes: RouteOption['steps'][number]['mode'][]): RouteOption =>
  ({ id, minutes, fare: null, transfers: null, steps: modes.map((mode) => ({ mode, label: mode, minutes: null })) })

test('a route is walking, public transport, or what moves the group', () => {
  assert.equal(wayOf(option('a', 8, 'walk')), 'walk')
  assert.equal(wayOf(option('b', 20, 'walk', 'rail', 'walk')), 'transit')
  assert.equal(wayOf(option('c', 20, 'bus', 'walk')), 'transit')
  assert.equal(wayOf(option('d', 12, 'scooter')), 'scooter')
  assert.equal(wayOf(option('e', 12, 'drive')), 'drive')
  assert.equal(wayOf(option('f', 12, 'bike')), 'bike')
})

test('a leg is shown with the way it is travelled now: its route, or its mode before it has one', () => {
  assert.equal(legWay({ mode: 'transit', route: option('w', 6, 'walk') }), 'walk', 'a short walk is a walk, not "transit"')
  assert.equal(legWay({ mode: 'transit' }), 'transit')
  assert.equal(legWay({ mode: 'scooter' }), 'scooter')
  assert.equal(legWay(null), null)
})

test('options are grouped by way, fastest first, in a fixed order, leaving out ways with none', () => {
  const groups = groupByWay([option('bus', 30, 'bus'), option('car', 12, 'drive'), option('rail', 22, 'walk', 'rail'), option('walk', 40, 'walk')])
  assert.deepEqual(groups.map((group) => [group.way, group.options.map((item) => item.id)]), [
    ['walk', ['walk']], ['transit', ['rail', 'bus']], ['drive', ['car']],
  ])
})

test('Google Maps opens in the closest mode it has', () => {
  assert.equal(mapsMode('scooter'), 'driving')
  assert.equal(mapsMode('transit'), 'transit')
  assert.equal(mapsMode(null), 'transit')
})
