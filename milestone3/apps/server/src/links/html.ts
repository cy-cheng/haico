// Reads the few things about a page that tell what it is: its meta tags, its title and any schema.org place it declares. A tolerant
// scan, not an HTML parser: a page that is cut off at the size limit or badly formed still gives what came before the damage.

export type PagePlace = { name: string; address?: string; lat?: number; lng?: number }
export type PageInfo = {
  title?: string
  description?: string
  siteName?: string
  places: PagePlace[]
}

const named: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  middot: '·', bull: '•', copy: '©', reg: '®', laquo: '«', raquo: '»', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', uuml: 'ü', ouml: 'ö', auml: 'ä',
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
    }
    return named[body.toLowerCase()] ?? whole
  })
}

/** Entities decoded, tags and control characters gone, whitespace collapsed, cut to `max` characters. */
export function clean(text: string | undefined | null, max: number): string | undefined {
  if (typeof text !== 'string') return undefined
  const value = decodeEntities(text.replace(/<[^>]*>/g, ' ')).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\ufeff]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!value) return undefined
  return value.length > max ? value.slice(0, max - 1).trimEnd() + '…' : value
}

function attributes(tag: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const match of tag.matchAll(/([a-zA-Z_:][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    found[match[1].toLowerCase()] ??= match[2] ?? match[3] ?? match[4] ?? ''
  }
  return found
}

const placeTypes = new Set([
  'place', 'localbusiness', 'restaurant', 'foodestablishment', 'cafeorcoffeeshop', 'barorpub', 'bakery', 'fastfoodrestaurant', 'icecreamshop',
  'winery', 'brewery', 'distillery', 'touristattraction', 'touristdestination', 'landmarksorhistoricalbuildings', 'museum', 'artgallery',
  'park', 'zoo', 'aquarium', 'amusementpark', 'beach', 'lodgingbusiness', 'hotel', 'hostel', 'motel', 'resort', 'bedandbreakfast', 'campground',
  'store', 'shoppingcenter', 'nightclub', 'stadiumorarena', 'placeofworship', 'cityhall', 'library', 'movietheater', 'healthclub', 'spa', 'skiresort',
  'golfcourse', 'touristinformationcenter', 'bookstore', 'clothingstore',
])

const text = (value: unknown, max: number): string | undefined => typeof value === 'string' ? clean(value, max) : undefined
const coordinate = (value: unknown): number | undefined => {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(number) ? number : undefined
}

function addressOf(value: unknown): string | undefined {
  if (typeof value === 'string') return clean(value, 300)
  if (!value || typeof value !== 'object') return undefined
  const item = value as Record<string, unknown>
  const country = item.addressCountry && typeof item.addressCountry === 'object' ? (item.addressCountry as Record<string, unknown>).name : item.addressCountry
  const parts = [item.streetAddress, item.addressLocality, item.addressRegion, item.postalCode, country]
    .map(part => text(part, 120)).filter((part): part is string => Boolean(part))
  return parts.length ? clean(parts.join(', '), 300) : undefined
}

function collectPlaces(node: unknown, into: PagePlace[], budget: { nodes: number }, depth = 0): void {
  if (depth > 6 || budget.nodes-- <= 0 || into.length >= 3) return
  if (Array.isArray(node)) {
    for (const item of node) collectPlaces(item, into, budget, depth + 1)
    return
  }
  if (!node || typeof node !== 'object') return
  const item = node as Record<string, unknown>
  const types = (Array.isArray(item['@type']) ? item['@type'] : [item['@type']]).filter((type): type is string => typeof type === 'string')
  if (types.some(type => placeTypes.has(type.replace(/^.*[/#]/, '').toLowerCase()))) {
    const name = text(item.name, 160)
    const geo = item.geo && typeof item.geo === 'object' ? item.geo as Record<string, unknown> : undefined
    const lat = coordinate(geo?.latitude)
    const lng = coordinate(geo?.longitude)
    const address = addressOf(item.address)
    if (name && !into.some(place => place.name === name)) {
      into.push({
        name, ...(address ? { address } : {}),
        ...(lat !== undefined && lng !== undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : {}),
      })
    }
  }
  collectPlaces(item['@graph'], into, budget, depth + 1)
  collectPlaces(item.mainEntity, into, budget, depth + 1)
  collectPlaces(item.itemListElement, into, budget, depth + 1)
  collectPlaces(item.item, into, budget, depth + 1)
}

export const limits = { title: 200, description: 600, siteName: 80, name: 160 }

export function extractPage(html: string): PageInfo {
  const meta = new Map<string, string>()
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = attributes(match[0])
    const key = (attrs.property ?? attrs.name ?? attrs.itemprop ?? '').toLowerCase()
    if (key && attrs.content !== undefined && !meta.has(key)) meta.set(key, attrs.content)
  }
  const pageTitle = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
  const places: PagePlace[] = []
  const budget = { nodes: 200 }
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      collectPlaces(JSON.parse(match[1].trim()), places, budget)
    } catch {
      // Broken JSON-LD is common; the rest of the page still counts.
    }
  }
  const title = clean(meta.get('og:title') ?? meta.get('twitter:title') ?? pageTitle, limits.title)
  const description = clean(meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description'), limits.description)
  const siteName = clean(meta.get('og:site_name') ?? meta.get('application-name'), limits.siteName)
  return { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(siteName ? { siteName } : {}), places }
}
