import type { Day, Itinerary, Leg, Mode, RouteOption, RoutesPort, Stop, TravelMode, TripView, Warning } from '@waymark/contracts'
import { canonical } from '../jobs/canonical.js'
import type { MemberLanguage } from './language.js'
import { planMessages } from './messages.js'
import { localClock } from './time.js'

const maxLookups = 8
// When the travel mode changes every leg of the trip is timed again. Driving, walking and cycling answers come straight from Routes.
const maxLookupsAll = 30
const lookupConcurrency = 4
const MINUTE = 60_000
// A walking-only answer longer than this is not trusted as the travel time: transit was wanted and is missing from the answer.
const maxWalkOnlyMinutes = 30
// With public transport a short walk is taken when it is nearly as fast as the bus or train: nobody waits for a bus to save three minutes.
const shortWalkMinutes = 15
const walkSlackMinutes = 5

type Located = { day: Day; leg: Leg; from: Stop; to: Stop }

// The Routes modes asked for each travel mode, and the mode a leg is shown with before its route is known.
export function routeModes(travel: TravelMode): Mode[] {
  return travel === 'transit' ? ['rail', 'bus', 'walk'] : [travel]
}
export const legMode = (travel: TravelMode): Leg['mode'] => travel === 'transit' ? 'transit' : travel

// The mode a leg is shown with for a route: what moves the group, or walking when nothing else does.
export function routeLegMode(option: RouteOption): Leg['mode'] {
  const modes = option.steps.map(step => step.mode)
  if (modes.includes('rail') || modes.includes('bus')) return 'transit'
  return modes.find(mode => mode !== 'walk') ?? modes[0] ?? 'transit'
}

/** The route Waymark picks for a leg: the fastest, except that with public transport a short walk wins when it is about as fast. */
export function pickRoute(options: readonly RouteOption[], travel: TravelMode): RouteOption | null {
  const timed = options.filter(option => option.minutes !== null)
  const fastest = timed.reduce<RouteOption | null>((best, option) => !best || option.minutes! < best.minutes! ? option : best, null)
  if (!fastest || travel !== 'transit') return fastest
  const walk = timed.filter(option => option.steps.every(step => step.mode === 'walk')).sort((a, b) => a.minutes! - b.minutes!)[0]
  return walk && walk.minutes! <= shortWalkMinutes && walk.minutes! <= fastest.minutes! + walkSlackMinutes ? walk : fastest
}

export const tripTravel = (view: TripView): TravelMode => view.trip.details?.transport ?? 'transit'

// Whether a route a member chose still fits the travel mode: a bus route does not when the group now drives.
export function routeFits(route: NonNullable<Leg['route']>, travel: TravelMode): boolean {
  const modes = new Set(route.steps.map(step => step.mode))
  const moving = [...modes].filter(mode => mode !== 'walk')
  if (travel === 'walk') return moving.length === 0
  if (travel === 'transit') return moving.every(mode => mode === 'rail' || mode === 'bus')
  return moving.length > 0 && moving.every(mode => mode === travel)
}

const legsOf = (day: Day) => [...day.legs, ...(day.split?.branches.flatMap(branch => branch.legs) ?? [])]
type Basis = 'typical_week' | 'web' | null
type Fastest = { minutes: number; basis: Basis; option: RouteOption }

