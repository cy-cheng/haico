import type { Place } from '@waymark/contracts'
import type { LinkFetcher } from './fetch.js'

// Google Maps links name a place in the URL itself, so no model is needed to read them. Long links carry a name, coordinates or a
// place ID; short links (maps.app.goo.gl and friends) only redirect to a long one, which is followed with the fetcher, on Google's
// own hosts only.

export type LatLng = { lat: number; lng: number }
export type MapsRef = {
  // A Google place ID (ChIJ...), usable with the Places API.
  placeId?: string
  name?: string
  at?: LatLng
  // The coordinates are the place's own (`!3d..!4d..`, `ll=`, `q=lat,lng`), not just the middle of the map the link was copied from (`@lat,lng`).
  exact?: boolean
  // Feature IDs (`0x..:0x..`) and customer IDs (`cid=`). The Places API cannot look these up, so they are kept only for reference.
  fid?: string
  cid?: string
}

const tld = String.raw`(?:com?\.)?[a-z]{2,3}`
const googleHost = new RegExp(String.raw`^(?:[a-z0-9-]+\.)*google\.${tld}$`)
const gooGlHost = /^(?:[a-z0-9-]+\.)*goo\.gl$/
const mapsHost = new RegExp(String.raw`^(?:maps\.google\.${tld}|(?:www\.)?google\.${tld})$`)
const placeIdPattern = /^ChIJ[\w-]{10,}$/
const anyPlaceId = /^[\w-]{20,}$/

/** google.<tld>, any subdomain of it, goo.gl and its subdomains (maps.app.goo.gl), and g.co. */
export function isGoogleHost(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  return googleHost.test(host) || gooGlHost.test(host) || host === 'g.co'
}

const isShort = (url: URL) => {
  const host = url.hostname.toLowerCase()
  return host === 'maps.app.goo.gl' || (gooGlHost.test(host) && url.pathname.startsWith('/maps')) || (host === 'g.co' && url.pathname.startsWith('/kgs'))
}

/** True for a link that points at Google Maps, short or long. Other Google pages (Search, Docs) are not. */
export function isMapsLink(link: string): boolean {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  const host = url.hostname.toLowerCase()
  if (isShort(url)) return true
  if (/^maps\.google\./.test(host) && mapsHost.test(host)) return true
  return mapsHost.test(host) && /^\/maps(\/|$)/.test(url.pathname)
}

const number = (text: string | undefined) => {
  const value = Number(text)
  return text !== undefined && text !== '' && Number.isFinite(value) ? value : undefined
}

function validLatLng(lat: number | undefined, lng: number | undefined): LatLng | undefined {
  return lat !== undefined && lng !== undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0) ? { lat, lng } : undefined
}

function pair(text: string | null | undefined): LatLng | undefined {
  const match = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text ?? '')
  return match ? validLatLng(number(match[1]), number(match[2])) : undefined
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment.replace(/\+/g, ' ')).replace(/\s+/g, ' ').trim()
  } catch {
    return segment.replace(/\+/g, ' ').trim()
  }
}

/**
 * Reads what a Google Maps URL says about a place without any network: `/maps/place/<name>/@lat,lng,..`, `/maps/search/<text>`,
 * `?q=` / `?query=` / `?query_place_id=` / `?q=place_id:`, `?cid=`, `?ll=`, and the `!1s..`, `!3d..!4d..` parts of `data=`.
 * Returns null for a URL that is not a Maps link. A short link has nothing to read and gives an empty reference.
 */
export function parseMapsUrl(link: string): MapsRef | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (!isMapsLink(link)) return null
  const ref: MapsRef = {}
  const params = url.searchParams
  const whole = decodeSafe(url.pathname) + '?' + decodeSafe(url.search)

  const place = /^\/maps\/(?:place|search)\/([^/]+)/.exec(url.pathname)
  if (place) {
    const text = decode(place[1])
    const at = pair(text)
    if (at) {
      ref.at = at
      ref.exact = true
    } else if (text && !/^@/.test(text)) ref.name = text
  }

  for (const key of ['q', 'query']) {
    const value = params.get(key)?.trim()
    if (!value || ref.name) continue
    const id = /^place_id:(.+)$/i.exec(value)?.[1]
    const at = pair(value)
    if (id) {
      if (anyPlaceId.test(id)) ref.placeId = id
    } else if (at) {
      ref.at ??= at
      ref.exact = true
    } else ref.name = value.replace(/\s+/g, ' ').slice(0, 200)
  }
  for (const key of ['query_place_id', 'place_id', 'destination_place_id']) {
    const value = params.get(key)?.trim()
    if (value && anyPlaceId.test(value)) ref.placeId ??= value
  }
  const cid = params.get('cid')
  if (cid && /^\d{5,25}$/.test(cid)) ref.cid = cid
  const ftid = params.get('ftid')
  if (ftid && /^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(ftid)) ref.fid = ftid.toLowerCase()
  for (const key of ['ll', 'sll', 'center']) {
    const at = pair(params.get(key))
    if (at && !ref.at) {
      ref.at = at
      ref.exact = key !== 'center'
    }
  }

  // The data segment: the last !3d<lat>!4d<lng> is the place's own location (earlier ones can be the map's viewport or a route's start).
  const pairs = [...whole.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)]
  const last = pairs.at(-1)
  const own = last && validLatLng(number(last[1]), number(last[2]))
  if (own && !(ref.at && ref.exact)) {
    ref.at = own
    ref.exact = true
  }
  const id = /!1s([^!?&/]+)/.exec(whole)?.[1]
  if (id) {
    if (placeIdPattern.test(id)) ref.placeId ??= id
    else if (/^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(id)) ref.fid ??= id.toLowerCase()
  }
  const view = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(url.pathname)
  const viewport = view && validLatLng(number(view[1]), number(view[2]))
  if (viewport && !ref.at) ref.at = viewport
  return ref
}

