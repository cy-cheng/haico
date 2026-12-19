import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Member, NewTrip, NightStay, TravelMode, TripInfo, TripPatch, TripPoint, TripView } from '@waymark/contracts'
import { readTrip, saveTrip, transaction, type Migration } from '../db/index.js'
import type { ChannelAccess } from '../auth/discord.js'
import { canonical } from '../jobs/canonical.js'
import { maxTripDays } from '../planner/time.js'
import { TripError } from '../review/service.js'
import { ensureInvite, inviteMatches } from './invite.js'

export const tripMigration: Migration = {
  id: 'trip-v1',
  sql: `
    CREATE TABLE trip_operations (
      scope TEXT NOT NULL, member_id TEXT NOT NULL, key TEXT NOT NULL,
      fingerprint TEXT NOT NULL, trip_id TEXT NOT NULL,
      PRIMARY KEY (scope, member_id, key)
    ) STRICT;
  `,
}

function invalid(message: string): never {
  throw new TripError(422, 'INVALID_INPUT', message)
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) invalid('Invalid ' + field + '.')
  return value.trim()
}

function day(value: unknown, field: string): string {
  const date = text(value, field, 10)
  const parsed = new Date(date + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    invalid('Use a real date in YYYY-MM-DD format for ' + field + '.')
  }
  return date
}

function strings(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > 20) invalid('Invalid ' + field + '.')
  return value.map(item => text(item, field, 80))
}

function nullable(value: unknown, field: string): string | null {
  return value === null ? null : text(value, field, 200)
}

const maxSpanDays = maxTripDays

function timezoneName(value: unknown): string {
  const timezone = text(value, 'timezone', 64)
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
  } catch {
    invalid('Use an IANA timezone such as Asia/Taipei.')
  }
  return timezone
}

// The date rules shared by creating a trip and editing its dates.
export function checkDates(firstDate: string, lastDate: string): void {
  if (lastDate < firstDate) invalid('The last date cannot be before the first date.')
  if ((Date.parse(lastDate) - Date.parse(firstDate)) / 86_400_000 >= maxSpanDays) invalid('A trip can span at most 90 days.')
}

// A place the trip starts or ends at, with an optional "HH:MM" time (leaving at / there by). `null` clears it.
function tripPoint(value: unknown, field: string): TripPoint | null {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Invalid ' + field + '.')
  const point = value as Record<string, unknown>
  if (Object.keys(point).some(key => !['label', 'time'].includes(key))) invalid('Unexpected field in ' + field + '.')
  const label = text(point.label, field + ' place', 120)
  const time = point.time ?? null
  if (time !== null && (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) invalid('Use a time like 08:30 for the ' + field + ' time.')
  return { label, time }
}

// The stay of single nights. Each date appears once; whether it falls inside the trip is checked where the trip's dates are known.
function nightStays(value: unknown): NightStay[] {
  if (!Array.isArray(value) || value.length > maxSpanDays) invalid('Invalid nights.')
  const seen = new Set<string>()
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) invalid('Invalid nights.')
    const night = item as Record<string, unknown>
    if (Object.keys(night).some(key => !['date', 'stay'].includes(key))) invalid('Unexpected field in nights.')
    const date = day(night.date, 'nights date')
    if (seen.has(date)) invalid(`${date} appears twice in nights.`)
    seen.add(date)
    return { date, stay: text(night.stay, 'nights stay', 120) }
  })
}

// Refuses nights outside the trip's dates. Used when the dates and the nights are both known.
export function checkNights(nights: readonly NightStay[] | undefined, firstDate: string, lastDate: string): void {
  const outside = nights?.find(night => night.date < firstDate || night.date >= lastDate)
  if (outside) invalid(`${outside.date} is not a night of this trip (the nights run from ${firstDate} to the day before ${lastDate}).`)
}

export const travelModes: readonly TravelMode[] = ['transit', 'drive', 'scooter', 'walk', 'bike']

