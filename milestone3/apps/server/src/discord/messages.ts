import type { Id, ScopedSource, Source, TripPort } from '@waymark/contracts'
import type { Mention } from './card-adapter.js'
import type { MemberResolver } from './transport.js'
import { isMapsLink } from '../links/maps.js'
import type { EmbedText, LinkMedia } from '../links/preview.js'

// A channel message reduced to what Waymark reads. The gateway builds it from a discord.js Message (see bot.ts), so the
// rules below run without Discord.
export type IncomingMessage = {
  id: Id
  channelId: Id
  guildId?: string
  authorId: string
  fromBot: boolean
  content: string
  createdAt: Date | string | number
  // The Discord jump link to this message.
  url: string
  // True when the text mentions the Waymark bot user itself (not @everyone, not a role, not a reply ping).
  mentionsBot: boolean
  replyToMessageId: Id | null
  attachments: { url: string; contentType?: string | null }[]
  // Link previews Discord has already attached. A message usually arrives before its preview does.
  // `title`, `description` and `siteName` are what the preview says about the page, and are read as untrusted text.
  embeds: { url?: string | null; author?: string | null; thumbnailUrl?: string | null; title?: string | null; description?: string | null; siteName?: string | null }[]
  // For a mention of the bot that is a reply: the message it replied to, when the gateway could fetch it.
  replied?: IncomingMessage | null
}

type Media = ScopedSource['media']
const urlPattern = /https?:\/\/[^\s<>]+/g
const maxLinks = 5

