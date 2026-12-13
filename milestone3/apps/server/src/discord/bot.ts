import { Client, Events, GatewayIntentBits, Partials, type Interaction, type Message, type PartialMessage } from 'discord.js'
import type { Id, SummaryRange, TripPort } from '@waymark/contracts'
import { compareMessageIds } from '../memory/scope.js'
import { createBackfill, type Backfill } from './backfill.js'
import { buildNote } from './cards.js'
import { createCardAdapter, type CardAdapter, type CardAdapterOptions } from './card-adapter.js'
import { createMessageCollector, createMessageHandler, type IncomingMessage, type MessageLifecycle } from './messages.js'
import type { CardInteraction, CardStore, CardTrips, ScopeStart } from './ports.js'
import { createReviewAdapter, type ReviewAdapterOptions } from './review-adapter.js'
import type { ReviewMessage } from './review-cards.js'
import { createDiscordTransport, type MemberResolver } from './transport.js'

// The environment variable that holds the bot token. This file is the only place that reads it.
export const botTokenVariable = 'DISCORD_BOT_TOKEN'

type ReviewTrips = Parameters<typeof createReviewAdapter>[0]

export type DiscordBotDeps = {
  // The shared TripPort, plus `acceptedVersion` (any accepted version, for the #20 card) which the contract does not have yet.
  trips: CardTrips & Pick<TripPort, 'onMessage'> & MessageLifecycle & Pick<ReviewTrips, 'acceptedVersion'>
  // The public HTTPS origin that "Open in app" links point at (config.publicUrl).
  appOrigin: string
  // Persists card bindings across restarts. Defaults to memory, so cards posted before a restart stop working.
  store?: CardStore
  // Turns a Discord user into the trip member ID. Defaults to the Discord user ID itself.
  memberFor?: MemberResolver
  // The earliest message the trip may read, for capping From reply / From here. Defaults to what the trip scope says.
  scopeStart?: ScopeStart
  // Signs the private Download .ics link (`calendarLinks(db, config)` from trip/calendar-link.ts). Without it the button says it is unavailable.
  calendarLinks?: ReviewAdapterOptions['calendarLinks']
  // Persists the #20/#21 registrations and the Save & finish dialogs. Registered cards are restored when the bot starts.
  reviewStore?: ReviewAdapterOptions['store']
  // Discord user IDs of persona bots (config.discord.personaBots): messages from these bot accounts are read as members' messages.
  // For test guilds only. The Waymark bot's own ID never counts, even when listed. Empty by default.
  personaBots?: readonly string[]
  // Overrides the token (config.discord.botToken). Otherwise `env.DISCORD_BOT_TOKEN`, then process.env.
  token?: string | null
  env?: Record<string, string | undefined>
  // Counts earlier messages for the "Include earlier messages" button. Defaults to reading up to 100 before the mention.
  earlierMessages?: CardAdapterOptions['earlierMessages']
  // How often an open #19 card re-reads its job. 3000 by default; 0 leaves that to `onJobFinished`.
  pollIntervalMs?: number
  // The channels of trips that are collecting, each with the earliest message still worth reading (null: no lower bound). The bot
  // reads what was posted there while it was away, at start and whenever the gateway reconnects. Without it nothing is caught up.
  activeChannels?: () => Promise<{ channelId: Id; since: Id | null }[]> | { channelId: Id; since: Id | null }[]
  log?: (message: string, error?: unknown) => void
  // For tests.
  client?: Client
}

export type DiscordBot = {
  client: Client
  // Post cards and refresh them. `connectDiscord` calls these when imports, summaries and jobs finish.
  cards: CardAdapter
  // The #20/#21 adapter. Cards saved in `reviewStore` are already registered when `startDiscordBot` returns.
  review: ReturnType<typeof createReviewAdapter>
  // Posts a message of the bot's own in a channel (the one-time welcome). Rejects when the channel cannot be written to.
  post(channelId: string, message: ReviewMessage): Promise<unknown>
  // The bot's own Discord user ID, once it is logged in.
  userId(): string | undefined
  // The guild a channel belongs to, for jump links. Undefined for a channel the bot cannot see.
  guildOf(channelId: string): Promise<string | undefined>
  // Reads a channel's earlier messages into the trip (bounded, oldest first, safe to repeat). `since` is the first message wanted.
  backfill: Backfill
  // Reads what a command needs from before the bot was looking. `forSummary` runs before a `summarize` job starts and covers its range;
  // `afterCollect` runs once a `collect` has set the scope. Both only act while collection is on, and never read outside the scope.
  readEarlier: {
    forSummary(actor: { memberId: Id }, tripId: Id, range: SummaryRange): Promise<void>
    afterCollect(actor: { memberId: Id }, tripId: Id): Promise<void>
  }
  // Reads what the active trips' channels got while the bot was away. Calls made while one is running share it.
  catchUp(): Promise<void>
  // Resolves when every message and click received so far has been handled. `close` waits for it too; tests use it to know a click is done.
  idle(): Promise<void>
  close(): Promise<void>
}

