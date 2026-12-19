import assert from 'node:assert/strict'
import test from 'node:test'
import { dayEndPoint, dayStartPoint, stayOn, tripDays, type GenerationInput, type TripDetails, type TripView } from '@waymark/contracts'
import { openDatabase, readTrip, seedDemo } from '../db/index.js'
import { instruction, renderInput } from '../planner/prompt.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { checkNights, readNewTrip, readTripPatch } from './lifecycle.js'
import { applyUpdateTrip } from './update.js'

const base: TripDetails = { cities: ['Taipei', 'Yilan'], stay: 'Jiaoxi hotel', flights: null, pace: [] }
const dates = ['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23']

test('a night uses its own stay and falls back to the default stay', () => {
  const details: TripDetails = { ...base, nights: [{ date: '2026-11-21', stay: 'Luodong hostel' }] }
  assert.equal(stayOn(details, '2026-11-20'), 'Jiaoxi hotel')
  assert.equal(stayOn(details, '2026-11-21'), 'Luodong hostel')
  assert.equal(stayOn({ ...base, stay: null }, '2026-11-20'), null)
  assert.equal(stayOn(undefined, '2026-11-20'), null)
})

test('a day starts at the stay of the night before, Day 1 at the trip start, and the last day ends at the trip end', () => {
  const details: TripDetails = {
    ...base, nights: [{ date: '2026-11-21', stay: 'Luodong hostel' }],
    start: { label: 'Taipei Main Station', time: '08:00' }, end: { label: 'Taipei Main Station', time: '18:30' },
  }
  assert.deepEqual(dayStartPoint(details, dates, '2026-11-20'), { label: 'Taipei Main Station', time: '08:00' })
  assert.deepEqual(dayStartPoint(details, dates, '2026-11-21'), { label: 'Jiaoxi hotel', time: null })
  assert.deepEqual(dayStartPoint(details, dates, '2026-11-22'), { label: 'Luodong hostel', time: null })
  assert.deepEqual(dayEndPoint(details, dates, '2026-11-20'), { label: 'Jiaoxi hotel', time: null })
  assert.deepEqual(dayEndPoint(details, dates, '2026-11-21'), { label: 'Luodong hostel', time: null })
  assert.deepEqual(dayEndPoint(details, dates, '2026-11-23'), { label: 'Taipei Main Station', time: '18:30' })
  // Without a start, Day 1 begins where the first night is spent; without an end, the last day has none.
  assert.deepEqual(dayStartPoint(base, dates, '2026-11-20'), { label: 'Jiaoxi hotel', time: null })
  assert.equal(dayEndPoint(base, dates, '2026-11-23'), null)
  assert.equal(dayStartPoint(base, dates, '2026-12-01'), null)
  assert.deepEqual(tripDays('2026-11-20', '2026-11-22'), dates.slice(0, 3))
})

test('update_trip details accept nights, a start and an end, and refuse bad ones', () => {
  const ok = readTripPatch({ details: {
    nights: [{ date: '2026-11-21', stay: ' Luodong hostel ' }], start: { label: 'Taipei', time: '08:00' }, end: { label: 'Taipei Main Station', time: null },
  } })
  assert.deepEqual(ok.details, { nights: [{ date: '2026-11-21', stay: 'Luodong hostel' }], start: { label: 'Taipei', time: '08:00' }, end: { label: 'Taipei Main Station', time: null } })
  assert.deepEqual(readTripPatch({ details: { start: null, nights: [] } }).details, { start: null, nights: [] })
  assert.deepEqual(readTripPatch({ details: { end: { label: 'Home' } } }).details, { end: { label: 'Home', time: null } })

  const bad = (details: object) => assert.throws(() => readTripPatch({ details }), { code: 'INVALID_INPUT' })
  bad({ start: { label: 'x'.repeat(121), time: null } })
  bad({ start: { label: '  ', time: null } })
  bad({ start: { label: 'Taipei', time: '8:00' } })
  bad({ end: { label: 'Taipei', time: '24:00' } })
  bad({ end: { label: 'Taipei', time: '18:61' } })
  bad({ end: { label: 'Taipei', extra: 1 } })
  bad({ end: 'Taipei' })
  bad({ nights: [{ date: '2026-11-31', stay: 'Hotel' }] })
  bad({ nights: [{ date: '2026-11-21', stay: 'x'.repeat(121) }] })
  bad({ nights: [{ date: '2026-11-21', stay: 'A' }, { date: '2026-11-21', stay: 'B' }] })
  bad({ nights: 'Hotel' })
  bad({ nights: Array.from({ length: 91 }, (_, index) => ({ date: `2026-12-${String(index % 28 + 1).padStart(2, '0')}`, stay: 'A' })) })
})

