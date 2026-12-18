import assert from 'node:assert/strict'
import test from 'node:test'
import type { Candidate, ModelPort, Place, TripView } from '@waymark/contracts'
import { migrate, saveTrip, testDatabase } from '../db/index.js'
import { applyMemoryEdit } from './edit.js'
import { groundSpec } from './import.js'
import { memoryAliasMigration, memoryMigration } from './schema.js'
import { rememberPlaces } from './scope.js'
import { branchesOf, sameChain } from './same.js'

const place = (id: string, name: string, lat: number, lng: number, address?: string): Place => ({ id, name, coordinates: { lat, lng }, ...(address && { address }) })
const temple = place('lungshan', 'Lungshan Temple', 25.0372, 121.4999)
const wanhua = place('csv-wanhua', 'Chun Shui Tang Lungshan Temple Branch', 25.0365, 121.5002, 'Xichang St, Taipei')
const station = place('csv-station', 'Chun Shui Tang Taipei Station Branch', 25.0478, 121.5170, 'Zhongxiao W Rd, Taipei')
const xinyi = place('csv-xinyi', 'Chun Shui Tang Xinyi Branch', 25.0330, 121.5650)
const telecom = place('chunghwa', 'Chunghwa Telecom Wanhua', 25.0420, 121.5100)

test('names of one chain share a prefix; a short common start and other names do not', () => {
  assert.ok(sameChain(wanhua, station))
  assert.ok(sameChain(place('a', '春水堂 龍山寺店', 0, 0), place('b', '春水堂 忠孝店', 0, 0)), 'three Chinese characters are enough')
  assert.ok(sameChain(place('a', 'Chun Shui Tang', 0, 0), place('b', 'Chun Shui Tang', 1, 1)), 'branches that Google names alike')
  assert.ok(!sameChain(wanhua, telecom), '"Chun" is a short start')
  assert.ok(!sameChain(wanhua, temple))
  assert.ok(!sameChain(place('a', '', 0, 0), place('b', '', 0, 0)))
})

test('the other branches are the same-chain results, in order, with their distance to the landmark, at most four, never the pick itself', () => {
  const options = [wanhua, telecom, station, place('dup', wanhua.name, 25.03651, 121.50021), xinyi, temple,
    place('b4', 'Chun Shui Tang Banqiao Branch', 25.01, 121.46), place('b5', 'Chun Shui Tang Tamsui Branch', 25.17, 121.44),
    place('b6', 'Chun Shui Tang Zhongshan Branch', 25.05, 121.52)]
  const found = branchesOf(wanhua, options, temple.coordinates)
  assert.deepEqual(found.map(item => item.id), ['csv-station', 'csv-xinyi', 'b4', 'b5'], 'no telecom, no temple, no copy of the pick, four at most')
  assert.deepEqual(found[0], { id: 'csv-station', name: station.name, address: station.address, distanceMeters: found[0].distanceMeters })
  assert.ok(found[0].distanceMeters! > 1000 && found[0].distanceMeters! < 2500)
  assert.equal(found[1].address, undefined)
  assert.equal(branchesOf(wanhua, [wanhua, station], null)[0].distanceMeters, undefined, 'no landmark, no distance')
  assert.deepEqual(branchesOf(wanhua, [wanhua, telecom, temple], null), [])
})

test('grounding keeps the picked branch and the other branches of its chain, and nothing else', async () => {
  const db = testDatabase()
  migrate(db, [memoryMigration, memoryAliasMigration])
  const view = { trip: { id: 't', name: 'Taipei', timezone: 'Asia/Taipei' }, memory: { candidates: [] as Candidate[] } } as unknown as TripView
  const model: ModelPort = { async generate(input) {
    const { results } = JSON.parse(input.text) as { results: { placeId: string }[] }
    return { placeId: results[0].placeId }
  } }
  const places = {
    searchPlaces: async () => [temple],
    searchNear: async (_trip: string, query: string) => query.includes('Longshan') ? [temple] : [wanhua, telecom, station],
    facts: async () => { throw new Error('unused') },
  }
  const spec = { label: 'Chun Shui Tang', city: 'Taipei', near: 'Longshan Temple', note: null }
  const result = await groundSpec({ db, model, places } as never, 't', view, spec, 'bubble tea after Longshan Temple')
  assert.equal(result.place?.id, 'csv-wanhua')
  assert.deepEqual(result.choices, [])
  assert.deepEqual(result.alternatives.map(item => item.id), ['csv-station'])
  assert.ok(result.alternatives[0].distanceMeters! > 0)
  db.close()
})

function trip(candidates: Candidate[]): TripView {
  return {
    trip: { id: 'x', name: 'x', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-12-01', lastDate: '2026-12-02' },
    members: [{ id: 'mia', name: 'Mia' }, { id: 'ben', name: 'Ben' }], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 3, summaries: [], candidates, preferences: [], sources: [
      { id: 's1', authorId: 'mia', text: 'Bubble tea at Chun Shui Tang after Longshan Temple', url: null, at: '2026-12-01T01:00:00Z' },
    ] }, accepted: null, pending: [],
  } as unknown as TripView
}