const noPersonas: ReadonlySet<string> = new Set()

// What the gateway needs from a discord.js message. `personaBots` are bot accounts that play members (test guilds); the Waymark bot
// itself is never one.
export function toIncoming(message: Message, botId: string, personaBots: ReadonlySet<string> = noPersonas): IncomingMessage {
  const persona = message.author.bot && message.author.id !== botId && personaBots.has(message.author.id)
  return {
    id: message.id, channelId: message.channelId, ...(message.guildId ? { guildId: message.guildId } : {}), authorId: message.author.id,
    fromBot: (message.author.bot && !persona) || message.system, content: message.content, createdAt: message.createdTimestamp, url: message.url,
    // A reply ping (`<@id>` is absent from the text) must not count; only a typed mention does.
    mentionsBot: message.content.includes(`<@${botId}>`) || message.content.includes(`<@!${botId}>`),
    replyToMessageId: message.reference?.messageId ?? null,
    attachments: [...message.attachments.values()].map(file => ({ url: file.url, contentType: file.contentType })),
    embeds: message.embeds.map(embed => ({
      url: embed.url, author: embed.author?.name ?? null, thumbnailUrl: embed.thumbnail?.url ?? null,
      title: embed.title ?? null, description: embed.description ?? null, siteName: embed.provider?.name ?? null,
    })),
  }
}

