import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candidate, TripView } from '@waymark/contracts'
import data from '../../../../../fixtures/trip-view.json'
import { addPlaceEdit, emptyPlaces, excludedPlaces, removePrompt, resultState, scheduledDays } from './excluded'

const base = data as TripView
const view = (extra: Partial<TripView> = {}): TripView => ({ ...structuredClone(base), ...extra })
const candidate = (id: string, state: Candidate['state'], placeId?: string): Candidate => ({
  id, label: id, state, place: placeId ? { id: placeId, name: id, coordinates: null } : null, choices: [], sourceIds: [], votes: [],
})

test('excluded places are the candidates in the excluded state', () => {
  const v = view()
  v.memory.candidates = [candidate('a', 'resolved'), candidate('b', 'excluded'), candidate('c', 'unresolved'), candidate('d', 'excluded')]
  assert.deepEqual(excludedPlaces(v).map((entry) => entry.id), ['d', 'b'])
  v.memory.candidates = [candidate('a', 'resolved')]
  assert.deepEqual(excludedPlaces(v), [])
})

test('the days a place is scheduled on are found, split days included', () => {
  const v = view()
  const days = v.accepted!.itinerary.days
  const first = days[0].stops[0].candidateId
  assert.ok(scheduledDays(v, first).includes(1))
  assert.deepEqual(scheduledDays(v, 'nowhere'), [])
  const branchStop = days[2].split!.branches[0].stops[0]
  assert.ok(scheduledDays(v, branchStop.candidateId).includes(3))
  assert.deepEqual(scheduledDays({ accepted: null }, first), [])
})

test('removing a place asks plainly, and says what pending proposals will need', () => {
  const v = view({ pending: [] })
  const first = v.accepted!.itinerary.days[0].stops[0].candidateId
  const plain = removePrompt({ accepted: null, pending: [] }, { id: 'x', label: 'Cafe Nero' })
  assert.deepEqual(plain, { title: 'Remove Cafe Nero from the trip?', message: 'It moves to Excluded, where anyone in the trip can restore it.', confirmLabel: 'Remove' })
  const withPending = removePrompt({ accepted: null, pending: [{}, {}] as never }, { id: 'x', label: 'Cafe Nero' })
  assert.match(withPending.message, /2 pending proposals will need a fresh review\.$/)
  const single = removePrompt({ accepted: null, pending: [{}] as never }, { id: 'x', label: 'Cafe Nero' })
  assert.match(single.message, /1 pending proposal will need a fresh review\./)
  const one = removePrompt(v, { id: 'sights', label: 'Sights' })
  assert.doesNotMatch(one.message, /scheduled/)
  const plan = { version: 1, confirmedBy: [], itinerary: { days: [
    { date: 'd1', departAt: 'x', legs: [], split: null, stops: [{ id: 's', candidateId: 'k', start: 'a', end: 'b', sourceIds: [] }] },
    { date: 'd2', departAt: 'x', legs: [], split: null, stops: [] },
    { date: 'd3', departAt: 'x', legs: [], split: null, stops: [{ id: 't', candidateId: 'k', start: 'a', end: 'b', sourceIds: [] }] },
  ] } }
  assert.match(removePrompt({ accepted: plan, pending: [] }, { id: 'k', label: 'K' }).message, /scheduled on Days 1, 3, and that stop stays/)
  assert.match(removePrompt({ accepted: plan, pending: [] }, { id: 'k', label: 'K' }).message, /^It moves to Excluded/)
  void first
})

test('a search result is new, saved or excluded in the trip', () => {
  const v = view()
  v.memory.candidates = [candidate('a', 'resolved', 'p1'), candidate('b', 'excluded', 'p2')]
  assert.deepEqual(resultState(v, { id: 'p9' }), { kind: 'new' })
  assert.equal(resultState(v, { id: 'p1' }).kind, 'saved')
  const excluded = resultState(v, { id: 'p2' })
  assert.equal(excluded.kind, 'excluded')
  assert.equal(excluded.kind === 'excluded' && excluded.candidate.id, 'b')
})

test('adding a result sends its place id and name', () => {
  assert.deepEqual(addPlaceEdit({ id: 'g-1', name: 'Pastéis de Belém' }), { kind: 'add_place', label: 'Pastéis de Belém', placeId: 'g-1' })
})

test('an empty list says nothing is saved, or that the filters hide everything', () => {
  assert.equal(emptyPlaces({ total: 0, filtering: false, collection: 'inactive' }), 'none')
  assert.equal(emptyPlaces({ total: 0, filtering: true, collection: 'active' }), 'none')
  assert.equal(emptyPlaces({ total: 5, filtering: true, collection: 'active' }), 'filtered')
  assert.equal(emptyPlaces({ total: 5, filtering: false, collection: 'active' }), null)
})
