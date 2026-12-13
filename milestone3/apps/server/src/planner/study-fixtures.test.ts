import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ModelPort, TripView } from '@waymark/contracts'
import { localConfig } from '../config.js'
import { openDatabase, readTrip, seedDemo } from '../db/index.js'
import { buildServer } from '../http/server.js'
import { JobFailure, JobQueue } from '../jobs/index.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { registerPlanner } from './handlers.js'
import { readOutput } from './schema.js'
import { resolveAnswer, studyFixturesFromEnv, withStudyFixture } from './study-fixtures.js'
import { plannerFromEnv } from './wiring.js'

// The demo trip: Taipei, 2026-11-20..22 (+08:00). Day 2 holds only Tamsui Old Street (stop s2); Day 3 holds the memorial, lunch and the station.
const input = { task: 'revise', instruction: 'x', text: 'y', jsonSchema: {} } as Parameters<ModelPort['generate']>[0]

function demo() {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const view = readTrip(db, 'taipei')!
  return { db, view, context: { view, start: view.accepted!.itinerary, dates: ['2026-11-20', '2026-11-21', '2026-11-22'] } }
}

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'study-fixtures-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const realModel = (calls: string[]): ModelPort => ({ async generate() { calls.push('real'); return { kind: 'real' } } })

const patchAnswer = { kind: 'patch', changes: [
  { kind: 'add_stop', day: 2, place: 'BOPILIAO historic block', start: '14:00', end: '14:40' },
  { kind: 'remove_stop', date: '2026-11-21', place: 'Tamsui Old Street' },
] }
const draftAnswer = { kind: 'drafted', days: [{ day: 2, departAt: '10:00', stops: [{ place: 'dihua street', start: '10:30', end: '11:30' }] }] }

test('names resolve to candidate and stop IDs, case-insensitively, by label or Google name, with trip-local times', () => {
  const { context } = demo()
  const wire = resolveAnswer({ kind: 'patch', warnings: [{ code: 'CHECK', message: 'Check the hours.' }], changes: [
    ...patchAnswer.changes,
    { kind: 'retime', date: '2026-11-22', place: 'ay-chung flour-rice noodle', start: '12:30', end: '13:00' },
    { kind: 'retime_day', day: 3, departAt: '09:00' },
  ] }, context)
  assert.deepEqual((wire.changes as any[]).map(change => [change.kind, change.date, change.candidateId, change.stopId, change.start, change.end, change.departAt]), [
    ['add_stop', '2026-11-21', 'bopiliao', null, '2026-11-21T14:00:00+08:00', '2026-11-21T14:40:00+08:00', null],
    ['remove_stop', null, null, 's2', null, null, null],
    ['retime', null, null, 'sLunch', '2026-11-22T12:30:00+08:00', '2026-11-22T13:00:00+08:00', null],
    ['retime_day', '2026-11-22', null, null, null, null, '2026-11-22T09:00:00+08:00'],
  ])
  assert.deepEqual(wire.warnings, [{ code: 'CHECK', message: 'Check the hours.', stopId: null }])
  const read = readOutput(wire)
  assert.ok(read.ok, JSON.stringify(read))
  const reordered = resolveAnswer({ kind: 'patch', changes: [{ kind: 'reorder', date: '2026-11-22', places: ['taipei main station', 'chiang kai-shek memorial hall', 'Ximending · Lunch'] }] }, context)
  assert.deepEqual((reordered.changes as any[])[0].stopIds, ['sMeet', 'sMemorial', 'sLunch'])
  assert.ok(readOutput(reordered).ok)
})

test('a Google name with a bracketed local name still finds its candidate', () => {
  const { context } = demo()
  const wire = resolveAnswer({ kind: 'patch', changes: [
    { kind: 'add_stop', day: 2, place: 'Longshan Temple (龍山寺)', start: '14:00', end: '15:00' },
    { kind: 'add_stop', day: 2, place: 'Taipei 101 Observatory (台北101觀景台, Taipei 101)', start: '16:00', end: '17:00' },
  ] }, context)
  assert.deepEqual((wire.changes as any[]).map(change => change.candidateId), ['longshan', 'taipei101'])
})

