import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ApiError, Job, JobRef, Outcome } from '@waymark/contracts'
import { migrate, transaction, type Migration } from '../db/index.js'
import { TripError } from '../review/service.js'
import { canonical } from './canonical.js'

// Durable jobs live in SQLite. See README.md in this directory for how a module plugs in a handler.
export const jobsMigration: Migration = {
  id: 'jobs-v1',
  sql: `
    CREATE TABLE job_queue (
      trip_id TEXT NOT NULL REFERENCES trips(id),
      id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      meta TEXT NOT NULL CHECK (json_valid(meta)),
      idem_key TEXT,
      fingerprint TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
      attempt INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL,
      run_after INTEGER NOT NULL,
      result TEXT CHECK (result IS NULL OR json_valid(result)),
      error TEXT CHECK (error IS NULL OR json_valid(error)),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (trip_id, id)
    ) STRICT;
    CREATE UNIQUE INDEX job_queue_key ON job_queue (trip_id, member_id, idem_key) WHERE idem_key IS NOT NULL;
    CREATE INDEX job_queue_ready ON job_queue (status, run_after, created_at);
  `,
}

export type JobRecord<P = unknown, M = Record<string, unknown>> = {
  id: string; tripId: string; memberId: string; kind: string
  // The caller's request. It is what the idempotency fingerprint covers.
  payload: P
  // Values the server added when it accepted the request, for example the id of the stored request source.
  meta: M
  // 1 on the first run.
  attempt: number; maxAttempts: number
}

export type JobContext<P = unknown, M = Record<string, unknown>> = {
  job: JobRecord<P, M>
  db: DatabaseSync
  // Aborts when the job is cancelled, times out or the worker stops. Pass it to fetch.
  signal: AbortSignal
  // False once the job was cancelled, timed out or superseded by a newer attempt.
  isCurrent(): boolean
  // Runs `work` in one transaction, and marks the job succeeded with the Outcome it returns in the same transaction.
  // It throws JobCancelled, without running `work`, when the job is no longer current. Do the final write here.
  commit(work: () => Outcome): Outcome
}

export type JobHandler<P = unknown, M = Record<string, unknown>> = {
  // Returns the Outcome, or throws. Use ctx.commit for the final write so a cancelled job cannot persist anything.
  run(ctx: JobContext<P, M>): Promise<Outcome>
  // Runs synchronously inside the enqueue transaction, before the job is stored. Throw TripError to refuse the request.
  validate?(ctx: { db: DatabaseSync; tripId: string; memberId: string; payload: P }): void
  // Total attempts including the first. Default 3. Only JobFailure with retryable: true is run again.
  maxAttempts?: number
  // Milliseconds to wait before attempt n + 1. Default 1 s doubling up to 60 s.
  retryDelayMs?(attempt: number): number
  // Milliseconds before an attempt is abandoned as a retryable UPSTREAM_UNAVAILABLE. Default 120 000.
  timeoutMs?: number
  // Runs synchronously, in the transaction that marks the job failed, when the job ends without the handler cleaning up after
  // itself: a timeout on the last attempt, a restart while it ran with no attempts left, or any other error. This is where a
  // module undoes state it set while the job ran (for example a source marked "running"). It must be safe to repeat, since the
  // handler may already have done the same. A throw is reported through `onError`, never raised.
  onAbandoned?(event: { db: DatabaseSync; job: JobRecord; error: ApiError['error'] }): void
}

export class JobFailure extends Error {
  constructor(readonly code: string, message: string, readonly options: { retryable?: boolean; current?: ApiError['error']['current'] } = {}) {
    super(message)
  }
}

export class JobCancelled extends Error {
  constructor() {
    super('The job is no longer current.')
  }
}

export type EnqueueInput<P, M> = {
  tripId: string; memberId: string; kind: string; payload: P
  // Idempotency-Key from the request. Scoped to (trip, member). Omit to disable de-duplication.
  key?: string
  // Runs once, inside the transaction, when a new job is stored. The returned object becomes job.meta.
  beforeInsert?(): M
}