// Runs `work` over `items` with at most `limit` at a time. The results keep the order of the items. The first failure stops the rest from starting.
export async function mapLimit<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let failed = false
  async function worker() {
    while (!failed && next < items.length) {
      const index = next++
      try { results[index] = await work(items[index]) } catch (error) { failed = true; throw error }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

// Fills in the travel time of legs the plan just created, from the fastest option Routes knows for that departure in the trip's travel mode.
// The time is written only when the gap between the two stops allows for it. Otherwise the leg stays unknown and a
// warning says the trip is tight. A Routes failure leaves the leg unknown: the plan is still reviewable.
// With `retimeAll` (the travel mode changes) every leg that has no route a member chose is timed again, on every day.
export async function estimateTravel(
  view: TripView, base: Itinerary | null, preview: Itinerary, routes: RoutesPort | undefined, signal?: AbortSignal, language?: MemberLanguage,
  travel: TravelMode = tripTravel(view), retimeAll = false,
): Promise<Warning[]> {
  const warnings: Warning[] = []
  // Every leg the plan made or will time is shown in the trip's mode, also without Routes.
  for (const day of preview.days) {
    const earlier = base?.days.find(item => item.date === day.date)
    if (!retimeAll && earlier && canonical(earlier) === canonical(day)) continue
    for (const leg of legsOf(day)) {
      // A new travel mode picks Waymark's routes again and drops a member's that no longer fits; one that still fits stays.
      if (leg.route && retimeAll && (leg.auto || !routeFits(leg.route, travel))) { delete leg.route; delete leg.auto }
      if (leg.route) continue
      if (retimeAll) leg.minutes = null
      if (leg.minutes === null) leg.mode = legMode(travel)
    }
  }
  if (!routes) return warnings
  const label = (stop: Stop) => view.memory.candidates.find(item => item.id === stop.candidateId)?.label ?? stop.candidateId
  const placeOf = (stop: Stop) => view.memory.candidates.find(item => item.id === stop.candidateId)?.place?.id
  const wanted: Located[] = []
  for (const day of preview.days) {
    const earlier = base?.days.find(item => item.date === day.date)
    if (!retimeAll && earlier && canonical(earlier) === canonical(day)) continue
    const known = new Set(retimeAll ? [] : [...(earlier?.legs ?? []), ...(earlier?.split?.branches.flatMap(branch => branch.legs) ?? [])]
      .map(leg => leg.fromStopId + '>' + leg.toStopId))
    const stops = new Map([...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])].map(stop => [stop.id, stop]))
    for (const leg of [...day.legs, ...(day.split?.branches.flatMap(branch => branch.legs) ?? [])]) {
      const from = stops.get(leg.fromStopId)
      const to = stops.get(leg.toStopId)
      if (from && to && leg.minutes === null && !leg.route && !known.has(leg.fromStopId + '>' + leg.toStopId)) wanted.push({ day, leg, from, to })
    }
  }
  // A lookup can now take ~10 s (a web search where Google has no transit), so a few run at a time. Their results are applied in order.
  const lookups = wanted.slice(0, retimeAll ? maxLookupsAll : maxLookups)
  const found = await mapLimit(lookups, lookupConcurrency, async ({ from, to }): Promise<Fastest | null> => {
    signal?.throwIfAborted()
    const fromPlace = placeOf(from)
    const toPlace = placeOf(to)
    if (!fromPlace || !toPlace || fromPlace === toPlace) return null
    let options: RouteOption[]
    try {
      options = await routes.options(fromPlace, toPlace, from.end, routeModes(travel))
    } catch {
      return null
    }
    const walkingOnly = options.every(option => option.minutes === null || (option.steps.length > 0 && option.steps.every(step => step.mode === 'walk')))
    const option = pickRoute(options, travel)
    // Transit was asked for. When only walking came back, the transit answer is missing (no transit planned for that time, or that request
    // failed), and a long walk says nothing about the real travel time: the leg stays unknown instead of being warned about.
    if (!option || (travel === 'transit' && walkingOnly && option.minutes! > maxWalkOnlyMinutes)) return null
    // An option marked estimated without a basis (older data) is a typical-week one.
    return { minutes: option.minutes!, basis: option.basis ?? (option.estimated ? 'typical_week' : null), option }
  })
  signal?.throwIfAborted()
  let fromWeb = 0
  for (const [index, { day, leg, from, to }] of lookups.entries()) {
    const fastest = found[index]
    if (!fastest) continue
    const { minutes, basis, option } = fastest
    if (basis === 'web') fromWeb++
    // The leg shows the way Waymark picked (walk, train, scooter…), and a member opens it to see or pick another.
    leg.route = structuredClone(option)
    leg.auto = true
    leg.mode = routeLegMode(option)
    const gap = Math.floor((Date.parse(to.start) - Date.parse(from.end)) / MINUTE)
    // A leg longer than the gap keeps its route, so the member sees how long it really takes, but no minutes: the plan has no room for them.
    if (gap >= minutes) leg.minutes = minutes
    else {
      warnings.push({ code: 'TRAVEL_TIGHT', stopId: to.id,
        message: planMessages(language).travelTight({ from: label(from), to: label(to), minutes, basis, gap,
          start: localClock(from.end, view.trip.timezone), end: localClock(to.start, view.trip.timezone), date: day.date }) })
    }
  }
  if (fromWeb > 0) warnings.push({ code: 'TRAVEL_ESTIMATED', message: planMessages(language).travelEstimated({ count: fromWeb }) })
  return warnings
}