function readDetails(value: unknown, partial: boolean): Partial<NonNullable<TripInfo['details']>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Invalid details.')
  const details = value as Record<string, unknown>
  if (Object.keys(details).some(key => !['cities', 'stay', 'flights', 'pace', 'transport', 'nights', 'start', 'end'].includes(key))) invalid('Unexpected details field.')
  if (partial && !Object.keys(details).length) invalid('Send at least one of cities, stay, flights, pace, transport, nights, start or end in details.')
  if ('transport' in details && !travelModes.includes(details.transport as TravelMode)) invalid(`transport must be one of ${travelModes.join(', ')}.`)
  // Creating a trip fills in whatever is left out; editing one changes only what is sent.
  const has = (key: string) => !partial || key in details
  return {
    ...(has('cities') && { cities: strings(details.cities ?? [], 'cities') }),
    ...(has('stay') && { stay: nullable(details.stay ?? null, 'stay') }),
    ...(has('flights') && { flights: nullable(details.flights ?? null, 'flights') }),
    ...(has('pace') && { pace: strings(details.pace ?? [], 'pace') }),
    ...('transport' in details && { transport: details.transport as TravelMode }),
    ...('nights' in details && { nights: nightStays(details.nights) }),
    ...('start' in details && { start: tripPoint(details.start, 'start') }),
    ...('end' in details && { end: tripPoint(details.end, 'end') }),
  }
}

// Validates the body of POST /trips. Unknown fields are refused, as for commands.
export function readNewTrip(value: unknown): NewTrip {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Expected a JSON object.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => !['name', 'channelId', 'timezone', 'firstDate', 'lastDate', 'details'].includes(key))) {
    invalid('Unexpected trip field.')
  }
  const channelId = text(input.channelId, 'channelId', 64)
  if (!/^[A-Za-z0-9_-]+$/.test(channelId)) invalid('Invalid channelId.')
  const timezone = timezoneName(input.timezone)
  const firstDate = day(input.firstDate, 'firstDate')
  const lastDate = day(input.lastDate, 'lastDate')
  checkDates(firstDate, lastDate)
  const trip: NewTrip = { name: text(input.name, 'name', 100), channelId, timezone, firstDate, lastDate }
  if (input.details !== undefined) {
    trip.details = readDetails(input.details, false) as NonNullable<NewTrip['details']>
    checkNights(trip.details.nights, firstDate, lastDate)
  }
  return trip
}

// Validates the fields of an `update_trip` command (the caller has already removed `kind`). Whether the dates fit together with
// the trip's current dates is checked when the command runs.
export function readTripPatch(input: Record<string, unknown>): TripPatch {
  const names = ['name', 'firstDate', 'lastDate', 'timezone', 'details', 'applyPolicy']
  if (Object.keys(input).some(key => !names.includes(key))) invalid('Unexpected command field.')
  if (!names.some(key => key in input)) invalid('Send at least one of name, firstDate, lastDate, timezone, details or applyPolicy.')
  const patch: TripPatch = {}
  if ('name' in input) patch.name = text(input.name, 'name', 100)
  if ('firstDate' in input) patch.firstDate = day(input.firstDate, 'firstDate')
  if ('lastDate' in input) patch.lastDate = day(input.lastDate, 'lastDate')
  if ('timezone' in input) patch.timezone = timezoneName(input.timezone)
  if ('details' in input) patch.details = readDetails(input.details, true)
  if ('applyPolicy' in input) {
    if (input.applyPolicy !== 'anyone' && input.applyPolicy !== 'organizer') invalid('applyPolicy is anyone or organizer.')
    patch.applyPolicy = input.applyPolicy
  }
  return patch
}

function emptyView(info: TripInfo, creator: Member): TripView {
  return {
    trip: info, members: [creator], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates: [], preferences: [], sources: [] },
    accepted: null, pending: [],
  }
}

// Replays the earlier answer for a retried key, and refuses the same key for a different request.
function seen(db: DatabaseSync, scope: string, memberId: string, key: string, fingerprint: string): string | null {
  const row = db.prepare('SELECT fingerprint, trip_id FROM trip_operations WHERE scope = ? AND member_id = ? AND key = ?')
    .get(scope, memberId, key)
  if (!row) return null
  if (row.fingerprint !== fingerprint) throw new TripError(409, 'KEY_REUSED', 'This key was already used for a different request.')
  return String(row.trip_id)
}

function remember(db: DatabaseSync, scope: string, memberId: string, key: string, fingerprint: string, tripId: string): void {
  db.prepare('INSERT INTO trip_operations (scope, member_id, key, fingerprint, trip_id) VALUES (?, ?, ?, ?, ?)')
    .run(scope, memberId, key, fingerprint, tripId)
}

