import type { DatabaseSync } from 'node:sqlite'
import type { ReadScope, TripView } from '@waymark/contracts'
import { recordEpoch, sameScope } from './scope.js'

// The part of JobQueue that collection needs. Declared here so review/service.ts does not import the queue.
export type JobCanceller = { cancelTrip(tripId: string, kinds?: string[]): number }

// Job kinds that read collected messages. Pause and a scope change cancel them.
export const ingestionKinds = ['ingest', 'retry_import', 'summarize']

export function cancelInFlight(view: TripView, queue: JobCanceller | undefined): void {
  queue?.cancelTrip(view.trip.id, ingestionKinds)
  for (const source of view.memory.sources) {
    const state = source.importState
    if (state && (state.status === 'queued' || state.status === 'running')) {
      source.importState = { status: 'cancelled', jobId: state.jobId }
    }
  }
}

/**
 * `collect`: the first call turns collection on, a call after a pause resumes it. Each start or resume begins a new epoch,
 * so a result computed in an older epoch can no longer be written. Repeating the same scope while already active changes
 * nothing. Changing the scope while active also starts a new epoch, and the jobs of the old one are cancelled.
 */
export function startCollection(db: DatabaseSync, view: TripView, scope: ReadScope, queue?: JobCanceller, now = Date.now()): void {
  if (view.collection === 'active') {
    if (sameScope(view.scope, scope)) return
    cancelInFlight(view, queue)
  }
  view.collection = 'active'
  view.epoch += 1
  view.scope = scope
  recordEpoch(db, view.trip.id, view.epoch, scope, now)
}

/** `pause`: stops ingestion, cancels unfinished import and summarize jobs and marks their sources cancelled. */
export function pauseCollection(view: TripView, queue?: JobCanceller): void {
  cancelInFlight(view, queue)
  view.collection = 'paused'
}
