import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Job, ManualChange, Proposal, TripView } from '@waymark/contracts'
import fixture from '../../../../fixtures/trip-view.json' with { type: 'json' }
import { openDatabase, seedDemo } from '../db/index.js'
import { buildLocalServer } from '../http/server.js'
import { manualPreview } from './manual.js'
import { seedReviewDemo } from './seed-proposal.js'
import { TripError } from './service.js'

const view = fixture as TripView
const day = (date: string, time: string) => `${date}T${time}:00+08:00`
const infeasible = (error: unknown) => error instanceof TripError && error.code === 'INFEASIBLE'

// Day 2 with three shared stops: Tamsui 12:00-13:15, Bopiliao 14:00-14:40, Dihua Street 15:00-15:45.
function threeStopDay() {
  return manualPreview(view, view.accepted!.itinerary, [
    { kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: day('2026-11-21', '14:00'), end: day('2026-11-21', '14:40') },
    { kind: 'add_stop', date: '2026-11-21', candidateId: 'dihua', start: day('2026-11-21', '15:00'), end: day('2026-11-21', '15:45') },
  ]).preview
}

test('reorder moves the stops, keeps each length and the gaps between positions, and relinks the legs', () => {
  const itinerary = threeStopDay()
  const [tamsui, bopiliao, dihua] = itinerary.days[1].stops
  itinerary.days[1].legs = [{ fromStopId: tamsui.id, toStopId: bopiliao.id, mode: 'transit', minutes: 20 }]
  const result = manualPreview(view, itinerary, [{ kind: 'reorder', date: '2026-11-21', stopIds: [tamsui.id, dihua.id, bopiliao.id] }])
  const stops = result.preview.days[1].stops
  assert.deepEqual(stops.map(stop => stop.candidateId), ['tamsui', 'dihua', 'bopiliao'])
  // The positions keep their 45 minute and 20 minute gaps, and each stop keeps its own length.
  assert.deepEqual(stops.map(stop => [stop.start, stop.end]), [
    [tamsui.start, tamsui.end], [day('2026-11-21', '14:00'), day('2026-11-21', '14:45')], [day('2026-11-21', '15:05'), day('2026-11-21', '15:45')],
  ])
  // The old Tamsui to Bopiliao leg no longer joins neighbours, so it goes and two unknown legs take its place.
  assert.deepEqual(result.preview.days[1].legs.map(leg => [leg.fromStopId, leg.toStopId, leg.minutes]), [
    [tamsui.id, dihua.id, null], [dihua.id, bopiliao.id, null],
  ])
  assert.match(result.differences[0], /Day 2 · Reorder: Tamsui Old Street → Dihua Street → Bopiliao Historic Block/)
  // The input itinerary is not modified.
  assert.equal(itinerary.days[1].stops[1].id, bopiliao.id)
})

test('reorder needs every shared stop once, and cannot move the split or the meetup', () => {
  const itinerary = threeStopDay()
  const [tamsui, bopiliao] = itinerary.days[1].stops
  for (const stopIds of [[tamsui.id, bopiliao.id], [tamsui.id, bopiliao.id, bopiliao.id], [tamsui.id, bopiliao.id, 'nope']]) {
    assert.throws(() => manualPreview(view, itinerary, [{ kind: 'reorder', date: '2026-11-21', stopIds }]), infeasible)
  }
  assert.throws(() => manualPreview(view, itinerary, [{ kind: 'reorder', date: '2026-11-21', stopIds: itinerary.days[1].stops.map(stop => stop.id) }]), /already in that order/)
  assert.throws(() => manualPreview(view, itinerary, [{ kind: 'reorder', date: '2026-11-30', stopIds: ['a'] }]), infeasible)
  // Day 3 is split. The lunch stop and the meetup keep their places, so swapping them is refused.
  assert.throws(() => manualPreview(view, view.accepted!.itinerary, [{ kind: 'reorder', date: '2026-11-22', stopIds: ['sMemorial', 'sMeet', 'sLunch'] }]), /split and meetup/)
})

