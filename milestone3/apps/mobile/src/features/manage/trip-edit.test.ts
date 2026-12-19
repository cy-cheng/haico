import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripInfo, TripView } from '@waymark/contracts'
import { RequestError } from '../../platform/api'
import { channelStatus, withDates } from './create-trip'
import { buildTripPatch, dateChange, dateChangeHint, formFromTrip, impactMessage, planImpact, updateErrorMessage } from './trip-edit'

const trip: TripInfo = {
  id: 't', name: 'Lisbon', channelId: 'c', timezone: 'Europe/Lisbon', firstDate: '2026-12-05', lastDate: '2026-12-07',
  details: { cities: ['Lisbon', 'Sintra'], stay: 'Hotel A', flights: null, pace: ['Relaxed'] },
}
const accepted = (confirmedBy: string[]) => ({ version: 2, itinerary: { days: [] }, confirmedBy })
const viewOf = (extra: Partial<TripView> = {}) => ({ trip, accepted: null, pending: [], ...extra }) as Pick<TripView, 'trip' | 'accepted' | 'pending'>

test('the edit form starts from the trip and an untouched form changes nothing', () => {
  const form = formFromTrip(trip)
  assert.deepEqual(form, { name: 'Lisbon', firstDate: '2026-12-05', lastDate: '2026-12-07', timezone: 'Europe/Lisbon', cities: 'Lisbon, Sintra', stay: 'Hotel A', flights: '', pace: 'Relaxed', startLabel: '', startTime: '', endLabel: '', endTime: '', nights: {}, transport: 'transit' })
  assert.deepEqual(buildTripPatch(trip, form), { ok: true, patch: null })
  assert.deepEqual(buildTripPatch({ ...trip, details: undefined }, formFromTrip({ ...trip, details: undefined })), { ok: true, patch: null })
})

test('the patch holds only what changed, and details go key by key', () => {
  const form = { ...formFromTrip(trip), name: ' Lisbon weekend ', lastDate: '2026-12-08', cities: 'Lisbon, Sintra, Porto', flights: 'Arrive 10:30', stay: '' }
  assert.deepEqual(buildTripPatch(trip, form), { ok: true, patch: {
    name: 'Lisbon weekend', lastDate: '2026-12-08', details: { cities: ['Lisbon', 'Sintra', 'Porto'], stay: null, flights: 'Arrive 10:30' },
  } })
  const zone = buildTripPatch(trip, { ...formFromTrip(trip), timezone: 'Europe/London' })
  assert.deepEqual(zone, { ok: true, patch: { timezone: 'Europe/London' } })
})

test('a bad form is explained before anything is sent', () => {
  const bad = buildTripPatch(trip, { ...formFromTrip(trip), name: ' ' })
  assert.ok(!bad.ok && /name/.test(bad.message))
  const zone = buildTripPatch(trip, { ...formFromTrip(trip), timezone: 'Mars/Base' })
  assert.ok(!zone.ok && /time zone/.test(zone.message))
})

test('dates are classified the way the server treats them', () => {
  assert.deepEqual(dateChange(trip, '2026-12-05', '2026-12-07'), { kind: 'none' })
  assert.deepEqual(dateChange(trip, '2026-12-05', '2026-12-09'), { kind: 'extend', added: 2 })
  assert.deepEqual(dateChange(trip, '2026-12-03', '2026-12-07'), { kind: 'extend', added: 2 })
  assert.deepEqual(dateChange(trip, '2026-12-05', '2026-12-06'), { kind: 'shrink', removed: 1 })
  assert.deepEqual(dateChange(trip, '2026-12-06', '2026-12-07'), { kind: 'shrink', removed: 1 })
  assert.deepEqual(dateChange(trip, '2026-12-10', '2026-12-12'), { kind: 'move', days: 5 })
  assert.deepEqual(dateChange(trip, '2026-12-01', '2026-12-03'), { kind: 'move', days: -4 })
  assert.deepEqual(dateChange(trip, '2026-12-06', '2026-12-09'), { kind: 'shrink', removed: 1 }) // longer, but 12-05 falls out
})