export type JobQueueOptions = {
  now?: () => number
  concurrency?: number
  pollMs?: number
  onError?: (error: unknown, job: JobRecord) => void
}

// Told to `onFinished` listeners once a job has reached a final state. `payload` is the caller's request.
export type JobFinished = {
  tripId: string; jobId: string; memberId: string; kind: string; payload: unknown
  status: 'succeeded' | 'failed' | 'cancelled'
}
export type JobFinishedListener = (event: JobFinished) => void | Promise<void>

type Row = Record<string, unknown>

const failedBecauseInterrupted: ApiError['error'] = {
  code: 'INTERNAL', message: 'The server restarted while this job was running and it has no attempts left.',
}

function rowToRecord(row: Row): JobRecord {
  return {
    id: String(row.id), tripId: String(row.trip_id), memberId: String(row.member_id), kind: String(row.kind),
    payload: JSON.parse(String(row.payload)), meta: JSON.parse(String(row.meta)),
    attempt: Number(row.attempt), maxAttempts: Number(row.max_attempts),
  }
}

function rowToJob(row: Row): Job {
  const id = String(row.id)
  switch (row.status) {
    case 'succeeded': return { id, status: 'succeeded', result: JSON.parse(String(row.result)) as Outcome }
    case 'failed': return { id, status: 'failed', error: JSON.parse(String(row.error)) as ApiError['error'] }
    default: return { id, status: row.status as 'queued' | 'running' | 'cancelled' }
  }
}

function backoff(attempt: number): number {
  return Math.min(60_000, 1000 * 2 ** (attempt - 1))
}

export class JobQueue {
  private readonly handlers = new Map<string, JobHandler<any, any>>()
  private readonly running = new Map<string, { controller: AbortController; attempt: number }>()
  private readonly now: () => number
  private readonly concurrency: number
  private readonly pollMs: number
  private readonly onError: (error: unknown, job: JobRecord) => void
  private timer: NodeJS.Timeout | null = null
  private stopping = false
  private pumping: Promise<void> | null = null
  private inflight = new Set<Promise<void>>()
  private readonly listeners = new Set<JobFinishedListener>()

  constructor(private readonly db: DatabaseSync, options: JobQueueOptions = {}) {
    migrate(db, [jobsMigration])
    this.now = options.now ?? Date.now
    this.concurrency = Math.max(1, options.concurrency ?? 2)
    this.pollMs = options.pollMs ?? 1000
    this.onError = options.onError ?? ((error, job) => console.error('Job %s (%s) failed:', job.id, job.kind, error))
  }

  // Registers the handler for one job kind. Registering a kind twice is a programming error.
  register<P = unknown, M = Record<string, unknown>>(kind: string, handler: JobHandler<P, M>): this {
    if (this.handlers.has(kind)) throw new Error('A handler is already registered for ' + kind + '.')
    this.handlers.set(kind, handler)
    return this
  }

  has(kind: string): boolean {
    return this.handlers.has(kind)
  }

