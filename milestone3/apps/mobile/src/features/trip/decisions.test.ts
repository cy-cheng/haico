import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RequestError } from '../../platform/api'
import { applyPrompt, confirmationSummary, discardPrompt, keepOriginalPrompt, restoreFailure } from './decisions'

const plan = (confirmedBy: string[]) => ({ version: 3, itinerary: { days: [] }, confirmedBy })
const proposal = { id: 'p1', base: { planVersion: 3, memoryRevision: 1 } }

test('applying asks only when confirmations would be cleared', () => {
  assert.equal(applyPrompt({ accepted: null, pending: [] }, proposal), null)
  assert.equal(applyPrompt({ accepted: plan([]), pending: [] }, proposal), null)
  const prompt = applyPrompt({ accepted: plan(['a', 'b']), pending: [] }, proposal)
  assert.deepEqual(prompt, {
    title: 'Apply this change?', confirmLabel: 'Apply',
    message: 'Applying makes version 4. 2 confirmations will be cleared, so everyone has to confirm again.',
  })
  assert.match(applyPrompt({ accepted: plan(['a']), pending: [] }, proposal)!.message, /1 confirmation will be cleared/)
})

test('other pending proposals are named, this one is not counted', () => {
  const pending = [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] as never
  assert.match(applyPrompt({ accepted: plan(['a']), pending }, proposal)!.message, /2 other pending proposals will go out of date\.$/)
  const single = [{ id: 'p1' }, { id: 'p2' }] as never
  assert.match(applyPrompt({ accepted: plan(['a']), pending: single }, proposal)!.message, /1 other pending proposal will go out of date\./)
})

test('keeping the original says it is final', () => {
  const prompt = keepOriginalPrompt({ accepted: plan([]) }, proposal)
  assert.equal(prompt.confirmLabel, 'Keep original')
  assert.match(prompt.message, /cannot be reopened/)
  assert.match(prompt.message, /version 3/)
  assert.match(keepOriginalPrompt({ accepted: null }, { base: { planVersion: 0, memoryRevision: 0 } }).message, /version 0/)
})

test('discarding counts the edits', () => {
  assert.equal(discardPrompt(1).message, '1 change to this day will be lost.')
  assert.equal(discardPrompt(3).message, '3 changes to this day will be lost.')
})

const members = [{ id: 'mia', name: 'Mia' }, { id: 'alex', name: 'Alex' }, { id: 'ben', name: 'Ben' }, { id: 'yuki', name: 'Yuki' }, { id: 'kai', name: 'Kai' }]

test('confirmations name who has confirmed and who has not', () => {
  assert.equal(confirmationSummary(members, []).line, 'Waiting for Mia, Alex, Ben +2 more')
  const some = confirmationSummary(members, ['alex', 'mia'])
  assert.deepEqual(some.confirmed.map((member) => member.name), ['Mia', 'Alex'], 'in member-list order')
  assert.deepEqual(some.waiting.map((member) => member.name), ['Ben', 'Yuki', 'Kai'])
  assert.equal(some.line, 'Mia, Alex confirmed · waiting for Ben, Yuki +1 more')
  assert.equal(confirmationSummary(members, members.map((member) => member.id)).line, 'Everyone has confirmed')
  assert.equal(confirmationSummary(members.slice(0, 2), ['mia']).line, 'Mia confirmed · waiting for Alex')
  assert.equal(confirmationSummary([], []).line, '')
  assert.deepEqual(confirmationSummary(members, ['gone']).confirmed, [], 'a member who left is not counted')
})

test('a refused restore says why and what to do', () => {
  const dates = restoreFailure(new RequestError(409, { code: 'TRIP_DATES_CHANGED', message: 'Version 1 plans 2026-11-20, which is no longer in the trip.' }), 1)
  assert.match(dates.message, /no longer in the trip/)
  assert.match(dates.hint ?? '', /dates or time zone changed/)
  const same = restoreFailure(new RequestError(422, { code: 'INFEASIBLE', message: 'Version 2 is the one the trip has now.', details: { issues: [{ code: 'NO_CHANGE', message: 'x' }] } }), 2)
  assert.match(same.hint ?? '', /nothing to restore/i)
  const place = restoreFailure(new RequestError(422, { code: 'INFEASIBLE', message: 'Dihua Street is no longer a place in this trip’s list.', details: { issues: [{ code: 'UNRESOLVED_PLACE', message: 'x' }] } }), 1)
  assert.match(place.hint ?? '', /Bring the place back/)
  assert.match(restoreFailure(new RequestError(409, { code: 'STALE_BASE', message: 'stale' }), 1).message, /changed while you were looking/)
  assert.match(restoreFailure(new RequestError(404, { code: 'NOT_FOUND', message: 'nf' }), 4).message, /Version 4 is no longer available/)
  assert.match(restoreFailure(new Error('offline'), 1).message, /offline/)
})
