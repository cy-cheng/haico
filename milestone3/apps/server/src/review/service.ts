import type { DatabaseSync } from 'node:sqlite'
import type { AcceptedPlan, ApiError, Base, Command, ExitCommand, JobRef, Proposal, SyncCommand, TripExit, TripView, VersionSummary } from '@waymark/contracts'
import { migrate, readTrip, saveTrip, transaction } from '../db/index.js'
import { pauseCollection, startCollection, type JobCanceller } from '../memory/collect.js'
import { applyMemoryEdit } from '../memory/edit.js'
import { applyAdmin, deleteTrip, refuseWhenArchived } from '../trip/admin.js'
import { requireOrganizer } from '../trip/roles.js'
import { applyUpdateTrip } from '../trip/update.js'

export class TripError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly current?: Base, readonly details?: ApiError['error']['details']) {
    super(message)
  }

  body(): ApiError {
    return { error: { code: this.code, message: this.message, ...(this.current && { current: this.current }), ...(this.details && { details: this.details }) } }
  }
}

export function setupReview(db: DatabaseSync): void {
  migrate(db, [{ id: 'review-v1', sql: `
    CREATE TABLE review_proposals (
      trip_id TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (trip_id, id)
    );
    CREATE TABLE review_versions (
      trip_id TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (trip_id, version)
    );
    CREATE TABLE review_operations (
      trip_id TEXT NOT NULL, member_id TEXT NOT NULL, key TEXT NOT NULL,
      command TEXT NOT NULL, response TEXT NOT NULL,
      PRIMARY KEY (trip_id, member_id, key)
    );
  ` }, { id: 'review-manual-jobs-v1', sql: `
    CREATE TABLE review_jobs (
      trip_id TEXT NOT NULL REFERENCES trips(id), id TEXT NOT NULL,
      source_id TEXT NOT NULL, payload TEXT NOT NULL CHECK (json_valid(payload)),
      PRIMARY KEY (trip_id, id)
    ) STRICT;
  ` }, { id: 'review-version-meta-v1', sql: `
    ALTER TABLE review_versions ADD COLUMN accepted_at TEXT;
    ALTER TABLE review_versions ADD COLUMN accepted_by TEXT;
    ALTER TABLE review_versions ADD COLUMN differences TEXT;
  ` }])
}

export function memberTrip(db: DatabaseSync, tripId: string, memberId: string): TripView {
  const trip = readTrip(db, tripId)
  if (!trip) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
  if (!trip.members.some(member => member.id === memberId)) {
    throw new TripError(403, 'FORBIDDEN', 'You are not a member of this trip.')
  }
  return trip
}

export function storeProposal(db: DatabaseSync, tripId: string, proposal: Proposal): void {
  db.prepare(`INSERT INTO review_proposals VALUES (?, ?, ?)
    ON CONFLICT(trip_id, id) DO UPDATE SET payload = excluded.payload`)
    .run(tripId, proposal.id, JSON.stringify(proposal))
}

export function getProposal(db: DatabaseSync, view: TripView, id: string): Proposal {
  const pending = view.pending.find(proposal => proposal.id === id)
  if (pending) return pending
  const row = db.prepare('SELECT payload FROM review_proposals WHERE trip_id = ? AND id = ?').get(view.trip.id, id)
  if (!row) throw new TripError(404, 'NOT_FOUND', 'Proposal not found.')
  return JSON.parse(String(row.payload)) as Proposal
}

export function archiveAccepted(db: DatabaseSync, view: TripView): void {
  if (!view.accepted) return
  db.prepare(`INSERT INTO review_versions (trip_id, version, payload) VALUES (?, ?, ?)
    ON CONFLICT(trip_id, version) DO UPDATE SET payload = excluded.payload`)
    .run(view.trip.id, view.accepted.version, JSON.stringify(view.accepted))
}

