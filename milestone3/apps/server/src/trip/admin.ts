import type { DatabaseSync } from 'node:sqlite'
import type { ExitCommand, SyncCommand, TripView } from '@waymark/contracts'
import { deleteChat } from '../chat/index.js'
import { transaction } from '../db/index.js'
import { cancelInFlight, type JobCanceller } from '../memory/collect.js'
import { archiveAccepted, memberTrip, storeProposal, TripError } from '../review/service.js'
import { rotateInvite } from './invite.js'
import { isOrganizer, requireOrganizer } from './roles.js'

// Roles, leaving and removal, the invite token, and archiving. Each function changes the view it is given inside the command's transaction;
// the caller saves it. (`delete_trip` is the exception: nothing is left to save, see `deleteTrip`.)

// The commands an archived trip still accepts: taking it out of the archive, deleting it, and a member leaving. Everything else is refused
// with 409 TRIP_ARCHIVED (the sync commands in `runOperation`, the background ones in the trip service).
export const archivedAllows: ReadonlySet<string> = new Set(['unarchive_trip', 'archive_trip', 'delete_trip', 'leave_trip'])

export function refuseWhenArchived(view: Pick<TripView, 'trip'>, kind: string): void {
  if (view.trip.archived && !archivedAllows.has(kind)) {
    throw new TripError(409, 'TRIP_ARCHIVED', 'This trip is archived, so it is read-only. The organizer can restore it from the archive.')
  }
}

function target(view: TripView, memberId: string) {
  const member = view.members.find(item => item.id === memberId)
  if (!member) throw new TripError(404, 'NOT_FOUND', 'That person is not a member of this trip.')
  return member
}

// The person stops being a member. Their votes, notes, messages and split groups keep their id; `formerMembers` keeps the name so the app can
// still show who they were. They no longer count as having confirmed the accepted itinerary.
function dropMember(db: DatabaseSync, view: TripView, memberId: string): void {
  const member = target(view, memberId)
  view.members = view.members.filter(item => item.id !== memberId)
  view.formerMembers = [...(view.formerMembers ?? []).filter(item => item.id !== memberId), { id: member.id, name: member.name }]
  if (view.accepted?.confirmedBy.includes(memberId)) {
    view.accepted.confirmedBy = view.accepted.confirmedBy.filter(id => id !== memberId)
    archiveAccepted(db, view)
  }
}

type AdminCommand = Extract<SyncCommand, { kind: 'transfer_organizer' | 'remove_member' | 'rotate_invite' | 'archive_trip' | 'unarchive_trip' }>
  | Extract<ExitCommand, { kind: 'leave_trip' }>

export function applyAdmin(db: DatabaseSync, view: TripView, memberId: string, command: AdminCommand, queue?: JobCanceller): void {
  switch (command.kind) {
    case 'transfer_organizer': {
      requireOrganizer(view, memberId, 'hand the organizer role to someone else')
      target(view, command.memberId)
      if (command.memberId === memberId) throw new TripError(422, 'INVALID_INPUT', 'You are already the organizer. Choose another member.')
      view.trip.organizerId = command.memberId
      return
    }
    case 'remove_member': {
      requireOrganizer(view, memberId, 'remove a member')
      if (command.memberId === memberId) throw new TripError(422, 'INVALID_INPUT', 'You cannot remove yourself. Use leave_trip instead.')
      dropMember(db, view, command.memberId)
      // The removed person still holds the link they joined with. A new token makes sure that link cannot bring them back.
      rotateInvite(db, view.trip.id)
      return
    }
    case 'leave_trip': {
      if (view.members.length === 1) {
        throw new TripError(409, 'LAST_MEMBER', 'You are the only member. Archive or delete the trip instead of leaving it.')
      }
      if (isOrganizer(view, memberId)) {
        throw new TripError(409, 'ORGANIZER_MUST_TRANSFER', 'Hand the organizer role to another member before you leave.')
      }
      dropMember(db, view, memberId)
      return
    }
    case 'rotate_invite':
      requireOrganizer(view, memberId, 'replace the invite link')
      rotateInvite(db, view.trip.id)
      return
    case 'archive_trip': {
      requireOrganizer(view, memberId, 'archive the trip')
      if (view.trip.archived) return
      // Nothing waits on the group any more: collection stops, unfinished jobs are cancelled and pending changes are closed as out of date.
      cancelInFlight(view, queue)
      if (view.collection === 'active') view.collection = 'paused'
      queue?.cancelTrip(view.trip.id)
      for (const proposal of view.pending) storeProposal(db, view.trip.id, { ...proposal, status: 'stale' })
      view.pending = []
      view.trip.archived = true
      return
    }
    case 'unarchive_trip': {
      requireOrganizer(view, memberId, 'restore the trip from the archive')
      if (!view.trip.archived) return
      if (db.prepare('SELECT 1 FROM trips WHERE channel_id = ? AND id != ?').get(view.trip.channelId, view.trip.id)) {
        throw new TripError(409, 'CHANNEL_ALREADY_BOUND', 'Another trip now uses this Discord channel. Archive or delete that trip first, then restore this one.')
      }
      delete view.trip.archived
      return
    }
  }
}

// Tables with a trip_id column that are cleared when a trip is deleted, children of `trips` first. Tables that may not exist in this
// database (the Discord bookkeeping is created only when the bot connects) are skipped.
const tripTables = [
  'review_jobs', 'job_queue', 'review_proposals', 'review_versions', 'review_operations', 'trip_operations', 'memory_collections', 'memory_sources',
  'memory_places', 'memory_aliases', 'route_options', 'provider_attempts', 'discord_cards', 'discord_reviews', 'discord_dialogs', 'discord_welcomes', 'trip_invites',
]

function exists(db: DatabaseSync, table: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table))
}

// Erases a trip and everything that belongs to it: the snapshot with its memory, collected message text and media, proposals, versions,
// jobs, route options, the chat, the invite, the Discord card bindings and the usage rows. Usage is deleted rather than anonymised: the
// rows are per trip and say what a trip cost, and the provider's own billing is the record that outlives it. The Discord channel is free again.
export function deleteTrip(db: DatabaseSync, memberId: string, tripId: string, confirmName: string, queue?: JobCanceller): void {
  transaction(db, () => {
    const view = memberTrip(db, tripId, memberId)
    requireOrganizer(view, memberId, 'delete the trip')
    if (confirmName.trim() !== view.trip.name) {
      throw new TripError(422, 'INVALID_INPUT', 'Type the trip’s name exactly to confirm that you want to delete it.')
    }
    queue?.cancelTrip(tripId)
    // A message the bot posted about a job is remembered by job id alone.
    if (exists(db, 'discord_job_posts')) {
      db.prepare(`DELETE FROM discord_job_posts WHERE job_id IN (SELECT id FROM job_queue WHERE trip_id = ?)
        OR job_id IN (SELECT job_id FROM discord_cards WHERE trip_id = ? AND job_id IS NOT NULL)`).run(tripId, tripId)
    }
    for (const table of tripTables) if (exists(db, table)) db.prepare(`DELETE FROM ${table} WHERE trip_id = ?`).run(tripId)
    deleteChat(db, tripId)
    db.prepare('DELETE FROM trips WHERE id = ?').run(tripId)
  })
}
