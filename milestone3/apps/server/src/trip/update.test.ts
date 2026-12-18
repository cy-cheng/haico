import assert from 'node:assert/strict'
import test from 'node:test'
import type { TestContext } from 'node:test'
import type { Day, Proposal, TripInfo, TripView } from '@waymark/contracts'
import { openDatabase, readTrip, saveTrip, seedDemo } from '../db/index.js'
import { bearer, fakeChannels, signIn, testServer, type Readable } from '../http/test-support.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { storeProposal } from '../review/service.js'
import { datesBetween, emptyDay, shiftInstant } from './shift.js'

const alex = { authorization: 'Bearer demo-alex' }
const mia = { authorization: 'Bearer demo-mia' }
const outsider = { authorization: 'Bearer demo-zoe' }

// The seeded Taipei trip (2026-11-20 to 22, accepted v1, pending p7 on Day 3) with demo sessions for two members and a non-member.
function demo(t: TestContext) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const far = Date.now() + 60 * 60_000
  const api = testServer(t, { db, demoSessions: new Map([
    ['demo-alex', { memberId: 'alex', expiresAt: far }], ['demo-mia', { memberId: 'mia', expiresAt: far }], ['demo-zoe', { memberId: 'zoe', expiresAt: far }],
  ]) })
  t.after(() => db.close())
  let counter = 0
  const command = (headers: object, body: object, key = 'k' + ++counter) => api.app.inject({
    method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { ...headers, 'idempotency-key': key }, payload: body,
  })
  const view = async () => (await api.app.inject({ url: '/api/v1/trips/taipei', headers: alex })).json<TripView>()
  const update = (body: object, headers: object = alex, key?: string) => command(headers, { kind: 'update_trip', ...body }, key)
  return { ...api, command, view, update }
}

const days = (view: TripView) => view.accepted!.itinerary.days
const stopTimes = (day: Day) => [day.departAt, ...day.stops.flatMap(stop => [stop.start, stop.end]),
  ...(day.split?.branches.flatMap(branch => branch.stops.flatMap(stop => [stop.start, stop.end])) ?? [])]

test('anyone in the trip can rename it and edit its details; a detail that is not sent stays as it was', async t => {
  const api = demo(t)
  const before = await api.view()
  const renamed = await api.update({ name: '  Taipei in November  ' }, mia)
  assert.equal(renamed.statusCode, 200, renamed.body)
  const view = renamed.json<TripView>()
  assert.equal(view.trip.name, 'Taipei in November')
  assert.deepEqual(view.trip.details, before.trip.details)
  assert.deepEqual(view.trip.firstDate, before.trip.firstDate)
  // The plan, the memory and the pending change are untouched, so nobody has to review anything again.
  assert.equal(view.accepted!.version, 1)
  assert.equal(view.memory.revision, before.memory.revision)
  assert.deepEqual(view.pending.map(proposal => proposal.status), ['pending'])

  const detailed = (await api.update({ details: { stay: 'Hotel near Taipei Main Station', pace: ['relaxed'] } })).json<TripView>()
  assert.equal(detailed.trip.details!.stay, 'Hotel near Taipei Main Station')
  assert.deepEqual(detailed.trip.details!.pace, ['relaxed'])
  assert.deepEqual(detailed.trip.details!.cities, before.trip.details!.cities)
  const cleared = (await api.update({ details: { stay: null } })).json<TripView>()
  assert.equal(cleared.trip.details!.stay, null)
  // Every member reads the same thing on their next poll.
  assert.equal((await api.view()).trip.name, 'Taipei in November')
  assert.equal((await api.app.inject({ url: '/api/v1/trips', headers: mia })).json<TripInfo[]>()[0]!.name, 'Taipei in November')
})

test('update_trip refuses an empty patch, unknown fields, bad values and non-members', async t => {
  const api = demo(t)
  const bad: object[] = [
    {}, { extra: 1 }, { name: '' }, { name: 'x'.repeat(101) }, { name: 4 }, { firstDate: '2026-02-30' }, { firstDate: 'tomorrow' },
    { timezone: 'Mars/Base' }, { timezone: '' }, { details: {} }, { details: { cities: 'Taipei' } }, { details: { colour: 'red' } },
    { details: [] }, { details: null }, { lastDate: '2026-11-19' }, { firstDate: '2026-11-23' }, { lastDate: '2027-03-01' }, { firstDate: '2026-08-01' },
  ]
  for (const body of bad) {
    const response = await api.update(body)
    assert.equal(response.statusCode, 422, JSON.stringify(body))
    assert.equal(response.json().error.code, 'INVALID_INPUT', JSON.stringify(body))
  }
  assert.equal((await api.update({ name: 'Nope' }, outsider)).statusCode, 403)
  assert.equal((await api.update({ name: 'Nope' }, {})).statusCode, 401)
  assert.equal((await api.app.inject({ method: 'POST', url: '/api/v1/trips/taipei/commands', headers: alex, payload: { kind: 'update_trip', name: 'x' } })).statusCode, 422)
  assert.equal((await api.view()).trip.name, 'Taipei Fall Trip')
  // 90 days is the longest trip.
  assert.equal((await api.update({ lastDate: '2027-02-17' })).statusCode, 200)
  assert.equal((await api.update({ lastDate: '2027-02-18' })).statusCode, 422)
})

