import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Member, TripView } from '@waymark/contracts'
import data from '../../../../fixtures/trip-view.json'
import { createOfflineCache, looksLikeTripView, maxCachedTrips, memoryCacheStorage, syncLabel, webCacheStorage, type CacheStorage } from './offline'
import { isConnectionFailure } from './failure'
import { NetworkError, RequestError } from './api'

const fixture = data as unknown as TripView
const alex: Member = fixture.members[0]!
const trip = (id: string, name = id): TripView => ({ ...structuredClone(fixture), trip: { ...fixture.trip, id, name } })

test('a saved trip list and trip read back as they were, with when they were saved', async () => {
  const storage = memoryCacheStorage()
  let clock = 1_000
  const cache = createOfflineCache(storage, 'https://waymark.example', () => clock)
  await cache.saveList(alex, [fixture.trip], { planner: true })
  clock = 2_000
  await cache.saveView(fixture)
  const loaded = await cache.load(fixture.trip.id)
  assert.ok(loaded)
  assert.deepEqual(loaded.member, alex)
  assert.deepEqual(loaded.trips, [fixture.trip])
  assert.equal(loaded.savedAt, 1_000)
  assert.deepEqual(loaded.capabilities, { planner: true })
  assert.deepEqual(loaded.view, fixture)
  assert.equal(loaded.viewSavedAt, 2_000)
})

test('nothing is saved before a list, and an empty cache loads as nothing', async () => {
  const storage = memoryCacheStorage()
  const cache = createOfflineCache(storage, 's')
  assert.equal(await cache.load(), null)
  await cache.saveView(fixture)
  assert.deepEqual(storage.names(), [])
  assert.equal(await cache.loadView(fixture.trip.id), null)
})

test('a trip that was not saved falls back to the one saved last; a list without trips still loads', async () => {
  const cache = createOfflineCache(memoryCacheStorage(), 's', (() => { let at = 0; return () => ++at })())
  await cache.saveList(alex, [trip('a').trip, trip('b').trip])
  assert.equal((await cache.load('a'))?.view, null)
  await cache.saveView(trip('a'))
  await cache.saveView(trip('b'))
  assert.equal((await cache.load('a'))?.view?.trip.id, 'a')
  assert.equal((await cache.load('zzz'))?.view?.trip.id, 'b')
  assert.equal((await cache.load())?.view?.trip.id, 'b')
})

test('a copy made for another server is never shown', async () => {
  const storage = memoryCacheStorage()
  const mine = createOfflineCache(storage, 'https://one.example')
  await mine.saveList(alex, [fixture.trip])
  await mine.saveView(fixture)
  assert.equal(await createOfflineCache(storage, 'https://two.example').load(), null)
  assert.ok(await mine.load())
})

test('a different person on the same server starts from an empty cache', async () => {
  const storage = memoryCacheStorage()
  const cache = createOfflineCache(storage, 's')
  await cache.saveList(alex, [fixture.trip])
  await cache.saveView(fixture)
  await cache.saveList({ ...alex, id: 'someone-else' }, [])
  assert.equal(await cache.loadView(fixture.trip.id), null)
  assert.deepEqual(storage.names(), ['index'])
})

test('only the most recent trips are kept', async () => {
  const storage = memoryCacheStorage()
  let clock = 0
  const cache = createOfflineCache(storage, 's', () => ++clock)
  await cache.saveList(alex, [])
  for (let i = 0; i < maxCachedTrips + 2; i += 1) await cache.saveView(trip(`t${i}`))
  assert.equal(await cache.loadView('t0'), null)
  assert.equal(await cache.loadView('t1'), null)
  assert.ok(await cache.loadView('t2'))
  assert.ok(await cache.loadView(`t${maxCachedTrips + 1}`))
  assert.equal(storage.names().length, maxCachedTrips + 1)
})

test('clear removes the list and every trip', async () => {
  const storage = memoryCacheStorage()
  const cache = createOfflineCache(storage, 's')
  await cache.saveList(alex, [fixture.trip])
  await cache.saveView(fixture)
  await cache.clear()
  assert.deepEqual(storage.names(), [])
  assert.equal(await cache.load(), null)
})

