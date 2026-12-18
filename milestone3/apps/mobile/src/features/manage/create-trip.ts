import type { ChannelInfo, NewTrip, TravelMode } from '@waymark/contracts'
import { RequestError } from '../../platform/api'

// The create-trip form, kept free of React so tests can run it. The rules mirror readNewTrip in apps/server/src/trip/lifecycle.ts:
// the server decides, this only saves a round trip and says what is wrong in plain words.

export type TripForm = {
  name: string; firstDate: string; lastDate: string; timezone: string
  cities: string; stay: string; flights: string; pace: string
  /** How the group gets around: a TravelMode. Plans time every leg for it. */
  transport: TravelMode
}

export const emptyForm = (timezone: string): TripForm => ({ name: '', firstDate: '', lastDate: '', timezone, cities: '', stay: '', flights: '', pace: '', transport: 'transit' })

/** The choices the trip form offers, in order, with the words it shows. A scooter counts as driving. */
export const transportChoices: readonly { mode: TravelMode; label: string }[] = [
  { mode: 'transit', label: 'Public transport' }, { mode: 'drive', label: 'Car' }, { mode: 'scooter', label: 'Scooter' }, { mode: 'walk', label: 'Walking' }, { mode: 'bike', label: 'Bike' },
]
export const transportLabel = (mode: TravelMode | undefined) => transportChoices.find((item) => item.mode === (mode ?? 'transit'))?.label ?? 'Public transport'

/** The device's time zone, or UTC where the runtime does not report one. */
export function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

