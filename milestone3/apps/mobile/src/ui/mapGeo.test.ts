import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampInsets, clusterPins, dashArray, expandCamera, fitTarget, lineFeatures, maxClusterZoom, minimumSpan, offsetOf, overlayLayers, placeable, quantizeZoom, singlePinZoom, totalInsets, zoomForBounds } from './mapGeo'
import type { SurfaceLine } from './mapTypes'

const line = (id: string, over: Partial<SurfaceLine> = {}): SurfaceLine => ({
  id, from: [121.5, 25.0], to: [121.6, 25.1], color: '#3a62d6', width: 2.6, dash: '7 6', opacity: 1, arrow: true, ...over,
})

test('fitTarget frames every pin, centres a single one and returns nothing for none', () => {
  assert.equal(fitTarget([]), null)
  assert.deepEqual(fitTarget([[121.5, 25.05]]), { center: [121.5, 25.05], zoom: singlePinZoom })
  assert.deepEqual(fitTarget([[121.44, 25.17], [121.52, 25.04], [121.5, 25.1]]), { bounds: [121.44, 25.04, 121.52, 25.17] })
})

test('fitTarget never zooms in past a block: tiny spans grow to the minimum', () => {
  const target = fitTarget([[121.5, 25.05], [121.5005, 25.0502]])
  assert.ok(target && 'bounds' in target)
  const [west, south, east, north] = target.bounds
  assert.ok(Math.abs(east - west - minimumSpan) < 1e-9)
  assert.ok(Math.abs(north - south - minimumSpan) < 1e-9)
  assert.ok(west < 121.5 && east > 121.5005 && south < 25.05 && north > 25.0502)
})

test('insets add up and shrink so they leave room on small maps', () => {
  assert.deepEqual(totalInsets(), { top: 60, right: 40, bottom: 48, left: 40 })
  assert.deepEqual(totalInsets({ left: 16, bottom: 72 }), { top: 60, right: 40, bottom: 120, left: 56 })
  assert.deepEqual(clampInsets({ top: 60, right: 40, bottom: 48, left: 40 }, 390, 700), { top: 60, right: 40, bottom: 48, left: 40 })
  const tight = clampInsets({ top: 60, right: 40, bottom: 48, left: 40 }, 390, 100)
  assert.ok(tight.top + tight.bottom <= 70.0001)
  assert.ok(Math.abs(tight.top / tight.bottom - 60 / 48) < 1e-9)
  assert.deepEqual(offsetOf({ top: 60, right: 40, bottom: 120, left: 56 }), [8, -30])
})

test('only finite coordinates on the globe can be placed', () => {
  assert.equal(placeable(25.04, 121.5), true)
  assert.equal(placeable(undefined, 121.5), false)
  assert.equal(placeable(null, null), false)
  assert.equal(placeable(Number.NaN, 1), false)
  assert.equal(placeable(95, 10), false)
})

test('dash patterns convert from px to line-width multiples', () => {
  assert.deepEqual(dashArray('10 7', 2), [5, 3.5])
  assert.deepEqual(dashArray('1 9', 4.5), [0.222, 2])
})

test('line features carry colour, opacity and dash group; layers are grouped by dash and width', () => {
  const lines = [line('a'), line('b', { dash: null, width: 4.5 }), line('c', { dash: '1 9', color: '#6b7a71' }), line('d')]
  const collection = lineFeatures(lines)
  assert.equal(collection.features.length, 4)
  assert.deepEqual(collection.features[0].geometry.coordinates, [[121.5, 25.0], [121.6, 25.1]])
  assert.equal(collection.features[0].properties.group, collection.features[3].properties.group)
  assert.notEqual(collection.features[0].properties.group, collection.features[1].properties.group)

  const layers = overlayLayers(lines, { hit: true })
  assert.equal(layers[0].id, 'wm-hit')
  assert.equal(layers.at(-1)?.id, 'wm-arrows')
  const strokes = layers.filter((layer) => layer.id.startsWith('wm-line-'))
  assert.equal(strokes.length, 3)
  assert.equal(new Set(layers.map((layer) => layer.id)).size, layers.length)
  const solid = strokes.find((layer) => layer.paint['line-width'] === 4.5)
  assert.ok(solid && !('line-dasharray' in solid.paint))
  assert.ok(strokes.some((layer) => Array.isArray(layer.paint['line-dasharray'])))
})

