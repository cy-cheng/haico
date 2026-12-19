import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RequestError } from '../../platform/api'
import { buildNewTrip, clockText, createErrorMessage, createKeeper, deviceTimezone, emptyForm, nightDates } from './create-trip'

const form = { ...emptyForm('Asia/Taipei'), name: ' Taipei 3 days ', firstDate: '2026-12-05', lastDate: '2026-12-07' }

test('a minimal form becomes a NewTrip for the channel, and optional parts are left out', () => {
  assert.deepEqual(buildNewTrip(form, '700000000000000002'), {
    ok: true, trip: { name: 'Taipei 3 days', channelId: '700000000000000002', timezone: 'Asia/Taipei', firstDate: '2026-12-05', lastDate: '2026-12-07' },
  })
})

test('cities, stay, flights and pace go into details', () => {
  const built = buildNewTrip({ ...form, cities: 'Taipei, New Taipei,, Taichung\n', stay: ' Ximending hotel ', flights: '', pace: 'Relaxed, Foodie' }, 'c1')
  assert.ok(built.ok)
  assert.deepEqual(built.ok && built.trip.details, { cities: ['Taipei', 'New Taipei', 'Taichung'], stay: 'Ximending hotel', flights: null, pace: ['Relaxed', 'Foodie'] })
})

test('start, end and nights go into details only when they are set', () => {
  const built = buildNewTrip({ ...form, stay: 'Jiaoxi hotel', startLabel: 'Taipei', startTime: '08:00', endLabel: 'Taipei Main Station', endTime: '18:30', nights: { '2026-12-06': 'Luodong hostel', '2026-12-07': 'ignored' } }, 'c1')
  assert.ok(built.ok)
  assert.deepEqual(built.ok && built.trip.details, {
    cities: [], stay: 'Jiaoxi hotel', flights: null, pace: [], start: { label: 'Taipei', time: '08:00' }, end: { label: 'Taipei Main Station', time: '18:30' },
    nights: [{ date: '2026-12-06', stay: 'Luodong hostel' }],
  })
  assert.deepEqual(nightDates('2026-12-05', '2026-12-07'), ['2026-12-05', '2026-12-06'])
  assert.deepEqual(nightDates('2026-12-05', ''), [])
  assert.deepEqual([clockText(''), clockText('8:05'), clockText('08:30'), clockText('24:00'), clockText('8')], ['', '08:05', '08:30', null, null])
  const message = (change: object) => { const result = buildNewTrip({ ...form, ...change }, 'c1'); return result.ok ? '' : result.message }
  assert.match(message({ startTime: '08:00' }), /where/)
  assert.match(message({ startLabel: 'x'.repeat(121) }), /120/)
  assert.match(message({ endLabel: 'Home', endTime: '7pm' }), /time like/)
})

test('what the server would refuse is explained before sending', () => {
  const message = (change: Partial<typeof form>) => { const built = buildNewTrip({ ...form, ...change }, 'c1'); return built.ok ? '' : built.message }
  assert.match(message({ name: '  ' }), /name/)
  assert.match(message({ name: 'x'.repeat(101) }), /100/)
  assert.match(message({ firstDate: '12/05/2026' }), /first day/)
  assert.match(message({ lastDate: '2026-02-30' }), /last day/)
  assert.match(message({ lastDate: '2026-12-04' }), /before/)
  assert.match(message({ lastDate: '2027-03-05' }), /90 days/)
  assert.match(message({ timezone: 'Mars/Base' }), /time zone/)
  assert.match(message({ firstDate: '', lastDate: '' }), /dates/)
  assert.match(message({ timezone: ' ' }), /time zone/)
  assert.match(message({ cities: Array.from({ length: 21 }, (_, i) => `c${i}`).join(',') }), /20/)
  assert.match(message({ stay: 'x'.repeat(201) }), /200/)
  assert.equal(message({ lastDate: '2027-03-04' }), '')
  assert.equal(message({ lastDate: '2026-12-05' }), '')
})

test('the device time zone is a real zone name', () => {
  assert.doesNotThrow(() => new Intl.DateTimeFormat('en', { timeZone: deviceTimezone() }))
})

test('every refusal the server can give for a new trip is put in plain language', () => {
  const error = (status: number, code: string, message = 'server text') => new RequestError(status, { code: code as never, message })
  assert.match(createErrorMessage(error(409, 'CHANNEL_ALREADY_BOUND')), /already has a trip/)
  assert.match(createErrorMessage(error(403, 'FORBIDDEN')), /cannot read this channel/)
  assert.match(createErrorMessage(error(503, 'CHANNEL_CHECK_UNAVAILABLE')), /Try again/)
  assert.match(createErrorMessage(error(503, 'AUTH_NOT_CONFIGURED')), /not set up/)
  assert.match(createErrorMessage(error(401, 'UNAUTHENTICATED')), /Sign in again/)
  assert.match(createErrorMessage(error(429, 'RATE_LIMITED')), /Wait/)
  assert.match(createErrorMessage(error(409, 'KEY_REUSED')), /Create trip again/)
  assert.equal(createErrorMessage(error(422, 'INVALID_INPUT', 'Use a real date in YYYY-MM-DD format for firstDate.')), 'Use a real date in YYYY-MM-DD format for firstDate.')
  assert.match(createErrorMessage(error(500, 'INTERNAL')), /problem/)
  assert.equal(createErrorMessage(new Error('Could not reach the trip server. Check its address and your connection.')), 'Could not reach the trip server. Check its address and your connection.')
})

test('a retry of the same trip repeats its key and an edited trip gets a new one', () => {
  let count = 0
  const keyFor = createKeeper(() => `k${++count}`)
  const a = { name: 'A', channelId: 'c', timezone: 'UTC', firstDate: '2026-12-05', lastDate: '2026-12-06' }
  assert.equal(keyFor(a), 'k1')
  assert.equal(keyFor({ ...a }), 'k1')
  assert.equal(keyFor({ ...a, name: 'B' }), 'k2')
})
