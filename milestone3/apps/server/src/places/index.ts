import type { MemoryPort, Place } from '@waymark/contracts'
import { fetchProviderJson, ProviderError, providerAttempt, record, withRetry } from '../model/provider.js'
import type { AttemptDetails, ObserveProvider, ProviderFetch, RetryOptions } from '../model/provider.js'
import { currentOpeningIntervals, tripDayWindow } from './hours.js'

export const PLACES_BASE_URL = 'https://places.googleapis.com/v1/places'

// Google answers in well under a second. A call that hangs must not hold a job or a request until its own deadline.
const requestTimeoutMs = 10_000

// All of these are Text Search Pro fields: `primaryType` and `types` sit in the same SKU as displayName, formattedAddress, addressComponents
// and location, so asking for them does not move a search into a more expensive tier (opening hours, rating and the like would: Enterprise).
// `photos` is a Pro field too: it only names the photos. Fetching one (`photoUrl`) is a separate Place Photos request.
const searchFields = 'places.id,places.displayName,places.formattedAddress,places.addressComponents,places.location,places.primaryType,places.types,places.photos'
// The same fields as one result of a text search, for Place Details by ID (same Pro tier, no `places.` prefix).
const detailFields = 'id,displayName,formattedAddress,addressComponents,location,primaryType,types,photos'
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
  /** A key-free https URL for a photo a search named (`Place.photo`), or null when Google has none. One Place Photos request. */
  photoUrl(photo: string): Promise<string | null>
}

export function createGooglePlaces({ fetch, now = () => new Date(), observe, retry }: {
  fetch: ProviderFetch
  now?: () => Date
  observe?: ObserveProvider
  /** Retries transport failures (each try is observed separately). Off when omitted. */
  retry?: RetryOptions
}): GooglePlaces {
  // One provider call with its retries; every try is its own observed attempt.
  const attempt = <T>(operation: 'search' | 'facts' | 'photo', run: (details: AttemptDetails) => Promise<T>) =>
    withRetry(retry, () => providerAttempt({ provider: 'google_places', operation }, observe, run))

  async function textSearch(query: string, bias?: { lat: number; lng: number; radius: number }): Promise<Place[]> {
    const textQuery = query.trim()
    if (!textQuery) return []
    return attempt('search', async (details) => {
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
      return attempt('search', async (details) => {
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

    async photoUrl(photo) {
      if (!photoName.test(photo)) return null
      return attempt('photo', async (details) => {
        try {
          // skipHttpRedirect answers with the googleusercontent URL instead of the image, so the API key never ends up in a link.
          const payload = record(await fetchProviderJson('google_places', fetch,
            `https://places.googleapis.com/v1/${photo}/media?maxWidthPx=800&skipHttpRedirect=true`, {
              method: 'GET', signal: AbortSignal.timeout(requestTimeoutMs),
            }, details))
          const uri = nonEmptyString(payload?.photoUri)
          return uri && /^https:\/\//.test(uri) && uri.length <= 1000 ? uri : null
        } catch (error) {
          if (error instanceof ProviderError && error.httpStatus !== undefined && [400, 404].includes(error.httpStatus)) return null
          throw error
        }
      })
    },

    async facts(placeId, date, timezone) {
      const window = tripDayWindow(date, timezone)
      if (!placeId || placeId === '.' || placeId === '..') throw new RangeError('Expected a Google place ID')
      return attempt('facts', async (details) => {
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

const photoName = /^places\/[\w-]{10,}\/photos\/[\w-]{10,}$/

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
  const firstPhoto = Array.isArray(item?.photos) ? nonEmptyString(record(item.photos[0])?.name) : undefined
  const photo = firstPhoto && photoName.test(firstPhoto) ? firstPhoto : undefined
  return {
    id, name, coordinates, ...(address ? { address } : {}), ...(city ? { city } : {}),
    ...(primaryType ? { primaryType } : {}), ...(types.length ? { types } : {}), ...(photo ? { photo } : {}),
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