test('a damaged or incomplete file is dropped instead of shown', async () => {
  const storage = memoryCacheStorage()
  const cache = createOfflineCache(storage, 's')
  await cache.saveList(alex, [fixture.trip])
  await cache.saveView(fixture)
  const name = storage.names().find((entry) => entry.startsWith('trip-'))!
  await storage.write(name, '{"trip":{"id":"taipei"}')
  assert.equal((await cache.load(fixture.trip.id))?.view, null)
  await storage.write(name, JSON.stringify({ ...fixture, memory: undefined }))
  assert.equal(await cache.loadView(fixture.trip.id), null)
  await storage.write('index', 'not json')
  assert.equal(await cache.load(), null)
  assert.equal(looksLikeTripView(fixture), true)
  assert.equal(looksLikeTripView({ ...fixture, members: 'x' }), false)
})

test('a trip file that holds another trip is not shown as the requested one', async () => {
  const storage = memoryCacheStorage()
  const cache = createOfflineCache(storage, 's')
  await cache.saveList(alex, [])
  await cache.saveView(trip('one'))
  const name = storage.names().find((entry) => entry.startsWith('trip-'))!
  await storage.write(name, JSON.stringify(trip('two')))
  assert.equal(await cache.loadView('one'), null)
})

test('a storage that refuses writes never makes saving throw; a full one keeps the newest trip', async () => {
  const broken: CacheStorage = { read: async () => null, write: async () => { throw new Error('full') }, remove: async () => { throw new Error('no') }, clear: async () => { throw new Error('no') } }
  const cache = createOfflineCache(broken, 's')
  await cache.saveList(alex, [fixture.trip])
  await cache.saveView(fixture)
  await cache.clear()
  assert.equal(await cache.load(), null)

  const inner = memoryCacheStorage()
  let budget = 1
  // Room for the index and one trip: the second trip only fits once the first is dropped.
  const small: CacheStorage = { ...inner, write: async (name, text) => {
    if (name !== 'index' && inner.names().filter((entry) => entry !== 'index' && entry !== name).length >= budget) throw new Error('quota')
    await inner.write(name, text)
  } }
  const tight = createOfflineCache(small, 's', (() => { let at = 0; return () => ++at })())
  await tight.saveList(alex, [])
  await tight.saveView(trip('a'))
  await tight.saveView(trip('b'))
  assert.equal(await tight.loadView('a'), null)
  assert.equal((await tight.loadView('b'))?.view.trip.id, 'b')
})

test('concurrent saves keep the list and every trip', async () => {
  const cache = createOfflineCache(memoryCacheStorage(), 's')
  await Promise.all([cache.saveList(alex, [fixture.trip]), cache.saveView(trip('a')), cache.saveView(trip('b')), cache.saveView(trip('c'))])
  assert.ok(await cache.loadView('a'))
  assert.ok(await cache.loadView('b'))
  assert.ok(await cache.loadView('c'))
})

test('the web storage keeps copies under its own prefix and clears only those', async () => {
  const items = new Map<string, string>([['waymark.session', 'keep'], ['other', 'keep']])
  const local = {
    get length() { return items.size }, key: (at: number) => [...items.keys()][at] ?? null,
    getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value) },
    removeItem: (key: string) => { items.delete(key) }, clear: () => items.clear(),
  } as Storage
  const storage = webCacheStorage({ local: () => local, session: () => null })
  const cache = createOfflineCache(storage, 's')
  await cache.saveList(alex, [fixture.trip])
  await cache.saveView(fixture)
  assert.ok([...items.keys()].some((key) => key.startsWith('waymark.cache.')))
  assert.ok(await cache.load())
  await cache.clear()
  assert.deepEqual([...items.keys()].sort(), ['other', 'waymark.session'])
})

test('web storage that throws (blocked, full) reads as empty and does not break saving', async () => {
  const cache = createOfflineCache(webCacheStorage({ local: () => null, session: () => null }), 's')
  await cache.saveList(alex, [fixture.trip])
  await cache.saveView(fixture)
  assert.equal(await cache.load(), null)
  await cache.clear()
})

test('only an unreachable server counts as being offline', () => {
  assert.equal(isConnectionFailure(new NetworkError('x')), true)
  assert.equal(isConnectionFailure(new RequestError(503, { code: 'X', message: 'x' })), true)
  assert.equal(isConnectionFailure(new RequestError(500, { code: 'X', message: 'x' })), false)
  assert.equal(isConnectionFailure(new RequestError(403, { code: 'X', message: 'x' })), false)
  assert.equal(isConnectionFailure(new Error('boom')), false)
})

