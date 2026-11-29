import assert from 'node:assert/strict'
import test from 'node:test'
import type { TripInfo, TripView } from '@waymark/contracts'
import { saveTrip, testDatabase } from '../db/index.js'
import { testServer } from '../http/test-support.js'
import { orderTrips } from './service.js'

const info = (id: string, firstDate: string, lastDate: string, timezone = 'Asia/Taipei', extra: Partial<TripInfo> = {}): TripInfo =>
  ({ id, name: id, channelId: 'ch-' + id, timezone, firstDate, lastDate, ...extra })

test('upcoming and current trips come first by start date, then finished trips with the latest ending first', () => {
  const now = Date.parse('2026-12-10T04:00:00Z') // 12:00 on 10 December in Taipei
  const ids = (trips: TripInfo[]) => orderTrips(trips, now).map(trip => trip.id)
  assert.deepEqual(ids([
    info('past-old', '2026-10-01', '2026-10-05'), info('later', '2027-01-10', '2027-01-12'), info('past-new', '2026-12-01', '2026-12-09'),
    info('now', '2026-12-08', '2026-12-12'), info('soon', '2026-12-20', '2026-12-22'), info('today', '2026-12-10', '2026-12-10'),
  ]), ['now', 'today', 'soon', 'later', 'past-new', 'past-old'])
  // The same start: the earlier end, then the name, then the id decide, so the order never depends on how rows come back.
  assert.deepEqual(ids([info('b', '2027-01-01', '2027-01-03'), info('a', '2027-01-01', '2027-01-03'), info('c', '2027-01-01', '2027-01-02')]), ['c', 'a', 'b'])
  assert.deepEqual(ids([]), [])
})

test('"today" is the date in the trip’s own time zone', () => {
  // 20:00 UTC on 1 December: already 2 December in Taipei and Auckland, still 1 December in Los Angeles.
  const now = Date.parse('2026-12-01T20:00:00Z')
  const result = orderTrips([
    info('taipei', '2026-11-28', '2026-12-01', 'Asia/Taipei'), info('la', '2026-11-28', '2026-12-01', 'America/Los_Angeles'),
    info('auckland', '2026-12-02', '2026-12-04', 'Pacific/Auckland'),
  ], now).map(trip => trip.id)
  assert.deepEqual(result, ['la', 'auckland', 'taipei'])
})

test('GET /trips lists the caller’s trips in that order, each with its member count and channel name', async t => {
  const db = testDatabase()
  const now = Date.parse('2026-12-10T04:00:00Z')
  const view = (trip: TripInfo, members: string[]): TripView => ({
    trip, members: members.map(id => ({ id, name: id })), collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates: [], preferences: [], sources: [] }, accepted: null, pending: [],
  })
  saveTrip(db, view(info('t-past', '2026-11-01', '2026-11-04', 'Asia/Tokyo', { channelName: 'tokyo' }), ['alex', 'mia']))
  saveTrip(db, view(info('t-z', '2027-03-01', '2027-03-05'), ['alex']))
  saveTrip(db, view(info('t-a', '2026-12-24', '2026-12-26', 'Asia/Taipei', { channelName: 'xmas', details: { cities: ['Taipei'], stay: null, flights: null, pace: [] } }), ['alex', 'mia', 'ben']))
  saveTrip(db, view(info('t-other', '2026-12-11', '2026-12-12'), ['mia']))
  const api = testServer(t, { db, now: () => now, demoSessions: new Map([['demo-alex', { memberId: 'alex', expiresAt: now + 3_600_000 }]]) })
  const list = (await api.app.inject({ url: '/api/v1/trips', headers: { authorization: 'Bearer demo-alex' } })).json<TripInfo[]>()
  assert.deepEqual(list.map(trip => trip.id), ['t-a', 't-z', 't-past'])
  assert.deepEqual(list.map(trip => trip.memberCount), [3, 1, 2])
  assert.deepEqual(list.map(trip => trip.channelName), ['xmas', undefined, 'tokyo'])
  assert.deepEqual([list[0]!.name, list[0]!.firstDate, list[0]!.lastDate, list[0]!.timezone], ['t-a', '2026-12-24', '2026-12-26', 'Asia/Taipei'])
  assert.deepEqual(list[0]!.details?.cities, ['Taipei'])
  // The stored snapshot is not changed by listing it: the count is added on the way out only.
  assert.equal(JSON.parse(String(db.prepare("SELECT snapshot FROM trips WHERE id = 't-a'").get()!.snapshot)).trip.memberCount, undefined)
})
