// Trip-local clock helpers. Itineraries store ISO instants with a UTC offset, and days are trip-local dates.

export function localDate(iso: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(iso))
  return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value).join('-')
}

export function localClock(iso: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso))
  return ['hour', 'minute'].map(key => parts.find(part => part.type === key)?.value).join(':')
}

// "+08:00" for a trip-local date, taken at noon so a daylight-saving change at midnight cannot confuse it.
export function offsetFor(date: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(date + 'T12:00:00Z'))
  const name = parts.find(part => part.type === 'timeZoneName')?.value ?? 'GMT'
  return name === 'GMT' ? '+00:00' : name.replace('GMT', '')
}

export const isoWithOffset = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

export function validInstant(value: unknown): value is string {
  return typeof value === 'string' && isoWithOffset.test(value) && Number.isFinite(Date.parse(value))
}

// The longest trip the server accepts (create_trip and update_trip refuse more). Planning covers every day of the trip, so it has the same limit.
export const maxTripDays = 90

// Every date of a trip, first to last. At most `maxTripDays` of them: a longer span is cut there rather than looping without end.
export function tripDates(first: string, last: string): string[] {
  const dates: string[] = []
  for (let time = Date.parse(first + 'T00:00:00Z'); time <= Date.parse(last + 'T00:00:00Z') && dates.length < maxTripDays; time += 86_400_000) {
    dates.push(new Date(time).toISOString().slice(0, 10))
  }
  return dates
}
