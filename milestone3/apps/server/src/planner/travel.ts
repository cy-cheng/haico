import type { Day, Itinerary, Leg, RoutesPort, Stop, TripView, Warning } from '@waymark/contracts'
import { canonical } from '../jobs/canonical.js'
import type { MemberLanguage } from './language.js'
import { planMessages } from './messages.js'
import { localClock } from './time.js'

const maxLookups = 8
const lookupConcurrency = 4
const MINUTE = 60_000
// A walking-only answer longer than this is not trusted as the travel time: transit was wanted and is missing from the answer.
const maxWalkOnlyMinutes = 30

type Located = { day: Day; leg: Leg; from: Stop; to: Stop }
type Basis = 'typical_week' | 'web' | null
type Fastest = { minutes: number; basis: Basis }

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

// Fills in the travel time of legs the plan just created, from the fastest option Routes knows for that departure.
// The time is written only when the gap between the two stops allows for it. Otherwise the leg stays unknown and a
// warning says the trip is tight. A Routes failure leaves the leg unknown: the plan is still reviewable.
export async function estimateTravel(
  view: TripView, base: Itinerary | null, preview: Itinerary, routes: RoutesPort | undefined, signal?: AbortSignal, language?: MemberLanguage,
): Promise<Warning[]> {
  const warnings: Warning[] = []
  if (!routes) return warnings
  const label = (stop: Stop) => view.memory.candidates.find(item => item.id === stop.candidateId)?.label ?? stop.candidateId
  const placeOf = (stop: Stop) => view.memory.candidates.find(item => item.id === stop.candidateId)?.place?.id
  const wanted: Located[] = []
  for (const day of preview.days) {
    const earlier = base?.days.find(item => item.date === day.date)
    if (earlier && canonical(earlier) === canonical(day)) continue
    const known = new Set([...(earlier?.legs ?? []), ...(earlier?.split?.branches.flatMap(branch => branch.legs) ?? [])]
      .map(leg => leg.fromStopId + '>' + leg.toStopId))
    const stops = new Map([...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])].map(stop => [stop.id, stop]))
    for (const leg of [...day.legs, ...(day.split?.branches.flatMap(branch => branch.legs) ?? [])]) {
      const from = stops.get(leg.fromStopId)
      const to = stops.get(leg.toStopId)
      if (from && to && leg.minutes === null && !leg.route && !known.has(leg.fromStopId + '>' + leg.toStopId)) wanted.push({ day, leg, from, to })
    }
  }
  // A lookup can now take ~10 s (a web search where Google has no transit), so a few run at a time. Their results are applied in order.
  const lookups = wanted.slice(0, maxLookups)
  const found = await mapLimit(lookups, lookupConcurrency, async ({ from, to }): Promise<Fastest | null> => {
    signal?.throwIfAborted()
    const fromPlace = placeOf(from)
    const toPlace = placeOf(to)
    if (!fromPlace || !toPlace || fromPlace === toPlace) return null
    let minutes: number | null = null
    let basis: Basis = null
    let walkingOnly = true
    try {
      const options = await routes.options(fromPlace, toPlace, from.end, ['rail', 'bus', 'walk'])
      for (const option of options) {
        if (option.minutes === null) continue
        if (option.steps.length === 0 || option.steps.some(step => step.mode !== 'walk')) walkingOnly = false
        // An option marked estimated without a basis (older data) is a typical-week one.
        if (minutes === null || option.minutes < minutes) { minutes = option.minutes; basis = option.basis ?? (option.estimated ? 'typical_week' : null) }
      }
    } catch {
      return null
    }
    // Transit was asked for. When only walking came back, the transit answer is missing (no transit planned for that time, or that request
    // failed), and a long walk says nothing about the real travel time: the leg stays unknown instead of being warned about.
    if (minutes === null || (walkingOnly && minutes > maxWalkOnlyMinutes)) return null
    return { minutes, basis }
  })
  signal?.throwIfAborted()
  let fromWeb = 0
  for (const [index, { day, leg, from, to }] of lookups.entries()) {
    const fastest = found[index]
    if (!fastest) continue
    const { minutes, basis } = fastest
    if (basis === 'web') fromWeb++
    const gap = Math.floor((Date.parse(to.start) - Date.parse(from.end)) / MINUTE)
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
