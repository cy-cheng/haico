import type { TripInfo } from '@waymark/contracts'
import { localClock } from '../planner/time.js'
import { daysBetween } from '../trip/shift.js'

// How proposal differences are worded, for plans and manual changes alike: trip day numbers ("Day 3") and trip-local clock times ("08:30"),
// never a date or an ISO timestamp. The Discord cards and the app show these lines as they are.
type Where = Pick<TripInfo, 'firstDate' | 'timezone'>

export const dayNumber = (trip: Where, date: string) => daysBetween(trip.firstDate, date) + 1
export const dayName = (trip: Where, date: string) => `Day ${dayNumber(trip, date)}`

function clock(trip: Where, iso: string): string {
  try {
    return localClock(iso, trip.timezone)
  } catch {
    return iso
  }
}

export const span = (trip: Where, start: string, end: string) => `${clock(trip, start)}–${clock(trip, end)}`

export const describe = {
  departure: (trip: Where, date: string, from: string, to: string) => `${dayName(trip, date)} departure ${clock(trip, from)} → ${clock(trip, to)}`,
  add: (trip: Where, date: string, label: string, start: string, end: string) => `${dayName(trip, date)} · Add ${label} ${span(trip, start, end)}`,
  change: (trip: Where, date: string, label: string, was: [string, string], now: [string, string]) =>
    `${dayName(trip, date)} · Change ${label} ${span(trip, ...was)} → ${span(trip, ...now)}`,
  remove: (trip: Where, date: string, label: string) => `${dayName(trip, date)} · Remove ${label}`,
  move: (trip: Where, from: string, to: string, label: string, start: string, end: string) =>
    `${dayName(trip, to)} · Move ${label} from ${dayName(trip, from)}, ${span(trip, start, end)}`,
  reorder: (trip: Where, date: string, labels: string[]) => `${dayName(trip, date)} · Reorder: ${labels.join(' → ')}`,
  route: (trip: Where, date: string, text: string) => `${dayName(trip, date)} · ${text}`,
  leg: (trip: Where, date: string, from: string, to: string) => `${dayName(trip, date)} · Remove the direct travel leg from ${from} to ${to}`,
  split: (trip: Where, date: string, after: string, groups: string, meet: string, meetStart: string, change = false) =>
    `${dayName(trip, date)} · ${change ? 'Change the split' : 'Split'} after ${after}: ${groups}; meet at ${meet} ${clock(trip, meetStart)}`,
  merge: (trip: Where, date: string) => `${dayName(trip, date)} · Merge the groups back into one`,
}