test('a hint says what the dates will do', () => {
  assert.equal(dateChangeHint({ kind: 'none' }), null)
  assert.match(dateChangeHint({ kind: 'extend', added: 1 })!, /Adds 1 empty day to/)
  assert.match(dateChangeHint({ kind: 'move', days: -2 })!, /2 days earlier/)
  assert.match(dateChangeHint({ kind: 'shrink', removed: 1 })!, /refused/)
})

test('extending is free, but a move or a zone change with a plan is a new version', () => {
  assert.equal(planImpact(viewOf({ accepted: accepted(['a']) }), { lastDate: '2026-12-09' }), null)
  assert.equal(planImpact(viewOf({ accepted: accepted(['a']) }), { name: 'x', details: { stay: null } }), null)
  const move = planImpact(viewOf({ accepted: accepted(['a', 'b']) }), { firstDate: '2026-12-10', lastDate: '2026-12-12' })
  assert.deepEqual(move, { newVersion: true, confirmations: 2, pending: 0, reason: 'Moving the trip to other dates' })
  const zone = planImpact(viewOf({ accepted: accepted([]), pending: [{} as never] }), { timezone: 'Europe/London' })
  assert.deepEqual(zone, { newVersion: true, confirmations: 0, pending: 1, reason: 'Changing the time zone' })
  const both = planImpact(viewOf({ accepted: accepted(['a']) }), { firstDate: '2026-12-10', lastDate: '2026-12-12', timezone: 'Asia/Tokyo' })
  assert.equal(both?.reason, 'Moving the dates and changing the time zone')
  assert.equal(planImpact(viewOf(), { timezone: 'Europe/London' }), null, 'without a plan or proposals nothing is lost')
  const stale = planImpact(viewOf({ pending: [{} as never, {} as never] }), { timezone: 'Europe/London' })
  assert.deepEqual(stale, { newVersion: false, confirmations: 0, pending: 2, reason: 'Changing the time zone' })
  assert.equal(planImpact(viewOf({ accepted: accepted(['a']) }), { timezone: trip.timezone }), null, 'the same zone is not a change')
})

test('the warning counts what is lost', () => {
  assert.equal(impactMessage({ newVersion: true, confirmations: 2, pending: 1, reason: 'Changing the time zone' }),
    'Changing the time zone moves every day of the itinerary, as a new version. The one before stays in the version history. 1 pending proposal will need a fresh review.')
  assert.doesNotMatch(impactMessage({ newVersion: true, confirmations: 1, pending: 0, reason: 'x' }), /confirm/i)
  assert.match(impactMessage({ newVersion: false, confirmations: 0, pending: 2, reason: 'Changing the time zone' }), /out of date.*2 pending proposals/)
})

test('refusals read plainly, and the days in use are kept in the message', () => {
  const error = (status: number, code: string, message: string) => new RequestError(status, { code: code as never, message })
  const days = '2026-12-07 still has stops in the itinerary or in a pending change. Remove those stops first, or choose a trip that still includes the day.'
  assert.equal(updateErrorMessage(error(409, 'TRIP_DAYS_IN_USE', days)), days)
  assert.equal(updateErrorMessage(error(422, 'UNSUPPORTED_COMMAND', 'Changing dates or the time zone needs a connected server.')),
    'Changing dates or the time zone needs a connected server. Nothing was saved.')
  assert.match(updateErrorMessage(error(403, 'FORBIDDEN', 'x')), /members/)
  assert.match(updateErrorMessage(error(500, 'INTERNAL', 'x')), /problem/)
  assert.equal(updateErrorMessage(error(422, 'INVALID_INPUT', 'A trip can span at most 90 days.')), 'A trip can span at most 90 days.')
  assert.equal(updateErrorMessage(new Error('Could not reach the trip server.')), 'Could not reach the trip server.')
})

