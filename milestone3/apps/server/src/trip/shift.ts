import type { Day, Itinerary, Stop } from '@waymark/contracts'

// Moving a trip in time keeps every wall-clock time (a 09:30 stop stays at 09:30) and recomputes the UTC offset for the new date and zone.
// The itinerary only stores ISO instants (stops, departures) and trip-local dates, so those are the only things that move.

const dayMs = 86_400_000

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * dayMs).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / dayMs)
}

// Every date from first to last inclusive. Unlike planner/time.ts#tripDates it has no 31-day cap (a trip may span 90 days).
export function datesBetween(first: string, last: string): string[] {
  return Array.from({ length: daysBetween(first, last) + 1 }, (_, index) => addDays(first, index))
}

type Wall = { date: string; time: string }

function wallOf(ms: number, timezone: string): Wall & { utcMs: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms))
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '00'
  const date = `${get('year')}-${get('month')}-${get('day')}`
  const time = `${get('hour')}:${get('minute')}:${get('second')}`
  return { date, time, utcMs: Date.parse(`${date}T${time}Z`) }
}

function offsetMs(ms: number, timezone: string): number {
  return wallOf(Math.floor(ms / 1000) * 1000, timezone).utcMs - Math.floor(ms / 1000) * 1000
}

function offsetText(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

// The instant at which a zone's clock shows this wall time. A time that happens twice (clocks go back) is the first one; a time the clock
// skips (spring forward) lands just after the gap, as if the earlier offset still applied.
function instantAt(wall: Wall, timezone: string): number {
  const naive = Date.parse(`${wall.date}T${wall.time}Z`)
  const offsets = [offsetMs(naive - dayMs, timezone), offsetMs(naive + dayMs, timezone)]
  const candidates = offsets.map(offset => naive - offset).sort((a, b) => a - b)
  return candidates.find(candidate => wallOf(candidate, timezone).utcMs === naive) ?? naive - offsets[0]!
}

export type Shift = { fromZone: string; toZone: string; days: number }

export function shiftInstant(iso: string, { fromZone, toZone, days }: Shift): string {
  const fraction = /T\d{2}:\d{2}:\d{2}(\.\d+)?/.exec(iso)?.[1] ?? ''
  const wall = wallOf(Date.parse(iso), fromZone)
  const instant = instantAt({ date: addDays(wall.date, days), time: wall.time }, toZone)
  const local = wallOf(instant, toZone)
  return `${local.date}T${local.time}${fraction}${offsetText(offsetMs(instant, toZone))}`
}

export function shiftItinerary(itinerary: Itinerary, shift: Shift): Itinerary {
  const move = (iso: string) => shiftInstant(iso, shift)
  const stops = (list: Stop[]): Stop[] => list.map(stop => ({ ...stop, start: move(stop.start), end: move(stop.end) }))
  const days: Day[] = itinerary.days.map(day => ({
    ...structuredClone(day),
    date: addDays(day.date, shift.days), departAt: move(day.departAt), stops: stops(day.stops),
    split: day.split && {
      ...day.split,
      branches: day.split.branches.map(branch => ({ ...branch, stops: stops(branch.stops) })) as [typeof day.split.branches[0], typeof day.split.branches[1]],
    },
  }))
  return { days }
}

// A day with nothing in it, the way a newly added trip day starts: the group leaves at 09:00.
export function emptyDay(date: string, timezone: string): Day {
  const instant = instantAt({ date, time: '09:00:00' }, timezone)
  const local = wallOf(instant, timezone)
  return { date, departAt: `${local.date}T${local.time}${offsetText(offsetMs(instant, timezone))}`, stops: [], legs: [], split: null }
}

const dateOnly = /^\d{4}-\d{2}-\d{2}$/
const instantWithOffset = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

// Moves every date ("2026-11-20") and ISO instant in a JSON value by whole days, keeping wall-clock times in the zone. Fields named in
// `except` are left alone. The demo seed uses it to put the sample trip in the near future.
export function shiftDates<T>(value: T, days: number, zone: string, except: readonly string[] = []): T {
  if (typeof value === 'string') {
    if (dateOnly.test(value)) return addDays(value, days) as T
    if (instantWithOffset.test(value)) return shiftInstant(value, { fromZone: zone, toZone: zone, days }) as T
    return value
  }
  if (Array.isArray(value)) return value.map(item => shiftDates(item, days, zone, except)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, except.includes(key) ? item : shiftDates(item, days, zone, except)])) as T
  }
  return value
}

// The sample trip's message timestamps stay where they were: they record when people wrote, not when the trip happens.
export const demoUnshifted = ['at', 'firstAt', 'lastAt'] as const
