import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { Candidate, ModelPort, Place, Source, TripView } from '@waymark/contracts'
import { readTrip, saveTrip, testDatabase } from '../db/index.js'
import { setupServer } from '../http/setup.js'
import { JobQueue } from '../jobs/queue.js'
import type { PlaceSpec } from './extract.js'
import { searchSpec } from './import.js'
import { createMemoryService } from './index.js'
import type { MemoryAdapters } from './adapters.js'

const tripId = 'taipei'
const freshDatabase = () => {
  const db = testDatabase()
  setupServer(db)
  return db
}
const place = (id: string, name: string, lat: number, lng: number, extra: Partial<Place> = {}): Place => ({ id, name, coordinates: { lat, lng }, ...extra })

const residence = place('g-residence', 'Chiang Kai-Shek Shilin Residence', 25.0884, 121.5326, { primaryType: 'tourist_attraction', types: ['tourist_attraction'] })
const convenience = place('g-711', '7-Eleven Shilin', 25.0885, 121.5327, { primaryType: 'convenience_store', types: ['convenience_store', 'store'] })
const busStop = place('g-bus', 'Shilin Residence Bus Stop', 25.0886, 121.5326, { primaryType: 'bus_station', types: ['bus_station'] })
const tower = place('g-tower', 'Taipei 101', 25.03396, 121.56447)
const sbA = place('g-sb-a', 'Starbucks Xinyi', 25.0339, 121.5645)
const sbB = place('g-sb-b', 'Starbucks Songshou', 25.0345, 121.5660)
const dtf = place('g-dtf', 'Din Tai Fung Xinyi', 25.0335, 121.5648)

function emptyTrip(candidates: Candidate[] = []): TripView {
  return {
    trip: { id: tripId, name: 'Taipei', channelId: 'ch1', timezone: 'Asia/Taipei', firstDate: '2026-12-01', lastDate: '2026-12-02', creatorId: 'mia' },
    members: [{ id: 'mia', name: 'Mia' }, { id: 'ben', name: 'Ben' }], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates, preferences: [], sources: [] }, accepted: null, pending: [],
  } as unknown as TripView
}

const candidate = (id: string, held: Place | null, extra: Partial<Candidate> = {}): Candidate => ({
  id, label: held?.name ?? id, state: held ? 'resolved' : 'unresolved', place: held, choices: [], sourceIds: [], votes: [], ...extra,
})

// A model that always picks the first result it is shown, and a map service that answers from a table.
function setup(t: TestContext, answers: Record<string, Place[]>, candidates: Candidate[] = []) {
  const db = freshDatabase()
  saveTrip(db, emptyTrip(candidates))
  const queue = new JobQueue(db, { onError: () => {} })
  const searches: string[] = []
  const seen: unknown[] = []
  const model: ModelPort = { async generate(input) {
    const { results } = JSON.parse(input.text) as { results: unknown[] & { placeId: string }[] }
    seen.push(results)
    return { placeId: results[0].placeId }
  } }
  const answer = (query: string) => {
    searches.push(query)
    const key = Object.keys(answers).find(name => query.includes(name))
    return key ? answers[key] : []
  }
  const adapters: MemoryAdapters = {
    model: () => model,
    places: () => ({
      searchPlaces: async (_trip, query) => answer(query), searchNear: async (_trip, query) => answer(query),
      facts: async () => { throw new Error('unused') },
    }),
  }
  const memory = createMemoryService({ db, queue, adapters })
  memory.register()
  t.after(async () => {
    await queue.stop()
    db.close()
  })
  let counter = 0
  const ask = async (text: string, places: PlaceSpec[], targetCandidateId: string | null = null) => {
    const id = 'm' + ++counter
    const source: Source = { id, authorId: 'mia', text, url: null, at: new Date().toISOString(), origin: 'discord' }
    await memory.port.requestPlaces!({ memberId: 'mia' }, tripId, { source, media: [] }, { places, targetCandidateId })
    await queue.drain()
    return id
  }
  return { db, searches, seen, ask, view: () => readTrip(db, tripId)! }
}

const spec = (label: string, near: string | null = null): PlaceSpec => ({ label, city: null, near, note: null })

test('the model is shown Google\'s types and keeps Google\'s order, so a sight beats the convenience store beside it', async t => {
  const ctx = setup(t, { 士林官邸: [residence, convenience, busStop] })
  await ctx.ask('加入士林官邸', [spec('士林官邸')])
  assert.equal(ctx.view().memory.candidates.length, 1)
  assert.equal(ctx.view().memory.candidates[0].place?.id, 'g-residence')
  const shown = ctx.seen[0] as { placeId: string; primaryType: string | null; types: string[] }[]
  assert.deepEqual(shown.map(item => [item.placeId, item.primaryType]), [['g-residence', 'tourist_attraction'], ['g-711', 'convenience_store'], ['g-bus', 'bus_station']])
  assert.deepEqual(shown[1].types, ['convenience_store', 'store'])
})

