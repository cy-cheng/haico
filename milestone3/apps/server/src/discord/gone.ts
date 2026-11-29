import type { Actor, Id } from '@waymark/contracts'
import { TripError } from '../review/service.js'
import type { CardTrips } from './ports.js'

// A card is bound to one trip and one channel. When that pairing no longer holds, the reason is worth a sentence: the trip was deleted, the
// person was removed, or the trip was archived (its channel is free, or a new trip has it). Anything else is left to the caller's own refusal.
// Always throws; it returns only when the trip looks fine, so the caller can raise its generic error.
export async function explainGone(trips: Pick<CardTrips, 'view'>, actor: Actor, tripId: Id): Promise<void> {
  let archived = false
  try {
    archived = Boolean((await trips.view(actor, tripId)).trip.archived)
  } catch (error) {
    if (error instanceof TripError && error.code === 'NOT_FOUND') throw new TripError(404, 'NOT_FOUND', 'This trip was deleted. Mention Waymark in the channel to start a new one.')
    if (error instanceof TripError && error.code === 'FORBIDDEN') throw new TripError(403, 'FORBIDDEN', 'You are no longer a member of this trip.')
    throw error
  }
  if (archived) throw new TripError(409, 'TRIP_ARCHIVED', 'This trip was archived, so this card no longer works. The organizer can restore it in the app.')
}