// Who made a version the accepted one, when, and what it changed. Written once, when the version is created.
export function recordVersionMeta(db: DatabaseSync, tripId: string, version: number, meta: { by?: string; differences: string[] }, at = new Date()): void {
  db.prepare('UPDATE review_versions SET accepted_at = ?, accepted_by = ?, differences = ? WHERE trip_id = ? AND version = ?')
    .run(at.toISOString(), meta.by ?? null, JSON.stringify(meta.differences), tripId, version)
}

// Every stored version, newest first. A version made before history was recorded has no time, author or differences.
export function listVersions(db: DatabaseSync, view: TripView): VersionSummary[] {
  const rows = db.prepare('SELECT payload, accepted_at, accepted_by, differences FROM review_versions WHERE trip_id = ? ORDER BY version DESC')
    .all(view.trip.id)
  const versions = rows.map((row): VersionSummary => {
    const plan = JSON.parse(String(row.payload)) as AcceptedPlan
    return {
      version: plan.version,
      ...(row.accepted_at && { acceptedAt: String(row.accepted_at) }), ...(row.accepted_by && { acceptedBy: String(row.accepted_by) }),
      differences: row.differences ? JSON.parse(String(row.differences)) as string[] : [],
      confirmedBy: plan.confirmedBy, current: plan.version === view.accepted?.version,
    }
  })
  // The first version is stored only once something replaces it, so the current one may not be a row yet.
  if (view.accepted && !versions.some(item => item.version === view.accepted!.version)) {
    versions.unshift({ version: view.accepted.version, differences: [], confirmedBy: view.accepted.confirmedBy, current: true })
  }
  return versions
}

export function getAccepted(db: DatabaseSync, view: TripView, version: number): AcceptedPlan {
  if (view.accepted?.version === version) return view.accepted
  const row = db.prepare('SELECT payload FROM review_versions WHERE trip_id = ? AND version = ?').get(view.trip.id, version)
  if (!row) throw new TripError(404, 'NOT_FOUND', 'Accepted version not found.')
  return JSON.parse(String(row.payload)) as AcceptedPlan
}

function base(view: TripView): Base {
  return { planVersion: view.accepted?.version ?? 0, memoryRevision: view.memory.revision }
}

function stale(view: TripView): never {
  throw new TripError(409, 'STALE_BASE', 'Refresh this trip and review the new version.', base(view))
}

export function requireBase(view: TripView, expected: Base): void {
  const current = base(view)
  if (expected.planVersion !== current.planVersion || expected.memoryRevision !== current.memoryRevision) stale(view)
}

export function closeOutdatedProposals(db: DatabaseSync, view: TripView, appliedId?: string): void {
  const current = base(view)
  view.pending = view.pending.filter(proposal => {
    if (proposal.id === appliedId) return false
    if (proposal.base.planVersion === current.planVersion && proposal.base.memoryRevision === current.memoryRevision) return true
    storeProposal(db, view.trip.id, { ...proposal, status: 'stale' })
    return false
  })
}

export function pendingProposal(db: DatabaseSync, view: TripView, id: string): Proposal {
  const proposal = getProposal(db, view, id)
  if (proposal.status === 'stale') stale(view)
  if (proposal.status !== 'pending') throw new TripError(409, 'ALREADY_DECIDED', 'This proposal has already been closed.', base(view))
  return proposal
}

// The group is trusted as one: any member applies a change or keeps the original, and nobody waits for the others (user study: waiting
// for everyone's confirmation made changes feel stuck). A trip stored with the old `organizer` policy is treated the same way.
export function decide(db: DatabaseSync, view: TripView, id: string, action: 'apply' | 'reject', memberId: string): void {
  const proposal = pendingProposal(db, view, id)
  if (action === 'apply') {
    requireBase(view, proposal.base)
    archiveAccepted(db, view)
    view.accepted = { version: proposal.base.planVersion + 1, itinerary: proposal.preview, confirmedBy: [] }
    if (proposal.travel) {
      view.trip = { ...view.trip, details: { cities: [], stay: null, flights: null, pace: [], ...view.trip.details, transport: proposal.travel } }
    }
    closeOutdatedProposals(db, view, id)
    archiveAccepted(db, view)
    recordVersionMeta(db, view.trip.id, view.accepted.version, { by: memberId, differences: proposal.differences })
  } else {
    view.pending = view.pending.filter(other => other.id !== id)
  }
  storeProposal(db, view.trip.id, { ...proposal, status: action === 'apply' ? 'accepted' : 'rejected' })
}

