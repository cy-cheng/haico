import type { Candidate, Id, PlaceBranch, PlaceCorrection, Proposal, ReadScope, SavedSummary, Source, SummaryRange, TripView, VersionSummary } from '@waymark/contracts'
import {
  appButton, appHttpsOrigin, clip, clock, colors, lines, newTripButton, plain, plural, reviewId, withLinks,
  type ActionRow, type CommandButton, type LinkButton, type ReviewButton, type ReviewEmbed, type ReviewMessage, type Style,
} from './review-cards.js'
import { resemblesQuery } from '../links/maps.js'
import { readableMentions } from '../memory/mentions.js'
import { requestScope } from '../planner/day-scope.js'
import { tripDates } from '../planner/time.js'

// The #18, #11, #22, #12 and #19 cards. Like #20 and #21 they are pure: a trip snapshot (and a little card state) in, a message out.
// Button IDs are `wm:{card}:{action}:{tripId}:{target}`. The trip, candidate, summary and job a card shows are looked up from the
// message the button sits on, and the operator is the member who clicked, so IDs are only used to pick the action and to catch copies.

export type CardKind = 'scope' | 'place' | 'clarify' | 'summary' | 'poll' | 'generate' | 'restore'

// scope: now / history / later start or defer collection (#18 first mention), change reopens the choice; reply / here / all pick a one-off
// summary range.
// place: heart / check / minus / cross are the reactions and target the candidate. branches opens the private list of the place's other
// branches (the candidate), and switch is a button of that list: it picks one by index into the list.
// clarify: add opens the place dialog, find is that dialog's submit, pick chooses a search result by index, accept is Add to shortlist,
// skip is Not this time.
// summary: memory and plan target the summary. poll: vote targets a direction option (the blue-bar message under the summary).
// generate: answer targets a planning option, retry the failed job, edit opens the edit dialog and revise is its submit.
// restore: propose targets an earlier accepted version and asks for a proposal that restores it.
export const cardActions = {
  scope: ['now', 'history', 'later', 'change', 'reply', 'here', 'all'],
  place: ['heart', 'check', 'minus', 'cross', 'branches', 'switch'],
  clarify: ['add', 'find', 'pick', 'accept', 'skip'],
  summary: ['memory', 'plan'],
  poll: ['vote'],
  generate: ['answer', 'retry', 'edit', 'revise'],
  restore: ['propose'],
} as const satisfies Record<CardKind, readonly string[]>

export type CardComponent = { kind: CardKind; action: string; tripId: Id; target: string }

// A button names an option by its ID, but a custom ID holds only letters, digits, `_` and `-` (up to 40), and option IDs come from a model
// or from a label in any language ("象山步道看夜景"). An ID that does not fit is named by position instead: `_<index>`. Real IDs never
// start with `_` (labels are slugged to letters, digits and `-`), so the two forms do not collide, and the ID wins when both match.
export function optionTarget(options: readonly { id: Id }[], index: number): string {
  const found = options[index]?.id
  return found !== undefined && reviewId.test(found) && !found.startsWith('_') ? found : `_${index}`
}

export function optionByTarget<T extends { id: Id }>(options: readonly T[], target: string): T | undefined {
  const byId = options.find(option => option.id === target)
  if (byId) return byId
  return /^_\d{1,3}$/.test(target) ? options[Number(target.slice(1))] : undefined
}

const kinds = new Set<string>(Object.keys(cardActions))

export function parseCardComponent(customId: unknown): CardComponent | null {
  if (typeof customId !== 'string' || customId.length > 100 || !customId.startsWith('wm:')) return null
  const [kind, action, tripId, target, ...rest] = customId.slice(3).split(':')
  if (rest.length || !kinds.has(kind) || !tripId || !target || !reviewId.test(tripId) || !reviewId.test(target)) return null
  if (!(cardActions[kind as CardKind] as readonly string[]).includes(action)) return null
  return { kind: kind as CardKind, action, tripId, target }
}

function id(kind: CardKind, action: string, tripId: Id, target: Id | number): string {
  const custom_id = `wm:${kind}:${action}:${tripId}:${target}`
  if (!parseCardComponent(custom_id)) throw new Error('Card button has an unsupported action, trip, or target ID.')
  return custom_id
}

function button(kind: CardKind, action: string, tripId: Id, target: Id | number, label: string, style: Style,
  extra: { emoji?: string; disabled?: boolean } = {}): CommandButton {
  return {
    type: 2, style, label: clip(label, 80), custom_id: id(kind, action, tripId, target),
    ...(extra.emoji ? { emoji: { name: extra.emoji } } : {}), ...(extra.disabled ? { disabled: true } : {}),
  }
}

function link(label: string, url: string | null | undefined): LinkButton[] {
  if (!url) return []
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || url.length > 512) return []
    return [{ type: 2, style: 5, label, url: parsed.href }]
  } catch {
    return []
  }
}

function rows(...groups: ReviewButton[][]): ActionRow[] {
  return groups.filter(group => group.length).map(group => ({ type: 1 as const, components: group.slice(0, 5) }))
}

function card(embed: ReviewEmbed, components: ActionRow[] = [], ephemeral = false): ReviewMessage {
  return {
    content: '', embeds: [embed], components, allowed_mentions: { parse: [] },
    ...(ephemeral ? { flags: 64 as const } : {}),
  }
}

// A private, buttonless answer: errors, "already done" notes and the like.
export function buildNote(title: string, description?: string): ReviewMessage {
  return card({ title: clip(title, 200), ...(description ? { description: clip(description, 1000) } : {}) }, [], true)
}