// Logs in and wires the gateway to the cards. It needs the privileged Message Content intent (switch it on for the bot in the Discord
// developer portal), or mentions arrive with empty text and nothing is collected.
export async function startDiscordBot(deps: DiscordBotDeps): Promise<DiscordBot> {
  const token = deps.token ?? (deps.env ?? process.env)[botTokenVariable]?.trim()
  if (!token && !deps.client) throw new Error(`${botTokenVariable} is not set, so the Discord bot cannot log in.`)
  const log = deps.log ?? ((message, error) => console.error(message, error ?? ''))
  const memberFor: MemberResolver = deps.memberFor ?? (userId => userId)
  const personas: ReadonlySet<string> = new Set(deps.personaBots ?? [])
  const client = deps.client ?? new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    // Without partial messages, Discord does not report the edit or deletion of a message this process never saw (anything from before a restart).
    partials: [Partials.Message, Partials.Channel],
  })
  const { transport, dispatch } = createDiscordTransport(client)
  const collector = createMessageCollector({ trips: deps.trips, memberFor })
  const backfill = createBackfill({ client, collect: collector.collect, toIncoming: message => toIncoming(message, client.user!.id, personas), log })
  // A summary or a wider scope reads messages the bot never saw live. `connectDiscord` hooks these into the server's `run`: the earlier
  // messages are fetched before a summary job starts, and right after a collect widens the scope. Both are bounded and safe to repeat.
  async function readForSummary(actor: { memberId: Id }, tripId: Id, range: SummaryRange): Promise<void> {
    const view = await deps.trips.view(actor, tripId)
    if (view.collection !== 'active') return
    const start = await deps.scopeStart?.(actor, view) ?? null
    const since = range.mode === 'all_earlier' ? start : start && (compareMessageIds(start, range.messageId) ?? -1) > 0 ? start : range.messageId
    await backfill(view.trip.channelId, { since })
  }
  async function readAfterCollect(actor: { memberId: Id }, tripId: Id): Promise<void> {
    const view = await deps.trips.view(actor, tripId)
    if (view.collection === 'active') await backfill(view.trip.channelId, { since: await deps.scopeStart?.(actor, view) ?? null })
  }
  // The review adapter tells the card adapter when a proposal was decided, so the #19 draft card closes. The card adapter is built next.
  const late: { cards?: CardAdapter } = {}
  async function guildOf(channelId: string): Promise<string | undefined> {
    const channel = await client.channels.fetch(channelId).catch(() => null)
    return channel && 'guildId' in channel && channel.guildId ? channel.guildId : undefined
  }
  const review = createReviewAdapter(deps.trips, transport, deps.appOrigin, {
    calendarLinks: deps.calendarLinks, store: deps.reviewStore, botId: () => client.user?.id, guildOf,
    onProposalChanged: async (actor, tripId, proposalId) => { await late.cards?.refreshProposal(actor, tripId, proposalId) },
  })
  review.restore()
  const cards = createCardAdapter({
    trips: deps.trips, transport, appOrigin: deps.appOrigin, review, store: deps.store, scopeStart: deps.scopeStart,
    pollIntervalMs: deps.pollIntervalMs ?? 3000, earlierMessages: deps.earlierMessages ?? (async (_actor, mention) => {
      // Up to 100 messages before the mention: enough to say "100+" on the button without paging through the whole history.
      const channel = await client.channels.fetch(mention.channelId)
      if (!channel?.isTextBased()) return null
      const found = await channel.messages.fetch({ limit: 100, before: mention.messageId })
      // Only what would be read counts: the bot's own cards, other bots, system notices, empty messages and mentions are in the page too.
      const readable: Message[] = []
      for (const message of found.values()) {
        if (await collector.collectable(toIncoming(message, client.user!.id))) readable.push(message)
      }
      const oldest = readable.reduce<number | null>((min, message) => min === null || message.createdTimestamp < min ? message.createdTimestamp : min, null)
      return { count: readable.length, capped: found.size >= 100, since: oldest === null ? null : new Date(oldest).toISOString() }
    }),
  })
  late.cards = cards
  const inflight = new Set<Promise<unknown>>()
  const track = (work: Promise<unknown>) => {
    const settled = work.then(() => undefined, () => undefined).finally(() => inflight.delete(settled))
    inflight.add(settled)
  }
  async function idle(): Promise<void> {
    while (inflight.size) await Promise.all([...inflight])
  }
  const handleMessage = createMessageHandler({ trips: deps.trips, cards, memberFor })

  // #20/#21 buttons go to the review adapter, the five newer cards to the card adapter.
  async function route(event: CardInteraction): Promise<void> {
    if (await review.handle(event)) return
    if (await cards.handle(event)) return
    await transport.replyPrivately(event, buildNote('This button no longer works', 'Mention Waymark again to get a fresh card.'))
  }

  client.on(Events.MessageCreate, message => {
    if (!client.user) return
    const botId = client.user.id
    track((async () => {
      const incoming = toIncoming(message, botId, personas)
      // "@Waymark save this" as a reply: the request is about the replied message, so it is read too.
      if (incoming.mentionsBot && message.reference?.messageId) {
        const replied = await message.fetchReference().catch(() => null)
        incoming.replied = replied ? toIncoming(replied, botId, personas) : null
      }
      await handleMessage(incoming)
    })().catch(error => log(`Waymark could not handle message ${message.id}.`, error)))
  })
  // A message that is edited or deleted after it was collected: memory follows it.
  client.on(Events.MessageUpdate, (_before, after) => {
    track(editedMessage(after).catch(error => log(`Waymark could not follow the edit of message ${after.id}.`, error)))
  })
  client.on(Events.MessageDelete, message => {
    track(collector.deleted(message.channelId, [message.id]).catch(error => log(`Waymark could not forget message ${message.id}.`, error)))
  })
  client.on(Events.MessageBulkDelete, (messages, channel) => {
    track(collector.deleted(channel.id, [...messages.keys()]).catch(error => log('Waymark could not forget deleted messages.', error)))
  })
  async function editedMessage(updated: Message | PartialMessage): Promise<void> {
    if (!client.user) return
    const message = updated.partial ? await updated.fetch() : updated
    await collector.edited(toIncoming(message, client.user.id, personas))
  }

  let catching: Promise<void> | null = null
  function catchUp(): Promise<void> {
    catching ??= (async () => {
      for (const { channelId, since } of await deps.activeChannels?.() ?? []) {
        await backfill(channelId, { since }).catch(error => log(`Waymark could not catch up on channel ${channelId}.`, error))
      }
    })().finally(() => { catching = null })
    track(catching)
    return catching
  }
  // Discord replays missed events after a short outage (resume); after a longer one the session starts over (ready).
  client.on(Events.ShardResume, () => { void catchUp() })
  client.on(Events.ShardReady, () => { void catchUp() })

  client.on(Events.InteractionCreate, (interaction: Interaction) => {
    if (!interaction.isButton() && !interaction.isModalSubmit()) return
    track(dispatch(interaction, route, memberFor).catch(error => log(`Waymark could not handle interaction ${interaction.id}.`, error)))
  })
  client.on(Events.Error, error => log('Discord client error.', error))

  if (!deps.client) {
    const ready = new Promise<void>(resolve => client.once(Events.ClientReady, () => resolve()))
    try {
      await client.login(token!)
      await ready
    } catch (error) {
      // A failed start must not leave this client's sockets and timers behind: the next try builds a new one.
      await client.destroy()
      throw error
    }
  }
  return {
    client, cards, review, backfill, catchUp, readEarlier: { forSummary: readForSummary, afterCollect: readAfterCollect },
    guildOf,
    post: (channelId, message) => transport.postMessage(channelId, message),
    userId: () => client.user?.id,
    idle,
    async close() {
      await idle()
      cards.close()
      await client.destroy()
    },
  }
}
