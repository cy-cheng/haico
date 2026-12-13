import type { Day, Itinerary, Leg, RoutesPort, Stop, TripView, Warning } from '@waymark/contracts'
import { canonical } from '../jobs/canonical.js'
import type { MemberLanguage } from './language.js'
import { planMessages } from './messages.js'
import { localClock } from './time.js'

const maxLookups = 8
const MINUTE = 60_000
// A walking-only answer longer than this is not trusted as the travel time: transit was wanted and is missing from the answer.
const maxWalkOnlyMinutes = 30

type Located = { day: Day; leg: Leg; from: Stop; to: Stop }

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
  for (const { day, leg, from, to } of wanted.slice(0, maxLookups)) {
    signal?.throwIfAborted()
    const fromPlace = placeOf(from)
    const toPlace = placeOf(to)
    if (!fromPlace || !toPlace || fromPlace === toPlace) continue
    let minutes: number | null = null
    let estimated = false
    let walkingOnly = true
    try {
      const options = await routes.options(fromPlace, toPlace, from.end, ['rail', 'bus', 'walk'])
      for (const option of options) {
        if (option.minutes === null) continue
        if (option.steps.length === 0 || option.steps.some(step => step.mode !== 'walk')) walkingOnly = false
        if (minutes === null || option.minutes < minutes) { minutes = option.minutes; estimated = option.estimated === true }
      }
    } catch {
      continue
    }
    if (minutes === null) continue
    // Transit was asked for. When only walking came back, the transit answer is missing (no transit planned for that time, or that request
    // failed), and a long walk says nothing about the real travel time: the leg stays unknown instead of being warned about.
    if (walkingOnly && minutes > maxWalkOnlyMinutes) continue
    const gap = Math.floor((Date.parse(to.start) - Date.parse(from.end)) / MINUTE)
    if (gap >= minutes) leg.minutes = minutes
    else {
      warnings.push({ code: 'TRAVEL_TIGHT', stopId: to.id,
        message: planMessages(language).travelTight({ from: label(from), to: label(to), minutes, estimated, gap,
          start: localClock(from.end, view.trip.timezone), end: localClock(to.start, view.trip.timezone), date: day.date }) })
    }
  }
  return warnings
}