const errorTitles: Record<string, string> = {
  FORBIDDEN: 'You do not have access to this',
  UNAUTHENTICATED: 'Sign in first',
  NOT_FOUND: 'This is no longer available',
  INVALID_INPUT: 'That did not work',
  UNSUPPORTED_COMMAND: 'Not available yet',
  STALE_BASE: 'Out of date',
  ALREADY_DECIDED: 'Already decided',
  KEY_REUSED: 'That was already sent',
  IMPORT_NOT_RETRYABLE: 'Nothing to retry',
  UPSTREAM_UNAVAILABLE: 'Something went wrong upstream',
  ORGANIZER_ONLY: 'Only the organizer can do this',
  TRIP_ARCHIVED: 'This trip is archived',
  INVITE_INVALID: 'This invite link is no longer valid',
}

// The private answer for an error thrown while handling a click. Server errors keep their message out of the channel.
export function buildErrorNote(error: unknown): ReviewMessage {
  const code = typeof error === 'object' && error && 'code' in error && typeof error.code === 'string' ? error.code : 'INTERNAL'
  const message = error instanceof Error ? error.message : ''
  if (code === 'INTERNAL' || !errorTitles[code]) return buildNote('Something went wrong', 'Try again in a moment.')
  // The server's words ("Refresh this trip and review the new version") promise a new version, and often there is none: the card is out of
  // date because something was removed or replaced.
  if (code === 'STALE_BASE') {
    return buildNote(errorTitles[code], 'The trip changed after this card was posted. Open the app for the current version, or mention Waymark to ask for a new proposal.')
  }
  return buildNote(errorTitles[code], message)
}

function nameOf(view: TripView, memberId: Id | undefined): string {
  if (!memberId) return 'a member'
  return plain(view.members.find(member => member.id === memberId)?.name ?? memberId, 40)
}

// Discord caps a field at 1024 characters. Escaped member text can exceed that, so fall back to the shorter form.
function fit(full: string, short: string): string {
  return full.length <= 1000 ? full : short
}

function names(view: TripView, ids: Id[], max = 6): string {
  const shown = ids.slice(0, max).map(memberId => nameOf(view, memberId))
  return shown.join(', ') + (ids.length > shown.length ? ` +${ids.length - shown.length}` : '')
}

function isSnowflake(value: string): boolean {
  return /^\d{1,20}$/.test(value)
}

// Discord message IDs sort by time, so an older message ID is an earlier message.
export function isBefore(messageId: Id, since: Id | null): boolean {
  return since !== null && isSnowflake(messageId) && isSnowflake(since) && BigInt(messageId) < BigInt(since)
}

function timeTag(at: string): string {
  const ms = Date.parse(at)
  return Number.isNaN(ms) ? '' : ` · <t:${Math.floor(ms / 1000)}:R>`
}

// ---------------------------------------------------------------- #18 Scope

export type SummaryChoice = 'reply' | 'here' | 'all'
// What Waymark could count when it was mentioned: earlier messages it may read, and when the first one was sent.
export type EarlierInfo = { count: number; capped: boolean; since: string | null }
export type ScopeCardState = {
  // `first` is the card posted on the first mention. `summary` is the one-off summary chooser.
  mode: 'first' | 'summary'
  // The message that mentioned Waymark, and the message it replied to, if any.
  anchorMessageId: Id
  replyMessageId: Id | null
  dismissed?: boolean
  // Change scope was pressed: the choice is open again although collection is on.
  changing?: boolean
  earlier?: EarlierInfo | null
  summarizing?: { choice: SummaryChoice; by: Id }
  summarized?: SummaryChoice
  // Where the summary card was posted, when the guild is known: the done card links to it.
  summaryUrl?: string | null
  failure?: string | null
  // The earliest message the trip may read, or null when every earlier message is authorised.
  since: Id | null
}

// `here` is "Since last summary". It used to start at the mention itself, which left nothing to read when pressed right away (a
// mention is never collected and nothing comes after it yet). Now it starts at the first collected message after the newest
// summary, or reads everything when there is no summary yet. `view` is needed for that; without it `here` reads everything.
export function summaryRange(choice: SummaryChoice, state: Pick<ScopeCardState, 'anchorMessageId' | 'replyMessageId'>, view?: TripView): SummaryRange | null {
  if (choice === 'all') return { mode: 'all_earlier' }
  if (choice === 'here') {
    const last = view ? sinceLastSummary(view) : 'everything'
    return last === 'everything' || last === 'nothing' ? { mode: 'all_earlier' } : { mode: 'from_here', messageId: last }
  }
  return state.replyMessageId ? { mode: 'from_reply', messageId: state.replyMessageId } : null
}

// The first collected message after the newest summary: 'everything' when there is no summary, 'nothing' when nothing new came since.
export function sinceLastSummary(view: TripView): Id | 'everything' | 'nothing' {
  const newest = view.memory.summaries.reduce<number | null>((max, summary) => {
    const at = Date.parse(summary.lastAt)
    return Number.isFinite(at) && (max === null || at > max) ? at : max
  }, null)
  if (newest === null) return 'everything'
  const next = view.memory.sources.filter(source => !source.deleted && source.origin !== 'app' && Date.parse(source.at) > newest)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]
  return next ? next.id : 'nothing'
}

const choiceNames: Record<SummaryChoice, string> = { reply: 'From reply', here: 'Since last summary', all: 'All earlier' }

// Discord message IDs carry their send time.
function sentAt(messageId: Id): string | null {
  if (!isSnowflake(messageId)) return null
  const ms = Number((BigInt(messageId) >> 22n) + 1_420_070_400_000n)
  return Number.isSafeInteger(ms) ? new Date(ms).toISOString() : null
}

function monthDay(time: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(time)).slice(5).replace('-', '/')
  } catch {
    return time.slice(5, 10).replace('-', '/')
  }
}

function messageCount(earlier: EarlierInfo): string {
  return `${earlier.count}${earlier.capped ? '+' : ''} message${earlier.count === 1 && !earlier.capped ? '' : 's'}`
}

