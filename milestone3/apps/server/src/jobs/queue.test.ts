import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { Outcome } from '@waymark/contracts'
import { openDatabase, saveTrip } from '../db/index.js'
import { TripError } from '../review/service.js'
import { JobCancelled, JobFailure, JobQueue, type JobQueueOptions } from './queue.js'

const trip = (id: string) => ({
  trip: { id, name: id, channelId: 'ch-' + id, timezone: 'Asia/Taipei', firstDate: '2026-12-01', lastDate: '2026-12-02' },
  members: [{ id: 'mia', name: 'Mia' }], collection: 'inactive', epoch: 0, scope: null,
  memory: { revision: 0, summaries: [], candidates: [], preferences: [], sources: [] }, accepted: null, pending: [],
} as const)

function setup(t: TestContext, options: JobQueueOptions = {}, file = ':memory:') {
  const db = openDatabase(file)
  saveTrip(db, trip('t1') as never)
  saveTrip(db, trip('t2') as never)
  const queue = new JobQueue(db, { onError: () => {}, ...options })
  t.after(async () => {
    await queue.stop()
    if (db.isOpen) db.close()
  })
  return { db, queue }
}

const done: Outcome = { kind: 'memory', revision: 1 }
const enqueue = (queue: JobQueue, key?: string, payload: object = { n: 1 }, kind = 'work', tripId = 't1') =>
  queue.enqueue({ tripId, memberId: 'mia', kind, payload, key })

test('a queued job runs once its handler is registered and ends with the handler outcome', async t => {
  const { queue } = setup(t)
  assert.throws(() => enqueue(queue), (error: TripError) => error.status === 422 && error.code === 'UNSUPPORTED_COMMAND')
  const seen: unknown[] = []
  queue.register('work', { async run(ctx) { seen.push([ctx.job.payload, ctx.job.attempt, ctx.job.tripId, ctx.job.memberId]); return done } })
  assert.throws(() => queue.register('work', { async run() { return done } }), /already registered/)
  const { jobId } = enqueue(queue)
  assert.deepEqual(queue.get('t1', jobId), { id: jobId, status: 'queued' })
  assert.equal(queue.get('t2', jobId), null, 'a job is addressed by trip and id')
  await queue.drain()
  assert.deepEqual(queue.get('t1', jobId), { id: jobId, status: 'succeeded', result: done })
  assert.deepEqual(seen, [[{ n: 1 }, 1, 't1', 'mia']])
})