test('a retried update_trip key returns the first answer, and the same key for another change is a conflict', async t => {
  const api = demo(t)
  const first = await api.update({ name: 'Once' }, alex, 'same')
  assert.equal(first.statusCode, 200)
  await api.update({ name: 'Twice' }, mia)
  const again = await api.update({ name: 'Once' }, alex, 'same')
  assert.equal(again.statusCode, 200)
  assert.equal(again.json<TripView>().trip.name, 'Once', 'the replay is the stored first answer')
  assert.equal((await api.view()).trip.name, 'Twice', 'and it did not write again')
  const reused = await api.update({ name: 'Other' }, alex, 'same')
  assert.equal(reused.statusCode, 409)
  assert.equal(reused.json().error.code, 'KEY_REUSED')
})

test('a longer trip is always allowed, and the accepted plan gets an empty day for each new date without a new version', async t => {
  const api = demo(t)
  const longer = await api.update({ firstDate: '2026-11-19', lastDate: '2026-11-24' })
  assert.equal(longer.statusCode, 200, longer.body)
  const view = longer.json<TripView>()
  assert.deepEqual([view.trip.firstDate, view.trip.lastDate], ['2026-11-19', '2026-11-24'])
  assert.equal(view.accepted!.version, 1)
  assert.deepEqual(days(view).map(day => day.date), datesBetween('2026-11-19', '2026-11-24'))
  assert.deepEqual(days(view).map(day => day.stops.length), [0, 1, 1, 3, 0, 0])
  assert.equal(days(view)[0]!.departAt, '2026-11-19T09:00:00+08:00')
  assert.deepEqual(view.pending.map(proposal => proposal.id), ['p7'], 'a longer trip does not close the pending change')
  assert.deepEqual(days(view).slice(1, 4).map(day => day.date), ['2026-11-20', '2026-11-21', '2026-11-22'])

  // The new day can be planned: a manual change adds a stop on it, and is applied at once as version 2.
  const request = await api.command(alex, { kind: 'plan', base: { planVersion: 1, memoryRevision: view.memory.revision }, request: { kind: 'manual', changes: [
    { kind: 'add_stop', date: '2026-11-24', candidateId: 'dihua', start: '2026-11-24T10:00:00+08:00', end: '2026-11-24T11:00:00+08:00' }] } })
  assert.equal(request.statusCode, 202, request.body)
  const planned = await api.view()
  assert.equal(planned.accepted!.version, 2)
  assert.equal(days(planned).find(day => day.date === '2026-11-24')!.stops.length, 1)
  assert.deepEqual(planned.pending, [])
})

test('a shorter trip is refused while a removed day has stops in the plan, naming the dates', async t => {
  const api = demo(t)
  const refused = await api.update({ lastDate: '2026-11-21' })
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().error.code, 'TRIP_DAYS_IN_USE')
  assert.match(refused.json().error.message, /2026-11-22/)
  const front = await api.update({ firstDate: '2026-11-22' })
  assert.equal(front.statusCode, 409)
  assert.match(front.json().error.message, /2026-11-20, 2026-11-21/)
  const both = await api.update({ firstDate: '2026-11-21', lastDate: '2026-11-21' })
  assert.equal(both.statusCode, 409)
  const view = await api.view()
  assert.deepEqual([view.trip.firstDate, view.trip.lastDate], ['2026-11-20', '2026-11-22'])
  assert.equal(view.accepted!.version, 1)
})

