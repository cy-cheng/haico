// Cities, areas and places: the three levels of a saved place. No React Native imports, so tests can load them.
// The same rules as the server's places/level.ts, for candidates saved before the server recorded a level.
import type { Candidate, PlaceLevel } from '@waymark/contracts'

const cityTypes = new Set(['locality', 'postal_town', 'country', 'administrative_area', 'city', 'town', 'village', 'colloquial_city'])
const areaTypes = new Set(['neighborhood', 'colloquial_area', 'sublocality', 'district', 'ward', 'quarter', 'historic_district', 'shopping_district'])

function levelOfType(type: string): PlaceLevel | undefined {
  if (cityTypes.has(type) || type.startsWith('administrative_area_level_')) return 'city'
  if (areaTypes.has(type) || type.startsWith('sublocality_level_')) return 'area'
}

/** The level a candidate sits at: the one the server stored, or the one its place's Google types give. A candidate with no place is a place. */
export function levelOf(candidate: Pick<Candidate, 'level' | 'place'>): PlaceLevel {
  if (candidate.level) return candidate.level
  const place = candidate.place
  if (!place) return 'place'
  const primary = place.primaryType ? levelOfType(place.primaryType) : undefined
  if (primary) return primary
  const types = place.types ?? []
  if (types.includes('establishment') || types.includes('point_of_interest')) return 'place'
  const levels = types.map(levelOfType)
  return levels.includes('city') ? 'city' : levels.includes('area') ? 'area' : 'place'
}

export type ByLevel<T> = { cities: T[]; areas: T[]; places: T[] }

/** The candidates in three groups, each in its original order. */
export function splitLevels<T extends Pick<Candidate, 'level' | 'place'>>(candidates: readonly T[]): ByLevel<T> {
  const found: ByLevel<T> = { cities: [], areas: [], places: [] }
  for (const candidate of candidates) {
    const level = levelOf(candidate)
    found[level === 'city' ? 'cities' : level === 'area' ? 'areas' : 'places'].push(candidate)
  }
  return found
}

/** Heading of the areas section, in the style of the other group headings. */
export const areasHeading = 'Areas'
