import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Member, NewTrip, TripInfo, TripView } from '@waymark/contracts'
import { readTrip, saveTrip, transaction, type Migration } from '../db/index.js'
import type { ChannelAccess } from '../auth/discord.js'
import { canonical } from '../jobs/canonical.js'
import { TripError } from '../review/service.js'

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

// Validates the body of POST /trips. Unknown fields are refused, as for commands.
export function readNewTrip(value: unknown): NewTrip {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Expected a JSON object.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => !['name', 'channelId', 'timezone', 'firstDate', 'lastDate', 'details'].includes(key))) {
    invalid('Unexpected trip field.')
  }
  const channelId = text(input.channelId, 'channelId', 64)
  if (!/^[A-Za-z0-9_-]+$/.test(channelId)) invalid('Invalid channelId.')
  const timezone = text(input.timezone, 'timezone', 64)
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
  } catch {
    invalid('Use an IANA timezone such as Asia/Taipei.')
  }
  const firstDate = day(input.firstDate, 'firstDate')
  const lastDate = day(input.lastDate, 'lastDate')
  if (lastDate < firstDate) invalid('The last date cannot be before the first date.')
  if ((Date.parse(lastDate) - Date.parse(firstDate)) / 86_400_000 >= 90) invalid('A trip can span at most 90 days.')
  const trip: NewTrip = { name: text(input.name, 'name', 100), channelId, timezone, firstDate, lastDate }
  if (input.details !== undefined) {
    if (!input.details || typeof input.details !== 'object' || Array.isArray(input.details)) invalid('Invalid details.')
    const details = input.details as Record<string, unknown>
    if (Object.keys(details).some(key => !['cities', 'stay', 'flights', 'pace'].includes(key))) invalid('Unexpected details field.')
    trip.details = {
      cities: strings(details.cities ?? [], 'cities'), stay: nullable(details.stay ?? null, 'stay'),
      flights: nullable(details.flights ?? null, 'flights'), pace: strings(details.pace ?? [], 'pace'),
    }
  }
  return trip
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
    const info: TripInfo = { ...input, id: randomUUID(), creatorId: member.id, ...(channel.name && { channelName: channel.name }) }
    saveTrip(db, emptyView(info, member))
    remember(db, 'create', member.id, key, fingerprint, info.id)
    return info
  })
}

export async function joinTrip(
  db: DatabaseSync, access: ChannelAccess, member: Member, tripId: string, key: string,
): Promise<TripView> {
  const view = readTrip(db, tripId)
  if (!view) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
  const earlier = seen(db, 'join:' + tripId, member.id, key, 'join')
  if (!earlier && !view.members.some(item => item.id === member.id)) {
    if (!await access.read(member.id, view.trip.channelId)) {
      throw new TripError(403, 'FORBIDDEN', 'You need to read the trip’s Discord channel to join it.')
    }
  }
  return transaction(db, () => {
    const current = readTrip(db, tripId)
    if (!current) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
    seen(db, 'join:' + tripId, member.id, key, 'join')
    if (!current.members.some(item => item.id === member.id)) {
      // A member who was removed after joining cannot rejoin on an old key: the receipt only covers the first join.
      if (earlier) throw new TripError(403, 'FORBIDDEN', 'You are no longer a member of this trip.')
      current.members.push(member)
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