test('the worker loop picks up jobs on its own and stops cleanly', async t => {
  const { queue } = setup(t, { pollMs: 10 })
  queue.register('work', { async run() { return done } })
  queue.start()
  const { jobId } = enqueue(queue)
  for (let waited = 0; queue.get('t1', jobId)?.status !== 'succeeded' && waited < 100; waited++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(queue.get('t1', jobId)?.status, 'succeeded')
  await queue.stop()
})

test('the same key and request return one job, a changed request conflicts, and keys are scoped to trip and member', async t => {
  const { queue, db } = setup(t)
  queue.register('work', { async run() { return done } })
  const first = enqueue(queue, 'k', { a: 1, b: { c: 2, d: 3 } })
  assert.deepEqual(enqueue(queue, 'k', { b: { d: 3, c: 2 }, a: 1 }), first, 'field order does not matter')
  assert.throws(() => enqueue(queue, 'k', { a: 2 }), (error: TripError) => error.status === 409 && error.code === 'KEY_REUSED')
  assert.notDeepEqual(enqueue(queue, 'k', { a: 1, b: { c: 2, d: 3 } }, 'work', 't2'), first)
  assert.notDeepEqual(queue.enqueue({ tripId: 't1', memberId: 'ben', kind: 'work', payload: { a: 2 }, key: 'k' }), first)
  assert.notDeepEqual(enqueue(queue), enqueue(queue), 'without a key every request is a new job')
  assert.equal(db.prepare('SELECT count(*) AS n FROM job_queue').get()?.n, 5)
})

test('a refused request stores nothing, and beforeInsert runs once for a new job only', async t => {
  const { queue, db } = setup(t)
  let inserted = 0
  queue.register('work', {
    async run(ctx) { return { kind: 'clarify', question: String(ctx.job.meta.note) } },
    validate({ payload }) { if ((payload as { n: number }).n < 0) throw new TripError(422, 'INVALID_INPUT', 'negative') },
  })
  assert.throws(() => enqueue(queue, 'neg', { n: -1 }), (error: TripError) => error.code === 'INVALID_INPUT')
  assert.equal(db.prepare('SELECT count(*) AS n FROM job_queue').get()?.n, 0)
  const input = { tripId: 't1', memberId: 'mia', kind: 'work', payload: { n: 1 }, key: 'once', beforeInsert: () => ({ note: 'n' + ++inserted }) }
  const first = queue.enqueue(input)
  assert.deepEqual(queue.enqueue(input), first)
  assert.equal(inserted, 1)
  await queue.drain()
  assert.deepEqual(queue.get('t1', first.jobId), { id: first.jobId, status: 'succeeded', result: { kind: 'clarify', question: 'n1' } })
})

test('a retryable failure is tried again with backoff, up to its attempt limit', async t => {
  let clock = 1_000
  const { queue } = setup(t, { now: () => clock })
  const attempts: number[] = []
  queue.register('work', {
    maxAttempts: 3, retryDelayMs: attempt => attempt * 100,
    async run(ctx) {
      attempts.push(ctx.job.attempt)
      if (ctx.job.attempt < 3) throw new JobFailure('UPSTREAM_UNAVAILABLE', 'provider down', { retryable: true })
      return done
    },
  })
  const { jobId } = enqueue(queue)
  await queue.drain()
  assert.deepEqual(attempts, [1])
  assert.deepEqual(queue.get('t1', jobId), { id: jobId, status: 'queued' }, 'waits for the backoff')
  clock += 99
  await queue.drain()
  assert.deepEqual(attempts, [1])
  clock += 1
  await queue.drain()
  assert.deepEqual(attempts, [1, 2])
  clock += 200
  await queue.drain()
  assert.deepEqual(queue.get('t1', jobId), { id: jobId, status: 'succeeded', result: done })
})

test('a failure that is not retryable ends the job with its error, and an exhausted retry fails with the last error', async t => {
  const { queue } = setup(t, { now: () => 0 })
  let runs = 0
  queue.register('stale', {
    async run() { runs++; throw new JobFailure('STALE_BASE', 'newer version', { current: { planVersion: 2, memoryRevision: 4 } }) },
  })
  queue.register('upstream', {
    maxAttempts: 2, retryDelayMs: () => 0,
    async run() { throw new JobFailure('UPSTREAM_UNAVAILABLE', 'no answer', { retryable: true }) },
  })
  queue.register('trip-error', { async run() { throw new TripError(422, 'INFEASIBLE', 'cannot fit') } })
  queue.register('crash', { async run() { throw new Error('secret detail') } })
  const jobs = ['stale', 'upstream', 'trip-error', 'crash'].map(kind => enqueue(queue, undefined, {}, kind).jobId)
  await queue.drain()
  const [stale, upstream, tripError, crash] = jobs.map(id => queue.get('t1', id))
  assert.deepEqual(stale, { id: jobs[0], status: 'failed', error: { code: 'STALE_BASE', message: 'newer version', current: { planVersion: 2, memoryRevision: 4 } } })
  assert.deepEqual(upstream, { id: jobs[1], status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: 'no answer' } })
  assert.deepEqual(tripError, { id: jobs[2], status: 'failed', error: { code: 'INFEASIBLE', message: 'cannot fit' } })
  assert.equal(crash?.status === 'failed' && crash.error.code, 'INTERNAL')
  assert.doesNotMatch(JSON.stringify(crash), /secret/)
  assert.equal(runs, 1)
})

test('a handler that never answers is abandoned at its timeout and retried', async t => {
  const { queue } = setup(t)
  const attempts: number[] = []
  queue.register('work', {
    timeoutMs: 20, maxAttempts: 2, retryDelayMs: () => 0,
    run(ctx) {
      attempts.push(ctx.job.attempt)
      return ctx.job.attempt === 1 ? new Promise<Outcome>(() => {}) : Promise.resolve(done)
    },
  })
  const { jobId } = enqueue(queue)
  await queue.drain()
  assert.deepEqual(attempts, [1, 2])
  assert.equal(queue.get('t1', jobId)?.status, 'succeeded')
})