test('a drafted answer becomes a full schema-valid answer: stops with times, and the days it does not name left empty', () => {
  const { context } = demo()
  const wire = resolveAnswer({ ...draftAnswer }, { ...context, start: null })
  const days = wire.days as any[]
  assert.deepEqual(days.map(day => day.date), ['2026-11-20', '2026-11-21', '2026-11-22'])
  assert.deepEqual(days[1], { date: '2026-11-21', departAt: '2026-11-21T10:00:00+08:00', split: null,
    stops: [{ candidateId: 'dihua', start: '2026-11-21T10:30:00+08:00', end: '2026-11-21T11:30:00+08:00', sourceIds: [] }] })
  assert.deepEqual(days[0].stops, [])
  assert.equal(wire.kind, 'drafted')
  const read = readOutput(wire)
  assert.ok(read.ok, JSON.stringify(read))
})

test('an unresolvable name says which one, what exists, and why', () => {
  const { context } = demo()
  assert.throws(() => resolveAnswer({ kind: 'patch', changes: [{ kind: 'add_stop', day: 2, place: 'Nowhere Cafe', start: '14:00', end: '15:00' }] }, context),
    /answer.*changes\[0\].*"Nowhere Cafe".*Bopiliao Historic Block/)
  assert.throws(() => resolveAnswer({ kind: 'patch', changes: [{ kind: 'remove_stop', day: 2, place: 'Dihua Street' }] }, context), /no stop holds "Dihua Street" on 2026-11-21/)
  assert.throws(() => resolveAnswer({ kind: 'patch', changes: [{ kind: 'add_stop', day: 9, place: 'Dihua Street', start: '14:00', end: '15:00' }] }, context), /no Day 9/)
  assert.throws(() => resolveAnswer({ kind: 'patch', changes: [{ kind: 'add_stop', day: 2, place: 'Dihua Street', start: '2pm', end: '15:00' }] }, context), /not a time/)
  assert.throws(() => resolveAnswer({ kind: 'patch', changes: [{ kind: 'add_stop', day: 2, place: 'Ta', start: '14:00', end: '15:00' }] }, context), /matches \d+ candidates/)
})

test('answers are used once, in order, recorded next to the file, and survive a restart', async t => {
  const dir = folder(t)
  const { context } = demo()
  writeFileSync(join(dir, 'trip-a.json'), JSON.stringify({ answers: [draftAnswer, patchAnswer] }))
  const logs: string[] = []
  const calls: string[] = []
  const fixtures = { dir, log: (message: string) => logs.push(message) }
  const first = await withStudyFixture(fixtures, realModel(calls), 'trip-a', context).generate(input) as any
  assert.equal(first.kind, 'drafted')
  const second = await withStudyFixture(fixtures, realModel(calls), 'trip-a', context).generate(input) as any
  assert.equal(second.kind, 'patch')
  assert.equal(readFileSync(join(dir, 'trip-a.used'), 'utf8').trim().split('\n').length, 2)
  // A restart is a new wrapper over the same directory: nothing is replayed, and with every answer used the real model answers.
  assert.deepEqual(await withStudyFixture(fixtures, realModel(calls), 'trip-a', context).generate(input), { kind: 'real' })
  assert.deepEqual(calls, ['real'])
  assert.deepEqual(logs.filter(line => /used canned answer/.test(line)), [
    'Study fixture: trip trip-a used canned answer 1 of 2.', 'Study fixture: trip trip-a used canned answer 2 of 2.'])
  // Another trip, or a trip without a file, is untouched.
  assert.deepEqual(await withStudyFixture(fixtures, realModel(calls), 'trip-b', context).generate(input), { kind: 'real' })
  // Extraction and the like never take an answer.
  const other = await withStudyFixture(fixtures, realModel(calls), 'trip-a', context).generate({ ...input, task: 'interpret' })
  assert.deepEqual(other, { kind: 'real' })
})

test('a repair call in the same job gets the same answer and uses no second one', async t => {
  const dir = folder(t)
  const { context } = demo()
  writeFileSync(join(dir, 'trip-a.json'), JSON.stringify({ answers: [patchAnswer, draftAnswer] }))
  const model = withStudyFixture({ dir, log: () => {} }, realModel([]), 'trip-a', context)
  const one = await model.generate(input)
  const again = await model.generate({ ...input, text: 'y\nYour previous answer failed validation.' })
  assert.deepEqual(again, one)
  assert.notEqual(again, one)
  assert.equal(readFileSync(join(dir, 'trip-a.used'), 'utf8').trim().split('\n').length, 1)
})

