import type { Candidate, Place, PlaceBranch, TripView } from '@waymark/contracts'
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

type LatLng = { lat: number; lng: number }
export const maxBranches = 4
// Two names are one chain when their normalized names start the same way for long enough ("Chun Shui Tang Taipei Station Branch" and
// "Chun Shui Tang Lungshan Temple Branch"). A character of Chinese, Japanese or Korean counts double, since a chain name is shorter
// there ("春水堂" is three characters), so "Chun" in "Chunghwa Telecom" is too short and "春水堂" is long enough.
const chainWeight = 6
const wide = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

function sharedPrefix(a: string, b: string): number {
  let weight = 0
  const left = [...a]
  const right = [...b]
  for (let index = 0; index < Math.min(left.length, right.length) && left[index] === right[index]; index++) weight += wide.test(left[index]) ? 2 : 1
  return weight
}

export function sameChain(a: Place, b: Place): boolean {
  const x = normalizeName(a.name)
  return Boolean(x) && sharedPrefix(x, normalizeName(b.name)) >= chainWeight
}

/**
 * The other branches of the picked place's chain among the search results, in the order given (nearest the landmark first when the
 * search was made around one), at most four. A result that is the picked place itself (the same ID, or the same building under a second
 * ID) and one with a different name are not branches.
 */
export function branchesOf(picked: Place, options: readonly Place[], at: LatLng | null): PlaceBranch[] {
  const seen: Place[] = [picked]
  const found: PlaceBranch[] = []
  for (const place of options) {
    if (found.length >= maxBranches) break
    if (seen.some(other => samePlace(other, place)) || !sameChain(picked, place)) continue
    seen.push(place)
    const meters = at && place.coordinates ? Math.round(distanceMeters(at, place.coordinates)) : null
    found.push({ id: place.id, name: place.name, ...(place.address && { address: place.address }), ...(meters !== null && { distanceMeters: meters }) })
  }
  return found
}

/** What a correction says about a place. */
export const branchOf = (place: Place): PlaceBranch => ({ id: place.id, name: place.name, ...(place.address && { address: place.address }) })

const maxCorrections = 10

/** Writes down that `by` changed the candidate's place from one to the other. The candidate's sources, votes and notes are not touched. */
export function recordCorrection(candidate: Candidate, by: string, at: string, from: Place, to: Place): void {
  candidate.corrections = [...(candidate.corrections ?? []), { by, at, from: branchOf(from), to: branchOf(to) }].slice(-maxCorrections)
}

// A candidate an itinerary (or a change waiting to be reviewed) points at must not disappear.
export function referenced(view: TripView, candidate: Candidate): boolean {
  return JSON.stringify(view.accepted ?? null).includes(candidate.id) || JSON.stringify(view.pending ?? []).includes(candidate.id)
}

/**
 * Folds `drop` into `keep`: its sources, votes (a member who voted on both keeps the vote on `keep`), notes, corrections, description and photo move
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
  if (drop.corrections?.length) {
    keep.corrections = [...(keep.corrections ?? []), ...drop.corrections].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-maxCorrections)
  }
  if (!keep.description && drop.description) keep.description = drop.description
  if (!keep.photoUrl && drop.photoUrl) keep.photoUrl = drop.photoUrl
  view.memory.candidates.splice(view.memory.candidates.indexOf(drop), 1)
  return keep
}