test('cancel stops a queued job, aborts a running one, and a late commit writes nothing', async t => {
  const { queue, db } = setup(t)
  db.exec('CREATE TABLE effects (note TEXT)')
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let aborted: unknown = null
  let lateWrite: unknown = null
  queue.register('slow', {
    async run(ctx) {
      ctx.signal.addEventListener('abort', () => { aborted = ctx.signal.reason })
      await gate
      assert.equal(ctx.isCurrent(), false)
      try {
        return ctx.commit(() => {
          db.prepare('INSERT INTO effects VALUES (?)').run('written')
          return done
        })
      } catch (error) {
        lateWrite = error
        throw error
      }
    },
  })
  queue.register('work', { async run() { return done } })
  const queued = enqueue(queue, undefined, {}, 'work').jobId
  assert.equal(queue.cancel('t1', queued), true)
  assert.deepEqual(queue.get('t1', queued), { id: queued, status: 'cancelled' })
  assert.equal(queue.cancel('t1', queued), false, 'already finished')

  const running = enqueue(queue, undefined, {}, 'slow').jobId
  const pass = queue.drain()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(queue.get('t1', running)?.status, 'running')
  assert.equal(queue.cancelTrip('t1', ['slow']), 1)
  assert.equal(queue.cancelTrip('t2'), 0)
  release()
  await pass
  assert.ok(aborted instanceof JobCancelled)
  assert.ok(lateWrite instanceof JobCancelled)
  assert.deepEqual(queue.get('t1', running), { id: running, status: 'cancelled' })
  assert.equal(db.prepare('SELECT count(*) AS n FROM effects').get()?.n, 0, 'the cancelled attempt did not write')
})

test('commit writes the result and the job outcome in one transaction', async t => {
  const { queue, db } = setup(t)
  db.exec('CREATE TABLE effects (note TEXT)')
  queue.register('work', {
    async run(ctx) {
      return ctx.commit(() => {
        db.prepare('INSERT INTO effects VALUES (?)').run('written')
        return done
      })
    },
  })
  queue.register('rollback', {
    maxAttempts: 1,
    async run(ctx) {
      return ctx.commit(() => {
        db.prepare('INSERT INTO effects VALUES (?)').run('half')
        throw new JobFailure('INFEASIBLE', 'rolled back')
      })
    },
  })
  const ok = enqueue(queue).jobId
  const bad = enqueue(queue, undefined, {}, 'rollback').jobId
  await queue.drain()
  assert.equal(queue.get('t1', ok)?.status, 'succeeded')
  assert.deepEqual(queue.get('t1', bad), { id: bad, status: 'failed', error: { code: 'INFEASIBLE', message: 'rolled back' } })
  assert.deepEqual(db.prepare('SELECT note FROM effects').all().map(row => row.note), ['written'])
})

test('a failed job can be retried by hand, and a finished one cannot', async t => {
  const { queue } = setup(t)
  let fail = true
  queue.register('work', { maxAttempts: 1, async run() { if (fail) throw new JobFailure('UPSTREAM_UNAVAILABLE', 'down'); return done } })
  const { jobId } = enqueue(queue)
  await queue.drain()
  assert.equal(queue.get('t1', jobId)?.status, 'failed')
  fail = false
  assert.equal(queue.retry('t1', jobId), true)
  assert.deepEqual(queue.get('t1', jobId), { id: jobId, status: 'queued' })
  await queue.drain()
  assert.equal(queue.get('t1', jobId)?.status, 'succeeded')
  assert.equal(queue.retry('t1', jobId), false)
})

