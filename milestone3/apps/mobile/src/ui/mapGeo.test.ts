import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampInsets, dashArray, fitTarget, lineFeatures, minimumSpan, offsetOf, overlayLayers, placeable, singlePinZoom, totalInsets } from './mapGeo'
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