  // Calls `listener` after a job succeeds, fails or is cancelled (not when it is queued again for a retry). It runs after the
  // job's own transaction has committed, so reading the job or the trip shows the final state. A listener that throws is
  // reported through `onError` and never affects the job. Returns a function that removes the listener.
  onFinished(listener: JobFinishedListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private announce(tripId: string, jobId: string, status: JobFinished['status']): void {
    if (!this.listeners.size) return
    const row = this.db.prepare('SELECT member_id, kind, payload FROM job_queue WHERE trip_id = ? AND id = ?').get(tripId, jobId)
    if (!row) return
    const record = rowToRecord({ ...row, id: jobId, trip_id: tripId, meta: '{}', attempt: 0, max_attempts: 0 })
    const event: JobFinished = { tripId, jobId, memberId: record.memberId, kind: record.kind, payload: record.payload, status }
    for (const listener of [...this.listeners]) {
      void Promise.resolve().then(() => listener(event)).catch(error => this.onError(error, record))
    }
  }

  // Stores a queued job and returns its reference. Safe to call inside a caller's transaction, so the request source,
  // the job and the operation receipt can commit together. Never runs the handler: the worker does.
  enqueue<P, M extends Record<string, unknown> = Record<string, unknown>>(input: EnqueueInput<P, M>): JobRef {
    const handler = this.handlers.get(input.kind)
    if (!handler) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This command is not available on this server yet.')
    const ref = transaction<JobRef>(this.db, () => {
      const fingerprint = canonical({ kind: input.kind, payload: input.payload })
      if (input.key !== undefined) {
        const previous = this.db.prepare('SELECT id, fingerprint FROM job_queue WHERE trip_id = ? AND member_id = ? AND idem_key = ?')
          .get(input.tripId, input.memberId, input.key)
        if (previous) {
          if (previous.fingerprint !== fingerprint) {
            throw new TripError(409, 'KEY_REUSED', 'This key was already used for a different command.')
          }
          return { jobId: String(previous.id) }
        }
      }
      handler.validate?.({ db: this.db, tripId: input.tripId, memberId: input.memberId, payload: input.payload })
      const meta = input.beforeInsert?.() ?? {}
      const id = randomUUID()
      const at = this.now()
      this.db.prepare(`INSERT INTO job_queue (trip_id, id, member_id, kind, payload, meta, idem_key, fingerprint,
        status, attempt, max_attempts, run_after, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?)`)
        .run(input.tripId, id, input.memberId, input.kind, JSON.stringify(input.payload), JSON.stringify(meta),
          input.key ?? null, fingerprint, handler.maxAttempts ?? 3, at, at, at)
      return { jobId: id }
    })
    // After a surrounding transaction commits, the worker's next tick sees the row.
    this.wake()
    return ref
  }

  get(tripId: string, jobId: string): Job | null {
    const row = this.db.prepare('SELECT id, status, result, error FROM job_queue WHERE trip_id = ? AND id = ?').get(tripId, jobId)
    return row ? rowToJob(row) : null
  }

  // Cancels a queued or running job. A running handler is aborted and cannot commit. Returns false when it was already finished.
  cancel(tripId: string, jobId: string): boolean {
    return this.cancelWhere('trip_id = ? AND id = ?', [tripId, jobId]) > 0
  }

  // Cancels every unfinished job of a trip, optionally only some kinds. Used when collection pauses.
  cancelTrip(tripId: string, kinds?: string[]): number {
    if (kinds && !kinds.length) return 0
    const filter = kinds ? ' AND kind IN (' + kinds.map(() => '?').join(',') + ')' : ''
    return this.cancelWhere('trip_id = ?' + filter, [tripId, ...(kinds ?? [])])
  }

  private cancelWhere(where: string, params: string[]): number {
    const rows = transaction(this.db, () => {
      const found = this.db.prepare(`SELECT trip_id, id FROM job_queue WHERE ${where} AND status IN ('queued', 'running')`).all(...params)
      for (const row of found) {
        this.db.prepare(`UPDATE job_queue SET status = 'cancelled', updated_at = ? WHERE trip_id = ? AND id = ?`)
          .run(this.now(), row.trip_id, row.id)
        this.running.get(this.runKey(String(row.trip_id), String(row.id)))?.controller.abort(new JobCancelled())
      }
      return found
    })
    // A surrounding transaction may still be open, but the cancellation is visible to listeners that read afterwards.
    for (const row of rows) this.announce(String(row.trip_id), String(row.id), 'cancelled')
    return rows.length
  }

  // Puts a failed or cancelled job back in the queue with a fresh attempt count. Returns false for any other state.
  retry(tripId: string, jobId: string): boolean {
    const changed = this.db.prepare(`UPDATE job_queue SET status = 'queued', attempt = 0, error = NULL, result = NULL,
      run_after = ?, updated_at = ? WHERE trip_id = ? AND id = ? AND status IN ('failed', 'cancelled')`)
      .run(this.now(), this.now(), tripId, jobId).changes
    if (changed) this.wake()
    return changed > 0
  }

  // Run once when the process starts. A job still marked running was interrupted by a crash or restart:
  // it goes back to the queue if it has attempts left and fails otherwise.
  recover(): { requeued: number; failed: number } {
    return transaction(this.db, () => {
      const at = this.now()
      const interrupted = this.db.prepare(`SELECT * FROM job_queue WHERE status = 'running' AND attempt >= max_attempts`).all()
      const failed = this.db.prepare(`UPDATE job_queue SET status = 'failed', error = ?, updated_at = ?
        WHERE status = 'running' AND attempt >= max_attempts`).run(JSON.stringify(failedBecauseInterrupted), at).changes
      for (const row of interrupted) {
        this.abandoned(rowToRecord(row), failedBecauseInterrupted)
        this.announce(String(row.trip_id), String(row.id), 'failed')
      }
      const requeued = this.db.prepare(`UPDATE job_queue SET status = 'queued', run_after = ?, updated_at = ?
        WHERE status = 'running'`).run(at, at).changes
      return { requeued: Number(requeued), failed: Number(failed) }
    })
  }

  // Recovers interrupted jobs and starts polling.
  start(): void {
    if (this.timer) return
    this.stopping = false
    this.recover()
    this.timer = setInterval(() => this.wake(), this.pollMs)
    this.timer.unref()
    this.wake()
  }

  // Stops claiming work, aborts running handlers and waits for them. Their jobs return to the queue.
  async stop(): Promise<void> {
    this.stopping = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const entry of this.running.values()) entry.controller.abort(new Error('shutdown'))
    await Promise.allSettled([...this.inflight])
    await this.pumping
  }

