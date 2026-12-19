import type { Candidate, Place } from '@waymark/contracts'
import { setLevel } from './level.js'

// The tag strings the app's `categoryOf` (apps/mobile/src/ui/tokens.ts) understands: Food, Shopping ("Shops"), Sights, Stay.
// Transit has no colour of its own in the app, so it shows as a neutral chip labelled with the tag itself.
export type PlaceCategory = 'Food' | 'Sights' | 'Transit' | 'Stay' | 'Shopping'

const exact: Record<string, PlaceCategory> = {}
function map(category: PlaceCategory, types: string[]) {
  for (const type of types) exact[type] = category
}

map('Food', [
  'restaurant', 'cafe', 'coffee_shop', 'tea_house', 'bakery', 'bar', 'pub', 'wine_bar', 'food', 'food_court', 'meal_takeaway', 'meal_delivery',
  'dessert_shop', 'dessert_restaurant', 'ice_cream_shop', 'confectionery', 'juice_shop', 'sandwich_shop', 'pizza_delivery', 'night_market',
])
map('Sights', [
  'tourist_attraction', 'museum', 'art_gallery', 'art_museum', 'history_museum', 'park', 'national_park', 'state_park', 'garden',
  'botanical_garden', 'hindu_temple', 'buddhist_temple', 'shinto_shrine', 'place_of_worship', 'church', 'mosque', 'synagogue',
  'historical_landmark', 'historical_place', 'cultural_landmark', 'landmark', 'monument', 'sculpture', 'zoo', 'aquarium', 'amusement_park',
  'observation_deck', 'cultural_center', 'visitor_center', 'plaza', 'beach', 'hiking_area', 'scenic_spot', 'wildlife_park', 'castle',
  'temple', 'shrine',
])
map('Transit', [
  'train_station', 'subway_station', 'transit_station', 'bus_station', 'bus_stop', 'airport', 'international_airport', 'light_rail_station',
  'ferry_terminal', 'transit_depot', 'taxi_stand', 'train_ticket_office',
])
map('Stay', [
  'lodging', 'hotel', 'hostel', 'motel', 'resort_hotel', 'guest_house', 'bed_and_breakfast', 'inn', 'extended_stay_hotel', 'cottage',
  'campground', 'japanese_inn', 'budget_japanese_inn', 'private_guest_room', 'farmstay',
])
map('Shopping', [
  'shopping_mall', 'market', 'store', 'supermarket', 'department_store', 'clothing_store', 'convenience_store', 'gift_shop', 'book_store',
  'grocery_store', 'flea_market', 'farmers_market', 'outlet_mall', 'warehouse_store', 'electronics_store', 'shoe_store', 'jewelry_store',
])

function categoryOfType(type: string): PlaceCategory | undefined {
  if (exact[type]) return exact[type]
  // Google names a restaurant after its cuisine: ramen_restaurant, japanese_restaurant, fast_food_restaurant, breakfast_restaurant ...
  if (type.endsWith('_restaurant') || type.endsWith('_cafe')) return 'Food'
  if (type.endsWith('_store')) return 'Shopping'
  if (type.endsWith('_hotel') || type.endsWith('_lodging')) return 'Stay'
  if (type.endsWith('_station')) return 'Transit'
  if (type.endsWith('_museum') || type.endsWith('_temple') || type.endsWith('_shrine') || type.endsWith('_park')) return 'Sights'
}

// A night market is a place to eat first. Google files it under `market` (shopping) and `tourist_attraction`, so the name decides.
const nightMarket = /night\s*market|夜市/i

/**
 * The app's category for a place, from Google's own classification. The primary type decides first, then the other types in the order
 * Google lists them; a type that means nothing here (point_of_interest, establishment, ...) is skipped. Undefined when nothing
 * matches, so the place stays untagged rather than guessed.
 */
export function categoryOfPlace(place: Pick<Place, 'name' | 'primaryType' | 'types'>): PlaceCategory | undefined {
  if (nightMarket.test(place.name) || place.types?.includes('night_market') || place.primaryType === 'night_market') return 'Food'
  for (const type of [place.primaryType, ...(place.types ?? [])]) {
    const found = type ? categoryOfType(type) : undefined
    if (found) return found
  }
}

// Set by the importer on a placeholder for a shared post nobody has named yet. It is not a category.
export const placeholderTag = 'shared-post'

/** Gives a candidate that has no category yet the one its place's Google types suggest. Tags that are already there (AI-extracted, or set by hand) stay. */
export function tagFromPlace(candidate: Candidate, place: Place | null | undefined): void {
  if (!place) return
  // Every place a candidate gets passes through here, so this is also where its level (city, area, place) is recorded.
  setLevel(candidate, place)
  const own = (candidate.tags ?? []).filter(tag => tag !== placeholderTag)
  if (own.length) return
  const category = categoryOfPlace(place)
  if (!category) return
  candidate.tags = [...(candidate.tags ?? []), category]
}