test('with a landmark, results of the kind Google ranks first are sorted by distance; a shop of another kind does not jump ahead', async t => {
  const landmark = place('g-lm', 'Shilin Night Market', 25.0880, 121.5240)
  const far = place('g-far', 'Shilin Residence Garden', 25.0884, 121.5326, { primaryType: 'tourist_attraction' })
  const near = place('g-near', '7-Eleven Night Market', 25.0881, 121.5241, { primaryType: 'convenience_store' })
  const places = {
    searchPlaces: async () => [landmark], facts: async () => { throw new Error('unused') },
    searchNear: async (_trip: string, query: string) => query.includes('Residence') ? [far, near] : query.includes('Starbucks') ? [sbB, sbA] : [landmark],
  }
  const sight = await searchSpec(places, 't', spec('Shilin Residence', 'Shilin Night Market'), { center: null, city: null })
  assert.deepEqual(sight.options.map(item => item.id), ['g-far', 'g-near'], 'the sight first, though the shop is closer')
  const chain = await searchSpec({ ...places, searchPlaces: async () => [sbA] }, 't', spec('Starbucks', 'Taipei 101'), { center: null, city: null })
  assert.deepEqual(chain.options.map(item => item.id), ['g-sb-a', 'g-sb-b'], 'branches: closest to the landmark first')
})

test('only the picked place, its branches and the choices are remembered, not every search result', async t => {
  const ctx = setup(t, { 士林官邸: [residence, convenience, busStop], Starbucks: [sbA, sbB, convenience] })
  const stored = () => ctx.db.prepare('SELECT place_id FROM memory_places WHERE trip_id = ?').all(tripId).map(row => String(row.place_id)).sort()
  await ctx.ask('加入士林官邸', [spec('士林官邸')])
  assert.deepEqual(stored(), ['g-residence'])
  await ctx.ask('Starbucks', [spec('Starbucks')])
  assert.deepEqual(stored(), ['g-residence', 'g-sb-a', 'g-sb-b'], 'the branch a card can switch to is kept; the unrelated shop is not')
})

test('a place that is already saved is reused when the message names a landmark, unless it is one branch of a chain', async t => {
  const saved = candidate('c-tower', tower, { sourceIds: ['s0'] })
  const chain = candidate('c-dtf', dtf, { alternatives: [{ id: 'g-dtf-2', name: 'Din Tai Fung Songgao' }] })
  const ctx = setup(t, { 'Din Tai Fung': [dtf, place('g-dtf-2', 'Din Tai Fung Songgao', 25.04, 121.56)], 'Taipei 101': [tower] }, [saved, chain])
  await ctx.ask('Taipei 101 near the MRT exit', [spec('Taipei 101', 'Xinyi Anhe Station')])
  assert.deepEqual(ctx.searches, [], 'no search for a place the trip already has')
  assert.equal(ctx.view().memory.candidates.length, 2)
  assert.equal(ctx.view().memory.candidates[0].sourceIds.length, 2)
  await ctx.ask('Din Tai Fung Xinyi near 101', [spec('Din Tai Fung Xinyi', 'Taipei 101')])
  assert.ok(ctx.searches.length > 0, 'a chain with branches is searched again')
})

test('the words members used for a place find it again when Google names it differently', async t => {
  const ctx = setup(t, { 士林官邸: [residence, convenience] })
  await ctx.ask('加入士林官邸', [spec('士林官邸')])
  assert.equal(ctx.searches.length, 1)
  const before = ctx.view().memory.candidates.length
  assert.deepEqual(ctx.db.prepare('SELECT alias FROM memory_aliases WHERE place_id = ?').all('g-residence').map(row => row.alias), ['士林官邸'])
  await ctx.ask('士林官邸 看看', [spec('士林官邸')])
  await ctx.ask('士林官邸 附近的7-11', [spec('士林官邸', '士林夜市')])
  assert.equal(ctx.searches.length, 1, 'found by the saved wording, not searched again')
  assert.equal(ctx.view().memory.candidates.length, before, 'and not saved twice')
  assert.equal(ctx.view().memory.candidates[0].sourceIds.length, 3)
})

test('replacing a place leaves the rest of the message alone and clears what was said about the old place', async t => {
  const old = candidate('c-old', tower, {
    sourceIds: ['s0'], description: 'The tall one', notes: [{ memberId: 'ben', text: 'go at dusk' }], votes: [{ memberId: 'ben', value: 'heart' }],
  })
  const ctx = setup(t, { Residence: [residence], Starbucks: [sbA], 'Din Tai Fung': [dtf] }, [old])
  await ctx.ask('換成士林官邸，順便 Starbucks 跟 Din Tai Fung', [spec('Chiang Kai-Shek Shilin Residence'), spec('Starbucks'), spec('Din Tai Fung')], 'c-old')
  const candidates = ctx.view().memory.candidates
  assert.deepEqual(candidates.map(item => [item.id, item.place?.id]), [['c-old', 'g-residence']], 'no extra candidates from the leftovers')
  assert.equal(candidates[0].description, undefined)
  assert.equal(candidates[0].notes, undefined)
  assert.deepEqual(candidates[0].votes, [])
  assert.equal(candidates[0].corrections?.length, 1)
  assert.deepEqual(ctx.searches, ['Chiang Kai-Shek Shilin Residence'], 'the rest of the message is not even searched')
})

test('another branch of the same chain keeps the votes and notes but not the old description', async t => {
  const old = candidate('c-sb', sbA, { description: 'near the tower', notes: [{ memberId: 'ben', text: 'oat latte' }], votes: [{ memberId: 'ben', value: 'heart' }] })
  const ctx = setup(t, { Starbucks: [sbB] }, [old])
  await ctx.ask('換一間 Starbucks', [spec('Starbucks')], 'c-sb')
  const [found] = ctx.view().memory.candidates
  assert.equal(found.place?.id, 'g-sb-b')
  assert.equal(found.description, undefined)
  assert.equal(found.votes.length, 1)
  assert.equal(found.notes?.length, 1)
})
