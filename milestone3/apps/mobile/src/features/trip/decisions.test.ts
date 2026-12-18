import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RequestError } from '../../platform/api'
import { appliedByName, applyHint, discardPrompt, keepOriginalPrompt, restoreFailure } from './decisions'

const plan = (confirmedBy: string[]) => ({ version: 3, itinerary: { days: [] }, confirmedBy })
const proposal = { id: 'p1', base: { planVersion: 3, memoryRevision: 1 } }

test('applying is one tap for the group and says how to undo it', () => {
  assert.equal(applyHint({ accepted: plan([]) }, proposal),
    'Applying makes version 4 for the whole group. Changed your mind? Restore an earlier version from the history.')
})

test('who applied a version comes from the history, by name', () => {
  const view = { members: [{ id: 'a', name: 'Mia' }], formerMembers: [{ id: 'z', name: 'Zed' }] } as never
  const history = (acceptedBy?: string) => [{ version: 3, acceptedBy, differences: [], confirmedBy: [], current: true }] as never
  assert.equal(appliedByName(view, history('a'), 3), 'Mia')
  assert.equal(appliedByName(view, history('z'), 3), 'Zed (left)')
  assert.equal(appliedByName(view, history('nobody'), 3), null, 'an id nobody knows is not shown as a name')
  assert.equal(appliedByName(view, history(), 3), null, 'a version from before history was recorded')
  assert.equal(appliedByName(view, history('a'), 2), null)
  assert.equal(appliedByName(view, null, 3), null, 'the history has not loaded')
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