export function buildScopeCard(view: TripView, state: ScopeCardState, appOrigin: string): ReviewMessage {
  const tripId = view.trip.id
  const anchor = state.anchorMessageId
  const open = appButton(appOrigin, 'Open in app', tripId)
  const choosing = view.collection !== 'active' || (state.mode === 'first' && state.changing)
  if (state.mode === 'first' || view.collection !== 'active') {
    if (choosing) {
      if (state.dismissed && view.collection !== 'active') {
        return card({ title: 'Maybe later', color: colors.closed, description: 'Mention Waymark again when you want to start.' })
      }
      return card({
        title: 'Which messages should I read?', color: colors.version,
        ...(view.collection === 'paused' ? { description: 'Collection is paused. Pick where to start again.' } : {}),
      }, rows([
        button('scope', 'history', tripId, anchor, state.earlier ? `Include earlier messages · ${messageCount(state.earlier)}` : 'Include earlier messages', 1),
        button('scope', 'now', tripId, anchor, 'From now on · new only', 2),
        button('scope', 'later', tripId, anchor, view.collection === 'active' ? 'Keep current scope' : 'Maybe later', 2),
      ]))
    }
    // The picked state: a green check with what is read, since when, and that other channels are not.
    const timezone = view.trip.timezone
    const mentioned = sentAt(anchor)
    const earlier = view.scope?.mode === 'history'
    const title = earlier ? 'Include earlier messages' : view.scope?.mode === 'from_message' ? 'From a chosen message' : 'From now on'
    const read = earlier ? (state.earlier ? messageCount(state.earlier) : 'Earlier messages too') : 'New messages only'
    const range = earlier ? `${state.earlier?.since ? monthDay(state.earlier.since, timezone) : 'start'} – now`
      : mentioned ? `from ${clock(mentioned, timezone)}` : 'from the first mention'
    return card({
      title: `✓ ${title}`, color: colors.applied,
      fields: [{ name: 'Read', value: read, inline: true }, { name: 'Scope', value: range, inline: true },
        { name: 'Other channels', value: 'Don’t read', inline: true }],
    }, rows([button('scope', 'change', tripId, anchor, 'Change scope', 2), open]))
  }
  if (state.summarizing) {
    return card({
      title: `Summarizing · ${choiceNames[state.summarizing.choice]}`, color: colors.pending,
      description: `Requested by ${nameOf(view, state.summarizing.by)}. The summary appears below when it is ready.`,
    })
  }
  if (state.summarized) {
    return card({
      title: `✓ Summarized · ${choiceNames[state.summarized]}`, color: colors.closed,
      description: 'The summary is below. Mention Waymark again for another one.',
    }, rows([...link('Jump to summary', state.summaryUrl), open]))
  }
  const replyOk = !!state.replyMessageId && !isBefore(state.replyMessageId, state.since)
  const limit = view.scope?.mode === 'history' ? 'Everything Waymark may read, including earlier messages.'
    : view.scope?.mode === 'from_message' ? 'Only messages from the chosen starting message on.'
      : 'Only messages collected since Waymark started.'
  return card({
    title: 'Summarize messages', color: colors.version,
    description: lines([
      'Which messages should Waymark sum up?',
      '',
      state.replyMessageId
        ? replyOk ? '**From reply** · Start at the message you replied to.'
          : '**From reply** · That message is before what Waymark may read.'
        : '**From reply** · Reply to a message when you mention Waymark to use this.',
      view.memory.summaries.length ? '**Since last summary** · What was said after the last summary.'
        : '**Since last summary** · No summary yet, so everything Waymark may read.',
      '**All earlier** · Everything before it that Waymark may read.',
      '',
      `*${limit}*`,
      state.failure ? `**Couldn’t summarize.** ${plain(state.failure, 200)}` : null,
    ]),
  }, rows([
    button('scope', 'reply', tripId, state.replyMessageId ?? anchor, 'From reply', 2, { disabled: !replyOk }),
    button('scope', 'here', tripId, anchor, 'Since last summary', 1),
    button('scope', 'all', tripId, anchor, 'All earlier', 2),
  ]))
}

// Replied in the channel when Waymark is mentioned where no trip exists yet. Trips are created in the app: the button opens the
// create-trip page with this channel (and its server, when known) already filled in.
export function buildNoTripCard(appOrigin: string, channel: { channelId: string; guildId?: string }): ReviewMessage {
  return card({
    title: 'Create this trip in the app first', color: colors.closed,
    description: 'Waymark needs the trip name, dates and time zone, which a Discord channel does not have. '
      + 'Tap Open in app to create the trip for this channel, then mention Waymark again.',
  }, rows([newTripButton(appOrigin, 'Open in app', channel)]))
}

// The one-time hello when a trip is linked to a channel. The bot reads nothing here until someone mentions it, and says so.
export function buildWelcomeCard(tripName: string, botId?: Id): ReviewMessage {
  const me = botId && /^\d{1,25}$/.test(botId) ? `<@${botId}>` : '@Waymark'
  return card({
    title: 'Hi, I\u2019m Waymark', color: colors.version,
    description: `I\u2019m the trip planner for **${plain(tripName, 100)}**. I don\u2019t read this channel until someone mentions ${me} and chooses which messages I may read.\n\n`
      + `Mention me with a place, a question, \u201csummarize\u201d, or a change to the plan.`,
  })
}

// Waymark's answer to a mention that asked for something (a question, a removal, an error). Said in the channel, under the request.
export function buildReplyCard(title: string, text: string | undefined, appOrigin: string, tripId: Id): ReviewMessage {
  return card({ title: clip(title, 200), color: colors.version, ...(text ? { description: clip(plain(text, 3800), 3900) } : {}) },
    rows([appButton(appOrigin, 'Open in app', tripId)]))
}

