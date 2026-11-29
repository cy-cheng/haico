import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripView } from '@waymark/contracts'
import data from '../../../../fixtures/trip-view.json'
import { initialDay, orderTrips, reviewCues, timeZoneNote } from './trips'

const taipei = { firstDate: '2026-11-20', lastDate: '2026-11-22', timezone: 'Asia/Taipei' }
const at = (iso: string) => Date.parse(iso)

test('a trip opens on today when today is one of its days, in the trip\'s own time zone', () => {
  assert.equal(initialDay(taipei, at('2026-11-21T10:00:00+08:00')), '2026-11-21')
  assert.equal(initialDay(taipei, at('2026-11-22T23:59:00+08:00')), '2026-11-22')
  // 20:00 UTC on the 19th is already the 20th in Taipei, but 16:00 UTC on the 19th is still the 19th.
  assert.equal(initialDay(taipei, at('2026-11-19T20:00:00Z')), '2026-11-20')
  assert.equal(initialDay(taipei, at('2026-11-22T17:00:00Z')), '2026-11-20')
  assert.equal(initialDay(taipei, at('2026-11-22T15:00:00Z')), '2026-11-22')
})

test('before or after the trip it opens on the first day', () => {
  assert.equal(initialDay(taipei, at('2026-11-01T10:00:00+08:00')), '2026-11-20')
  assert.equal(initialDay(taipei, at('2026-12-01T10:00:00+08:00')), '2026-11-20')
  assert.equal(initialDay({ ...taipei, lastDate: '2026-11-20' }, at('2026-11-20T08:00:00+08:00')), '2026-11-20')
})

test('an unknown zone falls back to UTC instead of throwing', () => {
  assert.equal(initialDay({ ...taipei, timezone: 'Nowhere/Land' }, at('2026-11-21T12:00:00Z')), '2026-11-21')
})

test('a zone note appears only when the clocks differ', () => {
  const now = at('2026-11-10T00:00:00Z')
  assert.equal(timeZoneNote(taipei, 'Asia/Taipei', now), null)
  assert.equal(timeZoneNote(taipei, null, now), null)
  assert.equal(timeZoneNote(taipei, 'Asia/Singapore', now), null)
  assert.equal(timeZoneNote(taipei, 'America/Los_Angeles', now), 'Times in Asia/Taipei')
  assert.equal(timeZoneNote(taipei, 'Europe/Berlin', now), 'Times in Asia/Taipei')
  assert.equal(timeZoneNote({ ...taipei, timezone: 'Asia/Kolkata' }, 'Asia/Calcutta', now), null)
  assert.equal(timeZoneNote(taipei, 'Not/AZone', now), null)
})

test('a zone that matches now but not on the trip\'s first day still gets the note', () => {
  // New York and Sao Paulo... pick zones whose offsets cross over: Europe/London equals UTC in winter, Europe/Lisbon too, Africa/Abidjan always.
  const trip = { firstDate: '2026-07-10', timezone: 'Europe/London' }
  assert.equal(timeZoneNote(trip, 'Africa/Abidjan', at('2026-01-10T00:00:00Z')), 'Times in Europe/London')
})

const view = data as unknown as TripView
const members = view.members

test('the Trip tab cues count waiting proposals and a plan the person has not confirmed', () => {
  const now = at('2026-11-01T00:00:00Z')
  const accepted = view.accepted!
  const base = { ...view, accepted: { ...accepted, confirmedBy: [] as string[] }, pending: [] }
  assert.deepEqual(reviewCues(base, members[0]!.id, now), { pending: 0, confirm: true })
  assert.deepEqual(reviewCues({ ...base, accepted: { ...accepted, confirmedBy: [members[0]!.id] } }, members[0]!.id, now), { pending: 0, confirm: false })
  assert.equal(reviewCues({ ...base, accepted: { ...accepted, confirmedBy: [members[1]!.id] } }, members[0]!.id, now).confirm, true)
  const pending = [{ ...(view.pending[0] ?? { id: 'p', base: { planVersion: 1, memoryRevision: 1 }, preview: accepted.itinerary, differences: [], warnings: [], sourceIds: [] }), status: 'pending' as const },
    { id: 'old', base: { planVersion: 1, memoryRevision: 1 }, status: 'stale' as const, preview: accepted.itinerary, differences: [], warnings: [], sourceIds: [] }]
  assert.equal(reviewCues({ ...base, pending }, members[0]!.id, now).pending, 1)
})

test('there is nothing to confirm without a plan, for a non-member, or once the trip is over', () => {
  const now = at('2026-11-01T00:00:00Z')
  const accepted = { ...view.accepted!, confirmedBy: [] as string[] }
  assert.equal(reviewCues({ ...view, accepted: null }, members[0]!.id, now).confirm, false)
  assert.equal(reviewCues({ ...view, accepted }, 'stranger', now).confirm, false)
  assert.equal(reviewCues({ ...view, accepted }, members[0]!.id, at('2027-01-01T00:00:00Z')).confirm, false)
  assert.equal(reviewCues({ ...view, accepted: { ...accepted, itinerary: { days: [] } } }, members[0]!.id, now).confirm, false)
})

test('archived trips are listed last, whatever their dates, in the same order among themselves', () => {
  const info = (id: string, firstDate: string, archived = false) => ({ id, name: id, channelId: id, timezone: 'UTC', firstDate, lastDate: firstDate, ...(archived && { archived }) })
  const now = at('2026-11-10T00:00:00Z')
  const ordered = orderTrips([info('shelved-soon', '2026-11-12', true), info('past', '2026-01-01'), info('soon', '2026-11-12'), info('shelved-old', '2026-01-01', true)], now)
  assert.deepEqual(ordered.map((entry) => entry.id), ['soon', 'past', 'shelved-soon', 'shelved-old'])
})
