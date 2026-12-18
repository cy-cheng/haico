import assert from 'node:assert/strict'
import test from 'node:test'
import type { Candidate, Place, TripView } from '@waymark/contracts'
import { migrate, saveTrip, testDatabase } from '../db/index.js'
import { applyMemoryEdit } from './edit.js'
import { memoryAliasMigration, memoryMigration } from './schema.js'
import { rememberPlaces } from './scope.js'
import { findByPlace, mergeCandidates, samePlace } from './same.js'

const place = (id: string, name: string, lat: number, lng: number): Place => ({ id, name, coordinates: { lat, lng } })
const tower = place('g-tower', 'Taipei 101', 25.03396, 121.56447)
const towerAgain = place('g-tower-2', 'Taipei 101', 25.0336, 121.5646)
const branchA = place('g-sb-a', 'Starbucks', 25.0339, 121.5645)
const branchB = place('g-sb-b', 'Starbucks', 25.0478, 121.5170)

const candidate = (id: string, held: Place | null, extra: Partial<Candidate> = {}): Candidate => ({
  id, label: held?.name ?? id, state: held ? 'resolved' : 'unresolved', place: held, choices: [], sourceIds: [], votes: [], ...extra,
})

function trip(candidates: Candidate[]): TripView {
  return {
    trip: { id: 'x', name: 'x', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-12-01', lastDate: '2026-12-02' },
    members: [{ id: 'mia', name: 'Mia' }, { id: 'ben', name: 'Ben' }], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates, preferences: [], sources: [] }, accepted: null, pending: [],
  } as unknown as TripView
}

test('the same Google ID, or the same name a few steps away, is one place; branches of a chain are not', () => {
  assert.ok(samePlace(tower, { ...tower }))
  assert.ok(samePlace(tower, towerAgain))
  assert.ok(!samePlace(branchA, branchB), 'two Starbucks across town')
  assert.ok(!samePlace(tower, { ...towerAgain, name: 'Taipei 101 Mall' }), 'a different name')
  assert.ok(!samePlace(tower, { id: 'other', name: 'Taipei 101', coordinates: null }), 'without coordinates only the ID counts')
  const list = [candidate('a', branchA), candidate('b', tower), candidate('c', null)]
  assert.equal(findByPlace(list, towerAgain)?.id, 'b')
  assert.equal(findByPlace(list, branchB), undefined)
  assert.equal(findByPlace(list, tower, list[1]), undefined, 'the candidate asking is not its own duplicate')
})

test('one site under two names counts as one place when it shares an address, or one name holds the other, within 150 m', () => {
  const sight = (id: string, name: string, lat: number, lng: number, extra: Partial<Place> = {}): Place => ({ id, name, coordinates: { lat, lng }, ...extra })
  // 56 m apart: the tower and its observatory.
  const observatory = sight('g-obs', 'Taipei 101 Observatory', 25.03396 + 0.0005, 121.56447, { primaryType: 'tourist_attraction' })
  assert.ok(samePlace({ ...tower, primaryType: 'tourist_attraction' }, observatory), 'one name holds the other')
  // 120 m apart under one address: a temple and its recreation area.
  const temple = sight('g-temple', 'Penghu Guanyin Temple', 23.5600, 119.6000, { address: 'No. 1, Guanyinting Rd, Penghu', primaryType: 'hindu_temple' })
  const area = sight('g-area', 'Guanyinting Recreation Area', 23.5600 + 0.00108, 119.6000, { address: 'No. 1, Guanyinting Rd, Penghu', primaryType: 'tourist_attraction' })
  assert.ok(samePlace(temple, area), 'the same address')
  assert.ok(!samePlace(temple, { ...area, coordinates: { lat: 23.5700, lng: 119.6000 } }), 'the same address but a kilometre away')
  assert.ok(!samePlace(temple, { ...area, address: 'No. 9, Other Rd, Penghu' }), 'another address and unrelated names')
  // A mall, a station or a shop inside the tower's block is another place, with or without Google's types.
  assert.ok(!samePlace({ ...tower, primaryType: 'tourist_attraction' }, { ...observatory, name: 'Taipei 101 Mall', primaryType: 'shopping_mall' }))
  assert.ok(!samePlace(tower, { ...observatory, name: 'Taipei 101 Mall' }), 'the word mall')
  assert.ok(!samePlace(tower, { ...observatory, name: 'Taipei 101 / World Trade Center Station', primaryType: 'subway_station' }))
  assert.ok(!samePlace({ ...temple, primaryType: 'restaurant' }, { ...area, primaryType: 'cafe' }), 'two food places in one building share its address')
  // Chain protection: a shop of a chain beside another shop of it is not the first one.
  assert.ok(!samePlace(sight('a', 'Starbucks', 25.0339, 121.5645), sight('b', 'Starbucks Xinyi Store', 25.0340, 121.5646)))
  assert.ok(!samePlace(sight('a', '星巴克', 25.0339, 121.5645), sight('b', '星巴克 信義門市', 25.0340, 121.5646)))
  assert.ok(!samePlace(sight('a', 'Taipei 101', 25.0339, 121.5645), sight('b', 'Taipei 101 Observatory', 25.0339 + 0.0016, 121.5645)), 'about 180 m apart')
})

