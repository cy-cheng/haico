import type { Id, ScopedSource, Source, TripPort } from '@waymark/contracts'
import type { Mention } from './card-adapter.js'
import type { MemberResolver } from './transport.js'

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
  embeds: { url?: string | null; author?: string | null; thumbnailUrl?: string | null }[]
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
  return { source, media: [...links.map(url => ({ kind: 'link' as const, url })), ...files] }
}

type Trips = Pick<TripPort, 'onMessage'>
type Cards = { onMention(mention: Mention): Promise<unknown> }

export type MessageOutcome = 'ignored' | 'mention' | 'collected' | 'skipped'

// The gateway's rules: a mention opens #18 and is never collected. Any other human message is offered to the trip, which
// turns it down unless collection is on and the message is inside the authorised range.
export function createMessageHandler(deps: { trips: Trips; cards: Cards; memberFor: MemberResolver }) {
  return async function handleMessage(message: IncomingMessage): Promise<MessageOutcome> {
    if (message.fromBot) return 'ignored'
    const memberId = await deps.memberFor(message.authorId, message.channelId)
    if (!memberId) return 'ignored'
    if (message.mentionsBot) {
      await deps.cards.onMention({
        channelId: message.channelId, messageId: message.id, memberId, replyToMessageId: message.replyToMessageId,
        ...(message.guildId ? { guildId: message.guildId } : {}),
      })
      return 'mention'
    }
    if (!message.content.trim() && !message.attachments.length) return 'ignored'
    const { source, media } = sourceFromMessage(message, memberId)
    return (await deps.trips.onMessage(message.channelId, source, media)) ? 'collected' : 'skipped'
  }
}