test('no tap layer without a handler, no arrows when switched off, nothing without lines', () => {
  const quiet = overlayLayers([line('a', { arrow: false })], { hit: false })
  assert.deepEqual(quiet.map((layer) => layer.id), ['wm-line-7_6_2_6'])
  assert.deepEqual(overlayLayers([], { hit: true }), [])
})

const spot = (id: string, lng: number, lat: number) => ({ id, lng, lat })
// Three pins within ~150 m in Ximending and one in Tamsui, ~17 km away.
const taipei = [spot('a', 121.5070, 25.0421), spot('b', 121.5080, 25.0428), spot('c', 121.5065, 25.0430), spot('t', 121.4430, 25.1690)]

test('clusterPins groups pins that overlap at low zoom and separates them as you zoom in', () => {
  const far = clusterPins(taipei, 11)
  assert.equal(far.groups.length, 1)
  assert.deepEqual(far.groups[0].members.map((pin) => pin.id), ['a', 'b', 'c'])
  assert.deepEqual(far.singles.map((pin) => pin.id), ['t'])
  assert.deepEqual(far.groups[0].bounds, [121.5065, 25.0421, 121.508, 25.043])

  const near = clusterPins(taipei, 16.5)
  assert.equal(near.groups.length, 0)
  assert.equal(near.singles.length, 4)

  const world = clusterPins(taipei, 3)
  assert.equal(world.groups.length, 1)
  assert.equal(world.groups[0].members.length, 4)
})

test('clusterPins never groups kept pins, unknown zoom or maximum zoom', () => {
  const kept = clusterPins(taipei, 11, (pin) => pin.id === 'b')
  assert.deepEqual(kept.groups[0].members.map((pin) => pin.id), ['a', 'c'])
  assert.ok(kept.singles.some((pin) => pin.id === 'b'))
  assert.equal(clusterPins(taipei, null).groups.length, 0)
  const sameSpot = [spot('x', 121.5, 25.05), spot('y', 121.5, 25.05)]
  assert.equal(clusterPins(sameSpot, maxClusterZoom - 0.5).groups.length, 1)
  assert.equal(clusterPins(sameSpot, maxClusterZoom).groups.length, 0)
})

test('quantizeZoom rounds down to quarter steps', () => {
  assert.equal(quantizeZoom(12.99), 12.75)
  assert.equal(quantizeZoom(12), 12)
})

test('tapping a bubble zooms in one step past where its pins come apart, keeping them all in view', () => {
  const padding = { top: 60, right: 40, bottom: 48, left: 40 }
  const bounds: [number, number, number, number] = [121.5065, 25.0421, 121.508, 25.043]
  assert.equal(zoomForBounds(bounds, 390, 700, padding), maxClusterZoom)
  const fit = zoomForBounds(bounds, 390, 700, padding, Infinity)
  assert.ok(fit > 16 && fit < 18)

  const points = taipei.slice(0, 3).map((pin): [number, number] => [pin.lng, pin.lat])
  const camera = expandCamera(points, 390, 700, padding, 11)
  assert.ok(Math.abs(camera.center[0] - 121.50725) < 1e-9 && Math.abs(camera.center[1] - 25.04255) < 1e-9)
  assert.ok(camera.zoom >= 12 && camera.zoom < fit, `zoom ${camera.zoom}`)
  const after = clusterPins(taipei.slice(0, 3), quantizeZoom(camera.zoom))
  assert.ok(after.groups.length !== 1 || after.groups[0].members.length < 3)
  // Pins at one spot: straight to the zoom where nothing is grouped.
  assert.equal(expandCamera([[121.5, 25.05], [121.5, 25.05]], 390, 700, padding, 12).zoom, maxClusterZoom)
  // Spread wide: never past the zoom where they all still fit.
  const wide = zoomForBounds([100, 0, 140, 40], 390, 700, padding, Infinity) - 0.5
  assert.equal(expandCamera([[100, 0], [140, 40]], 390, 700, padding, 1).zoom, wide)
})
