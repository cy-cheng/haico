import { Client, Events, GatewayIntentBits, type Interaction, type Message } from 'discord.js'
import type { TripPort } from '@waymark/contracts'
import { buildNote } from './cards.js'
import { createCardAdapter, type CardAdapter, type CardAdapterOptions } from './card-adapter.js'
import { createMessageHandler, type IncomingMessage } from './messages.js'
import type { CardInteraction, CardStore, CardTrips, ScopeStart } from './ports.js'
import { createReviewAdapter, type ReviewAdapterOptions } from './review-adapter.js'
import { createDiscordTransport, type MemberResolver } from './transport.js'

// The environment variable that holds the bot token. This file is the only place that reads it.
export const botTokenVariable = 'DISCORD_BOT_TOKEN'

type ReviewTrips = Parameters<typeof createReviewAdapter>[0]

export type DiscordBotDeps = {
  // The shared TripPort, plus `acceptedVersion` (any accepted version, for the #20 card) which the contract does not have yet.
  trips: CardTrips & Pick<TripPort, 'onMessage'> & Pick<ReviewTrips, 'acceptedVersion'>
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
  // Overrides the token (config.discord.botToken). Otherwise `env.DISCORD_BOT_TOKEN`, then process.env.
  token?: string | null
  env?: Record<string, string | undefined>
  // Counts earlier messages for the "Include earlier messages" button. Defaults to reading up to 100 before the mention.
  earlierMessages?: CardAdapterOptions['earlierMessages']
  // How often an open #19 card re-reads its job. 3000 by default; 0 leaves that to `onJobFinished`.
  pollIntervalMs?: number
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
  // The guild a channel belongs to, for jump links. Undefined for a channel the bot cannot see.
  guildOf(channelId: string): Promise<string | undefined>
  // Resolves when every message and click received so far has been handled. `close` waits for it too; tests use it to know a click is done.
  idle(): Promise<void>
  close(): Promise<void>
}

// What the gateway needs from a discord.js message.
export function toIncoming(message: Message, botId: string): IncomingMessage {
  return {
    id: message.id, channelId: message.channelId, ...(message.guildId ? { guildId: message.guildId } : {}), authorId: message.author.id,
    fromBot: message.author.bot || message.system, content: message.content, createdAt: message.createdTimestamp, url: message.url,
    // A reply ping (`<@id>` is absent from the text) must not count; only a typed mention does.
    mentionsBot: message.content.includes(`<@${botId}>`) || message.content.includes(`<@!${botId}>`),
    replyToMessageId: message.reference?.messageId ?? null,
    attachments: [...message.attachments.values()].map(file => ({ url: file.url, contentType: file.contentType })),
    embeds: message.embeds.map(embed => ({ url: embed.url, author: embed.author?.name ?? null, thumbnailUrl: embed.thumbnail?.url ?? null })),
  }
}

// Logs in and wires the gateway to the cards. It needs the privileged Message Content intent (switch it on for the bot in the Discord
// developer portal), or mentions arrive with empty text and nothing is collected.
export async function startDiscordBot(deps: DiscordBotDeps): Promise<DiscordBot> {
  const token = deps.token ?? (deps.env ?? process.env)[botTokenVariable]?.trim()
  if (!token && !deps.client) throw new Error(`${botTokenVariable} is not set, so the Discord bot cannot log in.`)
  const log = deps.log ?? ((message, error) => console.error(message, error ?? ''))
  const memberFor: MemberResolver = deps.memberFor ?? (userId => userId)
  const client = deps.client ?? new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] })
  const { transport, dispatch } = createDiscordTransport(client)
  const review = createReviewAdapter(deps.trips, transport, deps.appOrigin, { calendarLinks: deps.calendarLinks, store: deps.reviewStore })
  review.restore()
  const cards = createCardAdapter({
    trips: deps.trips, transport, appOrigin: deps.appOrigin, review, store: deps.store, scopeStart: deps.scopeStart,
    pollIntervalMs: deps.pollIntervalMs ?? 3000, earlierMessages: deps.earlierMessages ?? (async (_actor, mention) => {
      // Up to 100 messages before the mention: enough to say "100+" on the button without paging through the whole history.
      const channel = await client.channels.fetch(mention.channelId)
      if (!channel?.isTextBased()) return null
      const found = await channel.messages.fetch({ limit: 100, before: mention.messageId })
      const oldest = [...found.values()].reduce<number | null>((min, message) => min === null || message.createdTimestamp < min ? message.createdTimestamp : min, null)
      return { count: found.size, capped: found.size >= 100, since: oldest === null ? null : new Date(oldest).toISOString() }
    }),
  })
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
    track(handleMessage(toIncoming(message, client.user.id)).catch(error => log(`Waymark could not handle message ${message.id}.`, error)))
  })
  client.on(Events.InteractionCreate, (interaction: Interaction) => {
    if (!interaction.isButton() && !interaction.isModalSubmit()) return
    track(dispatch(interaction, route, memberFor).catch(error => log(`Waymark could not handle interaction ${interaction.id}.`, error)))
  })
  client.on(Events.Error, error => log('Discord client error.', error))

  if (!deps.client) {
    const ready = new Promise<void>(resolve => client.once(Events.ClientReady, () => resolve()))
    await client.login(token!)
    await ready
  }
  return {
    client, cards, review,
    async guildOf(channelId) {
      const channel = await client.channels.fetch(channelId).catch(() => null)
      return channel && 'guildId' in channel && channel.guildId ? channel.guildId : undefined
    },
    idle,
    async close() {
      await idle()
      cards.close()
      await client.destroy()
    },
  }
}
