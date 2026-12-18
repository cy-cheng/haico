import { createHash } from 'node:crypto'
import type { Mode, RouteOption, RoutesPort } from '@waymark/contracts'
import { fetchProviderJson, ProviderError, providerAttempt, record } from '../model/provider.js'
import type { ObserveProvider, ProviderFetch } from '../model/provider.js'

export const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes'

// A response mask is required. These are the only fields read below. See README.md for the sources.
const fieldMask = [
  'routes.duration', 'routes.staticDuration', 'routes.travelAdvisory.transitFare',
  'routes.legs.steps.travelMode', 'routes.legs.steps.staticDuration',
  'routes.legs.steps.navigationInstruction.instructions', 'routes.legs.steps.transitDetails',
].join(',')

const DAY = 86_400_000
const maxPerRequest = 3
// A Routes call that hangs must not hold a request or a job until its own deadline.
const requestTimeoutMs = 10_000

/** Google's computeRoutes has no taxi mode, so `taxi` always yields an empty list. */
export const unsupportedModes: readonly Mode[] = ['taxi']

type Plan = { key: string; travelMode: 'WALK' | 'BICYCLE' | 'DRIVE' | 'TWO_WHEELER' | 'TRANSIT'; transit?: ('RAIL' | 'BUS')[] }

function plan(modes: readonly Mode[]): Plan[] {
  const wanted = new Set(modes)
  const plans: Plan[] = []
  if (wanted.has('rail') || wanted.has('bus')) {
    const transit = (['rail', 'bus'] as const).filter(mode => wanted.has(mode)).map(mode => mode === 'rail' ? 'RAIL' as const : 'BUS' as const)
    plans.push({ key: 'transit', travelMode: 'TRANSIT', transit })
  }
  if (wanted.has('walk')) plans.push({ key: 'walk', travelMode: 'WALK' })
  if (wanted.has('bike')) plans.push({ key: 'bike', travelMode: 'BICYCLE' })
  if (wanted.has('drive')) plans.push({ key: 'drive', travelMode: 'DRIVE' })
  // Google has two-wheeler routes in some countries only (Taiwan does, Japan does not); elsewhere it answers none.
  if (wanted.has('scooter')) plans.push({ key: 'scooter', travelMode: 'TWO_WHEELER' })
  return plans
}

/** Adds the API key. The adapter itself never reads the environment. */
export function withGoogleKey(key: string, base: typeof fetch = fetch): ProviderFetch {
  return (url, init) => base(url, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), 'x-goog-api-key': key } })
}

export function createGoogleRoutes({ fetch, now = () => new Date(), observe }: {
  fetch: ProviderFetch
  now?: () => Date
  observe?: ObserveProvider
}): RoutesPort {
  return {
    async options(fromPlaceId, toPlaceId, departAt, modes) {
      const departure = Date.parse(departAt)
      if (!fromPlaceId || !toPlaceId || !Number.isFinite(departure)) throw new RangeError('Expected two place IDs and an ISO departure time')
      const clock = now().getTime()
      // TRANSIT accepts a departure 7 days back to 100 days ahead. DRIVE, TWO_WHEELER, WALK and BICYCLE reject a past time, so no time is sent.
      // Outside that window transit is asked for the same weekday and time one to eight days from now and marked as estimated.
      const transitOpen = departure >= clock - 7 * DAY && departure <= clock + 100 * DAY
      const proxy = transitOpen ? departure : typicalWeekDeparture(departure, clock)
      const settled = await Promise.allSettled(plan(modes).map(item =>
        compute(item, fromPlaceId, toPlaceId, item.travelMode === 'TRANSIT' ? proxy : departure, item.travelMode === 'TRANSIT' && !transitOpen ? departure : undefined)))
      const failed = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      // One mode failing must not hide the others. Only when nothing worked is it an upstream failure.
      if (failed && settled.every(result => result.status === 'rejected')) throw failed.reason
      const seen = new Set<string>()
      const options: RouteOption[] = []
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue
        for (const option of result.value) {
          if (seen.has(option.id)) continue
          seen.add(option.id)
          options.push(option)
        }
      }
      return options
    },
  }

  // `real` is the departure that was asked for when `departure` stands in for it (a typical-week estimate).
  function compute(item: Plan, from: string, to: string, departure: number, real?: number): Promise<RouteOption[]> {
    const body: Record<string, unknown> = {
      origin: { placeId: from }, destination: { placeId: to }, travelMode: item.travelMode, languageCode: 'en-US', units: 'METRIC',
    }
    if (item.travelMode === 'TRANSIT') {
      body.departureTime = new Date(departure).toISOString().replace(/\.\d{3}Z$/u, 'Z')
      body.computeAlternativeRoutes = true
      body.transitPreferences = { allowedTravelModes: item.transit }
    }
    return providerAttempt({ provider: 'google_routes', operation: 'compute' }, observe, async details => {
      const result = await fetchProviderJson('google_routes', fetch, ROUTES_URL, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-fieldmask': fieldMask }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(requestTimeoutMs),
      }, details)
      // The ID is made from the departure that was asked for, so it stays the same from one day to the next while the proxy moves.
      const options = parseRoutes(result, `${from}>${to}@${item.key === 'transit' ? real ?? departure : 0}${real === undefined ? '' : '~typical-week'}`)
      return real === undefined ? options : options.map(option => ({ ...option, estimated: true as const, basis: 'typical_week' as const }))
    })
  }
}