test('the channel is shown by name, with what the check found', () => {
  const base = { channelId: '7', name: 'trip-planning', guildName: 'Friends', canRead: true, resolved: true, hasTrip: false }
  const ok = channelStatus(base, '7')
  assert.equal(ok.title, '#trip-planning')
  assert.equal(ok.subtitle, 'Friends')
  assert.deepEqual([ok.tone, ok.blocked], ['ok', false])
  const noRead = channelStatus({ ...base, canRead: false }, '7')
  assert.deepEqual([noRead.tone, noRead.blocked], ['warn', true])
  assert.match(noRead.note, /cannot read/)
  const has = channelStatus({ ...base, hasTrip: true, tripId: 'abc' }, '7')
  assert.deepEqual([has.blocked, has.openTripId], [true, 'abc'])
  const hasOther = channelStatus({ ...base, hasTrip: true }, '7')
  assert.deepEqual([hasOther.blocked, hasOther.openTripId], [true, null])
  const unknown = channelStatus({ channelId: '7', name: null, guildName: null, canRead: null, resolved: false, hasTrip: false, note: 'No bot token.' }, '7')
  assert.equal(unknown.title, 'Channel 7')
  assert.equal(unknown.note, 'No bot token.')
  assert.equal(unknown.blocked, false)
  const none = channelStatus(null, '7')
  assert.match(none.note, /could not check/)
  assert.equal(none.blocked, false)
})

test('choosing how the group gets around sends only the transport detail', () => {
  const trip = { id: 't', name: 'Yilan', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-12-05', lastDate: '2026-12-06',
    details: { cities: [], stay: null, flights: null, pace: [] } }
  const form = { ...formFromTrip(trip), transport: 'drive' as const }
  assert.deepEqual(buildTripPatch(trip, form), { ok: true, patch: { details: { transport: 'drive' } } })
  assert.deepEqual(buildTripPatch({ ...trip, details: { ...trip.details, transport: 'drive' } }, form), { ok: true, patch: null })
})

test('start, end and a single night are sent as their own details, and clearing them sends null or an empty list', () => {
  const base = formFromTrip(trip)
  assert.deepEqual(buildTripPatch(trip, { ...base, startLabel: ' Taipei Main Station ', startTime: '8:00', endLabel: 'Taipei Main Station', endTime: '' }), { ok: true, patch: {
    details: { start: { label: 'Taipei Main Station', time: '08:00' }, end: { label: 'Taipei Main Station', time: null } },
  } })
  // Only the night that was changed is saved; the others follow the default stay.
  assert.deepEqual(buildTripPatch(trip, { ...base, nights: { '2026-12-06': 'Hotel B' } }), { ok: true, patch: { details: { nights: [{ date: '2026-12-06', stay: 'Hotel B' }] } } })
  assert.deepEqual(buildTripPatch(trip, { ...base, nights: { '2026-12-06': 'Hotel A' } }), { ok: true, patch: null })
  const saved: TripInfo = { ...trip, details: { ...trip.details!, start: { label: 'Home', time: '07:00' }, nights: [{ date: '2026-12-06', stay: 'Hotel B' }] } }
  assert.deepEqual(formFromTrip(saved).nights, { '2026-12-06': 'Hotel B' })
  assert.deepEqual(buildTripPatch(saved, formFromTrip(saved)), { ok: true, patch: null })
  assert.deepEqual(buildTripPatch(saved, { ...formFromTrip(saved), startLabel: '', startTime: '', nights: {} }), { ok: true, patch: { details: { start: null, nights: [] } } })
  // A time needs a place, and a time has to be a clock time.
  assert.equal(buildTripPatch(trip, { ...base, endTime: '17:00' }).ok, false)
  assert.equal(buildTripPatch(trip, { ...base, endLabel: 'Home', endTime: '25:00' }).ok, false)
  // The last day is not a night, so a stay typed for it is ignored.
  assert.deepEqual(buildTripPatch(trip, { ...base, nights: { '2026-12-07': 'Hotel Z' } }), { ok: true, patch: null })
})

test('moving the trip takes its nights along, and the patch is not about nights unless they changed', () => {
  const saved: TripInfo = { ...trip, details: { ...trip.details!, nights: [{ date: '2026-12-06', stay: 'Hotel B' }] } }
  const moved = withDates(formFromTrip(saved), '2026-12-10', '2026-12-12')
  assert.deepEqual(moved.nights, { '2026-12-11': 'Hotel B' })
  assert.deepEqual(buildTripPatch(saved, moved), { ok: true, patch: { firstDate: '2026-12-10', lastDate: '2026-12-12' } })
  // A longer trip keeps the nights on their dates.
  assert.deepEqual(withDates(formFromTrip(saved), '2026-12-05', '2026-12-09').nights, { '2026-12-06': 'Hotel B' })
})
