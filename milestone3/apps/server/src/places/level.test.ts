import assert from 'node:assert/strict'
import test from 'node:test'
import type { Candidate, Place, TripView } from '@waymark/contracts'
import { migrate, saveTrip, testDatabase, openDatabase, readTrip, seedDemo } from '../db/index.js'
import { applyMemoryEdit } from '../memory/edit.js'
import { memoryAliasMigration, memoryMigration } from '../memory/schema.js'
import { rememberPlaces } from '../memory/scope.js'
import { createPlanValidator } from '../planner/validate.js'
import { renderInput } from '../planner/prompt.js'
import { change, output } from '../planner/fixtures.js'
import { levelOf, placeLevel } from './level.js'
import { tagFromPlace } from './categories.js'

// The user study: "Nara", "Kyoto" and "Tsuruhashi" became cards like any sight, and the planner could treat a city as a stop.

const place = (id: string, name: string, primaryType?: string, types?: string[]): Place => ({ id, name, coordinates: { lat: 34.68, lng: 135.83 }, primaryType, types })

test('Google types give a place its level: city, area or place', () => {
  assert.equal(placeLevel(place('a', 'Nara', 'locality', ['locality', 'political'])), 'city')
  assert.equal(placeLevel(place('a', 'Osaka', 'administrative_area_level_2')), 'city')
  assert.equal(placeLevel(place('a', 'Japan', 'country')), 'city')
  assert.equal(placeLevel(place('a', 'Naramachi', 'neighborhood', ['neighborhood', 'political'])), 'area')
  assert.equal(placeLevel(place('a', 'Tsuruhashi', 'sublocality_level_1')), 'area')
  assert.equal(placeLevel(place('a', 'Gion', 'colloquial_area')), 'area')
  assert.equal(placeLevel(place('a', 'Todai-ji', 'buddhist_temple', ['buddhist_temple', 'tourist_attraction', 'point_of_interest'])), 'place')
  assert.equal(placeLevel(place('a', 'No types')), 'place')
  assert.equal(placeLevel(null), 'place')
  // Without a primary type the other types decide, but a venue is never a district.
  assert.equal(placeLevel(place('a', 'Kyoto', undefined, ['locality', 'political'])), 'city')
  assert.equal(placeLevel(place('a', 'Gion Corner', undefined, ['neighborhood', 'establishment'])), 'place')
})

test('levelOf prefers the stored level and falls back to the place for data saved before levels', () => {
  const nara = place('a', 'Nara', 'locality')
  assert.equal(levelOf({ place: nara }), 'city')
  assert.equal(levelOf({ level: 'area', place: nara }), 'area')
  assert.equal(levelOf({ place: null }), 'place')
})

const candidate = (id: string, held: Place | null = null, extra: Partial<Candidate> = {}): Candidate => ({
  id, label: held?.name ?? id, state: held ? 'resolved' : 'unresolved', place: held, choices: [], sourceIds: [], votes: [], ...extra,
})

test('the level is recorded whenever a candidate gets or changes its place', () => {
  const nara = place('g-nara', 'Nara', 'locality')
  const temple = place('g-todaiji', 'Todai-ji', 'buddhist_temple')
  const fresh = candidate('c')
  tagFromPlace(fresh, nara)
  assert.equal(fresh.level, 'city')
  // A new place at another level replaces it; a plain place carries no level at all.
  tagFromPlace(fresh, temple)
  assert.equal(fresh.level, undefined)
  tagFromPlace(fresh, null)
  assert.equal(fresh.level, undefined)

  const db = testDatabase()
  migrate(db, [memoryMigration, memoryAliasMigration])
  const view = {
    trip: { id: 'x', name: 'x', channelId: 'c', timezone: 'Asia/Tokyo', firstDate: '2026-12-01', lastDate: '2026-12-02' },
    members: [{ id: 'mia', name: 'Mia' }], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates: [candidate('later', null)], preferences: [], sources: [] }, accepted: null, pending: [],
  } as unknown as TripView
  saveTrip(db, view)
  const machi = { ...place('g-machi', 'Naramachi', 'neighborhood'), coordinates: { lat: 34.67, lng: 135.84 } }
  rememberPlaces(db, 'x', [nara, machi])
  applyMemoryEdit(db, view, 'mia', 0, { kind: 'resolve', candidateId: 'later', placeId: nara.id })
  assert.equal(view.memory.candidates[0].level, 'city')
  applyMemoryEdit(db, view, 'mia', 1, { kind: 'add_place', label: 'Naramachi', placeId: 'g-machi' })
  assert.equal(view.memory.candidates[1].level, 'area')
  db.close()
})

function demo() {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const view = readTrip(db, 'taipei')!
  db.close()
  return view
}

test('the planner sees cities apart from the places, and a stop at a city is rejected with a repairable message', () => {
  const view = demo()
  const target = view.memory.candidates.find(item => item.id === 'bopiliao')!
  target.level = 'city'
  const request = { kind: 'revise' as const, instruction: 'add Bopiliao' }
  const validate = createPlanValidator({ view, base: view.accepted!.itinerary, request, facts: new Map(),
    sourceIds: new Set(view.memory.sources.map(source => source.id)), allowClarify: true })
  const verdict = validate(output({ kind: 'patch', sourceIds: [], changes: [
    change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: '2026-11-21T14:00:00+08:00', end: '2026-11-21T14:40:00+08:00' }),
  ] }))
  assert.equal(verdict.ok, false)
  assert.match(JSON.stringify(!verdict.ok && verdict.errors), /is a city, not a place to visit/)

  const input = { trip: view.trip, members: view.members, memory: view.memory, accepted: view.accepted, request, answers: [], requestSourceId: 's', editing: null } as never
  const text = renderInput(input, null, view, new Map(), ['2026-11-21'])
  const data = JSON.parse(text.slice(text.indexOf('{')))
  assert.deepEqual(data.cities, [target.label])
  assert.ok(!data.candidates.some((item: { id: string }) => item.id === 'bopiliao'))
})

test('a city gets a short Discord card without reaction buttons', async () => {
  const { buildPlaceCard } = await import('../discord/cards.js')
  const view = demo()
  const target = view.memory.candidates.find(item => item.id === 'tamsui')!
  const sight = buildPlaceCard(view, target, 'https://waymark.example.test')
  target.level = 'city'
  const city = buildPlaceCard(view, target, 'https://waymark.example.test')
  const customIds = (message: { components: unknown }) => JSON.stringify(message.components).match(/wm:place:[a-z]+:/g) ?? []
  assert.ok(customIds(sight).length >= 4)
  assert.deepEqual(customIds(city), [])
  assert.match(JSON.stringify(city.embeds), /noted as a city/)
})
