import assert from 'node:assert/strict'
import test from 'node:test'
import type { TripView } from '@waymark/contracts'
import { openDatabase, saveTrip, seedDemo, readTrip, testDatabase } from '../db/index.js'
import { testServer } from '../http/test-support.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { applyMemoryEdit } from './edit.js'

const alex = { authorization: 'Bearer demo-alex' }
const zoe = { authorization: 'Bearer demo-zoe' }

function demo(t: import('node:test').TestContext) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const far = Date.now() + 3_600_000
  const api = testServer(t, { db, demoSessions: new Map([['demo-alex', { memberId: 'alex', expiresAt: far }], ['demo-zoe', { memberId: 'zoe', expiresAt: far }]]) })
  t.after(() => db.close())
  let n = 0
  const edit = (revision: number, body: object, headers: object = alex, key = 'e' + ++n) => api.app.inject({
    method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { ...headers, 'idempotency-key': key },
    payload: { kind: 'edit_memory', memoryRevision: revision, edit: body },
  })
  return { ...api, edit }
}

test('restore brings an excluded place back as a candidate, and the excluded ones are listed in the trip view', async t => {
  const api = demo(t)
  const excluded = await api.edit(4, { kind: 'exclude', candidateId: 'wharf' })
  assert.equal(excluded.statusCode, 200, excluded.body)
  const view = excluded.json<TripView>()
  assert.equal(view.memory.revision, 5)
  // An excluded candidate stays in memory.candidates with state 'excluded': that is the app's "Excluded places" list.
  assert.deepEqual(view.memory.candidates.filter(candidate => candidate.state === 'excluded').map(candidate => candidate.id), ['wharf'])
  assert.deepEqual(view.pending, [], 'excluding closed the pending change')

  const restored = await api.edit(5, { kind: 'restore', candidateId: 'wharf' })
  assert.equal(restored.statusCode, 200, restored.body)
  const after = restored.json<TripView>()
  const wharf = after.memory.candidates.find(candidate => candidate.id === 'wharf')!
  assert.equal(wharf.state, 'resolved')
  assert.equal(wharf.place?.name, "Fisherman's Wharf")
  assert.equal(after.memory.revision, 6, 'like exclude, restore changes what a plan could use')
  assert.equal(after.memory.candidates.filter(candidate => candidate.state === 'excluded').length, 0)
  // The votes the place had are kept.
  assert.deepEqual(wharf.votes, view.memory.candidates.find(candidate => candidate.id === 'wharf')!.votes)
})

test('restoring a place that is not excluded changes nothing, and a stale revision, unknown place or outsider is refused', async t => {
  const api = demo(t)
  const same = await api.edit(4, { kind: 'restore', candidateId: 'wharf' })
  assert.equal(same.statusCode, 200)
  assert.equal(same.json<TripView>().memory.revision, 4)
  assert.deepEqual(same.json<TripView>().pending.map(proposal => proposal.id), ['p7'], 'no revision change, so the pending change stays open')

  await api.edit(4, { kind: 'exclude', candidateId: 'wharf' })
  const stale = await api.edit(4, { kind: 'restore', candidateId: 'wharf' })
  assert.equal(stale.statusCode, 409)
  assert.equal(stale.json().error.code, 'STALE_BASE')
  assert.deepEqual(stale.json().error.current, { planVersion: 1, memoryRevision: 5 })
  assert.equal((await api.edit(5, { kind: 'restore', candidateId: 'nope' })).statusCode, 404)
  assert.equal((await api.edit(5, { kind: 'restore', candidateId: 'wharf' }, zoe)).statusCode, 403)
  for (const body of [{ kind: 'restore' }, { kind: 'restore', candidateId: '' }, { kind: 'restore', candidateId: 'wharf', placeId: 'x' }]) {
    const response = await api.edit(5, body)
    assert.equal(response.statusCode, 422, JSON.stringify(body))
    assert.equal(response.json().error.code, 'INVALID_INPUT')
  }
  assert.equal((await api.edit(5, { kind: 'restore', candidateId: 'wharf' }, alex, 'same')).statusCode, 200)
  // A retried key answers with the stored first result instead of restoring (or failing) again.
  const retry = await api.edit(5, { kind: 'restore', candidateId: 'wharf' }, alex, 'same')
  assert.equal(retry.statusCode, 200)
  assert.equal(retry.json<TripView>().memory.revision, 6)
})

test('a place that never matched returns as unresolved, one that was matched returns resolved', () => {
  const db = testDatabase()
  const view = readTrip(db, 'x') ?? ({
    trip: { id: 'x', name: 'x', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-12-01', lastDate: '2026-12-02' },
    members: [{ id: 'mia', name: 'Mia' }], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates: [], preferences: [], sources: [] }, accepted: null, pending: [],
  } satisfies TripView)
  saveTrip(db, view)
  view.memory.candidates.push(
    { id: 'a', label: 'Mystery cafe', state: 'unresolved', place: null, choices: [{ id: 'g1', name: 'Cafe A', coordinates: null }], sourceIds: [], votes: [] },
    { id: 'b', label: 'Temple', state: 'resolved', place: { id: 'g2', name: 'Temple', coordinates: null }, choices: [], sourceIds: [], votes: [] },
  )
  for (const id of ['a', 'b']) applyMemoryEdit(db, view, 'mia', view.memory.revision, { kind: 'exclude', candidateId: id })
  for (const id of ['a', 'b']) applyMemoryEdit(db, view, 'mia', view.memory.revision, { kind: 'restore', candidateId: id })
  assert.deepEqual(view.memory.candidates.map(candidate => candidate.state), ['unresolved', 'resolved'])
  assert.equal(view.memory.candidates[0]!.choices.length, 1, 'the choices to match from are kept')
  assert.equal(view.memory.revision, 4)
  db.close()
})