const chain = (): Candidate => ({
  id: 'cst', label: wanhua.name, state: 'resolved', place: wanhua, choices: [], sourceIds: ['s1'],
  votes: [{ memberId: 'mia', value: 'heart' }], notes: [{ memberId: 'mia', text: 'oolong' }], photoUrl: 'https://example.com/p.jpg',
  alternatives: [{ id: 'csv-station', name: station.name, address: station.address, distanceMeters: 1900 }, { id: 'csv-xinyi', name: xinyi.name }],
})

test('switching branch moves the candidate, records who, from and to and when, and keeps the original message, votes and notes', () => {
  const db = testDatabase()
  migrate(db, [memoryMigration, memoryAliasMigration])
  const view = trip([chain()])
  saveTrip(db, view)
  rememberPlaces(db, 'x', [station, xinyi])
  const at = Date.parse('2026-12-01T05:00:00Z')
  applyMemoryEdit(db, view, 'ben', 3, { kind: 'switch_branch', candidateId: 'cst', placeId: 'csv-station' }, at)
  const found = view.memory.candidates[0]
  assert.equal(found.place?.id, 'csv-station')
  assert.equal(found.label, station.name)
  assert.equal(found.photoUrl, undefined, 'the photo belonged to the other branch')
  assert.deepEqual(found.sourceIds, ['s1'])
  assert.deepEqual(found.votes, [{ memberId: 'mia', value: 'heart' }])
  assert.deepEqual(found.notes, [{ memberId: 'mia', text: 'oolong' }])
  assert.deepEqual(found.corrections, [{
    by: 'ben', at: '2026-12-01T05:00:00.000Z',
    from: { id: 'csv-wanhua', name: wanhua.name, address: wanhua.address }, to: { id: 'csv-station', name: station.name, address: station.address },
  }])
  assert.deepEqual(found.alternatives?.map(item => item.id), ['csv-wanhua', 'csv-xinyi'], 'the branch that was left is one tap away')
  assert.equal(view.memory.revision, 4, 'a plan made before the switch is out of date')

  // The same switch again changes nothing; switching back is a second correction.
  applyMemoryEdit(db, view, 'mia', 4, { kind: 'switch_branch', candidateId: 'cst', placeId: 'csv-station' }, at)
  assert.equal(view.memory.revision, 4)
  rememberPlaces(db, 'x', [wanhua])
  applyMemoryEdit(db, view, 'mia', 4, { kind: 'switch_branch', candidateId: 'cst', placeId: 'csv-wanhua' }, at + 60_000)
  assert.deepEqual(found.corrections?.map(item => [item.by, item.from.id, item.to.id]), [['ben', 'csv-wanhua', 'csv-station'], ['mia', 'csv-station', 'csv-wanhua']])
  db.close()
})

test('a switch is refused for a place that is not one of the alternatives, one that is not on the list, and a branch another card holds', () => {
  const db = testDatabase()
  migrate(db, [memoryMigration, memoryAliasMigration])
  const other: Candidate = { id: 'held', label: xinyi.name, state: 'resolved', place: xinyi, choices: [], sourceIds: [], votes: [] }
  const view = trip([chain(), other])
  saveTrip(db, view)
  rememberPlaces(db, 'x', [station, xinyi, temple])
  const refused = (edit: { candidateId: string; placeId: string }, pattern: RegExp) =>
    assert.throws(() => applyMemoryEdit(db, view, 'ben', 3, { kind: 'switch_branch', ...edit }), error => error instanceof Error && pattern.test(error.message))
  refused({ candidateId: 'cst', placeId: 'lungshan' }, /other branches/)
  refused({ candidateId: 'cst', placeId: 'csv-xinyi' }, /already on the list/)
  view.memory.candidates[0].state = 'excluded'
  refused({ candidateId: 'cst', placeId: 'csv-station' }, /on the list/)
  assert.equal(view.memory.revision, 3)
  assert.equal(view.memory.candidates[0].corrections, undefined)
  db.close()
})

test('a stop of the accepted plan keeps pointing at the candidate, which now holds the new branch', () => {
  const db = testDatabase()
  migrate(db, [memoryMigration, memoryAliasMigration])
  const view = trip([chain()])
  const plan = { version: 2, confirmedBy: [], itinerary: { days: [{ date: '2026-12-01', departAt: '', split: null, legs: [], stops: [{ id: 'st1', candidateId: 'cst', start: '', end: '', sourceIds: ['s1'] }] }] } }
  view.accepted = plan as never
  saveTrip(db, view)
  rememberPlaces(db, 'x', [station])
  applyMemoryEdit(db, view, 'ben', 3, { kind: 'switch_branch', candidateId: 'cst', placeId: 'csv-station' })
  assert.equal(plan.itinerary.days[0].stops[0].candidateId, 'cst')
  assert.equal(plan.version, 2, 'the plan is not rewritten')
  assert.equal(view.memory.candidates[0].place?.id, 'csv-station')
  db.close()
})

test('resolving a candidate to another place drops the branches found for the old one', () => {
  const db = testDatabase()
  migrate(db, [memoryMigration, memoryAliasMigration])
  const view = trip([chain()])
  saveTrip(db, view)
  rememberPlaces(db, 'x', [temple])
  applyMemoryEdit(db, view, 'ben', 3, { kind: 'resolve', candidateId: 'cst', placeId: 'lungshan' })
  assert.equal(view.memory.candidates[0].alternatives, undefined)
  db.close()
})
