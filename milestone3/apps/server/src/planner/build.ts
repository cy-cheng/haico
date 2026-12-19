import { randomUUID } from 'node:crypto'
import type { Branch, Day, Itinerary, Leg, Stop, TripInfo } from '@waymark/contracts'
import { relinkLegs } from '../review/manual.js'
import type { DraftDay, DraftStop } from './schema.js'
import { tripDates } from './time.js'

function stopsOf(day: Day): Stop[] {
  return [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
}

// Turns the model's days into an itinerary. A stop that is already in the base day for the same candidate keeps its
// ID, so an unchanged stop is not reported as removed and added. Days the model leaves out come from the base.
export function buildItinerary(trip: TripInfo, base: Itinerary | null, drafted: DraftDay[]): { itinerary: Itinerary; errors: string[] } {
  const errors: string[] = []
  const days: Day[] = []
  const dates = tripDates(trip.firstDate, trip.lastDate)
  for (const given of drafted) {
    if (!dates.includes(given.date)) errors.push(`${given.date} is not a day of this trip (${trip.firstDate} to ${trip.lastDate}).`)
  }
  for (const date of dates) {
    const given = drafted.filter(day => day.date === date)
    const earlier = base?.days.find(day => day.date === date)
    if (given.length > 1) {
      errors.push(`${date} appears more than once.`)
      continue
    }
    if (!given.length) {
      if (earlier) days.push(structuredClone(earlier))
      else errors.push(`Provide ${date}. A day with no stops has an empty stops list.`)
      continue
    }
    days.push(buildDay(given[0], earlier, errors))
  }
  return { itinerary: { days }, errors }
}

function buildDay(given: DraftDay, earlier: Day | undefined, errors: string[]): Day {
  const reusable = new Map<string, string[]>()
  for (const stop of earlier ? stopsOf(earlier) : []) reusable.set(stop.candidateId, [...(reusable.get(stop.candidateId) ?? []), stop.id])
  const make = (stop: DraftStop): Stop => ({
    id: reusable.get(stop.candidateId)?.shift() ?? 's-' + randomUUID().slice(0, 8),
    candidateId: stop.candidateId, start: stop.start, end: stop.end, sourceIds: [...new Set(stop.sourceIds)],
  })
  const stops = given.stops.map(make)
  // A day that stays empty keeps its departure: a plan for Day 2 used to move the empty Day 1's start as well, and the app then opened on it.
  const empty = stops.length === 0 && !given.split && (!earlier || stopsOf(earlier).length === 0)
  const day: Day = { date: given.date, departAt: empty && earlier ? earlier.departAt : given.departAt, stops, legs: earlier ? structuredClone(earlier.legs) : [], split: null }
  if (given.split) {
    const after = stops[given.split.afterIndex]
    const meet = stops[given.split.meetingIndex]
    if (!after || !meet || given.split.meetingIndex !== given.split.afterIndex + 1) {
      errors.push(`${given.date}: the split must name a whole-group stop before it and the meetup stop right after it.`)
    } else if (given.split.branches.length === 2) {
      const known = new Map((earlier?.split?.branches ?? []).flatMap(branch => branch.legs).map(leg => [leg.fromStopId + '>' + leg.toStopId, leg]))
      const branches = given.split.branches.map((branch): Branch => {
        const branchStops = branch.stops.map(make)
        const chain = [after, ...branchStops, meet]
        const legs: Leg[] = chain.slice(1).map((to, index) => known.get(chain[index].id + '>' + to.id)
          ?? { fromStopId: chain[index].id, toStopId: to.id, mode: 'transit', minutes: null })
        return { memberIds: branch.memberIds, stops: branchStops, legs }
      }) as [Branch, Branch]
      day.split = { afterStopId: after.id, meetingStopId: meet.id, branches }
    }
  }
  relinkLegs(day)
  return day
}