test('the time of a copy reads as a clock time today, a weekday this week, else a date', () => {
  const now = Date.parse('2026-11-25T12:00:00Z')
  assert.equal(syncLabel(Date.parse('2026-11-25T09:05:00Z'), now, 'UTC'), '9:05 AM')
  assert.equal(syncLabel(Date.parse('2026-11-23T21:30:00Z'), now, 'UTC'), 'Mon 9:30 PM')
  assert.equal(syncLabel(Date.parse('2026-11-10T21:30:00Z'), now, 'UTC'), 'Nov 10, 9:30 PM')
  // The same instants are one day apart in UTC and the same day in Taipei.
  assert.equal(syncLabel(Date.parse('2026-11-25T23:30:00Z'), Date.parse('2026-11-26T00:30:00Z'), 'UTC'), 'Wed 11:30 PM')
  assert.equal(syncLabel(Date.parse('2026-11-25T23:30:00Z'), Date.parse('2026-11-26T00:30:00Z'), 'Asia/Taipei'), '7:30 AM')
})

test('re-saving an unchanged trip only moves the time it was confirmed', async () => {
  const inner = memoryCacheStorage()
  const writes: string[] = []
  const counting: CacheStorage = { ...inner, write: async (name, text) => { writes.push(name); await inner.write(name, text) } }
  let clock = 10
  const cache = createOfflineCache(counting, 's', () => ++clock)
  await cache.saveList(alex, [fixture.trip])
  await cache.saveView(fixture)
  const first = (await cache.loadView(fixture.trip.id))!.savedAt
  writes.length = 0
  await cache.saveView(fixture)
  assert.deepEqual(writes, ['index'])
  assert.ok((await cache.loadView(fixture.trip.id))!.savedAt > first)
  writes.length = 0
  await cache.saveView({ ...fixture, epoch: fixture.epoch + 1 })
  assert.equal(writes.filter((name) => name.startsWith('trip-')).length, 1)
  assert.equal((await cache.loadView(fixture.trip.id))!.view.epoch, fixture.epoch + 1)
})

test('a trip\'s chat is kept with its copy, and forgetting the trip forgets both and its place in the list', async () => {
  const storage = memoryCacheStorage()
  const cache = createOfflineCache(storage, 's', (() => { let at = 0; return () => ++at })())
  const other = trip('lisbon')
  await cache.saveList(alex, [fixture.trip, other.trip])
  await cache.saveView(fixture)
  await cache.saveView(other)
  const page = { entries: [{ id: '3', at: '2026-11-20T10:00:00.000Z', kind: 'message' as const, memberId: 'alex', jobId: 'j1', text: 'Plan day 2' }], hasMore: true, revision: 3 }
  await cache.saveChat(fixture.trip.id, page)
  await cache.saveChat(other.trip.id, { ...page, revision: 9 })
  assert.deepEqual(await cache.loadChat(fixture.trip.id), page)
  await cache.forget(fixture.trip.id)
  assert.equal(await cache.loadChat(fixture.trip.id), null)
  assert.equal(await cache.loadView(fixture.trip.id), null)
  const rest = await cache.load()
  assert.deepEqual(rest?.trips.map((entry) => entry.id), ['lisbon'])
  assert.equal(rest?.view?.trip.id, 'lisbon')
  assert.equal((await cache.loadChat('lisbon') as { revision: number }).revision, 9)
  assert.equal(storage.names().some((name) => name.includes('taipei')), false)
})

test('a chat is only kept for a trip that is itself saved, and goes when the trip is trimmed away', async () => {
  const storage = memoryCacheStorage()
  const cache = createOfflineCache(storage, 's', (() => { let at = 0; return () => ++at })())
  const page = { entries: [], hasMore: false, revision: 0 }
  await cache.saveList(alex, [])
  await cache.saveChat('never-saved', page)
  assert.equal(await cache.loadChat('never-saved'), null)
  for (let index = 0; index <= maxCachedTrips; index += 1) {
    const saved = trip(`t${index}`)
    await cache.saveView(saved)
    await cache.saveChat(saved.trip.id, page)
  }
  assert.equal(await cache.loadChat('t0'), null, 'the oldest trip was trimmed with its chat')
  assert.deepEqual(await cache.loadChat(`t${maxCachedTrips}`), page)
})
