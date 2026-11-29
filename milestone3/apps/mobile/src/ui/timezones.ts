// Time zones for the trip pickers: a list the person can search, the UTC offset of each and a curated fallback for runtimes
// without Intl.supportedValuesOf (older Hermes). Pure TypeScript so it is tested under Node.

/** Common travel zones, shown first and used on runtimes that cannot list every zone. */
export const commonZones: readonly string[] = [
  'Asia/Taipei', 'Asia/Tokyo', 'Asia/Seoul', 'Asia/Hong_Kong', 'Asia/Singapore', 'Asia/Bangkok', 'Asia/Shanghai', 'Asia/Manila',
  'Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Rome', 'Europe/Madrid', 'Europe/Istanbul',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Toronto', 'America/Mexico_City',
  'America/Sao_Paulo', 'Pacific/Honolulu', 'Australia/Sydney', 'Australia/Melbourne', 'Pacific/Auckland', 'Africa/Cairo', 'UTC',
]

/** Every IANA zone the runtime knows, or the curated list when it cannot say. Always contains `UTC`, sorted. */
export function allZones(): string[] {
  let names: string[] = []
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
    if (typeof supported === 'function') names = supported.call(Intl, 'timeZone')
  } catch {
    names = []
  }
  return [...new Set([...(names.length ? names : commonZones), 'UTC'])].sort((a, b) => a.localeCompare(b))
}

/** The zone's offset from UTC in minutes at `instant` (ms), or null when the runtime does not know the zone. */
export function utcOffsetMinutes(zone: string, instant: number): number | null {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(instant)).map(({ type, value }) => [type, value]))
    const wall = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`)
    return Number.isNaN(wall) ? null : Math.round((wall - Math.floor(instant / 1000) * 1000) / 60_000)
  } catch {
    return null
  }
}

/** "UTC+8", "UTC−3:30", "UTC" (minutes from UTC). */
export function formatOffset(minutes: number): string {
  if (minutes === 0) return 'UTC'
  const sign = minutes < 0 ? '−' : '+'
  const abs = Math.abs(minutes)
  const hours = Math.floor(abs / 60)
  const rest = abs % 60
  return `UTC${sign}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`
}

/** "Asia/Hong_Kong" → "Asia / Hong Kong". */
export const zoneTitle = (zone: string) => zone.replaceAll('_', ' ').replaceAll('/', ' / ')

export type ZoneOption = { zone: string; offset: number | null; offsetLabel: string }

/** `at` is the instant whose offset to show (a trip date, so daylight saving matches the trip); default now. */
export function zoneOption(zone: string, at: number = Date.now()): ZoneOption {
  const offset = utcOffsetMinutes(zone, at)
  return { zone, offset, offsetLabel: offset === null ? '' : formatOffset(offset) }
}

const squash = (text: string) => text.toLowerCase().replaceAll('_', ' ').replaceAll('/', ' ').replace(/[−–]/g, '-').replace(/\s+/g, ' ').trim()

/**
 * Zones matching what was typed. Every word must start a word of the zone name or appear in its offset, so "tok" finds Tokyo, "hong kong"
 * finds Hong Kong, "utc+9" and "+5:30" find by offset, and "ta" does not find Kolkata. An empty query returns the list unchanged.
 */
export function filterZones(options: readonly ZoneOption[], query: string): ZoneOption[] {
  const words = squash(query).split(' ').filter(Boolean)
  if (!words.length) return [...options]
  return options.filter((option) => {
    const nameWords = squash(option.zone).split(' ')
    const offset = squash(option.offsetLabel)
    return words.every((word) => nameWords.some((part) => part.startsWith(word)) || (/[+\-\d]/.test(word) && offset.includes(word)))
  })
}

/** True when the runtime accepts the zone name. */
export function isKnownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}