type Platform = { host: RegExp; name: string; kinds?: [RegExp, string][] }
const platforms: Platform[] = [
  { host: /(^|\.)instagram\.com$/, name: 'Instagram', kinds: [[/^\/reels?\//, 'Instagram Reel']] },
  { host: /(^|\.)tiktok\.com$/, name: 'TikTok' },
  { host: /(^|\.)(youtube\.com|youtu\.be)$/, name: 'YouTube', kinds: [[/^\/shorts\//, 'YouTube Short']] },
  { host: /(^|\.)(x\.com|twitter\.com)$/, name: 'X' },
  { host: /(^|\.)threads\.(net|com)$/, name: 'Threads' },
  { host: /(^|\.)(facebook\.com|fb\.watch)$/, name: 'Facebook' },
  { host: /(^|\.)(xiaohongshu\.com|xhslink\.com)$/, name: 'Xiaohongshu' },
]

function platformOf(link: string): string | null {
  if (isMapsLink(link)) return 'Google Maps'
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  const platform = platforms.find(item => item.host.test(url.hostname))
  return platform ? platform.kinds?.find(([path]) => path.test(url.pathname))?.[1] ?? platform.name : null
}

export function linksIn(text: string): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(urlPattern)) {
    // Trailing punctuation belongs to the sentence, not the link.
    const link = match[0].replace(/[),.;:!?'"]+$/, '')
    try {
      found.add(new URL(link).href)
    } catch {
      // Not a URL after all.
    }
    if (found.size >= maxLinks) break
  }
  return [...found]
}

const squeeze = (value: string | null | undefined, max: number): string | undefined => {
  const text = (value ?? '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, max) : undefined
}

// What Discord's preview says about one link. Only text goes in: it is stored server-side with the link, never shown to the app.
function embedText(message: IncomingMessage, link: string): EmbedText {
  const embed = message.embeds.find(item => item.url && linksIn(item.url)[0] === link && (item.title || item.description))
  const title = squeeze(embed?.title, 300)
  const description = squeeze(embed?.description, 1000)
  const siteName = squeeze(embed?.siteName, 80)
  return { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(siteName ? { siteName } : {}) }
}

// `memberId` is the author as a trip member. `origin: 'discord'` and the jump link let the app show where a share came from.
export function sourceFromMessage(message: IncomingMessage, memberId: Id): { source: Source; media: Media } {
  const links = linksIn(message.content)
  const shared = links.map(link => ({ link, platform: platformOf(link) })).find(item => item.platform)
  const preview = shared && message.embeds.find(embed => embed.url && linksIn(embed.url)[0] === shared.link)
  const at = new Date(message.createdAt)
  const source: Source = {
    id: message.id, authorId: memberId, text: message.content, url: message.url,
    at: Number.isNaN(at.getTime()) ? new Date().toISOString() : at.toISOString(), origin: 'discord',
    ...(shared ? { sharedPost: { url: shared.link, platform: shared.platform!, author: preview?.author ?? null, thumbnailUrl: preview?.thumbnailUrl ?? null } } : {}),
  }
  const files: Media = message.attachments.flatMap(file => {
    const kind = file.contentType?.split('/')[0]
    return kind === 'image' || kind === 'video' || kind === 'audio' ? [{ kind, url: file.url }] : []
  })
  const linkMedia: LinkMedia[] = links.map(url => ({ kind: 'link' as const, url, ...embedText(message, url) }))
  return { source, media: [...linkMedia, ...files] }
}

// The memory side of a channel message's life after it was posted. `onMessageEdited` and `onMessageDeleted` come from the memory
// service (`MemoryService.port`); a trip port without them simply does not follow edits and deletions.
export type MessageLifecycle = {
  onMessageEdited?(channelId: Id, source: Source, media: Media): Promise<unknown>
  onMessageDeleted?(channelId: Id, sourceIds: Id[]): Promise<unknown>
}
type Trips = Pick<TripPort, 'onMessage'> & MessageLifecycle
type Cards = { onMention(mention: Mention): Promise<unknown> }

export type MessageOutcome = 'ignored' | 'mention' | 'collected' | 'skipped'

const mentionMarkup = /<@[!&]?\d+>/g

/**
 * A mention of the bot that says something ("@Waymark 永康街牛肉麵", "@Waymark summarize", a link, or "save this" as a reply) is a request
 * to read. A bare mention is not: it opens the scope or summary card as before. The request's share is the mention itself, with the
 * replied message's words, links and files added, so "save this" saves what it points at.
 */
export function requestOf(message: IncomingMessage, memberId: Id): NonNullable<Mention['request']> | null {
  const text = message.content.replace(mentionMarkup, ' ').replace(/\s+/g, ' ').trim()
  const replied = message.replied && !message.replied.fromBot ? message.replied : null
  if (!text && !message.attachments.length) return null
  const repliedText = replied ? replied.content.replace(mentionMarkup, ' ').trim() || null : null
  const merged: IncomingMessage = {
    ...message,
    content: [message.content, repliedText && `> ${repliedText}`].filter(Boolean).join('\n'),
    attachments: [...message.attachments, ...(replied?.attachments ?? [])],
    embeds: [...message.embeds, ...(replied?.embeds ?? [])],
  }
  const share = sourceFromMessage(merged, memberId)
  return { text, repliedText, hasLinks: share.media.some(item => item.kind === 'link'), share }
}

// What a message means to the trip once it is not a mention: offered for collection, followed through an edit, or forgotten when
// it is deleted. History backfill uses `collect` for old messages, where a mention of the bot is just text and opens no card.
export function createMessageCollector(deps: { trips: Trips; memberFor: MemberResolver }) {
  async function prepare(message: IncomingMessage): Promise<{ source: Source; media: Media } | null> {
    if (message.fromBot) return null
    const memberId = await deps.memberFor(message.authorId, message.channelId)
    if (!memberId) return null
    if (!message.content.trim() && !message.attachments.length) return null
    return sourceFromMessage(message, memberId)
  }
  return {
    async collect(message: IncomingMessage): Promise<MessageOutcome> {
      if (message.mentionsBot) return 'ignored'
      const found = await prepare(message)
      if (!found) return 'ignored'
      return (await deps.trips.onMessage(message.channelId, found.source, found.media)) ? 'collected' : 'skipped'
    },
    // Whether `collect` would read this message: a member's own words, not the bot's, another bot's, a system notice or a mention of the
    // bot. "Include earlier messages" counts these, so the number is what would actually be read.
    async collectable(message: IncomingMessage): Promise<boolean> {
      return !message.mentionsBot && Boolean(await prepare(message))
    },
    // A message that is now a mention, or empty, or by a bot is not Waymark's to read: it is left as it was.
    async edited(message: IncomingMessage): Promise<MessageOutcome> {
      if (message.mentionsBot || !deps.trips.onMessageEdited) return 'ignored'
      const found = await prepare(message)
      if (!found) return 'ignored'
      await deps.trips.onMessageEdited(message.channelId, found.source, found.media)
      return 'collected'
    },
    async deleted(channelId: Id, messageIds: Id[]): Promise<void> {
      if (messageIds.length) await deps.trips.onMessageDeleted?.(channelId, messageIds)
    },
  }
}

// The gateway's rules: a mention opens #18 and is never collected. Any other human message is offered to the trip, which
// turns it down unless collection is on and the message is inside the authorised range.
export function createMessageHandler(deps: { trips: Trips; cards: Cards; memberFor: MemberResolver }) {
  const collector = createMessageCollector(deps)
  return async function handleMessage(message: IncomingMessage): Promise<MessageOutcome> {
    if (message.fromBot) return 'ignored'
    if (message.mentionsBot) {
      const memberId = await deps.memberFor(message.authorId, message.channelId)
      if (!memberId) return 'ignored'
      const request = requestOf(message, memberId)
      await deps.cards.onMention({
        channelId: message.channelId, messageId: message.id, memberId, replyToMessageId: message.replyToMessageId,
        ...(message.guildId ? { guildId: message.guildId } : {}), ...(request ? { request } : {}),
      })
      return 'mention'
    }
    return collector.collect(message)
  }
}
