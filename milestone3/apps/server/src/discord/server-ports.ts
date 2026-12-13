import type { DatabaseSync } from 'node:sqlite'
import type { Actor, Id, TripPort } from '@waymark/contracts'
import type { ChannelAccess } from '../auth/discord.js'
import type { WaymarkServer } from '../http/server.js'
import { TripError } from '../review/service.js'
import { createReadGuard } from '../trip/read-guard.js'
import { discordDoor, type CardTrips, type ScopeStart } from './ports.js'
import type { MemberResolver } from './transport.js'

// The bot's ports on top of the real server. Nothing here talks to Discord except through `ChannelAccess`, the same check
// that guards creating and joining a trip.

export type BotTrips = CardTrips & Pick<TripPort, 'onMessage'> & {
  acceptedVersion: WaymarkServer['trips']['acceptedVersion']
}

type ServerTrips = WaymarkServer['trips']

// The Discord user ID is the Waymark member ID (the login stores it that way). Someone who is not a member of the trip bound to
// the channel is not a Waymark member there; a channel with no trip has nobody to turn away, so #18 can say "create it in the app".
export function memberFor(db: DatabaseSync): MemberResolver {
  const bound = db.prepare('SELECT 1 FROM trips WHERE channel_id = ?')
  const member = db.prepare(`SELECT 1 FROM trips, json_each(trips.snapshot, '$.members') AS member
    WHERE trips.channel_id = ? AND json_extract(member.value, '$.id') = ?`)
  return (userId, channelId) => {
    if (!/^\d{1,25}$/.test(userId)) return null
    return !bound.get(channelId) || member.get(channelId, userId) ? userId : null
  }
}

// Discord message IDs are snowflakes: the creation time sits in the high bits, counted from 2015-01-01.
const discordEpoch = 1420070400000n
export const snowflakeAt = (ms: number): Id => String((BigInt(ms) - discordEpoch) << 22n)

// The earliest message the trip may read. From a message is that message; From now on is the moment the epoch began; history is
// unbounded (`null`, the server caps it). Looked up from the collection epoch the server recorded.
export function scopeStart(db: DatabaseSync): ScopeStart {
  const started = db.prepare('SELECT started_at FROM memory_collections WHERE trip_id = ? AND epoch = ?')
  return async (_actor, view) => {
    const scope = view.scope
    if (!scope || view.collection === 'inactive') return null
    if (scope.mode === 'from_message') return scope.messageId
    if (scope.mode === 'history') return null
    const row = started.get(view.trip.id, view.epoch)
    return row ? snowflakeAt(Number(row.started_at)) : null
  }
}

// The server's trip port with one more rule: whoever clicks must still be able to read the channel the card is in, or the call
// answers 403 FORBIDDEN. Membership is checked by the server itself. A yes is remembered for a short while so one click does not
// ask Discord a dozen times; a command always asks again.
export function discordTrips(db: DatabaseSync, base: ServerTrips, access: ChannelAccess, now: () => number = Date.now): BotTrips {
  if (!base.onMessage) throw new Error('The trip service has no onMessage. Build the server with the memory service.')
  // The real channel, also for an archived trip (whose `channel_id` column is released, see boundChannel).
  const channelOf = db.prepare(`SELECT json_extract(snapshot, '$.trip.channelId') AS channel_id FROM trips WHERE id = ?`)
  const { mustRead } = createReadGuard(access, now)

  async function guarded<T>(actor: Actor, tripId: Id, work: () => Promise<T>, fresh = false): Promise<T> {
    // Membership first, so a stranger learns nothing about the channel.
    const result = await work()
    const row = channelOf.get(tripId)
    if (row) await mustRead(actor, String(row.channel_id), fresh)
    return result
  }

  const trips = {
    async forChannel(actor: Actor, channelId: Id) {
      const trip = await base.forChannel(actor, channelId)
      if (trip) await mustRead(actor, channelId)
      return trip
    },
    view: (actor: Actor, tripId: Id) => guarded(actor, tripId, () => base.view(actor, tripId)),
    proposal: (actor: Actor, tripId: Id, proposalId: Id) => guarded(actor, tripId, () => base.proposal(actor, tripId, proposalId)),
    job: (actor: Actor, tripId: Id, jobId: Id) => guarded(actor, tripId, () => base.job(actor, tripId, jobId)),
    acceptedVersion: (actor: Actor, tripId: Id, version: number) => guarded(actor, tripId, () => base.acceptedVersion(actor, tripId, version)),
    searchPlaces: (actor: Actor, tripId: Id, query: string) => guarded(actor, tripId, async () => {
      if (!base.searchPlaces) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'Place search is not available on this server.')
      return base.searchPlaces(actor, tripId, query)
    }),
    // Commands check first: nothing is written for someone who lost access. The key and Discord source pass through unchanged.
    async run(actor: Actor, tripId: Id, command: unknown, key: Id, discordSource?: unknown) {
      const row = channelOf.get(tripId)
      if (row) await mustRead(actor, String(row.channel_id), true)
      // Marked as Discord's door, so the run hooks (which fire for the app's commands too) can leave what a button already redraws alone.
      return discordDoor.run(true, () => (base.run as (...args: unknown[]) => Promise<unknown>)(actor, tripId, command, key, discordSource))
    },
    versions: (actor: Actor, tripId: Id) => guarded(actor, tripId, () => base.versions(actor, tripId)),
    ...(base.interpret && {
      interpret: (actor: Actor, tripId: Id, input: Parameters<NonNullable<typeof base.interpret>>[2]) =>
        guarded(actor, tripId, () => base.interpret!(actor, tripId, input), true),
    }),
    ...(base.requestPlaces && {
      // A write: the channel is checked first, like a command.
      async requestPlaces(actor: Actor, tripId: Id, share: Parameters<NonNullable<typeof base.requestPlaces>>[2],
        request: Parameters<NonNullable<typeof base.requestPlaces>>[3]) {
        const row = channelOf.get(tripId)
        if (row) await mustRead(actor, String(row.channel_id), true)
        return base.requestPlaces!(actor, tripId, share, request)
      },
    }),
    onMessage: base.onMessage.bind(base),
    // A gateway event, not a person's request: there is no one to check, and the memory service only follows messages it collected.
    onMessageEdited: base.onMessageEdited?.bind(base),
    onMessageDeleted: base.onMessageDeleted?.bind(base),
  }
  return trips as unknown as BotTrips
}