test('a shorter trip is refused for a day only a pending proposal uses, and allowed once the proposal is closed', async t => {
  const api = demo(t)
  await api.update({ lastDate: '2026-11-24' })
  // A pending proposal (a planner draft: a member's own change is applied at once) that puts a stop on the new last day.
  const trip = readTrip(api.db, 'taipei')!
  const itinerary = trip.accepted!.itinerary
  const proposal: Proposal = { ...trip.pending[0]!, id: 'p8', base: { planVersion: 1, memoryRevision: trip.memory.revision }, preview: { days: itinerary.days.map(day => day.date === '2026-11-24'
    ? { ...day, stops: [{ id: 'sNew', candidateId: 'dihua', start: '2026-11-24T10:00:00+08:00', end: '2026-11-24T11:00:00+08:00', sourceIds: [] }] } : day) } }
  trip.pending = [proposal]
  storeProposal(api.db, 'taipei', proposal)
  saveTrip(api.db, trip)
  const proposalId = proposal.id
  // 11-23 is empty and may go on its own only from the end, so shortening past 11-24 is refused because of the proposal.
  const refused = await api.update({ lastDate: '2026-11-22' })
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().error.code, 'TRIP_DAYS_IN_USE')
  assert.match(refused.json().error.message, /2026-11-24/)
  assert.doesNotMatch(refused.json().error.message, /2026-11-23/)
  assert.equal((await api.command(alex, { kind: 'decide', proposalId, action: 'reject' })).statusCode, 200)
  const shorter = await api.update({ lastDate: '2026-11-22' })
  assert.equal(shorter.statusCode, 200, shorter.body)
  assert.deepEqual(days(shorter.json<TripView>()).map(day => day.date), ['2026-11-20', '2026-11-21', '2026-11-22'])
})

test('moving the whole trip moves the accepted itinerary as a new version, with fresh confirmations and the pending change closed', async t => {
  const api = demo(t)
  assert.equal((await api.command(alex, { kind: 'confirm', planVersion: 1 })).statusCode, 200)
  const before = await api.view()
  assert.deepEqual(before.accepted!.confirmedBy, ['alex'])
  const moved = await api.update({ firstDate: '2026-12-01', lastDate: '2026-12-03' }, mia)
  assert.equal(moved.statusCode, 200, moved.body)
  const view = moved.json<TripView>()
  assert.deepEqual([view.trip.firstDate, view.trip.lastDate], ['2026-12-01', '2026-12-03'])
  assert.equal(view.accepted!.version, 2)
  assert.deepEqual(view.accepted!.confirmedBy, [])
  assert.deepEqual(view.pending, [])
  assert.deepEqual(days(view).map(day => day.date), ['2026-12-01', '2026-12-02', '2026-12-03'])
  // Every time keeps its wall clock and moves 11 days, including the split branches of Day 3.
  const was = days(before).flatMap(stopTimes)
  const now = days(view).flatMap(stopTimes)
  assert.equal(now.length, was.length)
  assert.ok(was.length > 12)
  assert.deepEqual(now, was.map(time => shiftInstant(time, { fromZone: 'Asia/Taipei', toZone: 'Asia/Taipei', days: 11 })))
  assert.equal(days(view)[0]!.stops[0]!.start, '2026-12-01T10:00:00+08:00')
  assert.equal(days(view)[2]!.split!.branches[0]!.stops[0]!.start, '2026-12-03T13:25:00+08:00')
  // Ids, legs and the split's structure are the same; only times and dates moved.
  assert.deepEqual(days(view).map(day => day.stops.map(stop => stop.id)), days(before).map(day => day.stops.map(stop => stop.id)))
  assert.deepEqual(days(view)[2]!.legs, days(before)[2]!.legs)
  // The old proposal is stale, not applicable.
  const stale = await api.command(alex, { kind: 'decide', proposalId: 'p7', action: 'apply' })
  assert.equal(stale.statusCode, 409)
  assert.equal(stale.json().error.code, 'STALE_BASE')
  assert.equal((await api.app.inject({ url: '/api/v1/trips/taipei/proposals/p7', headers: alex })).json<Proposal>().status, 'stale')
  // Both versions can be exported: v1 keeps its old dates.
  const v1 = await api.app.inject({ url: '/api/v1/trips/taipei/calendar.ics?version=1', headers: alex })
  const v2 = await api.app.inject({ url: '/api/v1/trips/taipei/calendar.ics?version=2', headers: alex })
  assert.match(v1.body, /DTSTART[^\n]*20261120/)
  assert.match(v2.body, /DTSTART[^\n]*20261201/)
  // The moved plan is a normal version: it can be confirmed.
  assert.equal((await api.command(alex, { kind: 'confirm', planVersion: 2 })).statusCode, 200)
  // A move earlier works too.
  const back = await api.update({ firstDate: '2026-11-10', lastDate: '2026-11-12' })
  assert.equal(back.json<TripView>().accepted!.version, 3)
  assert.equal(days(back.json<TripView>())[1]!.stops[0]!.start, '2026-11-11T12:00:00+08:00')
})