  // Runs ready jobs until none is ready or running. Retries scheduled in the future are not waited for. Tests use this.
  async drain(): Promise<void> {
    for (;;) {
      await this.pump()
      if (this.inflight.size) {
        await Promise.allSettled([...this.inflight])
        continue
      }
      const kinds = [...this.handlers.keys()]
      const ready = kinds.length && this.db.prepare(`SELECT 1 FROM job_queue WHERE status = 'queued' AND run_after <= ?
        AND kind IN (${kinds.map(() => '?').join(',')})`).get(this.now(), ...kinds)
      if (!ready) return
    }
  }

  private wake(): void {
    // Without start(), nothing runs until drain() is called.
    if (this.stopping || !this.timer || !this.handlers.size) return
    setImmediate(() => { void this.pump() })
  }

  private pump(): Promise<void> {
    if (!this.pumping) {
      this.pumping = Promise.resolve().then(() => this.claimAndRun()).finally(() => { this.pumping = null })
    }
    return this.pumping
  }

  private claimAndRun(): void {
    while (!this.stopping && this.running.size < this.concurrency) {
      const row = this.claim()
      if (!row) return
      const record = rowToRecord(row)
      const task = this.execute(record).catch(error => this.onError(error, record)).finally(() => this.inflight.delete(task))
      this.inflight.add(task)
    }
  }

  private claim(): Row | undefined {
    const kinds = [...this.handlers.keys()]
    return transaction(this.db, () => {
      const row = this.db.prepare(`SELECT trip_id, id FROM job_queue WHERE status = 'queued' AND run_after <= ?
        AND kind IN (${kinds.map(() => '?').join(',')}) ORDER BY run_after, created_at LIMIT 1`).get(this.now(), ...kinds)
      if (!row) return undefined
      return this.db.prepare(`UPDATE job_queue SET status = 'running', attempt = attempt + 1, updated_at = ?
        WHERE trip_id = ? AND id = ? RETURNING *`).get(this.now(), row.trip_id, row.id)
    })
  }

  private runKey(tripId: string, id: string): string {
    return tripId + '\u0000' + id
  }

  private current(record: JobRecord): boolean {
    return Boolean(this.db.prepare(`SELECT 1 FROM job_queue WHERE trip_id = ? AND id = ? AND status = 'running' AND attempt = ?`)
      .get(record.tripId, record.id, record.attempt))
  }

