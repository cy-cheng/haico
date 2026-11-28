# Durable jobs

`JobQueue` stores background work in the SQLite table `job_queue`, so a job survives a restart. The HTTP layer accepts a command, stores the job and answers `202 {jobId}`. A worker in the same process runs it. `GET /api/v1/trips/{t}/jobs/{j}` reads the job as the contract's `Job`.

States are the contract's: `queued`, `running`, `succeeded` (with an `Outcome`), `failed` (with an `ApiError['error']`) and `cancelled`.

## Plug in a handler

Register one handler per job kind in `apps/server/src/index.ts` before `queue.start()`. Today `memory.register()` adds `ingest`, `retry_import` and `summarize`, and `registerPlanner(queue, planner)` adds `plan.draft`, `plan.revise` and `answer`. Each is registered only when its provider keys are set, so `GET /api/v1/capabilities` follows `queue.has(kind)`. These commands become jobs, and answer 422 `UNSUPPORTED_COMMAND` while no handler exists for their kind:

| Command | Job kind | `job.payload` | `job.meta` |
|---|---|---|---|
| `plan` with `request.kind` `draft` | `plan.draft` | the command | `{ requestSourceId }` (the stored app request source) |
| `plan` with `request.kind` `revise` | `plan.revise` | the command | `{ requestSourceId }` |
| `answer` | `answer` | the command | `{ requestSourceId }` |
| `summarize` | `summarize` | the command | `{ requestSourceId: null }` |
| `retry_import` | `retry_import` | the command | `{ requestSourceId: null }` |

Before the job is stored, the server has checked membership, `base` against the current version, and `replacesProposalId` for plans. The request source is already saved in `memory.sources`. A module can add its own kinds. `memory/` does so for `ingest`: `queue.enqueue({ tripId, memberId, kind: 'ingest', payload, key, beforeInsert })`.

```ts
import type { Outcome } from '@waymark/contracts'
import { JobFailure, type JobHandler } from './jobs/index.js'
import type { PlanCommand } from './trip/service.js'

const planDraft: JobHandler<PlanCommand, { requestSourceId: string }> = {
  maxAttempts: 3,                       // total tries; default 3
  timeoutMs: 60_000,                    // default 120 000
  validate({ db, tripId, memberId, payload }) {
    // Optional. Runs inside the enqueue transaction. Throw TripError to refuse the request.
  },
  async run(ctx) {
    const { job, db, signal } = ctx     // job.payload, job.meta, job.attempt, job.tripId, job.memberId
    // Do slow work first, outside any transaction. Pass `signal` to fetch.
    const draft = await generate(job.payload, signal)
    if (!draft) throw new JobFailure('UPSTREAM_UNAVAILABLE', 'The model did not answer.', { retryable: true })
    // Do the final write here. commit() checks that the job was not cancelled and has not been superseded, runs the
    // callback in one transaction, and marks the job succeeded with the Outcome in that same transaction.
    return ctx.commit((): Outcome => {
      const proposal = saveProposal(db, job.tripId, draft)
      return { kind: 'proposal', proposalId: proposal.id }
    })
  },
}
queue.register('plan.draft', planDraft)
```

## What the queue does

- **Idempotency.** `enqueue` fingerprints `{kind, payload}` with key-sorted JSON. The same `(trip, member, key)` with the same fingerprint returns the same `jobId`. The same key with different content throws 409 `KEY_REUSED`. A retried request does not run `validate` or `beforeInsert` again.
- **Failures.** A thrown `JobFailure(code, message, { retryable, current })` ends the job with that error. With `retryable: true` and attempts left, the job waits `retryDelayMs(attempt)` (default 1 s doubling to 60 s) and runs again. A `TripError` fails with its body (use it for `STALE_BASE`, `INFEASIBLE`). Any other exception fails as `INTERNAL` without leaking its message. A handler that outlives `timeoutMs` counts as a retryable `UPSTREAM_UNAVAILABLE`. A `TripError` or `JobFailure` thrown from `validate` runs inside the HTTP request, so the client gets its status (for example 422 or 409) and no job is stored.
- **Cleanup.** An optional `onAbandoned({ db, job, error })` runs in the transaction that marks the job failed when the handler could not clean up after itself: a timeout on the last attempt, a restart with no attempts left, or an unexpected error. `memory/import.ts` uses it so an import never stays `running`. It must be safe to repeat; a throw goes to `onError`.
- **Cancel.** `queue.cancel(tripId, jobId)` and `queue.cancelTrip(tripId, kinds?)` mark queued and running jobs `cancelled`. A running handler's `signal` aborts. Its late `ctx.commit` throws `JobCancelled` and writes nothing, so call `cancelTrip` when collection pauses. Handlers that write without `commit` must check `ctx.isCurrent()` first.
- **Retry.** `queue.retry(tripId, jobId)` requeues a failed or cancelled job with a fresh attempt count.
- **Restart.** `queue.start()` first calls `recover()`: a job left `running` goes back to `queued` if it has attempts left and otherwise fails with `INTERNAL`. `queue.stop()` aborts running handlers and returns their jobs to the queue without using an attempt. Handlers must therefore be safe to run twice, which `commit` makes easy: nothing persists until the last step.
- **Tests.** Build the queue on an in-memory database, register a handler and call `await queue.drain()`; nothing runs in the background until `start()`.

## Finished-job events

`queue.onFinished(listener)` calls `listener({ tripId, jobId, memberId, kind, payload, status })` once a job has succeeded, failed or been cancelled (including a job that was interrupted and has no attempts left at `recover()`). It is not called when a job waits for a retry or goes back to the queue on shutdown. The listener runs after the job's transaction committed, so reading the job or the trip shows the final state. A listener that throws goes to `onError` and never changes the job. It returns an unsubscribe function. The events are in memory: a listener that must not miss one across a restart (the Discord bot does) records what it handled and rescans finished jobs on start.
