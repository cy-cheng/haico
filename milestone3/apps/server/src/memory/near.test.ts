import assert from 'node:assert/strict'
import test from 'node:test'
import type { Place } from '@waymark/contracts'
import { extractInstruction, extractValidator, placeRules } from './extract.js'
import { searchSpec } from './import.js'

test('extraction is told to anchor a chain to the landmark the message ties it to, and to keep that landmark as its own place', () => {
  for (const phrase of ['near X', 'next to X', 'on the way from X', 'before X', 'after X']) assert.ok(placeRules.includes(`"${phrase}"`), phrase)
  assert.ok(placeRules.includes('label "Chun Shui Tang" with near "Longshan Temple"'))
  assert.ok(placeRules.includes('also its own entry'))
  assert.ok(extractInstruction.includes(placeRules), 'the import and the @mention reader share the same rules')
})

test('a chain with a landmark and the landmark itself are two entries, each with the message as its source', () => {
  const result = extractValidator(['m1'])({ mentions: [
    { label: 'Chun Shui Tang', city: 'Taipei', near: 'Longshan Temple', note: 'bubble tea after the temple', sourceIds: ['m1'] },
    { label: 'Longshan Temple', city: 'Taipei', near: null, note: null, sourceIds: ['m1'] },
  ] })
  assert.ok(result.ok)
  assert.deepEqual(result.value.map(item => [item.label, item.near]), [['Chun Shui Tang', 'Longshan Temple'], ['Longshan Temple', null]])
})

test('Chun Shui Tang after Longshan Temple is searched around the temple and the nearest branch comes first', async () => {
  const place = (id: string, lat: number, lng: number): Place => ({ id, name: 'Chun Shui Tang', coordinates: { lat, lng } })
  const temple: Place = { id: 'lungshan', name: 'Lungshan Temple', coordinates: { lat: 25.0372, lng: 121.4999 } }
  const calls: string[] = []
  const places = {
    searchPlaces: async (_trip: string, query: string) => { calls.push('search ' + query); return [temple] },
    searchNear: async (_trip: string, query: string) => {
      calls.push('near ' + query)
      return query === 'Chun Shui Tang' ? [place('station', 25.0478, 121.5170), place('wanhua', 25.0365, 121.5002)] : [temple]
    },
    facts: async () => { throw new Error('unused') },
  }
  const found = await searchSpec(places, 't', { label: 'Chun Shui Tang', city: null, near: 'Longshan Temple', note: null }, { center: null, city: 'Taipei' })
  assert.deepEqual(found.options.map(item => item.id), ['wanhua', 'station'])
  assert.deepEqual(found.at, temple.coordinates)
  assert.deepEqual(calls, ['search Longshan Temple, Taipei', 'near Chun Shui Tang'])
})