function decodeSafe(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

// A consent or sign-in page in front of the real link keeps that link in `continue`.
function unwrap(url: string): string {
  try {
    const parsed = new URL(url)
    if (/^(consent|accounts)\.google\./.test(parsed.hostname)) {
      const next = parsed.searchParams.get('continue') ?? parsed.searchParams.get('url')
      if (next && isGoogleHost(new URL(next))) return next
    }
  } catch {
    // Keep the URL as it is.
  }
  return url
}

export function hasPlaceInfo(ref: MapsRef | null): boolean {
  return Boolean(ref && (ref.placeId || ref.name))
}

/**
 * The reference a Maps link stands for. A long link is read as it is; a link that says nothing (a short one) is followed through
 * its redirects, at most five hops and only through Google's hosts, and the address it ends up at is read. Never throws: a link that
 * cannot be followed gives null.
 */
export async function resolveMapsLink(link: string, fetcher: LinkFetcher, signal?: AbortSignal): Promise<MapsRef | null> {
  const direct = parseMapsUrl(link)
  if (!direct) return null
  if (hasPlaceInfo(direct)) return direct
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (!isShort(url) && direct.at) return direct
  try {
    const page = await fetcher(link, { accept: 'none', maxRedirects: 5, allowHost: isGoogleHost, timeoutMs: 6000, signal })
    const resolved = parseMapsUrl(unwrap(page.url))
    return hasPlaceInfo(resolved) || !direct.at ? resolved : direct
  } catch {
    // A link that cannot be followed is not a reason to fail the import.
    return direct.at ? direct : null
  }
}

// ---- Choosing the place Google meant

const earthRadius = 6_371_000
export function distanceMeters(a: LatLng, b: LatLng): number {
  const rad = (degrees: number) => degrees * Math.PI / 180
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(h)))
}

// How far from the middle of the map a link's own place can be and still count as that place when only its name differs.
const middleOfMapMeters = 400

const squash = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')

/** Whether two names plausibly name the same place: one holds the other ("Din Tai Fung" in "Din Tai Fung Xinyi Branch"). */
export function similarNames(a: string, b: string): boolean {
  const x = squash(a)
  const y = squash(b)
  if (!x || !y) return false
  if (x === y) return true
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return short.length >= 2 && long.includes(short)
}

const nearSplit = /\s+(?:near|around|by|next to|close to)\s+|(?:附近|旁邊|旁边|周邊|周边|旁)的?|\bin\s+/i

/**
 * Whether a result's name answers what a member typed. The query may say where ("Starbucks near Taipei 101", "台北101附近的星巴克"), so each
 * side of that is tried on its own. Names in another language than the query never resemble it: that is left to the member to confirm.
 */
export function resemblesQuery(name: string, query: string): boolean {
  return similarNames(name, query) || query.split(nearSplit).some(part => similarNames(name, part.replace(/^的/, '')))
}

export type PlacePick = { kind: 'place'; place: Place } | { kind: 'unresolved'; choices: Place[] } | null

/**
 * Picks the place a link meant from search results, or says that it cannot tell. With the place's own coordinates, a result within 150 m
 * that has the right name (or is the only one that close) is the place. With only the middle of a map, the nearest result with the right
 * name within 3 km is, or the only result within 400 m whatever its name (names in two languages). With no coordinates, one result with the right name is. Anything else leaves the choice to the group.
 */
export function pickPlace(results: Place[], name: string | undefined, at: LatLng | undefined, exact: boolean | undefined): PlacePick {
  if (!results.length) return null
  const distance = (place: Place) => at && place.coordinates ? distanceMeters(at, place.coordinates) : Infinity
  const pool = at ? [...results].sort((a, b) => distance(a) - distance(b)) : results
  const named = (place: Place) => !name || similarNames(place.name, name)
  let pick: Place | undefined
  if (at && exact) {
    const near = pool.filter(place => distance(place) <= 150)
    pick = near.find(named) ?? (near.length === 1 ? near[0] : undefined)
  } else if (at) {
    pick = name ? pool.find(place => named(place) && distance(place) <= 3000) : undefined
    // The link names the place in one language and Google answers in another ("Elephant Mountain" and "象山"), so the names do not
    // match. The middle of the map a link is copied from is on the place or within a street of it: when exactly one result is that close,
    // it is the place. Two close results, or none, are still left to the group.
    if (!pick && name) {
      const close = pool.filter(place => distance(place) <= middleOfMapMeters)
      if (close.length === 1) pick = close[0]
    }
  } else {
    const matches = pool.filter(named)
    const same = pool.filter(place => name && squash(place.name) === squash(name))
    // Several places with the name (branches of a chain, neighbours): Google's first match is taken rather than asking the group.
    pick = name ? same[0] ?? matches[0] : undefined
  }
  return pick ? { kind: 'place', place: pick } : { kind: 'unresolved', choices: pool.slice(0, 5) }
}
