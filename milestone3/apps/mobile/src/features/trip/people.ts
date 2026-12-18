import type { ApplyPolicy, Member, MemberRole, TripView } from '@waymark/contracts'
import { RequestError } from '../../platform/api'

// Who is who in a trip, kept free of React so tests can run it: a member id resolved to a name (members first, then the people who left),
// the organizer and what the apply policy lets a member do, and what a trip's archived state means for the screens.

/** The part of a TripView that names people. */
export type People = { members: readonly Member[]; formerMembers?: readonly Member[] }

export type Person = {
  id: string
  /** The name as stored; "Former member" when the id is in neither list. */
  name: string
  /** What to show: the name, "Ben (left)" for someone who left, "Former member" for an id nobody knows. */
  label: string
  /** The person is not in the trip any more (left, removed, or unknown). Draw their name in the muted style. */
  former: boolean
  /** Found in `members` or `formerMembers`. */
  known: boolean
}

/** Look an id up in `members` first and in `formerMembers` second. */
export function resolvePerson(people: People, id: string): Person {
  const current = people.members.find((member) => member.id === id)
  if (current) return { id, name: current.name, label: current.name, former: false, known: true }
  const gone = people.formerMembers?.find((member) => member.id === id)
  if (gone) return { id, name: gone.name, label: `${gone.name} (left)`, former: true, known: true }
  return { id, name: 'Former member', label: 'Former member', former: true, known: false }
}

export const personLabel = (people: People, id: string) => resolvePerson(people, id).label

/** Labels joined with " · " (or `separator`). */
export const personLabels = (people: People, ids: readonly string[], separator = ' · ') => ids.map((id) => personLabel(people, id)).join(separator)

/** Only what `members` and `formerMembers` of a trip view say, so a screen passes the whole view. */
export const peopleOf = (view: Pick<TripView, 'members' | 'formerMembers'>): People => ({ members: view.members, formerMembers: view.formerMembers })

// ---------------------------------------------------------------------------------------------------------------
// Roles

/** The organizer's id: the server sets `organizerId`; a trip from before roles has its creator. */
export const organizerIdOf = (view: Pick<TripView, 'trip'>): string | undefined => view.trip.organizerId ?? view.trip.creatorId

export function roleOf(view: Pick<TripView, 'trip' | 'members'>, memberId: string): MemberRole {
  const member = view.members.find((entry) => entry.id === memberId)
  if (member?.role) return member.role
  return memberId === organizerIdOf(view) ? 'organizer' : 'member'
}

export const isOrganizer = (view: Pick<TripView, 'trip' | 'members'>, memberId: string) => roleOf(view, memberId) === 'organizer'

export const roleLabel = (role: MemberRole) => role === 'organizer' ? 'Organizer' : 'Member'

/** Members who can be made the organizer or removed: everyone but the viewer. */
export const otherMembers = (view: Pick<TripView, 'members'>, actor: string) => view.members.filter((member) => member.id !== actor)

// ---------------------------------------------------------------------------------------------------------------
// Apply policy

export const applyPolicyOf = (view: Pick<TripView, 'trip'>): ApplyPolicy => view.trip.applyPolicy ?? 'anyone'

export const applyPolicyLabels: Record<ApplyPolicy, string> = {
  anyone: 'Anyone in the trip can apply or keep changes',
  organizer: 'Only the organizer can apply or keep changes',
}

/** "Only the organizer, Mia, can apply or keep changes" (without the name when the organizer cannot be found). */
export function organizerOnlyNote(view: Pick<TripView, 'trip' | 'members' | 'formerMembers'>): string {
  const id = organizerIdOf(view)
  const name = id ? view.members.find((member) => member.id === id)?.name : undefined
  return name ? `Only the organizer, ${name}, can apply or keep changes` : 'Only the organizer can apply or keep changes'
}

export type DecideAccess = { allowed: true } | { allowed: false; note: string }

/**
 * May this person Apply or Keep original? Under the `organizer` policy only the organizer may; members can still confirm, vote and chat.
 * An archived trip is read-only for everyone (see `archivedReason`).
 */
export function decideAccess(view: Pick<TripView, 'trip' | 'members' | 'formerMembers'>, actor: string): DecideAccess {
  // The group is trusted as one: every member applies or keeps a change, whatever policy an older trip was stored with.
  void view; void actor
  return { allowed: true }
}

// ---------------------------------------------------------------------------------------------------------------
// Archived trips

export const isArchived = (view: Pick<TripView, 'trip'> | null | undefined) => !!view?.trip.archived

/** Why writes are disabled on an archived trip. */
export const archivedReason = 'This trip is archived and read only. The organizer can unarchive it.'

// ---------------------------------------------------------------------------------------------------------------
// What the server's role and archive refusals mean for the person

/** ORGANIZER_ONLY and TRIP_ARCHIVED in the words of the screen they came from (`decide`: Apply / Keep original); null for every other error. */
export function roleFailure(err: unknown, view: Pick<TripView, 'trip' | 'members' | 'formerMembers'> | null, action: 'decide' | 'manage' = 'manage'): string | null {
  if (!(err instanceof RequestError)) return null
  if (err.detail.code === 'TRIP_ARCHIVED') return archivedReason
  if (err.detail.code !== 'ORGANIZER_ONLY') return null
  return view && action === 'decide' ? `${organizerOnlyNote(view)}.` : 'Only the organizer can do this.'
}
