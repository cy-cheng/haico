import type { Client, Message } from 'discord.js'
import type { Id } from '@waymark/contracts'
import { compareMessageIds } from '../memory/scope.js'
import type { IncomingMessage, MessageOutcome } from './messages.js'

// Reading messages from before the bot was looking: "Include earlier messages", a summary From reply / From here / All earlier, and
// the messages posted while the bot was down. Only the gateway's MessageCreate reaches the trip otherwise.
//
// Every message goes through the same door as a live one (`collect` -> TripPort.onMessage), so the trip decides whether it is inside
// the authorised range, and a message it has seen before gives back the job it already has: running this twice collects nothing twice.

export const pageSize = 100
export const defaultBackfillLimit = 500

type Page = { values(): IterableIterator<Message>; size: number }
type Fetcher = { messages: { fetch(options: { limit: number; before?: string }): Promise<Page> } }

const older = (a: Message, b: Message): number => compareMessageIds(a.id, b.id) ?? a.createdTimestamp - b.createdTimestamp

/**
 * Up to `limit` messages of a channel, oldest first, walking back from the newest page by page. `since` is the first message wanted
 * (inclusive): nothing before it is returned, and paging stops once it is reached.
 */
export async function fetchChannelHistory(client: Pick<Client, 'channels'>, channelId: Id, options: { since?: Id | null; limit?: number } = {}): Promise<Message[]> {
  const limit = options.limit ?? defaultBackfillLimit
  const channel = await client.channels.fetch(channelId)
  if (!channel?.isTextBased() || !('messages' in channel)) return []
  const found: Message[] = []
  let before: string | undefined
  while (found.length < limit) {
    const want = Math.min(pageSize, limit - found.length)
    const page = await (channel as unknown as Fetcher).messages.fetch({ limit: want, ...(before ? { before } : {}) })
    const batch = [...page.values()].sort((a, b) => older(b, a))
    let reached = false
    for (const message of batch) {
      if (options.since && (compareMessageIds(message.id, options.since) ?? 1) < 0) reached = true
      else found.push(message)
    }
    // A short page means the channel has nothing older.
    if (reached || batch.length < want) break
    before = batch.at(-1)!.id
  }
  return found.sort(older).slice(-limit)
}

export type BackfillDeps = {
  client: Pick<Client, 'channels'>
  collect: (message: IncomingMessage) => Promise<MessageOutcome>
  toIncoming: (message: Message) => IncomingMessage
  log: (message: string, error?: unknown) => void
  limit?: number
}

export type Backfill = (channelId: Id, options?: { since?: Id | null }) => Promise<{ seen: number; collected: number }>

export function createBackfill(deps: BackfillDeps): Backfill {
  return async function backfill(channelId, options = {}) {
    const messages = await fetchChannelHistory(deps.client, channelId, { since: options.since, limit: deps.limit })
    let collected = 0
    // Oldest first, so places show up on the shortlist in the order the group mentioned them.
    for (const message of messages) {
      try {
        if (await deps.collect(deps.toIncoming(message)) === 'collected') collected++
      } catch (error) {
        deps.log(`Waymark could not collect earlier message ${message.id}.`, error)
      }
    }
    return { seen: messages.length, collected }
  }
}