// What Waymark found when it was asked to suggest places: the note, then each place with its reason. The place cards follow, one per place,
// so members can vote on them like on any shared place.
export function buildSuggestionsCard(view: TripView, candidates: readonly Candidate[], note: string, appOrigin: string): ReviewMessage {
  const list = candidates.map(candidate =>
    `✨ **${plain(candidate.place?.name ?? candidate.label, 80)}**${candidate.suggested ? ` — ${plain(candidate.suggested.reason, 140)}` : ''}`)
  return card({
    title: candidates.length ? `Waymark suggests ${candidates.length} place${candidates.length === 1 ? '' : 's'}` : 'No new places to suggest', color: colors.version,
    description: lines([note ? plain(note, 400) : null, ...list, candidates.length ? 'Suggested by Waymark. Vote on the cards below to keep the ones you like.' : null]),
  }, rows([appButton(appOrigin, 'Open in app', view.trip.id)]))
}

// The reply to "go back to the previous version". It lists the earlier accepted versions (newest first, the current one left out) with one
// button per version; a press restores it at once, as the next version (the group acts as one), and the channel gets the applied card.
// Whole versions only, so the card says so. `lead` is the model's one sentence in the members' language, when it wrote one.
export const restoreChoices = 4
export function earlierVersions(versions: readonly VersionSummary[]): VersionSummary[] {
  return versions.filter(item => !item.current).sort((a, b) => b.version - a.version).slice(0, restoreChoices)
}

export function buildRestoreCard(view: TripView, versions: readonly VersionSummary[], appOrigin: string, lead?: string | null): ReviewMessage {
  const tripId = view.trip.id
  const earlier = earlierVersions(versions)
  const history = appButton(appOrigin, 'Open version history', tripId)
  if (!earlier.length) {
    return card({ title: 'No earlier version to go back to', color: colors.version,
      description: clip(lead ? `${plain(lead, 300)}\n\n` : '', 400) + 'The trip has only one version so far.' }, rows([history]))
  }
  const names = new Map(view.members.map(member => [member.id, member.name]))
  const described = earlier.map(item => {
    const who = item.acceptedBy ? `applied by ${plain(names.get(item.acceptedBy) ?? 'a member', 40)}` : null
    const when = item.acceptedAt ? timeTag(item.acceptedAt).replace(/^ · /, '') : null
    const what = item.differences[0] ? plain(item.differences[0], 70) : null
    return `**v${item.version}** · ${[who, when, what].filter(Boolean).join(' · ') || 'applied earlier'}`
  })
  const current = versions.find(item => item.current)
  return card({ title: 'Go back to an earlier version', color: colors.version, description: lines([
    lead ? plain(lead, 300) : `Pick a version to bring back${current ? ` in place of v${current.version}` : ''}. It is applied right away as a new version, and the version history can undo it.`,
    '', ...described, '',
    'Restores every day of the version you pick; ask Waymark for a change to one day instead.',
  ]) }, rows([...earlier.map(item => button('restore', 'propose', tripId, item.version, `Restore v${item.version}`, 2)), history]))
}

// ---------------------------------------------------------------- #11 Place card and #22 Clarify

export type Reaction = 'heart' | 'check' | 'minus' | 'cross'
// In the artboard's order, left to right.
export const reactions: { value: Reaction; label: string; emoji: string }[] = [
  { value: 'heart', label: 'Must go', emoji: '❤️' },
  { value: 'check', label: 'Want to', emoji: '✅' },
  { value: 'minus', label: 'No opinion', emoji: '➖' },
  { value: 'cross', label: 'Skip', emoji: '❌' },
]

const placeRed = 0xe4573d // The place card's bar in the artboard.
const clarifyAmber = 0xf0b232 // The Needs details bar.

function sourceOf(view: TripView, candidate: Candidate): Source | undefined {
  for (const sourceId of candidate.sourceIds) {
    const source = view.memory.sources.find(item => item.id === sourceId)
    if (source) return source
  }
  return undefined
}

export function mapUrl(candidate: Candidate): string | null {
  const place = candidate.place
  if (!place) return null
  const query = place.coordinates ? `${place.coordinates.lat},${place.coordinates.lng}`
    : [place.name, place.address].filter(Boolean).join(' ')
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : null
}

function platformLine(view: TripView, source: Source | undefined): string {
  if (!source) return 'Source not in this snapshot'
  const post = source.sharedPost
  const origin = post ? [post.author ? '@' + post.author.replace(/^@/, '') : null, post.platform].filter(Boolean).join(' · ') : null
  return [origin && plain(origin, 80), `Shared by ${nameOf(view, source.authorId)}`].filter(Boolean).join(' · ')
}

// The post as a member wrote it, with mention markup turned into names (the bot's own mention is dropped).
function sourceQuote(view: TripView, source: Source | undefined): string | null {
  const text = source ? readableMentions(source.text, view.members) : ''
  return text ? withLinks(text, 300) : null
}

// A place Waymark suggested has no original post: its reason, and the pages the search read (https only, at most three), stand in for it.
const suggestedLine = (candidate: Candidate) => candidate.suggested
  ? `✨ **Suggested by Waymark** — ${plain(candidate.suggested.reason, 240)}` : null
function suggestionSources(candidate: Candidate): string | null {
  const shown = (candidate.suggested?.links ?? []).flatMap(item => {
    try {
      const url = new URL(item.url)
      if (url.protocol !== 'https:') return []
      return [`[${plain(item.title || url.hostname, 60)}](${url.href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`]
    } catch {
      return []
    }
  }).slice(0, 3)
  return shown.length ? shown.join(' · ') : null
}

