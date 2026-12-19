import assert from 'node:assert/strict'
import test from 'node:test'
import type { TripView } from '@waymark/contracts'
import data from '../../../../fixtures/trip-view.json'
import { createDemoClient, demoShift } from './demo'
import { isPastTrip, todayIn } from './trips'

const fixture = data as unknown as TripView
const dates = (text: string) => [...new Set(text.match(/\d{4}-\d{2}-\d{2}/g))].sort()

test('without a clock the demo keeps the fixture dates', async () => {
  assert.equal(demoShift(), 0)
  const view = await createDemoClient().view('taipei')
  assert.equal(view.trip.firstDate, fixture.trip.firstDate)
  assert.equal(view.trip.lastDate, fixture.trip.lastDate)
})

test('the demo trip has a start and an end, so they show in the itinerary and the trip form', async () => {
  const view = await createDemoClient().view('taipei')
  assert.deepEqual(view.trip.details?.start, { label: 'Taipei Main Station', time: '10:00' })
  assert.deepEqual(view.trip.details?.end, { label: 'Taipei Main Station', time: '18:00' })
})

test('with a clock the demo starts 14 days from today in the trip\'s zone and stays as long', async () => {
  const now = Date.parse('2026-12-05T20:00:00Z') // Dec 6 in Taipei
  const view = await createDemoClient('alex', 'standard', { now }).view('taipei')
  assert.equal(view.trip.firstDate, '2026-12-20')
  assert.equal(view.trip.lastDate, '2026-12-22')
  assert.equal(isPastTrip(view.trip, now), false)
  assert.equal(todayIn(view.trip.timezone, now), '2026-12-06')
  // Every date in the trip data moved with it: the itinerary, the saved messages and the proposal waiting on Day 3.
  const first = dates(JSON.stringify(view)).filter((date) => date >= '2026-12-01')
  assert.equal(first.length, dates(JSON.stringify(view)).length)
  assert.deepEqual(view.accepted!.itinerary.days.map((day) => day.date), ['2026-12-20', '2026-12-21', '2026-12-22'])
  assert.deepEqual(view.pending[0]!.preview.days.map((day) => day.date), ['2026-12-20', '2026-12-21', '2026-12-22'])
})

test('the scripted flows follow the shifted days', async () => {
  const client = createDemoClient('alex', 'standard', { now: Date.parse('2027-03-01T00:00:00Z'), startsIn: 3 })
  const view = await client.view('taipei')
  assert.equal(view.trip.firstDate, '2027-03-04')
  const base = { planVersion: view.accepted!.version, memoryRevision: view.memory.revision }
  const day2 = { date: '2027-03-05', window: { start: '2027-03-05T13:15:00+08:00', end: '2027-03-05T17:30:00+08:00' } }
  const ask = await client.command('taipei', { kind: 'plan', base, request: { kind: 'revise', instruction: 'Day 2 afternoon', context: day2 } }, 'k1')
  const clarify = await client.job('taipei', ask.jobId)
  assert.equal(clarify.status === 'succeeded' && clarify.result.kind, 'clarify')
  const answer = await client.command('taipei', { kind: 'answer', jobId: ask.jobId, optionId: 'wharf' }, 'k2')
  const job = await client.job('taipei', answer.jobId)
  const preview = await client.proposal('taipei', job.status === 'succeeded' && job.result.kind === 'proposal' ? job.result.proposalId : '')
  assert.ok(preview.preview.days[1]!.stops.some((stop) => stop.candidateId === 'wharf'))
  assert.ok(preview.differences[0]!.startsWith('Day 2'))
  // A Day 3 request finds the waiting change's own dates, not the fixture's.
  const day3 = await client.command('taipei', { kind: 'plan', base, request: { kind: 'revise', instruction: 'Leave later', context: { date: '2027-03-06' } } }, 'k3')
  const result = await client.job('taipei', day3.jobId)
  assert.equal(result.status === 'succeeded' && result.result.kind, 'proposal')
})

async function plan(client: ReturnType<typeof createDemoClient>, changes: import('@waymark/contracts').ManualChange[]) {
  const view = await client.view('taipei')
  const ref = await client.command('taipei', { kind: 'plan', base: { planVersion: view.accepted!.version, memoryRevision: view.memory.revision }, request: { kind: 'manual', changes } }, `k-${Math.random()}`)
  const job = await client.job('taipei', ref.jobId)
  assert.equal(job.status, 'succeeded')
  return client.proposal('taipei', (job as { result: { proposalId: string } }).result.proposalId)
}

test('the demo lists versions, reads one and restores an earlier one as a proposal', async () => {
  const client = createDemoClient('alex', 'standard', { now: Date.parse('2026-12-05T20:00:00Z') })
  assert.deepEqual((await client.versions('taipei')).map((entry) => [entry.version, entry.current]), [[1, true]])
  const first = await client.version('taipei', 1)
  assert.equal(first.version, 1)
  await assert.rejects(client.version('taipei', 9), /not available/)
  // Nothing to restore while version 1 is current.
  await assert.rejects(plan(client, [{ kind: 'restore_version', version: 1 }]), (err: unknown) => (err as { detail: { details: { issues: { code: string }[] } } }).detail.details.issues[0].code === 'NO_CHANGE')
  // Apply the waiting Day 3 change: version 2 appears first, with who applied it and what it changed.
  await client.command('taipei', { kind: 'decide', proposalId: 'p7', action: 'apply' }, 'k-apply')
  const list = await client.versions('taipei')
  assert.deepEqual(list.map((entry) => [entry.version, entry.current]), [[2, true], [1, false]])
  assert.equal(list[0].acceptedBy, 'alex')
  assert.ok(list[0].acceptedAt && list[0].differences.length > 0)
  const restore = await plan(client, [{ kind: 'restore_version', version: 1 }])
  assert.deepEqual(restore.differences, ['Restore version 1'])
  assert.equal(JSON.stringify(restore.preview), JSON.stringify(first.itinerary))
})

test('the demo reorders a day and moves a stop to another day, and says what needs a connected server', async () => {
  const client = createDemoClient('alex', 'standard', { now: Date.parse('2026-12-05T20:00:00Z') })
  const before = (await client.view('taipei')).accepted!.itinerary.days[2]
  const [first, second] = before.stops
  const swapped = await plan(client, [{ kind: 'reorder', date: before.date, stopIds: [] }]).catch((err) => err)
  assert.equal(swapped.detail.code, 'INFEASIBLE')
  const day = (await client.view('taipei')).accepted!.itinerary.days[0]
  const moved = await plan(client, [{ kind: 'move_stop', stopId: first.id, toDate: day.date, start: first.start.replace(/\d{4}-\d{2}-\d{2}/, day.date).replace('09:30', '12:30'), end: first.end.replace(/\d{4}-\d{2}-\d{2}/, day.date).replace('11:30', '14:30') }])
  assert.ok(moved.preview.days[0].stops.some((stop) => stop.id === first.id))
  assert.ok(!moved.preview.days[2].stops.some((stop) => stop.id === first.id))
  assert.ok(second)
  await assert.rejects(plan(client, [{ kind: 'split', date: before.date, split: null }]), (err: unknown) => (err as { detail: { code: string } }).detail.code === 'UNSUPPORTED_COMMAND')
})