// Callers pass validated commands. Normalized JSON makes retries insensitive to field order.
function commandFingerprint(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(commandFingerprint).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => JSON.stringify(key) + ':' + commandFingerprint(item)).join(',') + '}'
  }
  return JSON.stringify(value)
}

export function runOperation<T extends TripView | JobRef>(
  db: DatabaseSync, tripId: string, memberId: string, key: string, command: Command, apply: (view: TripView) => T,
): T {
  return transaction<TripView | JobRef>(db, () => {
    const view = memberTrip(db, tripId, memberId)
    const signature = commandFingerprint(command)
    const previous = db.prepare('SELECT command, response FROM review_operations WHERE trip_id = ? AND member_id = ? AND key = ?')
      .get(tripId, memberId, key)
    if (previous) {
      if (previous.command !== signature) throw new TripError(409, 'KEY_REUSED', 'This key was already used for a different command.')
      return JSON.parse(String(previous.response)) as TripView | JobRef
    }
    refuseWhenArchived(view, command.kind)
    const response = apply(view)
    saveTrip(db, view)
    db.prepare('INSERT INTO review_operations VALUES (?, ?, ?, ?, ?)').run(tripId, memberId, key, signature, JSON.stringify(response))
    return response
  }) as T
}

// `queue` lets pause and collect cancel the unfinished import jobs inside the same transaction as the state change.
export function runCommand(
  db: DatabaseSync, tripId: string, memberId: string, key: string, command: SyncCommand | Extract<ExitCommand, { kind: 'leave_trip' }>, queue?: JobCanceller,
): TripView {
  return runOperation(db, tripId, memberId, key, command, view => {
    switch (command.kind) {
      case 'decide': decide(db, view, command.proposalId, command.action, memberId); break
      case 'confirm':
      case 'unconfirm': {
        if (!view.accepted || view.accepted.version !== command.planVersion) stale(view)
        const confirmed = new Set(view.accepted.confirmedBy)
        if (command.kind === 'confirm') confirmed.add(memberId)
        else confirmed.delete(memberId)
        view.accepted.confirmedBy = [...confirmed]
        archiveAccepted(db, view)
        break
      }
      case 'pause':
        pauseCollection(view, queue)
        break
      case 'collect':
        startCollection(db, view, command.scope, queue)
        break
      case 'edit_memory':
        applyMemoryEdit(db, view, memberId, command.memoryRevision, command.edit)
        if (view.memory.revision !== command.memoryRevision) closeOutdatedProposals(db, view)
        break
      case 'update_trip': {
        const { kind: _kind, ...patch } = command
        if (patch.applyPolicy !== undefined) requireOrganizer(view, memberId, 'change who can apply changes')
        applyUpdateTrip(db, view, patch, memberId)
        break
      }
      case 'transfer_organizer':
      case 'remove_member':
      case 'rotate_invite':
      case 'archive_trip':
      case 'unarchive_trip':
      case 'leave_trip':
        applyAdmin(db, view, memberId, command, queue)
        break
      default:
        throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This command is not available in the local preview.')
    }
    return view
  })
}

// `leave_trip` and `delete_trip`: afterwards the caller can no longer read the trip, so the answer says only what happened. A leave goes
// through the same receipt as any command; a delete removes the receipts with the trip, so a repeat of it finds no trip (404).
export function runExit(
  db: DatabaseSync, tripId: string, memberId: string, key: string, command: ExitCommand, queue?: JobCanceller,
): TripExit {
  if (command.kind === 'leave_trip') {
    runCommand(db, tripId, memberId, key, command, queue)
    return { tripId, exit: 'left' }
  }
  deleteTrip(db, memberId, tripId, command.confirmName, queue)
  return { tripId, exit: 'deleted' }
}
