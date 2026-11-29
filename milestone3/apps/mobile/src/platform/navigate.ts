// Links that take a place into a maps app. Coordinates (and Google's place ID when the place has one) are exact; a search by name and
// address is the fallback for a place without coordinates. Pure TypeScript, tested under Node.

type Where = { id?: string; name: string; address?: string; city?: string; coordinates: { lat: number; lng: number } | null }

/** Google place IDs start with ChIJ (or the newer GhIJ / EhIJ prefixes). Other ids (sample places) are not sent to Google. */
const googlePlaceId = /^(?:ChIJ|GhIJ|EhIJ)[A-Za-z0-9_-]{8,}$/

const point = (where: Where) => where.coordinates && Number.isFinite(where.coordinates.lat) && Number.isFinite(where.coordinates.lng)
  && Math.abs(where.coordinates.lat) <= 90 && Math.abs(where.coordinates.lng) <= 180
  ? `${where.coordinates.lat},${where.coordinates.lng}` : null

const text = (where: Where) => [where.name, where.address, where.city].filter(Boolean).join(' ')

/** Google Maps on the place: its pin by coordinates and place ID, else a search for its name and address. */
export function googleMapsUrl(where: Where): string {
  const at = point(where)
  if (!at) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text(where))}`
  const id = where.id && googlePlaceId.test(where.id) ? `&query_place_id=${encodeURIComponent(where.id)}` : ''
  return `https://www.google.com/maps/search/?api=1&query=${at}${id}`
}

/** Directions to the place by public transport, from wherever the person is. Null without coordinates (Google would only guess). */
export function googleDirectionsUrl(where: Where): string | null {
  const at = point(where)
  if (!at) return null
  const id = where.id && googlePlaceId.test(where.id) ? `&destination_place_id=${encodeURIComponent(where.id)}` : ''
  return `https://www.google.com/maps/dir/?api=1&destination=${at}${id}&travelmode=transit`
}

/** Apple Maps (iOS): `maps://?ll=<lat>,<lng>&q=<name>`. Null without coordinates. */
export function appleMapsUrl(where: Where): string | null {
  const at = point(where)
  return at ? `maps://?ll=${at}&q=${encodeURIComponent(where.name)}` : null
}

/** Whether `url` is the Apple Maps link `appleMapsUrl` builds: the only non-https address the app opens. */
export function isAppleMapsUrl(url: string): boolean {
  return /^maps:\/\/\?ll=-?\d{1,3}(?:\.\d+)?,-?\d{1,3}(?:\.\d+)?&q=[A-Za-z0-9%._~!*'()-]*$/.test(url)
}