// #11. A resolved candidate with its original post, sharer, map link and the four reactions (Must go, Want to, No opinion, Skip). The
// buttons carry the emoji, the word and the count ("Must go 2"); the field names who reacted. Counts come from the trip, so the card can be redrawn from any surface.
export function buildPlaceCard(view: TripView, candidate: Candidate, appOrigin: string): ReviewMessage {
  if (candidate.state === 'unresolved') return buildClarifyCard(view, candidate, appOrigin)
  const tripId = view.trip.id
  const source = sourceOf(view, candidate)
  const title = plain(candidate.label, 100)
  if (candidate.state === 'excluded') {
    return card({ title: `~~${title}~~`, color: colors.closed, description: lines([
      'Removed from the trip. The original share stays in trip memory.', platformLine(view, source),
    ]) }, rows([appButton(appOrigin, 'Open in app', tripId)]))
  }
  // The shared post's own picture first; otherwise the photo Google has of the place.
  const thumbnail = source?.sharedPost?.thumbnailUrl ?? candidate.photoUrl
  const voters = reactions.map(reaction => ({
    ...reaction, ids: candidate.votes.filter(vote => vote.value === reaction.value).map(vote => vote.memberId),
  }))
  return card({
    title, color: placeRed,
    description: lines([
      candidate.suggested ? suggestedLine(candidate) : platformLine(view, source),
      [...(candidate.tags ?? []).slice(0, 4).map(tag => '`' + plain(tag, 20).replace(/`/g, '') + '`'),
        candidate.place?.city && '`' + plain(candidate.place.city, 40).replace(/`/g, '') + '`'].filter(Boolean).join(' '),
      !candidate.suggested && candidate.description ? plain(candidate.description, 240) : null,
      candidate.place?.address && `**Address** ${plain(candidate.place.address, 160)}`,
    ]),
    fields: [
      ...(candidate.suggested ? (suggestionSources(candidate) ? [{ name: 'Sources', value: suggestionSources(candidate)! }] : [])
        : sourceQuote(view, source) ? [{ name: 'Original post', value: sourceQuote(view, source)! }] : []),
      ...(correctionLine(view, candidate) ? [{ name: 'Changed', value: correctionLine(view, candidate)! }] : []),
      { name: 'Reactions', value: fit(
        voters.map(reaction => `${reaction.emoji} ${reaction.label} · ${reaction.ids.length ? names(view, reaction.ids) : '0'}`).join('\n'),
        voters.map(reaction => `${reaction.emoji} ${reaction.label} · ${reaction.ids.length}`).join('\n')) },
    ],
    ...(thumbnail && /^https:\/\//.test(thumbnail) && thumbnail.length <= 1000 ? { thumbnail: { url: thumbnail } } : {}),
    ...(thumbnail && thumbnail === candidate.photoUrl ? { footer: { text: 'Photo: Google Maps' } } : {}),
  }, rows(
    [...link('Google Maps', mapUrl(candidate)), ...link('Original post', candidate.suggested ? null : source?.url)],
    voters.map(reaction => button('place', reaction.value, tripId, candidate.id, `${reaction.label} ${reaction.ids.length}`, 2, { emoji: reaction.emoji })),
    // Only a place that has other branches of its chain can be switched.
    candidate.alternatives?.length ? [button('place', 'branches', tripId, candidate.id, `Other branches · ${candidate.alternatives.length}`, 2)] : [],
  ))
}

// "Ben changed this from A to B · 3 minutes ago": the newest switch of the candidate's place, as it is shown on the place card.
function correctionLine(view: TripView, candidate: Candidate): string | null {
  const last: PlaceCorrection | undefined = candidate.corrections?.at(-1)
  if (!last) return null
  return fit(`${nameOf(view, last.by)} changed this from ${plain(last.from.name, 100)} to ${plain(last.to.name, 100)}${timeTag(last.at)}`,
    `${nameOf(view, last.by)} changed the branch${timeTag(last.at)}`)
}

const away = (meters: number) => meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`

// The private list of a place's other branches. The buttons are `wm:place:switch:{tripId}:{index}` into this list.
export function buildBranchPicker(tripId: Id, candidate: Candidate, branches: PlaceBranch[]): ReviewMessage {
  const shown = branches.slice(0, 4)
  return card({
    title: `Other branches of ${plain(candidate.place?.name ?? candidate.label, 80)}`, description: lines([
      candidate.place?.address ? `Now: ${plain(candidate.place.address, 120)}` : 'Pick the branch you meant. Everyone sees the change.',
      ...shown.map((branch, index) => `${index + 1}. **${plain(branch.name, 80)}**${branch.address ? ` · ${plain(branch.address, 80)}` : ''}`
        + (branch.distanceMeters !== undefined ? ` · ${away(branch.distanceMeters)} from the landmark` : '')),
    ]),
  }, rows(shown.map((branch, index) => button('place', 'switch', tripId, index, `${index + 1}. ${clip(branch.name, 60)}`, 2))), true)
}

// What a place card or a Needs details card turns into when its place was merged into another card (two cards for one place become one).
export function buildMergedCard(view: TripView, appOrigin: string): ReviewMessage {
  return card({
    title: 'Merged with another card', color: colors.closed,
    description: 'This place is on the list once. Its votes and sources are on the other card.',
  }, rows([appButton(appOrigin, 'Open in app', view.trip.id)]))
}

// A place a member found for a share that Waymark could not place. It becomes the candidate's place once Add to shortlist is pressed.
export type ClarifyPending = { placeId: Id; name: string; area: string | null; by: Id }

// #22. A share where Waymark could not tell which place it is. The source stays attached whichever button is pressed. The states are
// Needs details, Clarified (a place was found, waiting for Add to shortlist), then added to the shortlist or skipped. The artboard's
// Undo is not here: the existing memory edits cannot take back an exclusion or a resolve.
export function buildClarifyCard(view: TripView, candidate: Candidate, appOrigin: string, pending: ClarifyPending | null = null): ReviewMessage {
  const tripId = view.trip.id
  const source = sourceOf(view, candidate)
  const title = plain(candidate.label, 100)
  const open = rows([appButton(appOrigin, 'Open in app', tripId)])
  if (candidate.state === 'resolved') {
    return card({ title: `✓ ${title} · added to shortlist`, color: colors.applied, description: platformLine(view, source) }, open)
  }
  if (candidate.state === 'excluded') {
    return card({
      title: `− ${title} · skipped`, color: colors.closed,
      description: lines(['Left off the shortlist. The original share stays in trip memory.', platformLine(view, source)]),
    }, open)
  }
  if (pending) {
    return card({
      title: '✓ Clarified', color: colors.applied,
      description: lines([`**${title}**`, `${plain([pending.name, pending.area].filter(Boolean).join(' · '), 160)} · added by ${nameOf(view, pending.by)}`]),
      ...(sourceQuote(view, source) ? { fields: [{ name: 'Source', value: sourceQuote(view, source)! }] } : {}),
    }, rows([
      button('clarify', 'accept', tripId, candidate.id, 'Add to shortlist', 1),
      button('clarify', 'skip', tripId, candidate.id, 'Not this time', 2),
    ]))
  }
  const choices = candidate.choices.slice(0, 3).map(place => plain(place.name, 60))
  const platform = source?.sharedPost?.platform
  return card({
    title: 'Needs details', color: clarifyAmber,
    description: lines([
      source ? [nameOf(view, source.authorId), platform && plain(platform, 40)].filter(Boolean).join(' · ') + timeTag(source.at)
        : 'Source not in this snapshot',
      '', `**${title}**`,
      choices.length ? `Could be: ${choices.join(' · ')}` : '**No clear place name found**',
    ]),
    ...(sourceQuote(view, source) ? { fields: [{ name: 'Source', value: sourceQuote(view, source)! }] } : {}),
  }, rows([
    button('clarify', 'add', tripId, candidate.id, 'Add place', 1),
    button('clarify', 'skip', tripId, candidate.id, 'Not this time', 2),
  ]))
}

export type CardModal = {
  custom_id: string
  title: string
  components: [{ type: 1; components: [{
    type: 4; custom_id: string; label: string; style: 1 | 2; required: true; min_length: number; max_length: number
    placeholder?: string; value?: string
  }] }]
}

export const venueField = 'query'
export const instructionField = 'instruction'

// Opened by Add place. The submit comes back as `wm:clarify:find:{tripId}:{candidateId}` with the text in the `query` field.
export function buildVenueModal(tripId: Id, candidate: Candidate): CardModal {
  // A choice is offered as the text to search again only when it is the place the share names; Google's first guess may be anything.
  const guess = candidate.choices.find(place => resemblesQuery(place.name, candidate.label))?.name ?? ''
  return {
    custom_id: id('clarify', 'find', tripId, candidate.id), title: 'Add place',
    components: [{ type: 1, components: [{
      type: 4, custom_id: venueField, label: 'Place, or which one (e.g. near a landmark)', style: 1, required: true, min_length: 2, max_length: 100,
      placeholder: '台北101附近的星巴克 · Starbucks near Taipei 101', ...(guess ? { value: clip(guess, 100) } : {}),
    }] }],
  }
}

// Opened by Edit on a finished draft. The submit is `wm:generate:revise:{tripId}:{proposalId}`.
export function buildEditModal(tripId: Id, proposalId: Id): CardModal {
  return {
    custom_id: id('generate', 'revise', tripId, proposalId), title: 'Edit plan',
    components: [{ type: 1, components: [{
      type: 4, custom_id: instructionField, label: 'What should change?', style: 2, required: true, min_length: 3, max_length: 1000,
      placeholder: 'Start Day 3 at 11:00 and skip Chiang Kai-shek Memorial Hall',
    }] }],
  }
}

// The private list of search results. The buttons are `wm:clarify:pick:{tripId}:{index}` into this list.
export function buildPlacePicker(tripId: Id, query: string, places: { name: string; city?: string; address?: string }[]): ReviewMessage {
  const shown = places.slice(0, 5)
  return card({
    title: 'Pick the place', description: lines([
      `Results for “${plain(query, 100)}”`,
      ...shown.map((place, index) => `${index + 1}. **${plain(place.name, 80)}**${place.address || place.city
        ? ` · ${plain(place.address ?? place.city ?? '', 80)}` : ''}`),
    ]),
  }, rows(shown.map((place, index) => button('clarify', 'pick', tripId, index, `${index + 1}. ${clip(place.name, 60)}`, 2))), true)
}

// ---------------------------------------------------------------- #12 Summary & options

export type SummaryDecision = 'memory' | 'plan'
export const maxPollOptions = 5
const pollBlue = 0x3a62d6 // The direction options' bar in the artboard.

function rangeText(view: TripView, range: SummaryRange): string {
  if (range.mode === 'all_earlier') return 'All earlier messages'
  const author = view.memory.sources.find(source => source.id === range.messageId)?.authorId
  const owner = author ? `${nameOf(view, author)}’s message` : range.mode === 'from_reply' ? 'the replied message' : 'a chosen message'
  return `From ${owner}`
}

function covered(view: TripView, summary: SavedSummary): string {
  const first = new Date(summary.firstAt)
  const last = new Date(summary.lastAt)
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) return `${summary.messageCount} msgs`
  const timezone = view.trip.timezone
  const day = (date: Date) => {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(date)
    } catch {
      return date.toISOString().slice(0, 10)
    }
  }
  const same = day(first) === day(last)
  const span = `${same ? '' : `${day(first).slice(5)} `}${clock(summary.firstAt, timezone)}–${same ? '' : `${day(last).slice(5)} `}${clock(summary.lastAt, timezone)}`
  return `${summary.messageCount} msgs · ${span}`
}

const maxNotes = 5

const jumpLink = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/\d+\/\d+\/\d+$/
const maxNoteSources = 3

// Where a note came from, compactly: each source message as its author's name, linked to the message when Discord gave us its address.
// A second message from one author is "Ben 2". `links` false gives plain names, the shorter form when the field is nearly full.
function noteSources(view: TripView, sourceIds: Id[], links: boolean): string {
  const known = sourceIds.flatMap(id => view.memory.sources.find(source => source.id === id && !source.deleted) ?? [])
  if (!known.length) return ''
  const seen = new Map<Id, number>()
  const shown = known.slice(0, maxNoteSources).map(source => {
    const count = (seen.get(source.authorId) ?? 0) + 1
    seen.set(source.authorId, count)
    const name = nameOf(view, source.authorId) + (count > 1 ? ` ${count}` : '')
    return links && source.url && jumpLink.test(source.url) ? `[${name}](${source.url})` : name
  })
  return ` (${shown.join(', ')}${known.length > shown.length ? ` +${known.length - shown.length}` : ''})`
}

function noteList(view: TripView, summary: SavedSummary, state: 'decided' | 'undecided'): string {
  const notes = summary.notes.filter(note => note.state === state)
  if (!notes.length) return state === 'decided' ? 'Nothing decided yet.' : 'Nothing left open.'
  const shown: string[] = []
  let size = 0
  const room = (index: number) => 1000 - (index + 1 < notes.length ? 30 : 0) // keep space for the "+N more in the app" line
  for (const note of notes.slice(0, maxNotes)) {
    // The longest form first: text and linked sources, then plain names, then shorter text.
    const line = ([[160, true], [160, false], [80, false]] as const)
      .map(([max, links]) => `• ${withLinks(note.text, max)}${noteSources(view, note.sourceIds, links)}`)
      .find(form => size + form.length + 1 <= room(shown.length))
    if (!line) break
    shown.push(line)
    size += line.length + 1
  }
  if (notes.length > shown.length) shown.push(`+${notes.length - shown.length} more in the app`)
  return shown.join('\n')
}

export function pollOf(summary: SavedSummary) {
  return summary.poll && summary.poll.options.length ? summary.poll : null
}

// #12. `decision` is Memory only or Generate plan once a member has chosen. The direction options are a separate card (buildPollCard).
export function buildSummaryCard(view: TripView, summary: SavedSummary, appOrigin: string, decision: SummaryDecision | null = null): ReviewMessage {
  const tripId = view.trip.id
  const status = decision === 'plan' ? 'Saved to trip memory · plan requested'
    : decision === 'memory' ? 'Saved to trip memory only · no plan generated'
      : `Saved to trip memory · ${summary.notes.length} new`
  const actions: ReviewButton[] = decision ? [] : [
    button('summary', 'plan', tripId, summary.id, 'Generate plan', 1),
    button('summary', 'memory', tripId, summary.id, 'Memory only', 2),
  ]
  return card({
    title: 'Discussion summary', color: decision === 'memory' ? colors.closed : decision === 'plan' ? colors.version : colors.pending,
    description: lines([`${rangeText(view, summary.range)} · ${covered(view, summary)}`, status]),
    fields: [{ name: 'Decided', value: noteList(view, summary, 'decided') }, { name: 'Undecided', value: noteList(view, summary, 'undecided') }],
  }, rows([...actions, appButton(appOrigin, 'Open in app', tripId)]))
}

// The blue-bar message under the summary: the direction question with one lettered button per option and its vote count. Null when
// the summary has no poll. Pressing your option again clears your vote.
export function buildPollCard(view: TripView, summary: SavedSummary): ReviewMessage | null {
  const poll = pollOf(summary)
  if (!poll) return null
  const tripId = view.trip.id
  const shown = poll.options.slice(0, maxPollOptions)
  const extra = poll.options.length - shown.length
  return card({
    title: plain(poll.question, 120), color: pollBlue,
    ...(extra > 0 ? { description: `+${extra} more option${extra === 1 ? '' : 's'} in the app` } : {}),
  }, shown.map(option => ({
    type: 1 as const, components: [button('poll', 'vote', tripId, optionTarget(poll.options, poll.options.indexOf(option)),
      `${String.fromCharCode(65 + poll.options.indexOf(option))} ${clip(option.label, 50)} · ${plural(option.voterIds.length, 'vote')}`, 2)],
  })))
}

// ---------------------------------------------------------------- #19 Generate

export type GenerateState =
  | { kind: 'working'; status: 'queued' | 'running'; by: Id; summaryMessages?: number }
  | { kind: 'clarify'; question: string; options: { id: Id; label: string }[] }
  | { kind: 'ready'; proposal: Proposal; reviewUrl: string | null }
  // `superseded`: a newer plan was applied after this request, so trying again is no longer offered.
  | { kind: 'failed'; reason: string; retryJobId: Id; superseded?: boolean }
  | { kind: 'cancelled' }
  // The planner found nothing to change; `notes` say what stays as it is and why. No proposal exists, so the card has no buttons.
  | { kind: 'answered'; notes: string[] }

// A draft whose proposal was decided or replaced no longer asks anyone to review it.
function closedDraft(proposal: Proposal): { title: string; footer: string } | null {
  switch (proposal.status) {
    case 'pending': return null
    case 'accepted': return { title: `✓ Draft applied · Itinerary v${proposal.base.planVersion + 1}`, footer: 'Applied. This draft is closed.' }
    case 'rejected': return { title: '✕ Draft not used · Kept original', footer: 'Original kept. This draft is closed.' }
    case 'stale': return { title: 'Draft replaced', footer: 'A newer draft or version replaced this one.' }
  }
}

function tripDays(view: TripView): number {
  const days = (Date.parse(view.trip.lastDate + 'T00:00:00Z') - Date.parse(view.trip.firstDate + 'T00:00:00Z')) / 86_400_000 + 1
  return Number.isSafeInteger(days) && days > 0 ? days : 1
}

function stepIcon(step: 'done' | 'busy' | 'waiting'): string {
  return step === 'done' ? '✓' : step === 'busy' ? '●' : '○'
}

// #19: the Working steps while the draft is written, then the Draft itinerary with its days. The job only says queued or running, so
// the steps follow that: queued is reading the chat, running is building the plan. `reviewUrl` is the Discord link to #20.
export function buildGenerateCard(view: TripView, state: GenerateState, appOrigin: string): ReviewMessage {
  const tripId = view.trip.id
  const open = (proposalId?: Id) => appButton(appOrigin, 'Open in app', tripId, proposalId ? { proposalId } : undefined)
  switch (state.kind) {
    case 'working': {
      const places = view.memory.candidates.filter(candidate => candidate.state !== 'excluded').length
      // The day the group asked for ("Alex 幫我們排第一天吧"), as the planner will read it; otherwise the whole trip.
      const scope = requestScope(view, { kind: 'draft' })
      const days = tripDates(view.trip.firstDate, view.trip.lastDate)
      const build = scope ? `Plan Day ${days.indexOf(scope.date) + 1}` : `Build ${tripDays(view)}-day plan`
      const steps: ['done' | 'busy' | 'waiting', string][] = state.status === 'queued'
        ? [['busy', `Read ${plural(state.summaryMessages ?? view.memory.sources.length, 'message')}`], ['waiting', `Match ${plural(places, 'place')}`],
          ['waiting', build], ['waiting', 'Check hours & travel time']]
        : [['done', `Read ${plural(state.summaryMessages ?? view.memory.sources.length, 'message')}`], ['done', `Match ${plural(places, 'place')}`],
          ['busy', build], ['waiting', 'Check hours & travel time']]
      return card({
        title: 'Working', color: colors.pending,
        description: lines([`Requested by ${nameOf(view, state.by)}`, '', ...steps.map(([step, text]) => `${stepIcon(step)} ${text}`)]),
      }, rows([open()]))
    }
    case 'clarify':
      return card({ title: 'One question first', color: colors.pending, description: plain(state.question, 300) },
        rows(state.options.slice(0, 5).map((option, index) => button('generate', 'answer', tripId, optionTarget(state.options, index), option.label, 2)),
          [open()]))
    case 'ready': {
      const proposal = state.proposal
      const labels = new Map(view.memory.candidates.map(candidate => [candidate.id, candidate]))
      const days = proposal.preview.days.slice(0, 6).map((day, index) => {
        const stops = [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
        const found = stops.map(stop => labels.get(stop.candidateId))
        const city = found.find(candidate => candidate?.place?.city)?.place?.city
        const list = [...new Set(found.map((candidate, at) => candidate?.label ?? stops[at].candidateId))].slice(0, 3).map(name => plain(name, 30))
        return `\`DAY ${index + 1}\` ${[city && plain(city, 30), list.join(', ')].filter(Boolean).join(' · ')} · ${stops.length}`
      })
      if (proposal.preview.days.length > days.length) days.push(`+${proposal.preview.days.length - days.length} more days in the app`)
      const places = new Set(proposal.preview.days.flatMap(day => [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
        .map(stop => stop.candidateId))).size
      const open_ = view.memory.candidates.filter(candidate => candidate.state === 'unresolved')
      const first = proposal.preview.days[0]?.date
      const last = proposal.preview.days.at(-1)?.date
      const span = first && last ? ` · ${first.slice(5).replace('-', '/')} – ${last.slice(5).replace('-', '/')}` : ''
      const changes = proposal.differences.slice(0, 4).map(row => `• ${plain(row, 170)}`)
      const closed = closedDraft(proposal)
      return card({
        title: closed?.title ?? 'Draft itinerary', color: closed ? colors.closed : colors.pending,
        description: lines([
          `${plural(proposal.preview.days.length, 'day')}${span} · ${plural(places, 'place')}`, '',
          ...(days.length ? days : changes.length ? changes : ['A draft itinerary is ready.']),
          ...(!closed && open_.length ? ['', `${open_.length} to clarify · ${open_.slice(0, 3).map(candidate => plain(candidate.label, 40)).join(', ')}`] : []),
        ]),
        footer: { text: closed?.footer ?? 'Review the proposal card, then Apply or Keep original.' },
      }, rows([
        ...link(closed ? 'View proposal' : 'Review proposal', state.reviewUrl), open(proposal.id),
        ...(proposal.status === 'pending' ? [button('generate', 'edit', tripId, proposal.id, 'Edit', 2)] : []),
      ]))
    }
    case 'failed':
      return card({
        title: 'Couldn’t generate a plan', color: colors.closed,
        description: lines([plain(state.reason, 300), state.superseded ? 'A newer plan has been applied since, so this request is closed.' : null]),
      }, rows([...(state.superseded ? [] : [button('generate', 'retry', tripId, state.retryJobId, 'Try again', 1)]), open()]))
    case 'answered': {
      // Up to 6 notes, 300 characters each before escaping: far under the 4096 of an embed description.
      const notes = state.notes.filter(note => note.trim())
      const shown = notes.slice(0, 6).map(note => notes.length === 1 ? plain(note, 300) : `• ${plain(note, 300)}`)
      if (notes.length > shown.length) shown.push(`+${notes.length - shown.length} more notes in the app`)
      return card({ title: 'Nothing to change', color: colors.closed, description: shown.length ? lines(shown) : undefined })
    }
    case 'cancelled':
      return card({ title: 'Plan generation cancelled', color: colors.closed, description: 'Collection was paused before the draft finished.' },
        rows([open()]))
  }
}
