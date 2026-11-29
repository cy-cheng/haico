import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripInfo, TripView } from '@waymark/contracts'
import { RequestError } from '../../platform/api'
import { describeFailure } from '../../platform/failure'
import { afterExit, deleteNameMatches, exitNotice, lastMemberMessage, leaveBlock, leaveFailure, lostTrip, mustTransferMessage, unarchiveFailure } from './exit'

const now = Date.parse('2026-11-10T00:00:00Z')
const trip = (id: string, firstDate: string, extra: Partial<TripInfo> = {}): TripInfo =>
  ({ id, name: id, channelId: `c-${id}`, timezone: 'UTC', firstDate, lastDate: firstDate, ...extra })
const list = [trip('lisbon', '2026-12-01'), trip('taipei', '2026-11-20'), trip('old', '2026-01-01'), trip('shelved', '2026-11-25', { archived: true })]

test('after leaving, the trip is gone from the list and the next trip is the first one left', () => {
  const left = afterExit(list, 'taipei', now)
  assert.deepEqual(left.trips.map((entry) => entry.id), ['lisbon', 'old', 'shelved'])
  assert.equal(left.nextId, 'lisbon')
})

test('archived trips come last, and are only opened next when nothing else is left', () => {
  assert.deepEqual(afterExit(list, 'lisbon', now).trips.map((entry) => entry.id), ['taipei', 'old', 'shelved'])
  const onlyShelved = afterExit([trip('a', '2026-12-01'), trip('shelved', '2026-11-25', { archived: true })], 'a', now)
  assert.equal(onlyShelved.nextId, 'shelved')
})

test('the last trip leaving ends in the empty state', () => {
  assert.deepEqual(afterExit([trip('only', '2026-12-01')], 'only', now), { trips: [], nextId: undefined })
  // A trip that is not in the list changes nothing.
  assert.equal(afterExit(list, 'nope', now).trips.length, 4)
})

test('what the person is told after each way out', () => {
  assert.match(exitNotice('left', 'Taipei'), /You left “Taipei”/)
  assert.match(exitNotice('removed', 'Taipei'), /no longer in “Taipei”/)
  assert.match(exitNotice('deleted', 'Taipei'), /“Taipei” was deleted/)
})

test('a trip that stops answering is a lost access only while the list still has it', () => {
  assert.equal(lostTrip(403, true), 'access')
  assert.equal(lostTrip(404, true), 'access')
  assert.equal(lostTrip(403, false), 'removed')
  assert.equal(lostTrip(404, false), 'deleted')
})

test('the organizer must hand the role over first, and the only member must archive or delete', () => {
  const view = (ids: string[]) => ({ trip: { organizerId: 'mia', creatorId: 'mia' }, members: ids.map((id) => ({ id, name: id })) }) as unknown as TripView
  assert.equal(leaveBlock(view(['mia', 'alex']), 'mia'), 'transfer')
  assert.equal(leaveBlock(view(['mia', 'alex']), 'alex'), null)
  assert.equal(leaveBlock(view(['mia']), 'mia'), 'last')
  const must = leaveFailure(new RequestError(409, { code: 'ORGANIZER_MUST_TRANSFER', message: 'x' }))
  assert.equal(must?.message, `${mustTransferMessage}.`)
  assert.match(must?.hint ?? '', /Transfer organizer/)
  const last = leaveFailure(new RequestError(409, { code: 'LAST_MEMBER', message: 'x' }))
  assert.equal(last?.message, `${lastMemberMessage}.`)
  assert.match(last?.hint ?? '', /Archive/)
  assert.equal(leaveFailure(new RequestError(409, { code: 'STALE_BASE', message: 'x' })), null)
  assert.equal(leaveFailure(new Error('x')), null)
  assert.match(mustTransferMessage, /Make someone else the organizer first/)
  assert.match(lastMemberMessage, /only member/)
})

test('the failure banner gives these refusals their own words and next steps', () => {
  const must = describeFailure(new RequestError(409, { code: 'ORGANIZER_MUST_TRANSFER', message: 'server text' }))
  assert.match(must.message, /Make someone else the organizer first/)
  assert.equal(must.retryable, false)
  assert.match(describeFailure(new RequestError(409, { code: 'LAST_MEMBER', message: 'x' })).message, /archive or delete the trip instead/)
  assert.match(describeFailure(new RequestError(409, { code: 'TRIP_ARCHIVED', message: 'x' })).message, /archived and read only/)
  assert.equal(describeFailure(new RequestError(403, { code: 'ORGANIZER_ONLY', message: 'x' })).message, 'Only the organizer can do this.')
  assert.equal(describeFailure(new RequestError(403, { code: 'INVITE_INVALID', message: 'x' })).message, 'This invite link is no longer valid. Ask the organizer for a new one.')
  const bound = new RequestError(409, { code: 'CHANNEL_ALREADY_BOUND', message: 'Another trip already uses #taipei. Archive or delete it first.' })
  assert.equal(unarchiveFailure(bound), 'Another trip already uses #taipei. Archive or delete it first.')
  assert.equal(describeFailure(bound).message, 'Another trip already uses #taipei. Archive or delete it first.')
  assert.equal(unarchiveFailure(new RequestError(409, { code: 'STALE_BASE', message: 'x' })), null)
})

test('the delete sheet unlocks only when the trip name is typed exactly', () => {
  assert.equal(deleteNameMatches('Taipei Fall Trip', 'Taipei Fall Trip'), true)
  assert.equal(deleteNameMatches('  Taipei Fall Trip  ', 'Taipei Fall Trip'), true)
  assert.equal(deleteNameMatches('taipei fall trip', 'Taipei Fall Trip'), false)
  assert.equal(deleteNameMatches('Taipei Fall', 'Taipei Fall Trip'), false)
  assert.equal(deleteNameMatches('', 'Taipei Fall Trip'), false)
  assert.equal(deleteNameMatches('', ''), false)
})