/**
 * A stand-in departure for a time Google will not plan transit for: the same weekday and wall-clock time, moved by whole weeks
 * to fall 1 to 8 days after `clock`. Whole weeks of the instant keep the weekday and the time except across a daylight-saving change.
 */
export function typicalWeekDeparture(departure: number, clock: number): number {
  return departure + Math.ceil((clock + DAY - departure) / (7 * DAY)) * 7 * DAY
}

function parseRoutes(value: unknown, scope: string): RouteOption[] {
  const payload = record(value)
  if (!payload || payload.error !== undefined) throw new ProviderError('google_routes', 'invalid_response')
  // Google answers 200 with an empty object when no route exists.
  if (payload.routes === undefined) return []
  if (!Array.isArray(payload.routes)) throw new ProviderError('google_routes', 'invalid_response')
  const options: RouteOption[] = []
  for (const entry of (payload.routes as unknown[]).slice(0, maxPerRequest)) {
    const option = parseRoute(entry, scope)
    if (option) options.push(option)
  }
  if (options.length === 0 && payload.routes.length > 0) throw new ProviderError('google_routes', 'invalid_response')
  return options
}

function seconds(value: unknown): number | null {
  const match = typeof value === 'string' ? /^(\d+(?:\.\d+)?)s$/u.exec(value) : null
  return match ? Number(match[1]) : null
}

const toMinutes = (total: number | null): number | null => total === null ? null : Math.max(0, Math.ceil(total / 60))

function parseRoute(value: unknown, scope: string): RouteOption | undefined {
  const route = record(value)
  if (!route) return undefined
  const legs = Array.isArray(route.legs) ? route.legs.map(record) : []
  const raw = legs.flatMap(leg => Array.isArray(leg?.steps) ? leg.steps.map(record) : [])
  type Piece = { mode: Mode; label: string; seconds: number | null; transit: boolean; merged: number }
  const pieces: Piece[] = []
  for (const step of raw) {
    const duration = seconds(step?.staticDuration)
    const details = record(step?.transitDetails)
    if (details) {
      pieces.push({ mode: transitMode(details), label: transitLabel(details), seconds: duration, transit: true, merged: 1 })
      continue
    }
    const mode = travelMode(step?.travelMode)
    if (!mode) continue
    const instruction = text(record(step?.navigationInstruction)?.instructions)
    const last = pieces.at(-1)
    if (last && !last.transit && last.mode === mode) {
      last.seconds = last.seconds === null || duration === null ? null : last.seconds + duration
      last.merged++
      continue
    }
    pieces.push({ mode, label: instruction ?? genericLabel(mode), seconds: duration, transit: false, merged: 1 })
  }
  const steps = pieces.map(piece => ({
    mode: piece.mode, label: piece.merged > 1 ? genericLabel(piece.mode) : piece.label, minutes: toMinutes(piece.seconds),
  }))
  const minutes = toMinutes(seconds(route.duration) ?? seconds(route.staticDuration))
  if (minutes === null && steps.length === 0) return undefined
  const transitSteps = pieces.filter(piece => piece.transit).length
  const option: RouteOption = {
    id: '', minutes, fare: fare(record(route.travelAdvisory)?.transitFare),
    transfers: transitSteps > 0 ? transitSteps - 1 : null, steps,
  }
  // Content-addressed, so the same route found again keeps its ID. The trip service rebinds it to a version and leg.
  option.id = 'g-' + createHash('sha256').update(JSON.stringify([scope, option.minutes, option.fare, option.transfers, option.steps]))
    .digest('hex').slice(0, 16)
  return option
}

function travelMode(value: unknown): Mode | undefined {
  switch (value) {
    case 'WALK': return 'walk'
    case 'BICYCLE': return 'bike'
    case 'DRIVE': return 'drive'
    case 'TWO_WHEELER': return 'scooter'
    default: return undefined
  }
}

const busTypes = new Set(['BUS', 'INTERCITY_BUS', 'TROLLEYBUS', 'SHARE_TAXI'])

function transitMode(details: Record<string, unknown>): Mode {
  const type = record(record(details.transitLine)?.vehicle)?.type
  return typeof type === 'string' && busTypes.has(type) ? 'bus' : 'rail'
}

function transitLabel(details: Record<string, unknown>): string {
  const line = record(details.transitLine)
  const vehicle = record(line?.vehicle)
  const name = text(line?.nameShort) ?? text(line?.name) ?? text(record(vehicle?.name)?.text) ?? 'Transit'
  const stops = record(details.stopDetails)
  const from = text(record(stops?.departureStop)?.name)
  const to = text(record(stops?.arrivalStop)?.name)
  return from && to ? `${name}: ${from} to ${to}` : to ? `${name} to ${to}` : name
}

function genericLabel(mode: Mode): string {
  return mode === 'walk' ? 'Walk' : mode === 'bike' ? 'Cycle' : mode === 'drive' ? 'Drive' : mode === 'scooter' ? 'Ride' : mode === 'bus' ? 'Bus' : mode === 'rail' ? 'Train' : 'Taxi'
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

// Google Money: whole `units` (a string) plus `nanos`. Absent when the fare is unknown for any step.
function fare(value: unknown): RouteOption['fare'] {
  const money = record(value)
  const currency = text(money?.currencyCode)
  if (!money || !currency) return null
  const units = money.units === undefined ? 0 : Number(money.units)
  const nanos = money.nanos === undefined ? 0 : Number(money.nanos)
  if (!Number.isFinite(units) || !Number.isFinite(nanos)) return null
  return { amount: Math.round((units + nanos / 1e9) * 100) / 100, currency }
}
