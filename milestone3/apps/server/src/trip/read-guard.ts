import type { Actor, Id } from '@waymark/contracts'
import type { ChannelAccess } from '../auth/discord.js'
import { TripError } from '../review/service.js'

export const readableForMs = 30_000

export type ReadGuard = {
  // Throws 403 FORBIDDEN when the member can no longer read the channel. A yes is remembered for a short while, so a screen that
  // loads several resources does not ask Discord for each. `fresh` asks again: commands always do.
  mustRead(actor: Actor, channelId: Id, fresh?: boolean): Promise<void>
}

// The check behind both doors to a trip, the HTTP routes and the Discord bot: membership is the server's own check, and on top of
// it the person must still be able to read the trip's channel (spec §2, flow A-2).
export function createReadGuard(access: ChannelAccess, now: () => number = Date.now, ttlMs = readableForMs): ReadGuard {
  const allowed = new Map<string, number>()
  return {
    async mustRead(actor, channelId, fresh = false) {
      const key = actor.memberId + '\u0000' + channelId
      if (!fresh && (allowed.get(key) ?? 0) > now()) return
      if (!await access.read(actor.memberId, channelId)) {
        allowed.delete(key)
        throw new TripError(403, 'FORBIDDEN', 'You need to be able to read this channel to use this trip.')
      }
      allowed.set(key, now() + ttlMs)
      if (allowed.size > 2000) allowed.delete(allowed.keys().next().value!)
    },
  }
}
