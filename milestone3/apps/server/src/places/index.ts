import type { MemoryPort, Place } from '@waymark/contracts'
import { fetchProviderJson, ProviderError, providerAttempt, record } from '../model/provider.js'
import type { ObserveProvider, ProviderFetch } from '../model/provider.js'
import { currentOpeningIntervals, tripDayWindow } from './hours.js'

export const PLACES_BASE_URL = 'https://places.googleapis.com/v1/places'

// Google answers in well under a second. A call that hangs must not hold a job or a request until its own deadline.
const requestTimeoutMs = 10_000

// All of these are Text Search Pro fields: `primaryType` and `types` sit in the same SKU as displayName, formattedAddress, addressComponents
// and location, so asking for them does not move a search into a more expensive tier (opening hours, rating and the like would: Enterprise).
const searchFields = 'places.id,places.displayName,places.formattedAddress,places.addressComponents,places.location,places.primaryType,places.types'
// The same fields as one result of a text search, for Place Details by ID (same Pro tier, no `places.` prefix).
const detailFields = 'id,displayName,formattedAddress,addressComponents,location,primaryType,types'
const factsFields = 'id,timeZone,businessStatus,currentOpeningHours.periods'
// Which address component names the city, in order of preference. Google's levels mean different things in different countries:
// in Taiwan level 1 is the city or county ("Taipei City", "New Taipei City"), while level 3 is a village or a district, so level 3 would
// answer "Liming Village". Elsewhere a locality (or UK postal town) is the city, and the old fallback to level 3 stays for places without
// either, then the larger areas so that a place never ends up with no city when Google knows one.
const defaultCityTypes = ['locality', 'postal_town', 'administrative_area_level_3', 'administrative_area_level_2', 'administrative_area_level_1']
const cityTypesByCountry: Record<string, string[]> = {
  TW: ['administrative_area_level_1', 'administrative_area_level_2', 'locality'],
}

export type GooglePlaces = Pick<MemoryPort, 'searchPlaces' | 'facts'> & {
  /** One place by its Google place ID, or null when Google does not know it. */
  getPlace(placeId: string): Promise<Place | null>
  /** A text search whose results are biased to a circle around a point (a place a link pointed at). */
  searchNear(tripId: string, query: string, near: { lat: number; lng: number }, radiusMeters?: number): Promise<Place[]>
}

export function createGooglePlaces({ fetch, now = () => new Date(), observe }: {
  fetch: ProviderFetch
  now?: () => Date
  observe?: ObserveProvider
}): GooglePlaces {
  async function textSearch(query: string, bias?: { lat: number; lng: number; radius: number }): Promise<Place[]> {
    const textQuery = query.trim()
    if (!textQuery) return []
    return providerAttempt({ provider: 'google_places', operation: 'search' }, observe, async (details) => {
      const result = await fetchProviderJson('google_places', fetch, `${PLACES_BASE_URL}:searchText`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-fieldmask': searchFields },
        body: JSON.stringify({
          textQuery,
          ...(bias && { locationBias: { circle: { center: { latitude: bias.lat, longitude: bias.lng }, radius: bias.radius } } }),
        }),
        signal: AbortSignal.timeout(requestTimeoutMs),
      }, details)
      return parsePlaces(result)
    })
  }

  return {
    searchPlaces: (_tripId, query) => textSearch(query),

    searchNear: (_tripId, query, near, radiusMeters = 500) => textSearch(query, { ...near, radius: Math.min(Math.max(radiusMeters, 1), 50_000) }),

    async getPlace(placeId) {
      if (!/^[\w-]{10,}$/.test(placeId)) return null
      return providerAttempt({ provider: 'google_places', operation: 'search' }, observe, async (details) => {
        try {
          const payload = await fetchProviderJson('google_places', fetch, `${PLACES_BASE_URL}/${encodeURIComponent(placeId)}`, {
            method: 'GET', headers: { 'x-goog-fieldmask': detailFields }, signal: AbortSignal.timeout(requestTimeoutMs),
          }, details)
          const place = parsePlace(payload)
          if (!place) throw new ProviderError('google_places', 'invalid_response')
          return place
        } catch (error) {
          // An ID Google no longer knows (or one that was never an ID) is "no such place", not an outage.
          if (error instanceof ProviderError && error.httpStatus !== undefined && [400, 404].includes(error.httpStatus)) return null
          throw error
        }
      })
    },

    async facts(placeId, date, timezone) {
      const window = tripDayWindow(date, timezone)
      if (!placeId || placeId === '.' || placeId === '..') throw new RangeError('Expected a Google place ID')
      return providerAttempt({ provider: 'google_places', operation: 'facts' }, observe, async (details) => {
        const payload = record(await fetchProviderJson('google_places', fetch,
          `${PLACES_BASE_URL}/${encodeURIComponent(placeId)}`, {
            method: 'GET', headers: { 'x-goog-fieldmask': factsFields }, signal: AbortSignal.timeout(requestTimeoutMs),
          }, details))
        if (payload?.id !== placeId) throw new ProviderError('google_places', 'invalid_response')
        return { placeId, openingIntervals: currentOpeningIntervals(payload, window, now()) }
      })
    },
  }
}

function parsePlaces(value: unknown): Place[] {
  const payload = record(value)
  if (!payload || payload.error !== undefined) throw new ProviderError('google_places', 'invalid_response')
  if (payload.places === undefined) return []
  if (!Array.isArray(payload.places)) throw new ProviderError('google_places', 'invalid_response')

  const places = new Map<string, Place>()
  for (const entry of payload.places as unknown[]) {
    const place = parsePlace(entry)
    if (place && !places.has(place.id)) places.set(place.id, place)
  }
  if (places.size === 0 && payload.places.length > 0) throw new ProviderError('google_places', 'invalid_response')
  return [...places.values()]
}

function parsePlace(value: unknown): Place | undefined {
  const item = record(value)
  const id = nonEmptyString(item?.id)
  const name = nonEmptyString(record(item?.displayName)?.text)
  if (!id || !name) return

  const location = record(item?.location)
  const lat = location?.latitude
  const lng = location?.longitude
  const coordinates = typeof lat === 'number' && Math.abs(lat) <= 90 && typeof lng === 'number' && Math.abs(lng) <= 180
    ? { lat, lng } : null
  const address = nonEmptyString(item?.formattedAddress)
  const components = Array.isArray(item?.addressComponents) ? item.addressComponents.map(record) : []
  const city = cityOf(components)
  const primaryType = nonEmptyString(item?.primaryType)
  const types = Array.isArray(item?.types) ? item.types.flatMap(type => nonEmptyString(type) ?? []).slice(0, 12) : []
  return {
    id, name, coordinates, ...(address ? { address } : {}), ...(city ? { city } : {}),
    ...(primaryType ? { primaryType } : {}), ...(types.length ? { types } : {}),
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function cityOf(components: (Record<string, unknown> | undefined)[]): string | undefined {
  const country = components.find(component => Array.isArray(component?.types) && component.types.includes('country'))
  const countryCode = nonEmptyString(country?.shortText)?.toUpperCase()
  const countryName = nonEmptyString(country?.longText)
  const named = (type: string) => components
    .map(component => Array.isArray(component?.types) && component.types.includes(type) ? nonEmptyString(component.longText) : undefined)
    .find(name => name && name !== countryName)
  for (const type of (countryCode && cityTypesByCountry[countryCode]) || defaultCityTypes) {
    const name = named(type)
    if (name) return name
  }
}
