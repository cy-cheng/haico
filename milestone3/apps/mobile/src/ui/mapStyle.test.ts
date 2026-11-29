import assert from 'node:assert/strict'
import { test } from 'node:test'
import { landColor, loadMapStyle, offlineStyle, tuneStyle, type StyleJson } from './mapStyle'
import { p } from './tokens'

const base = (): StyleJson => ({
  version: 8, sources: { openmaptiles: { type: 'vector', url: 'https://tiles.example/planet' } }, glyphs: 'https://tiles.example/fonts/{fontstack}/{range}.pbf',
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': 'rgb(242,243,240)' } },
    { id: 'water', type: 'fill', 'source-layer': 'water', paint: { 'fill-antialias': true, 'fill-color': 'rgb(194, 200, 202)' } },
    { id: 'label_city', type: 'symbol', layout: { 'text-font': ['Noto Sans Regular'], 'text-size': 14 }, paint: { 'text-color': '#000', 'text-halo-color': '#fff' } },
    { id: 'something_new', type: 'line', paint: { 'line-color': '#123456' } },
  ],
})

test('tuneStyle recolours known layers to the design tokens and leaves everything else alone', () => {
  const input = base()
  const frozen = JSON.stringify(input)
  const out = tuneStyle(input)
  assert.equal(JSON.stringify(input), frozen, 'the fetched style is not modified')
  assert.equal(out.layers[0].paint?.['background-color'], landColor)
  assert.equal(out.layers[1].paint?.['fill-color'], p.mapwater)
  assert.equal(out.layers[1].paint?.['fill-antialias'], true, 'paint the override does not name is kept')
  assert.equal(out.layers[2].paint?.['text-color'], p.ink)
  assert.deepEqual(out.layers[2].layout, input.layers[2].layout, 'fonts and sizes are the style\'s own')
  assert.deepEqual(out.layers[3], input.layers[3])
  assert.equal(out.glyphs, input.glyphs)
  assert.deepEqual(out.sources, input.sources)
})

test('the offline style is a plain land-coloured background', () => {
  const style = offlineStyle()
  assert.equal(style.version, 8)
  assert.deepEqual(style.sources, {})
  assert.deepEqual(style.layers.map((layer) => layer.id), ['background'])
  assert.equal(style.layers[0].paint?.['background-color'], landColor)
})

test('loadMapStyle gives up quietly without a network and tries again next time', async () => {
  const real = globalThis.fetch
  try {
    globalThis.fetch = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch
    assert.equal(await loadMapStyle(), null)
    globalThis.fetch = (() => Promise.resolve(new Response('<html>not a style</html>', { status: 200 }))) as typeof fetch
    assert.equal(await loadMapStyle(), null)
    globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify(base()), { status: 200 }))) as typeof fetch
    const loaded = await loadMapStyle()
    assert.equal(loaded?.layers[0].paint?.['background-color'], landColor)
    globalThis.fetch = (() => Promise.reject(new Error('should not be called: the style is cached'))) as typeof fetch
    assert.equal(await loadMapStyle(), loaded)
  } finally {
    globalThis.fetch = real
  }
})
