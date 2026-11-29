import type { TripInfo, TripView } from '@waymark/contracts'
import { RequestError } from '../../platform/api'
import { orderTrips, pickInitialTrip } from '../../platform/trips'
import { isOrganizer, type People } from '../trip/people'

// Leaving, being removed from, or deleting a trip: after any of them the caller can no longer read it. Kept free of React so tests can run it.

/** How the person lost the trip: they left, the organizer removed them, or the organizer deleted it. */
export type ExitKind = 'left' | 'removed' | 'deleted'

/** The list without the trip, and the trip to open next (the first one left, upcoming before finished before archived), if any. */
export function afterExit(trips: readonly TripInfo[], exitedId: string, now: number, lastOpened?: string | null): { trips: TripInfo[]; nextId: string | undefined } {
  const rest = orderTrips(trips.filter((trip) => trip.id !== exitedId), now)
  return { trips: rest, nextId: pickInitialTrip(rest, lastOpened) }
}

/** The line shown after the trip is gone: on the next trip, or on the empty state when there is none. */
export function exitNotice(kind: ExitKind, tripName: string): string {
  const name = `“${tripName}”`
  switch (kind) {
    case 'left': return `You left ${name}. You can rejoin with its current invite link.`
    case 'removed': return `You are no longer in ${name}. The organizer removed you, or you lost access.`
    case 'deleted': return `${name} was deleted. Everything collected for it is gone.`
  }
}

/**
 * Why a trip that was open can no longer be read, once the trip list has been read again: still listed means the Discord channel is the
 * problem (the existing access message); not listed with 403 means the person is no longer a member; with 404 the trip is gone.
 */
export function lostTrip(status: number, stillListed: boolean): ExitKind | 'access' {
  if (stillListed) return 'access'
  return status === 404 ? 'deleted' : 'removed'
}

export const mustTransferMessage = 'Make someone else the organizer first'
export const lastMemberMessage = 'You\'re the only member — archive or delete the trip instead'

/** What a refused `leave_trip` means and the next step. Null for any other error. */
export function leaveFailure(err: unknown): { message: string; hint: string } | null {
  if (!(err instanceof RequestError)) return null
  if (err.detail.code === 'ORGANIZER_MUST_TRANSFER') {
    return leaveBlockText.transfer
  }
  if (err.detail.code === 'LAST_MEMBER') {
    return leaveBlockText.last
  }
  return null
}

/** What a refused `unarchive_trip` means: another trip took the Discord channel meanwhile. */
export function unarchiveFailure(err: unknown): string | null {
  return err instanceof RequestError && err.detail.code === 'CHANNEL_ALREADY_BOUND' ? err.detail.message : null
}

/** The delete sheet's field matches when it equals the trip's name once trimmed, with the same capitals (the server compares the same way). */
export const deleteNameMatches = (typed: string, tripName: string) => typed.trim() === tripName.trim() && tripName.trim().length > 0

/**
 * What stops this person from leaving, as the server will rule: the organizer must hand the role over first while others remain, and the only
 * member cannot leave (archive or delete instead). Null when leaving is allowed.
 */
export function leaveBlock(view: Pick<TripView, 'trip' | 'members'> & Partial<People>, actor: string): 'transfer' | 'last' | null {
  if (view.members.length <= 1) return 'last'
  return isOrganizer(view, actor) ? 'transfer' : null
}

export const leaveBlockText = {
  transfer: { message: `${mustTransferMessage}.`, hint: 'Pick a member under “Transfer organizer”, then leave the trip.' },
  last: { message: `${lastMemberMessage}.`, hint: 'Archive keeps everything read only. Delete removes the trip for everyone.' },
} as const