test('on a split day only the stops before the split are reordered, and the meetup keeps its time', () => {
  const withStop = manualPreview(view, view.accepted!.itinerary, [
    { kind: 'add_stop', date: '2026-11-22', candidateId: 'bopiliao', start: day('2026-11-22', '08:35'), end: day('2026-11-22', '09:00') },
  ]).preview
  const day3 = withStop.days[2]
  const [first, memorial] = day3.stops
  assert.equal(first.candidateId, 'bopiliao')
  const result = manualPreview(view, withStop, [{ kind: 'reorder', date: '2026-11-22', stopIds: [memorial.id, first.id, 'sLunch', 'sMeet'] }])
  const after = result.preview.days[2]
  assert.deepEqual(after.stops.map(stop => stop.id), [memorial.id, first.id, 'sLunch', 'sMeet'])
  assert.deepEqual(after.stops.slice(2), day3.stops.slice(2))
  assert.deepEqual(after.split, day3.split)
  // The memorial now starts first (08:35 for 120 min) and the 25 minute stop follows after the old 30 minute gap.
  assert.equal(Date.parse(after.stops[0].start), Date.parse(day('2026-11-22', '08:35')))
  assert.equal(Date.parse(after.stops[1].end), Date.parse(day('2026-11-22', '11:30')))
})

const root = '/api/v1/trips/taipei'

function server(t: TestContext) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const app = buildLocalServer(db, new Map([['member', { memberId: 'alex', expiresAt: Date.now() + 60_000 }]]))
  t.after(async () => { await app.close(); db.close() })
  const headers = { authorization: 'Bearer member' }
  return {
    get: (path: string) => app.inject({ url: root + path, headers }),
    async manual(changes: ManualChange[], key: string, replaces?: string, planVersion = 1) {
      const response = await app.inject({ method: 'POST', url: root + '/commands', headers: { ...headers, 'idempotency-key': key },
        payload: { kind: 'plan', base: { planVersion, memoryRevision: 4 }, request: { kind: 'manual', changes }, ...(replaces && { replacesProposalId: replaces }) } })
      assert.equal(response.statusCode, 202, response.body)
      return (await app.inject({ url: root + '/jobs/' + response.json<{ jobId: string }>().jobId, headers })).json<Job>()
    },
    post: (payload: object, key: string) => app.inject({ method: 'POST', url: root + '/commands', headers: { ...headers, 'idempotency-key': key }, payload }),
  }
}

test('reorder through the command boundary: applied at once on top of the previous edit, and invalid input is a 422', async t => {
  const api = server(t)
  const add = await api.manual([
    { kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: day('2026-11-21', '14:00'), end: day('2026-11-21', '14:40') },
    { kind: 'add_stop', date: '2026-11-21', candidateId: 'dihua', start: day('2026-11-21', '15:00'), end: day('2026-11-21', '15:45') },
  ], 'add')
  assert.ok(add.status === 'succeeded' && add.result.kind === 'proposal' && add.result.applied)
  const first = (await api.get('/proposals/' + add.result.proposalId)).json<Proposal>()
  assert.equal(first.status, 'accepted')
  const ids = first.preview.days[1].stops.map(stop => stop.id)
  const job = await api.manual([{ kind: 'reorder', date: '2026-11-21', stopIds: [ids[0], ids[2], ids[1]] }], 'swap', undefined, 2)
  assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal' && job.result.applied)
  const edited = (await api.get('/proposals/' + job.result.proposalId)).json<Proposal>()
  assert.deepEqual(edited.preview.days[1].stops.map(stop => stop.candidateId), ['tamsui', 'dihua', 'bopiliao'])
  assert.equal(edited.base.planVersion, 2)
  assert.equal((await api.get('/proposals/' + first.id)).json<Proposal>().status, 'accepted')
  const view = (await api.get('')).json<TripView>()
  assert.equal(view.accepted?.version, 3)
  assert.deepEqual(view.accepted?.itinerary, edited.preview)
  assert.equal(view.accepted?.itinerary.days[1].stops.length, 3)
  assert.deepEqual(view.pending, [])
  for (const stopIds of [[], 'x', [1]]) {
    const response = await api.post({ kind: 'plan', base: { planVersion: 3, memoryRevision: 4 }, request: { kind: 'manual', changes: [{ kind: 'reorder', date: '2026-11-21', stopIds }] } }, 'bad-' + JSON.stringify(stopIds))
    assert.equal(response.statusCode, 422)
    assert.equal(response.json().error.code, 'INVALID_INPUT')
  }
  const failed = await api.manual([{ kind: 'reorder', date: '2026-11-21', stopIds: ['nope'] }], 'unknown', undefined, 3)
  assert.ok(failed.status === 'failed')
  assert.equal(failed.error.code, 'INFEASIBLE')
})
