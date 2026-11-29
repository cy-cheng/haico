import type { Candidate, MemoryEdit, Place, TripView } from '@waymark/contracts'

// Excluded places, removing and adding places: the decisions behind the Map tab and Trip memory, free of React so they are tested.

/** Candidates that were removed from the trip, newest first as the server keeps them (oldest first), so reversed. */
export const excludedPlaces = (view: Pick<TripView, 'memory'>): Candidate[] =>
  view.memory.candidates.filter((entry) => entry.state === 'excluded').reverse()

/** Day numbers (1-based) of the accepted itinerary that hold a stop at this place. */
export function scheduledDays(view: Pick<TripView, 'accepted'>, candidateId: string): number[] {
  const days = view.accepted?.itinerary.days ?? []
  return days.flatMap((day, index) => [...day.stops, ...(day.split?.branches.flatMap((branch) => branch.stops) ?? [])]
    .some((stop) => stop.candidateId === candidateId) ? [index + 1] : [])
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/** The question asked before a place is removed (excluded) from the trip. */
export function removePrompt(view: Pick<TripView, 'accepted' | 'pending'>, candidate: Pick<Candidate, 'id' | 'label'>): { title: string; message: string; confirmLabel: string } {
  const parts = ['It moves to Excluded, where anyone in the trip can restore it.']
  const days = scheduledDays(view, candidate.id)
  if (days.length) parts.push(`It is scheduled on ${days.length === 1 ? 'Day' : 'Days'} ${days.join(', ')}, and that stop stays until you change the day.`)
  if (view.pending.length) parts.push(`${plural(view.pending.length, 'pending proposal')} will need a fresh review.`)
  return { title: `Remove ${candidate.label} from the trip?`, message: parts.join(' '), confirmLabel: 'Remove' }
}

/** Where a search result stands against what the trip already has. */
export type ResultState = { kind: 'new' } | { kind: 'saved'; candidate: Candidate } | { kind: 'excluded'; candidate: Candidate }

export function resultState(view: Pick<TripView, 'memory'>, place: Pick<Place, 'id'>): ResultState {
  const found = view.memory.candidates.find((entry) => entry.place?.id === place.id)
  if (!found) return { kind: 'new' }
  return found.state === 'excluded' ? { kind: 'excluded', candidate: found } : { kind: 'saved', candidate: found }
}

/** The edit that saves a chosen search result as a place of the trip. The server restores it when it was excluded. */
export const addPlaceEdit = (place: Pick<Place, 'id' | 'name'>): MemoryEdit => ({ kind: 'add_place', label: place.name, placeId: place.id })

/** What to say in place of an empty list of places: nothing saved yet, or the filters hide everything. */
export function emptyPlaces(input: { total: number; filtering: boolean; collection: TripView['collection'] }): 'none' | 'filtered' | null {
  if (input.total === 0) return 'none'
  return input.filtering ? 'filtered' : null
}
