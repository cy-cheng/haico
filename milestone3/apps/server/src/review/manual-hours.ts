import type { Day, Itinerary, Stop, TripView, Warning } from '@waymark/contracts'
import { factsKey, type FactsMap } from '../planner/check.js'
import { localClock, localDate } from '../planner/time.js'
import { addDays } from '../trip/shift.js'

// Warning codes this module adds to a manual proposal. HOURS_UNKNOWN is the planner's own code, used the same way.
export const hoursCodes = ['HOURS_UNKNOWN', 'PLACE_CLOSED', 'OUTSIDE_HOURS']

function stopsOf(day: Day): Stop[] {
  return [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
}

// The stops a manual change added or moved (another time, another day), compared with the accepted itinerary. The rest were accepted as they are.
export function touchedStops(accepted: Itinerary, preview: Itinerary): { stop: Stop; date: string }[] {
  const before = new Map(accepted.days.flatMap(day => stopsOf(day).map(stop => [stop.id, { stop, date: day.date }] as const)))
  return preview.days.flatMap(day => stopsOf(day).filter(stop => {
    const prior = before.get(stop.id)
    return !prior || prior.date !== day.date || prior.stop.candidateId !== stop.candidateId
      || Date.parse(prior.stop.start) !== Date.parse(stop.start) || Date.parse(prior.stop.end) !== Date.parse(stop.end)
  }).map(stop => ({ stop, date: day.date })))
}

// Google reports a place's opening hours for the coming week only (today and the six days after it, in the place's time zone). A lookup for any
// other day would be paid for and could only answer "unknown", so it is not made, and nothing is said about that day.
export function inHoursHorizon(date: string, timezone: string, nowMs: number): boolean {
  const today = localDate(new Date(nowMs).toISOString(), timezone)
  return date >= today && date <= addDays(today, 6)
}

// The (place, date) pairs whose opening hours are worth looking up for this preview.
export function neededFacts(view: TripView, accepted: Itinerary, preview: Itinerary, nowMs: number): [string, string][] {
  const pairs = new Map<string, [string, string]>()
  for (const { stop, date } of touchedStops(accepted, preview)) {
    if (!inHoursHorizon(date, view.trip.timezone, nowMs)) continue
    const placeId = view.memory.candidates.find(item => item.id === stop.candidateId)?.place?.id
    if (placeId) pairs.set(factsKey(placeId, date), [placeId, date])
  }
  return [...pairs.values()]
}

// Opening-hours warnings for the stops a manual change touched, worded and coded like the planner's checks. A closed place or a stop outside
// its hours is a warning on that stop, never a refusal: the group may know something Google does not. Hours that were looked up and are
// unknown warn too (HOURS_UNKNOWN, as in plans); a place that was not looked up (no key, too many lookups) is not mentioned.
export function hoursWarnings(view: TripView, accepted: Itinerary, preview: Itinerary, facts: FactsMap): Warning[] {
  const warnings: Warning[] = []
  const zone = view.trip.timezone
  const clock = (iso: string) => localClock(iso, zone)
  for (const { stop, date } of touchedStops(accepted, preview)) {
    const candidate = view.memory.candidates.find(item => item.id === stop.candidateId)
    const key = candidate?.place?.id ? factsKey(candidate.place.id, date) : undefined
    if (!key || !facts.has(key)) continue
    const label = candidate?.label ?? stop.candidateId
    const intervals = facts.get(key)
    const when = `${clock(stop.start)}–${clock(stop.end)}`
    if (intervals === null || intervals === undefined) {
      warnings.push({ code: 'HOURS_UNKNOWN', stopId: stop.id, date, message: `Opening hours for ${label} on ${date} are not known. Check them before you go.` })
    } else if (intervals.length === 0) {
      warnings.push({ code: 'PLACE_CLOSED', stopId: stop.id, date, message: `${label} is closed on ${date}.` })
    } else if (!intervals.some(item => Date.parse(item.start) <= Date.parse(stop.start) && Date.parse(stop.end) <= Date.parse(item.end))) {
      const open = intervals.map(item => `${clock(item.start)}–${clock(item.end)}`).join(', ')
      warnings.push({ code: 'OUTSIDE_HOURS', stopId: stop.id, date, message: `${label} is open ${open} on ${date}, not ${when}.` })
    }
  }
  return warnings
}
