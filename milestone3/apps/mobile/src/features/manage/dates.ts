// Calendar maths for the trip date-range picker. Dates are 'YYYY-MM-DD' strings and all arithmetic is in UTC, so a date never
// shifts with the device's zone. Pure TypeScript so it is tested under Node.

export const maxTripDays = 90
const dayMs = 86_400_000

const pad = (value: number) => String(value).padStart(2, '0')
export const isoDate = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`
const at = (date: string) => Date.parse(`${date}T00:00:00Z`)

/** True for a real calendar date written as YYYY-MM-DD. */
export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = at(value)
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
}

export const addDays = (date: string, days: number) => new Date(at(date) + days * dayMs).toISOString().slice(0, 10)
/** Whole days from `a` to `b` (negative when b is earlier). */
export const daysBetween = (a: string, b: string) => Math.round((at(b) - at(a)) / dayMs)
/** Number of days in the trip, both ends included. */
export const tripLength = (first: string, last: string) => daysBetween(first, last) + 1

export type Month = { year: number; month: number } // month 1-12
export const monthOf = (date: string): Month => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) })
export function addMonths({ year, month }: Month, delta: number): Month {
  const index = year * 12 + (month - 1) + delta
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}
export const monthTitle = ({ year, month }: Month) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)))

export type Cell = { date: string; day: number; inMonth: boolean }

/** The month as full weeks (Sunday first), padded with the neighbouring months' days so every row has seven cells. */
export function monthGrid({ year, month }: Month): Cell[][] {
  const first = isoDate(year, month, 1)
  const lead = new Date(at(first)).getUTCDay()
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows = Math.ceil((lead + count) / 7)
  const weeks: Cell[][] = []
  for (let row = 0; row < rows; row += 1) {
    weeks.push(Array.from({ length: 7 }, (_, column) => {
      const date = addDays(first, row * 7 + column - lead)
      return { date, day: Number(date.slice(8, 10)), inMonth: date.startsWith(`${year}-${pad(month)}`) }
    }))
  }
  return weeks
}

/** A range being picked: `end` is null until the second tap. */
export type Range = { start: string | null; end: string | null }

/**
 * What a tap on `date` does. The first tap starts a range; a later day ends it; an earlier day moves the start; a tap after a complete
 * range, or one that would make the trip longer than `max` days, starts over from that day.
 */
export function tapDate(range: Range, date: string, max = maxTripDays): Range {
  const { start, end } = range
  if (!start || end) return { start: date, end: null }
  if (date < start) return { start: date, end: null }
  if (tripLength(start, date) > max) return { start: date, end: null }
  return { start, end: date }
}

/** The first and last day, with a lone first tap meaning a one-day trip; null while nothing is picked. */
export function resolveRange(range: Range): { first: string; last: string } | null {
  return range.start ? { first: range.start, last: range.end ?? range.start } : null
}

export type CellState = 'start' | 'end' | 'only' | 'inside' | 'none'
export function cellState(range: Range, date: string): CellState {
  const { start, end } = range
  if (!start) return 'none'
  if (!end) return date === start ? 'only' : 'none'
  if (start === end) return date === start ? 'only' : 'none'
  if (date === start) return 'start'
  if (date === end) return 'end'
  return date > start && date < end ? 'inside' : 'none'
}

const short = (date: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(at(date)))
const withYear = (date: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(at(date)))

/** "Dec 5 – Dec 7, 2026 · 3 days", or "Choose dates" while empty. */
export function describeRange(first: string, last: string): string {
  if (!isRealDate(first) || !isRealDate(last)) return 'Choose dates'
  const days = tripLength(first, last)
  const sameYear = first.slice(0, 4) === last.slice(0, 4)
  const span = first === last ? withYear(first) : sameYear ? `${short(first)} – ${withYear(last)}` : `${withYear(first)} – ${withYear(last)}`
  return `${span} · ${days} ${days === 1 ? 'day' : 'days'}`
}

/** The prompt above the grid: what the next tap does. */
export function rangeHint(range: Range): string {
  if (!range.start) return 'Tap the first day of the trip.'
  if (!range.end) return 'Now tap the last day, or Done for a one-day trip.'
  return `${describeRange(range.start, range.end)}. Tap a day to start again.`
}
