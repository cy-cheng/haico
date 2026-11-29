import type { DatabaseSync } from 'node:sqlite'
import type { TripInfo, TripView } from '@waymark/contracts'
import { latestChat } from '../chat/index.js'
import { TripError } from '../review/service.js'
import { ensureInvite } from './invite.js'

// The organizer is stored on the trip once the role has moved (`transfer_organizer`). Until then, and for every trip stored before roles
// existed, it is the creator.
export function organizerId(view: Pick<TripView, 'trip'>): string | undefined {
  return view.trip.organizerId ?? view.trip.creatorId
}

export function isOrganizer(view: Pick<TripView, 'trip'>, memberId: string): boolean {
  return organizerId(view) === memberId
}

export function requireOrganizer(view: Pick<TripView, 'trip'>, memberId: string, what: string): void {
  if (!isOrganizer(view, memberId)) throw new TripError(403, 'ORGANIZER_ONLY', `Only the trip organizer can ${what}.`)
}

// A trip as a list shows it: the stored info with the organizer and the policy filled in, and no secrets.
export function tripSummary(info: TripInfo): TripInfo {
  const { inviteToken: _token, ...rest } = info
  const organizer = rest.organizerId ?? rest.creatorId
  return { ...rest, ...(organizer && { organizerId: organizer }), applyPolicy: rest.applyPolicy ?? 'anyone' }
}

// What a member is sent: the stored trip plus what is worked out per request (roles, the invite token, how far the chat has got). The stored
// snapshot is not touched.
export function presentView(db: DatabaseSync, view: TripView): TripView {
  const organizer = organizerId(view)
  return {
    ...view,
    trip: { ...tripSummary(view.trip), inviteToken: ensureInvite(db, view.trip.id) },
    members: view.members.map(member => ({ ...member, role: member.id === organizer ? 'organizer' : 'member' })),
    chatRevision: latestChat(db, view.trip.id),
  }
}