export async function createTrip(
  db: DatabaseSync, access: ChannelAccess, member: Member, input: NewTrip, key: string,
): Promise<TripInfo> {
  const fingerprint = canonical(input)
  const replay = (id: string | null) => id ? readTrip(db, id)?.trip ?? null : null
  const earlier = replay(seen(db, 'create', member.id, key, fingerprint))
  if (earlier) return earlier
  if (db.prepare('SELECT 1 FROM trips WHERE channel_id = ?').get(input.channelId)) {
    throw new TripError(409, 'CHANNEL_ALREADY_BOUND', 'This Discord channel already has a trip.')
  }
  const channel = await access.read(member.id, input.channelId)
  if (!channel) throw new TripError(403, 'FORBIDDEN', 'You need to read this Discord channel to plan a trip for it.')
  return transaction(db, () => {
    const again = replay(seen(db, 'create', member.id, key, fingerprint))
    if (again) return again
    if (db.prepare('SELECT 1 FROM trips WHERE channel_id = ?').get(input.channelId)) {
      throw new TripError(409, 'CHANNEL_ALREADY_BOUND', 'This Discord channel already has a trip.')
    }
    const info: TripInfo = { ...input, id: randomUUID(), creatorId: member.id, organizerId: member.id, applyPolicy: 'anyone',
      ...(channel.name && { channelName: channel.name }) }
    saveTrip(db, emptyView(info, member))
    ensureInvite(db, info.id)
    remember(db, 'create', member.id, key, fingerprint, info.id)
    return info
  })
}

// Joining needs the trip's current invite token (`invite`, from the link). Someone who is already a member gets the trip back without one, so
// opening an old link twice is harmless; someone who left can use a current link again. Order of the checks: the trip exists, a member is let through, the token, the trip is not archived,
// and then the person can read the trip's Discord channel (a link alone never opens a channel the person is not in).
export async function joinTrip(
  db: DatabaseSync, access: ChannelAccess, member: Member, tripId: string, key: string, invite?: string,
): Promise<TripView> {
  const view = readTrip(db, tripId)
  if (!view) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
  const earlier = seen(db, 'join:' + tripId, member.id, key, 'join')
  const isMember = view.members.some(item => item.id === member.id)
  if (!isMember) {
    if (!inviteMatches(db, tripId, invite)) {
      throw new TripError(403, 'INVITE_INVALID', 'This invite link is no longer valid. Ask a trip organizer for a new one.')
    }
    if (view.trip.archived) throw new TripError(409, 'TRIP_ARCHIVED', 'This trip is archived, so nobody can join it right now.')
    if (!await access.read(member.id, view.trip.channelId)) {
      throw new TripError(403, 'FORBIDDEN', 'You need to read the trip’s Discord channel to join it.')
    }
  }
  return transaction(db, () => {
    const current = readTrip(db, tripId)
    if (!current) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
    seen(db, 'join:' + tripId, member.id, key, 'join')
    if (!current.members.some(item => item.id === member.id)) {
      // Someone who left or was removed gets in again only with a token that is valid now (removing a member replaces it), whatever key they send.
      // The token may have been replaced while the channel was being checked.
      if (!inviteMatches(db, tripId, invite)) {
        throw new TripError(403, 'INVITE_INVALID', 'This invite link is no longer valid. Ask a trip organizer for a new one.')
      }
      if (current.trip.archived) throw new TripError(409, 'TRIP_ARCHIVED', 'This trip is archived, so nobody can join it right now.')
      current.members.push({ id: member.id, name: member.name })
      // Someone who left and comes back is a member again, not a former one.
      if (current.formerMembers?.some(item => item.id === member.id)) {
        current.formerMembers = current.formerMembers.filter(item => item.id !== member.id)
        if (!current.formerMembers.length) delete current.formerMembers
      }
      saveTrip(db, current)
    }
    if (!earlier) {
      try {
        remember(db, 'join:' + tripId, member.id, key, 'join', tripId)
      } catch {
        // The same key arrived twice at once. The member is already added, so the second request reads the same state.
      }
    }
    return current
  })
}