const day = (value: string) => {
  const parsed = new Date(`${value}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? parsed.getTime() : null
}

const list = (value: string) => value.split(/[,、\n]/).map((item) => item.trim()).filter(Boolean)

type Parsed = {
  name: string; firstDate: string; lastDate: string; timezone: string
  cities: string[]; stay: string; flights: string; pace: string[]; transport: TravelMode
}
export type ParsedForm = { ok: true; value: Parsed } | { ok: false; message: string }

/** Checks the form the way the server will and splits the comma lists. Shared by Create trip and Edit trip. */
export function parseTripForm(form: TripForm): ParsedForm {
  const fail = (message: string): ParsedForm => ({ ok: false, message })
  const name = form.name.trim()
  if (!name) return fail('Give the trip a name.')
  if (name.length > 100) return fail('Keep the trip name to 100 characters or fewer.')
  if (!form.firstDate.trim() && !form.lastDate.trim()) return fail('Choose the trip dates.')
  const first = day(form.firstDate.trim())
  if (first === null) return fail('Enter the first day as YYYY-MM-DD, for example 2026-12-05.')
  const last = day(form.lastDate.trim())
  if (last === null) return fail('Enter the last day as YYYY-MM-DD, for example 2026-12-07.')
  if (last < first) return fail('The last day cannot be before the first day.')
  if ((last - first) / 86_400_000 >= 90) return fail('A trip can span at most 90 days.')
  const timezone = form.timezone.trim()
  if (!timezone) return fail('Choose a time zone.')
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
  } catch {
    return fail('Use a time zone name such as Europe/Paris.')
  }
  const cities = list(form.cities)
  const pace = list(form.pace)
  const stay = form.stay.trim()
  const flights = form.flights.trim()
  if (cities.length > 20 || pace.length > 20) return fail('List at most 20 cities and 20 pace words.')
  if ([...cities, ...pace].some((item) => item.length > 80)) return fail('Keep each city or pace word to 80 characters or fewer.')
  if (stay.length > 200 || flights.length > 200) return fail('Keep the stay and flights notes to 200 characters or fewer.')
  return { ok: true, value: { name, firstDate: form.firstDate.trim(), lastDate: form.lastDate.trim(), timezone, cities, stay, flights, pace, transport: form.transport ?? 'transit' } }
}

export type Built = { ok: true; trip: NewTrip } | { ok: false; message: string }

/** Turns the form into the body of POST /trips for a channel, or says what to fix first. */
export function buildNewTrip(form: TripForm, channelId: string): Built {
  const parsed = parseTripForm(form)
  if (!parsed.ok) return parsed
  const { name, firstDate, lastDate, timezone, cities, pace, stay, flights, transport } = parsed.value
  const trip: NewTrip = { name, channelId, timezone, firstDate, lastDate }
  if (cities.length || pace.length || stay || flights || transport !== 'transit') {
    trip.details = { cities, stay: stay || null, flights: flights || null, pace, ...(transport !== 'transit' && { transport }) }
  }
  return { ok: true, trip }
}

/** What the server's refusal means for the person, in plain language. */
export function createErrorMessage(err: unknown): string {
  if (!(err instanceof RequestError)) return err instanceof Error ? err.message : 'Something went wrong. Try again.'
  switch (err.detail.code) {
    case 'CHANNEL_ALREADY_BOUND':
      return 'This Discord channel already has a trip. Ask a trip member to invite you, or open it from Switch trip.'
    case 'FORBIDDEN':
      return 'Your Discord account cannot read this channel, so you cannot plan a trip for it. Ask for access to the channel and try again.'
    case 'CHANNEL_CHECK_UNAVAILABLE':
      return 'Waymark could not check your access to this channel right now. Try again in a moment. If it keeps failing, the server owner needs to finish setting up the Discord bot.'
    case 'AUTH_NOT_CONFIGURED':
      return 'Discord sign-in is not set up on this server yet, so trips cannot be created here.'
    case 'UNAUTHENTICATED':
      return 'Your session ended. Sign in again, then create the trip.'
    case 'RATE_LIMITED':
      return 'Too many attempts in a row. Wait a moment and try again.'
    case 'KEY_REUSED':
      return 'That request was already sent with different details. Press Create trip again.'
    case 'INVALID_INPUT':
      return err.detail.message
    default:
      return err.status >= 500 ? 'The trip server had a problem. Try again in a moment.' : err.detail.message
  }
}

/**
 * One idempotency key per distinct request: pressing Create again after a dropped connection repeats the same key (so the server
 * replays the trip it already made), while an edited form gets a fresh one.
 */
export function createKeeper(newKey: () => string) {
  let last: { body: string; key: string } | null = null
  return (trip: NewTrip) => {
    const body = JSON.stringify(trip)
    if (last?.body !== body) last = { body, key: newKey() }
    return last.key
  }
}

export type ChannelStatus = {
  /** Heading line: the channel, as a person knows it. */ title: string
  /** Second line, e.g. the Discord server. */ subtitle: string | null
  /** One sentence about what the check found. */ note: string
  tone: 'ok' | 'warn' | 'neutral'
  /** The trip cannot be created for this channel (cannot read it, or it already has a trip). */ blocked: boolean
  /** The trip that already exists here, when this person is a member of it. */ openTripId: string | null
}

/** What to show for GET /api/v1/channels/{id}: names and access, or why they are unknown. */
export function channelStatus(info: ChannelInfo | null, channelId: string): ChannelStatus {
  if (!info) return { title: `Channel ${channelId}`, subtitle: null, note: 'Waymark could not check this channel, so its name is not shown. You can still create the trip.', tone: 'neutral', blocked: false, openTripId: null }
  const title = info.name ? `#${info.name}` : `Channel ${channelId}`
  const subtitle = info.guildName ?? null
  if (info.hasTrip) {
    return {
      title, subtitle, tone: 'warn', blocked: true, openTripId: info.tripId ?? null,
      note: info.tripId ? 'This channel already has a trip, and you are a member of it.' : 'This channel already has a trip. Ask a member to invite you instead of creating another.',
    }
  }
  if (info.canRead === false) {
    return { title, subtitle, tone: 'warn', blocked: true, openTripId: null, note: 'Your Discord account cannot read this channel, so you cannot plan a trip for it. Ask for access and try again.' }
  }
  if (!info.resolved || info.canRead === null) {
    return { title, subtitle, tone: 'neutral', blocked: false, openTripId: null, note: info.note || 'This server has no Discord bot connected, so the channel name and your access cannot be checked. You can still create the trip.' }
  }
  return { title, subtitle, tone: 'ok', blocked: false, openTripId: null, note: 'You can read this channel.' }
}
