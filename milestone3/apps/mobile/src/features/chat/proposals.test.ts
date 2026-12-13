import assert from 'node:assert/strict'
import test from 'node:test'
import type { Itinerary, Proposal, TripView } from '@waymark/contracts'
import data from '../../../../../fixtures/trip-view.json'
import type { ChatEntry } from './ChatScreen'
import { decidedLine, editHint, isEmptyProposal, proposalNote, withCurrentHints } from './proposals'

const view = data as TripView
const accepted = view.accepted!.itinerary
const copy = (value: Itinerary): Itinerary => JSON.parse(JSON.stringify(value))
const proposal = (patch: Partial<Proposal> = {}): Proposal => ({
  id: '813d1037-c438-40f1-85f3-6922abee0782', base: { planVersion: 1, memoryRevision: 4 }, status: 'pending', preview: copy(accepted),
  differences: [], warnings: [], sourceIds: [], ...patch,
})

test('a proposal with no differences and the accepted itinerary as its preview is empty', () => {
  assert.equal(isEmptyProposal(proposal(), accepted), true)
  assert.equal(isEmptyProposal(proposal({ differences: ['Day 2 · Remove Longshan Temple'] }), accepted), false)
  const changed = copy(accepted)
  changed.days[1].stops.pop()
  assert.equal(isEmptyProposal(proposal({ preview: changed }), accepted), false)
  // A first draft has nothing to compare with: it is never "nothing to change".
  assert.equal(isEmptyProposal(proposal(), null), false)
})

test('the model note of an empty plan is its warning text', () => {
  assert.deepEqual(proposalNote(proposal({ warnings: [{ code: 'NOTE', message: 'Already as relaxed as it can be.' }] as Proposal['warnings'] })), ['Already as relaxed as it can be.'])
  assert.deepEqual(proposalNote(proposal()), [])
})

test('the composer hint names the proposal in words and goes once it is no longer the one being changed', () => {
  assert.equal(editHint, 'What should change in this proposal?')
  assert.doesNotMatch(editHint, /[0-9a-f]{8}-/)
  const id = proposal().id
  const hint: ChatEntry = { role: 'waymark', text: editHint, hintFor: id }
  const other: ChatEntry = { role: 'you', text: 'hello' }
  assert.deepEqual(withCurrentHints([hint, other], [id], id), [hint, other])
  // Applied, kept or replaced: no longer pending.
  assert.deepEqual(withCurrentHints([hint, other], [], id), [other])
  // Another request took over from the proposal.
  assert.deepEqual(withCurrentHints([hint, other], [id], ''), [other])
})

test('an old card says what became of it against the version the trip is on now', () => {
  assert.deepEqual(decidedLine('applied', 0, 1, 1), { text: 'Applied · Itinerary v1', current: true })
  const old = decidedLine('applied', 0, 1, 2)
  assert.equal(old.text, 'Applied as v1 · the trip is now on v2')
  assert.equal(old.current, false)
  assert.equal(decidedLine('accepted', 1, undefined, 2).text, 'Applied · Itinerary v2')
  assert.equal(decidedLine('rejected', 1, undefined, 1).text, 'Kept original · still v1')
  assert.equal(decidedLine('kept', 1, 1, 3).current, false)
  assert.match(decidedLine('stale', 1, undefined, 2).text, /^Replaced/)
})
