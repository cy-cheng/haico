import type { Candidate, Place, PlaceLevel } from '@waymark/contracts'

// Google types that name a whole town or region: a trip's city, never a stop of its own.
const cityTypes = new Set(['locality', 'postal_town', 'country', 'administrative_area', 'city', 'town', 'village', 'colloquial_city'])
// Google types that name a district: a place to wander around, not one thing to visit.
const areaTypes = new Set(['neighborhood', 'colloquial_area', 'sublocality', 'district', 'ward', 'quarter', 'historic_district', 'shopping_district'])
// A type every venue carries; when it is there the place is a venue even if one of its types is geographic.
const venueTypes = new Set(['establishment', 'point_of_interest'])

function levelOfType(type: string): PlaceLevel | undefined {
  if (cityTypes.has(type) || type.startsWith('administrative_area_level_')) return 'city'
  if (areaTypes.has(type) || type.startsWith('sublocality_level_')) return 'area'
}

/**
 * Where a place sits in city > area > place, from Google's own classification. The primary type decides first, then the other types
 * (only for a result that is not also a venue). A place with no types, or only venue types, is a place.
 */
export function placeLevel(place: Pick<Place, 'primaryType' | 'types'> | null | undefined): PlaceLevel {
  if (!place) return 'place'
  if (place.primaryType) {
    const found = levelOfType(place.primaryType)
    if (found) return found
  }
  const types = place.types ?? []
  if (types.some(type => venueTypes.has(type))) return 'place'
  // The broadest type wins when a result lists several ("locality" and "sublocality" are not both true of one result).
  const levels = types.map(levelOfType)
  return levels.includes('city') ? 'city' : levels.includes('area') ? 'area' : 'place'
}

/** The level of a candidate: the stored one, or the one its place's types give for data saved before levels existed. */
export function levelOf(candidate: Pick<Candidate, 'level' | 'place'>): PlaceLevel {
  return candidate.level ?? placeLevel(candidate.place)
}

/** Records the level of the candidate's place on the candidate. Only a city or an area is stored; absent means a place. */
export function setLevel(candidate: Candidate, place: Place | null | undefined): void {
  if (!place) return
  const level = placeLevel(place)
  if (level === 'place') delete candidate.level
  else candidate.level = level
}