test('the time zone changes freely without an accepted plan, and with one it keeps wall-clock times as a new version', async t => {
  const readable: Readable = { '9001': ['111', '222'] }
  const api = testServer(t, { channelAccess: fakeChannels(readable) })
  const miaSession = bearer(await signIn(api, 'code-111'))
  const created = (await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { ...miaSession, 'idempotency-key': 'c' },
    payload: { name: 'Fresh', channelId: '9001', timezone: 'Asia/Taipei', firstDate: '2026-12-10', lastDate: '2026-12-12' } })).json<TripInfo>()
  const run = (body: object, key: string, headers: object = miaSession) => api.app.inject({
    method: 'POST', url: `/api/v1/trips/${created.id}/commands`, headers: { ...headers, 'idempotency-key': key }, payload: body })
  const zone = await run({ kind: 'update_trip', timezone: 'Asia/Tokyo' }, 'z1')
  assert.equal(zone.statusCode, 200, zone.body)
  assert.equal(zone.json<TripView>().trip.timezone, 'Asia/Tokyo')
  assert.equal(zone.json<TripView>().accepted, null)
  // The same trip, with dates moved while there is still no plan.
  const moved = await run({ kind: 'update_trip', firstDate: '2026-12-20', lastDate: '2026-12-22' }, 'z2')
  assert.deepEqual([moved.json<TripView>().trip.firstDate, moved.json<TripView>().trip.lastDate], ['2026-12-20', '2026-12-22'])

  // With an accepted plan (the seeded trip): 10:00 in Taipei stays 10:00 on the wall, now in New York's offset for that date.
  const seeded = demo(t)
  const ny = await seeded.update({ timezone: 'America/New_York' })
  assert.equal(ny.statusCode, 200, ny.body)
  const view = ny.json<TripView>()
  assert.equal(view.trip.timezone, 'America/New_York')
  assert.equal(view.accepted!.version, 2)
  assert.deepEqual(view.accepted!.confirmedBy, [])
  assert.deepEqual(view.pending, [])
  assert.equal(days(view)[0]!.date, '2026-11-20')
  assert.equal(days(view)[0]!.departAt, '2026-11-20T10:00:00-05:00')
  assert.equal(days(view)[0]!.stops[0]!.end, '2026-11-20T10:15:00-05:00')
  assert.equal(days(view)[2]!.split!.branches[1]!.stops[0]!.start, '2026-11-22T13:00:00-05:00')
  // Setting the same zone again is not a change.
  assert.equal((await seeded.update({ timezone: 'America/New_York' })).json<TripView>().accepted!.version, 2)
  // Date and zone together: one new version.
  const both = (await seeded.update({ timezone: 'Europe/London', firstDate: '2026-12-01', lastDate: '2026-12-03' })).json<TripView>()
  assert.equal(both.accepted!.version, 3)
  assert.equal(days(both)[0]!.departAt, '2026-12-01T10:00:00+00:00')
})

test('moving through a daylight-saving change keeps the wall clock and takes the offset of the new date', () => {
  const london = { fromZone: 'Europe/London', toZone: 'Europe/London' }
  assert.equal(shiftInstant('2026-03-25T09:30:00+00:00', { ...london, days: 5 }), '2026-03-30T09:30:00+01:00')
  assert.equal(shiftInstant('2026-10-20T09:30:00+01:00', { ...london, days: 10 }), '2026-10-30T09:30:00+00:00')
  assert.equal(shiftInstant('2026-11-20T10:00:00.250+08:00', { fromZone: 'Asia/Taipei', toZone: 'Asia/Taipei', days: 1 }), '2026-11-21T10:00:00.250+08:00')
  assert.equal(shiftInstant('2026-11-20T10:00:00Z', { fromZone: 'UTC', toZone: 'Asia/Kolkata', days: 0 }), '2026-11-20T10:00:00+05:30')  // the wall clock is kept, not the instant
  // A wall time the clock skips (02:30 on the spring-forward night) lands just after the gap.
  assert.equal(shiftInstant('2026-03-07T02:30:00-05:00', { fromZone: 'America/New_York', toZone: 'America/New_York', days: 1 }), '2026-03-08T03:30:00-04:00')
  assert.equal(emptyDay('2026-03-29', 'Europe/London').departAt, '2026-03-29T09:00:00+01:00')
})

test('update_trip needs the Discord channel to be readable, like every other write', async t => {
  const readable: Readable = { '9001': ['111'] }
  const api = testServer(t, { channelAccess: fakeChannels(readable) })
  const miaSession = bearer(await signIn(api, 'code-111'))
  const created = (await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { ...miaSession, 'idempotency-key': 'c' },
    payload: { name: 'Fresh', channelId: '9001', timezone: 'Asia/Taipei', firstDate: '2026-12-10', lastDate: '2026-12-12' } })).json<TripInfo>()
  const rename = () => api.app.inject({ method: 'POST', url: `/api/v1/trips/${created.id}/commands`,
    headers: { ...miaSession, 'idempotency-key': 'r' + Math.random() }, payload: { kind: 'update_trip', name: 'Renamed' } })
  assert.equal((await rename()).statusCode, 200)
  readable['9001'] = []
  assert.equal((await rename()).statusCode, 403)
  assert.equal((await api.app.inject({ url: `/api/v1/trips/${created.id}`, headers: miaSession })).statusCode, 403)
})