test('after a restart, queued jobs run, interrupted ones are requeued, and those out of attempts fail', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'waymark-jobs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'jobs.sqlite')

  const before = setup(t, {}, file)
  // The first process accepts three jobs and dies while it runs two of them.
  const handler = { maxAttempts: 2, async run() { return done } }
  before.queue.register('work', handler)
  const waiting = enqueue(before.queue, 'a').jobId
  const interrupted = enqueue(before.queue, 'b').jobId
  const spent = enqueue(before.queue, 'c').jobId
  before.db.prepare(`UPDATE job_queue SET status = 'running', attempt = 1 WHERE id = ?`).run(interrupted)
  before.db.prepare(`UPDATE job_queue SET status = 'running', attempt = 2 WHERE id = ?`).run(spent)
  await before.queue.stop()
  before.db.close()

  const db = openDatabase(file)
  t.after(() => { if (db.isOpen) db.close() })
  const queue = new JobQueue(db, { onError: () => {} })
  const runs: string[] = []
  queue.register('work', { maxAttempts: 2, async run(ctx) { runs.push(ctx.job.id + ':' + ctx.job.attempt); return done } })
  assert.deepEqual(queue.recover(), { requeued: 1, failed: 1 })
  await queue.drain()
  assert.deepEqual(queue.get('t1', waiting), { id: waiting, status: 'succeeded', result: done })
  assert.deepEqual(queue.get('t1', interrupted), { id: interrupted, status: 'succeeded', result: done })
  const lost = queue.get('t1', spent)
  assert.equal(lost?.status === 'failed' && lost.error.code, 'INTERNAL')
  assert.deepEqual(runs.sort(), [waiting + ':1', interrupted + ':2'].sort())
  // The same key still returns the job that survived the restart.
  assert.deepEqual(enqueue(queue, 'a'), { jobId: waiting })
  await queue.stop()
})

test('stopping the worker returns an unfinished job to the queue without using up an attempt', async t => {
  const { queue } = setup(t)
  queue.register('work', {
    maxAttempts: 1,
    run: ctx => new Promise<Outcome>((_resolve, reject) => ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason))),
  })
  const { jobId } = enqueue(queue)
  queue.start()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(queue.get('t1', jobId)?.status, 'running')
  await queue.stop()
  assert.deepEqual(queue.get('t1', jobId), { id: jobId, status: 'queued' })
})

test('jobs of a kind with no handler wait instead of failing', async t => {
  const { queue, db } = setup(t)
  queue.register('work', { async run() { return done } })
  db.prepare(`INSERT INTO job_queue (trip_id, id, member_id, kind, payload, meta, fingerprint, status, max_attempts, run_after, created_at, updated_at)
    VALUES ('t1', 'later', 'mia', 'unknown', '{}', '{}', 'f', 'queued', 3, 0, 0, 0)`).run()
  await queue.drain()
  assert.deepEqual(queue.get('t1', 'later'), { id: 'later', status: 'queued' })
})

test('onFinished tells listeners about succeeded, failed and cancelled jobs, but not about a retry, and a throwing listener changes nothing', async t => {
  const errors: unknown[] = []
  const { queue } = setup(t, { onError: error => errors.push(error) })
  let attempts = 0
  queue.register('work', {
    retryDelayMs: () => 0,
    async run(ctx) {
      if (ctx.job.payload && (ctx.job.payload as { fail?: boolean }).fail) throw new JobFailure('UPSTREAM_UNAVAILABLE', 'down', { retryable: attempts++ === 0 })
      return ctx.commit(() => done)
    },
  })
  const events: [string, string, string][] = []
  const off = queue.onFinished(event => { events.push([event.jobId, event.status, event.kind]) })
  queue.onFinished(() => { throw new Error('a broken listener') })
  const ok = enqueue(queue, 'ok')
  const flaky = enqueue(queue, 'flaky', { fail: true })
  const gone = enqueue(queue, 'gone', { n: 3 })
  assert.equal(queue.cancel('t1', gone.jobId), true)
  await queue.drain()
  await new Promise(resolve => setTimeout(resolve, 10))
  // The flaky job fails retryably once (no event), then fails for good (one event).
  assert.deepEqual(events.sort(), [[gone.jobId, 'cancelled', 'work'], [flaky.jobId, 'failed', 'work'], [ok.jobId, 'succeeded', 'work']].sort())
  assert.equal(queue.get('t1', ok.jobId)?.status, 'succeeded')
  assert.equal(errors.length, 3, 'each event reached the broken listener')
  off()
  enqueue(queue, 'later')
  await queue.drain()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(events.length, 3)
})