test('merging keeps every source, the votes of both (the survivor wins a clash) and the notes, and removes the other candidate', () => {
  const keep = candidate('keep', tower, { sourceIds: ['s1'], votes: [{ memberId: 'mia', value: 'heart' }], notes: [{ memberId: 'mia', text: 'view' }] })
  const drop = candidate('drop', towerAgain, {
    sourceIds: ['s2', 's1'], votes: [{ memberId: 'mia', value: 'cross' }, { memberId: 'ben', value: 'check' }],
    notes: [{ memberId: 'ben', text: 'queue' }], description: 'Observation deck', photoUrl: 'https://example.com/p.jpg',
  })
  const view = trip([keep, drop])
  assert.equal(mergeCandidates(view, keep, drop), keep)
  assert.deepEqual(view.memory.candidates, [keep])
  assert.deepEqual(keep.sourceIds, ['s1', 's2'])
  assert.deepEqual(keep.votes, [{ memberId: 'mia', value: 'heart' }, { memberId: 'ben', value: 'check' }])
  assert.deepEqual(keep.notes, [{ memberId: 'mia', text: 'view' }, { memberId: 'ben', text: 'queue' }])
  assert.equal(keep.description, 'Observation deck')
  assert.equal(keep.photoUrl, 'https://example.com/p.jpg')
})

test('a candidate the plan points at survives the merge, and two that the plan uses are left alone', () => {
  const planned = candidate('planned', tower, { sourceIds: ['s1'] })
  const loose = candidate('loose', null, { sourceIds: ['s2'] })
  const view = trip([loose, planned])
  view.accepted = { version: 1, itinerary: { days: [{ stops: [{ candidateId: 'planned' }] }] } } as never
  assert.equal(mergeCandidates(view, loose, planned)?.id, 'planned', 'the plan keeps working')
  assert.deepEqual(view.memory.candidates.map(item => item.id), ['planned'])
  assert.deepEqual(view.memory.candidates[0].sourceIds, ['s1', 's2'])

  const both = trip([candidate('a', tower), candidate('b', towerAgain)])
  both.pending = [{ id: 'p1', status: 'pending', changes: [{ candidateId: 'a' }, { candidateId: 'b' }] }] as never
  both.accepted = { version: 1, itinerary: { days: [{ stops: [{ candidateId: 'b' }] }] } } as never
  assert.equal(mergeCandidates(both, both.memory.candidates[0], both.memory.candidates[1]), null)
  assert.equal(both.memory.candidates.length, 2)
})

test('resolving a share to a place that is already a candidate joins them, and a removed place comes back', () => {
  const db = testDatabase()
  migrate(db, [memoryMigration, memoryAliasMigration])
  const first = candidate('first', tower, { sourceIds: ['s1'], votes: [{ memberId: 'ben', value: 'heart' }] })
  const vague = candidate('vague', null, { label: 'the tall tower', sourceIds: ['s2'], choices: [towerAgain] })
  const view = trip([first, vague])
  saveTrip(db, view)
  rememberPlaces(db, 'x', [towerAgain])
  // The same building under another Google ID.
  applyMemoryEdit(db, view, 'mia', 0, { kind: 'resolve', candidateId: 'vague', placeId: towerAgain.id })
  assert.deepEqual(view.memory.candidates.map(item => item.id), ['first'])
  assert.deepEqual(first.sourceIds, ['s1', 's2'])
  assert.deepEqual(first.votes, [{ memberId: 'ben', value: 'heart' }])
  assert.equal(first.place?.id, tower.id, 'the survivor keeps its own place')
  assert.equal(view.memory.revision, 1)

  // Resolving to a place whose candidate was removed puts that candidate back instead of making a second one.
  first.state = 'excluded'
  view.memory.candidates.push(candidate('later', null, { sourceIds: ['s3'] }))
  applyMemoryEdit(db, view, 'mia', 1, { kind: 'resolve', candidateId: 'later', placeId: towerAgain.id })
  assert.deepEqual(view.memory.candidates.map(item => [item.id, item.state]), [['first', 'resolved']])
  assert.deepEqual(first.sourceIds, ['s1', 's2', 's3'])

  // Add place with the same place adds a source to the candidate, whatever ID Google gave it.
  rememberPlaces(db, 'x', [towerAgain])
  applyMemoryEdit(db, view, 'mia', 2, { kind: 'add_place', label: 'Tower', placeId: towerAgain.id })
  assert.equal(view.memory.candidates.length, 1)
  assert.equal(first.sourceIds.length, 4)
  db.close()
})