test('nights must fall inside the trip when a trip is created', () => {
  const trip = (nights: object[]) => ({ name: 'Yilan', channelId: 'c1', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22', details: { nights } })
  assert.deepEqual(readNewTrip(trip([{ date: '2026-11-21', stay: 'Hotel' }])).details?.nights, [{ date: '2026-11-21', stay: 'Hotel' }])
  assert.throws(() => readNewTrip(trip([{ date: '2026-11-19', stay: 'Hotel' }])), { code: 'INVALID_INPUT' })
  // The last date is not a night: the group leaves that day.
  assert.throws(() => readNewTrip(trip([{ date: '2026-11-22', stay: 'Hotel' }])), { code: 'INVALID_INPUT' })
  assert.doesNotThrow(() => checkNights(undefined, '2026-11-20', '2026-11-22'))
})

function seeded() {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const view = readTrip(db, 'taipei') as TripView
  view.trip.details = { cities: ['Taipei'], stay: 'Ximending hotel', flights: null, pace: [], nights: [{ date: '2026-11-20', stay: 'Hotel A' }, { date: '2026-11-21', stay: 'Hotel B' }] }
  return { db, view }
}

test('saved nights move with the trip and are dropped when the trip gets shorter', () => {
  const { db, view } = seeded()
  applyUpdateTrip(db, view, { firstDate: '2026-11-25', lastDate: '2026-11-27' })
  assert.deepEqual(view.trip.details?.nights, [{ date: '2026-11-25', stay: 'Hotel A' }, { date: '2026-11-26', stay: 'Hotel B' }])
  // Shorter: 11-25 stays a night, 11-26 is now the last day and has no night.
  const shorter = seeded()
  shorter.view.accepted = null
  shorter.view.pending = []
  applyUpdateTrip(shorter.db, shorter.view, { lastDate: '2026-11-21' })
  assert.deepEqual(shorter.view.trip.details?.nights, [{ date: '2026-11-20', stay: 'Hotel A' }])
  db.close(); shorter.db.close()
})

test('update_trip replaces nights as sent, keeps the other details and checks the new dates', () => {
  const { db, view } = seeded()
  applyUpdateTrip(db, view, { details: { nights: [{ date: '2026-11-21', stay: 'Hotel C' }], end: { label: 'Taipei Main Station', time: '17:00' } } })
  assert.deepEqual(view.trip.details?.nights, [{ date: '2026-11-21', stay: 'Hotel C' }])
  assert.equal(view.trip.details?.stay, 'Ximending hotel')
  assert.deepEqual(view.trip.details?.end, { label: 'Taipei Main Station', time: '17:00' })
  assert.throws(() => applyUpdateTrip(db, view, { details: { nights: [{ date: '2026-12-01', stay: 'Hotel D' }] } }), { code: 'INVALID_INPUT' })
  applyUpdateTrip(db, view, { details: { nights: [], end: null } })
  assert.deepEqual(view.trip.details?.nights, [])
  assert.equal(view.trip.details?.end, null)
  db.close()
})

test('the planner input gives each day its start and end, with the times only on the first and last day', () => {
  const { db, view } = seeded()
  db.close()
  view.trip.firstDate = '2026-11-20'; view.trip.lastDate = '2026-11-22'
  view.trip.details = {
    cities: ['Yilan'], stay: 'Jiaoxi hotel', flights: null, pace: [], nights: [{ date: '2026-11-21', stay: 'Luodong hostel' }],
    start: { label: 'Taipei Main Station', time: '08:00' }, end: { label: 'Taipei Main Station', time: '18:30' },
  }
  const input = { trip: view.trip, members: view.members, memory: view.memory, accepted: null, request: { kind: 'draft', instruction: 'Plan it' },
    requestSourceId: 's1', editing: null, answers: [] } as unknown as GenerationInput
  const data = JSON.parse(renderInput(input, null, view, new Map(), dates.slice(0, 3)).split('\n')[1]!)
  const days = data.trip.days as { start: object; end: object }[]
  assert.deepEqual(days.map(day => day.start), [
    { place: 'Taipei Main Station', leaveAt: '08:00' }, { place: 'Jiaoxi hotel' }, { place: 'Luodong hostel' },
  ])
  assert.deepEqual(days.map(day => day.end), [{ place: 'Jiaoxi hotel' }, { place: 'Luodong hostel' }, { place: 'Taipei Main Station', arriveBy: '18:30' }])
  // The raw per-night data is not repeated under details.
  assert.deepEqual(data.trip.details, { cities: ['Yilan'], stay: 'Jiaoxi hotel', flights: null, pace: [] })
  assert.match(instruction, /"leaveAt"/)
  assert.match(instruction, /"arriveBy"/)
})