  private async execute(record: JobRecord): Promise<void> {
    const handler = this.handlers.get(record.kind)!
    const controller = new AbortController()
    const key = this.runKey(record.tripId, record.id)
    this.running.set(key, { controller, attempt: record.attempt })
    let finished = false
    const ctx: JobContext = {
      job: record, db: this.db, signal: controller.signal,
      isCurrent: () => !controller.signal.aborted && this.current(record),
      commit: work => transaction(this.db, () => {
        if (controller.signal.aborted || !this.current(record)) throw new JobCancelled()
        const outcome = work()
        this.db.prepare(`UPDATE job_queue SET status = 'succeeded', result = ?, error = NULL, updated_at = ?
          WHERE trip_id = ? AND id = ? AND status = 'running' AND attempt = ?`)
          .run(JSON.stringify(outcome), this.now(), record.tripId, record.id, record.attempt)
        finished = true
        return outcome
      }),
    }
    const timeoutMs = handler.timeoutMs ?? 120_000
    let timer: NodeJS.Timeout | undefined
    try {
      const outcome = await Promise.race([
        handler.run(ctx),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            const failure = new JobFailure('UPSTREAM_UNAVAILABLE', 'The job timed out.', { retryable: true })
            controller.abort(failure)
            reject(failure)
          }, timeoutMs)
        }),
      ])
      if (!finished) {
        // A handler that returns without ctx.commit still cannot overwrite a cancelled or newer attempt.
        this.settle(record, `status = 'succeeded', result = ?, error = NULL`, [JSON.stringify(outcome)])
      }
    } catch (error) {
      if (finished) throw error
      this.fail(record, handler, error, controller.signal)
    } finally {
      clearTimeout(timer)
      this.running.delete(key)
      // Succeeded and failed end here. A job that is queued again for a retry or a restart is not finished, and cancel announces itself.
      const status = this.db.prepare('SELECT status FROM job_queue WHERE trip_id = ? AND id = ?').get(record.tripId, record.id)?.status
      if (status === 'succeeded' || status === 'failed') this.announce(record.tripId, record.id, status)
    }
  }

  private settle(record: JobRecord, set: string, params: unknown[]): boolean {
    return this.db.prepare(`UPDATE job_queue SET ${set}, updated_at = ? WHERE trip_id = ? AND id = ? AND status = 'running' AND attempt = ?`)
      .run(...params as string[], this.now(), record.tripId, record.id, record.attempt).changes > 0
  }

  private abandoned(record: JobRecord, error: ApiError['error']): void {
    try {
      this.handlers.get(record.kind)?.onAbandoned?.({ db: this.db, job: record, error })
    } catch (hookError) {
      this.onError(hookError, record)
    }
  }

  private fail(record: JobRecord, handler: JobHandler, error: unknown, signal: AbortSignal): void {
    if (error instanceof JobCancelled || (signal.aborted && signal.reason instanceof JobCancelled)) return
    if (this.stopping && signal.aborted) {
      // Shutdown is not the job's fault: give the attempt back.
      this.settle(record, `status = 'queued', attempt = attempt - 1, run_after = ${this.now()}`, [])
      return
    }
    if (error instanceof JobFailure && error.options.retryable && record.attempt < record.maxAttempts) {
      const delay = (handler.retryDelayMs ?? backoff)(record.attempt)
      this.settle(record, `status = 'queued', run_after = ?`, [this.now() + delay])
      return
    }
    let detail: ApiError['error']
    if (error instanceof JobFailure) {
      detail = { code: error.code, message: error.message, ...(error.options.current && { current: error.options.current }) }
    } else if (error instanceof TripError) {
      detail = error.body().error
    } else {
      this.onError(error, record)
      detail = { code: 'INTERNAL', message: 'The trip server could not complete the job.' }
    }
    transaction(this.db, () => {
      if (this.settle(record, `status = 'failed', error = ?`, [JSON.stringify(detail)])) this.abandoned(record, detail)
    })
  }
}

export function createJobQueue(db: DatabaseSync, options?: JobQueueOptions): JobQueue {
  return new JobQueue(db, options)
}
