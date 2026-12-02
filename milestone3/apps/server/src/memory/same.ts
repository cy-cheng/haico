import type { Candidate, Place, TripView } from '@waymark/contracts'
import { distanceMeters } from '../links/maps.js'

// One real place must be one candidate. Google can hand out the same building under two place IDs (the landmark and its visitor
// entrance, "Taipei 101" twice), so a second place counts as the first when the name is the same and the two are a few steps apart.
// Branches of a chain are far apart, so they stay separate.
const sameBuildingMeters = 250

export function normalizeName(value: string | undefined | null): string {
  return (value ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

export function samePlace(a: Place, b: Place): boolean {
  if (a.id === b.id) return true
  if (!a.coordinates || !b.coordinates || !normalizeName(a.name) || normalizeName(a.name) !== normalizeName(b.name)) return false
  return distanceMeters(a.coordinates, b.coordinates) <= sameBuildingMeters
}

/** The candidate that already holds this place (same ID, or the same named place a few steps away), whatever its state. */
export function findByPlace(candidates: readonly Candidate[], place: Place, except?: Candidate): Candidate | undefined {
  const holds = (candidate: Candidate) => candidate !== except && Boolean(candidate.place) && candidate.place!.id === place.id
  return candidates.find(holds) ?? candidates.find(candidate => candidate !== except && candidate.place && samePlace(candidate.place, place))
}

// A candidate an itinerary (or a change waiting to be reviewed) points at must not disappear.
function referenced(view: TripView, candidate: Candidate): boolean {
  return JSON.stringify(view.accepted ?? null).includes(candidate.id) || JSON.stringify(view.pending ?? []).includes(candidate.id)
}

/**
 * Folds `drop` into `keep`: its sources, votes (a member who voted on both keeps the vote on `keep`), notes, description and photo move
 * over, and `drop` leaves the list. When `drop` is the one a plan points at, the two swap, so the plan keeps working. Returns the
 * candidate that survived, or null when both are in use by a plan (then neither is touched).
 */
export function mergeCandidates(view: TripView, keep: Candidate, drop: Candidate): Candidate | null {
  if (keep === drop) return keep
  const keepUsed = referenced(view, keep)
  const dropUsed = referenced(view, drop)
  if (keepUsed && dropUsed) return null
  if (dropUsed) [keep, drop] = [drop, keep]
  for (const id of drop.sourceIds) if (!keep.sourceIds.includes(id)) keep.sourceIds.push(id)
  for (const vote of drop.votes) if (!keep.votes.some(item => item.memberId === vote.memberId)) keep.votes.push(vote)
  for (const note of drop.notes ?? []) {
    if (!(keep.notes ?? []).some(item => item.memberId === note.memberId)) keep.notes = [...(keep.notes ?? []), note]
  }
  if (!keep.description && drop.description) keep.description = drop.description
  if (!keep.photoUrl && drop.photoUrl) keep.photoUrl = drop.photoUrl
  view.memory.candidates.splice(view.memory.candidates.indexOf(drop), 1)
  return keep
}