test('an unresolvable name fails the job loudly, consumes nothing and never reaches the real model', async t => {
  const dir = folder(t)
  const { context } = demo()
  writeFileSync(join(dir, 'trip-a.json'), JSON.stringify({ answers: [{ kind: 'patch', changes: [{ kind: 'add_stop', day: 2, place: 'Nowhere Cafe', start: '14:00', end: '15:00' }] }] }))
  const logs: string[] = []
  const calls: string[] = []
  await assert.rejects(withStudyFixture({ dir, log: message => logs.push(message) }, realModel(calls), 'trip-a', context).generate(input),
    (error: unknown) => error instanceof JobFailure && /Nowhere Cafe/.test(error.message))
  assert.deepEqual(calls, [])
  assert.equal(existsSync(join(dir, 'trip-a.used')), false)
  assert.match(logs[0]!, /Study fixture FAILED for trip trip-a: .*Nowhere Cafe.*NOT used/)
  // A broken file fails the same way.
  writeFileSync(join(dir, 'trip-a.json'), '{ nope')
  await assert.rejects(withStudyFixture({ dir, log: () => {} }, realModel(calls), 'trip-a', context).generate(input), JobFailure)
  assert.deepEqual(calls, [])
})

test('off when WAYMARK_STUDY_FIXTURES is unset; on, it logs one startup line and reaches the planner', () => {
  const { db } = demo()
  const logs: string[] = []
  assert.equal(studyFixturesFromEnv({}, message => logs.push(message)), null)
  assert.equal(studyFixturesFromEnv({ WAYMARK_STUDY_FIXTURES: '  ' }, message => logs.push(message)), null)
  assert.equal(logs.length, 0)
  const env = { OPENROUTER_API_KEY: 'k', WAYMARK_MODEL_PLANNING: 'm' }
  assert.equal(plannerFromEnv({ db, env })!.studyFixtures, undefined)
  const on = studyFixturesFromEnv({ WAYMARK_STUDY_FIXTURES: '/data/study-fixtures' }, message => logs.push(message))
  assert.equal(on?.dir, '/data/study-fixtures')
  assert.equal(logs.length, 1)
  assert.match(logs[0]!, /WAYMARK_STUDY_FIXTURES is on .*Study use only/)
})

test('through a real plan job: the canned patch becomes a pending proposal, the real model is never called, the answer is recorded', async t => {
  const dir = folder(t)
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  writeFileSync(join(dir, 'taipei.json'), JSON.stringify({ answers: [patchAnswer] }))
  const calls: string[] = []
  const queue = new JobQueue(db)
  registerPlanner(queue, { db, services: { model: realModel(calls) }, studyFixtures: { dir, log: () => {} } })
  const built = buildServer(db, {
    config: localConfig({ devSessions: true }), queue,
    demoSessions: new Map([['member', { memberId: 'alex', expiresAt: Date.now() + 60_000 }]]),
  })
  t.after(async () => { await queue.stop(); await built.app.close(); db.close() })
  const headers = { authorization: 'Bearer member' }
  const sent = await built.app.inject({
    method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { ...headers, 'idempotency-key': 'study' },
    payload: { kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'revise', instruction: 'Add Bopiliao and drop Tamsui on Day 2', context: { date: '2026-11-21' } } },
  })
  assert.equal(sent.statusCode, 202, sent.body)
  await queue.drain()
  const job = (await built.app.inject({ url: `/api/v1/trips/taipei/jobs/${sent.json<{ jobId: string }>().jobId}`, headers })).json<{ status: string; result: any; error?: unknown }>()
  assert.equal(job.status, 'succeeded', JSON.stringify(job))
  assert.equal(job.result.kind, 'proposal')
  assert.deepEqual(calls, [])
  const view = (await built.app.inject({ url: '/api/v1/trips/taipei', headers })).json<TripView>()
  const proposal = view.pending.find(item => item.id === job.result.proposalId)!
  assert.equal(proposal.status, 'pending')
  assert.deepEqual(proposal.preview.days[1].stops.map(stop => stop.candidateId), ['bopiliao'])
  assert.equal(readFileSync(join(dir, 'taipei.used'), 'utf8').trim().split('\n').length, 1)
})
