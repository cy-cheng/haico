import type { Day, Id, Itinerary, Proposal, Stop, TripView, Warning } from '@waymark/contracts'

// Left bars of the #20 and #21 artboards: orange pending, green applied, grey closed, blurple version.
export const colors = { pending: 0xefa12a, applied: 0x248046, closed: 0x4e5058, version: 0x5865f2 } as const

// Discord button styles: 1 blurple, 2 grey, 3 green, 4 red. Links are style 5.
export type Style = 1 | 2 | 3 | 4
// `emoji` and `disabled` are used by the place, summary and scope cards.
export type CommandButton = { type: 2; style: Style; label: string; custom_id: string; emoji?: { name: string }; disabled?: boolean }
export type LinkButton = { type: 2; style: 5; label: string; url: string }
export type ReviewButton = CommandButton | LinkButton
export type ReviewEmbed = {
  title: string
  description?: string
  color?: number
  fields?: { name: string; value: string; inline?: boolean }[]
  footer?: { text: string }
  thumbnail?: { url: string }
}
export type ActionRow = { type: 1; components: ReviewButton[] }
export type ReviewMessage = {
  // Empty on a card, which clears the text of a card posted before cards used embeds. A card that is over and done with is shrunk to a line of text
  // here, with no embed and no buttons (see `closedLine`); its `embeds` is then empty, whatever the tuple type says.
  content: string
  embeds: [ReviewEmbed]
  components: ActionRow[]
  allowed_mentions: { parse: [] }
  flags?: 64 // Ephemeral: only the member who clicked sees it.
}

const cardPrefix = 'wm:review:'
export const reviewId = /^[A-Za-z0-9_-]{1,40}$/
type VersionAction = 'version' | 'confirm' | 'unconfirm' | 'finish' | 'save' | 'cancel' | 'download'
const versionActions = new Set<string>(['version', 'confirm', 'unconfirm', 'finish', 'save', 'cancel', 'download'])

// `finish` opens the Save & finish dialog on the applied card (#20 or #21), whose buttons are `cancel` and `save`. `download` is Download .ics,
// answered privately with a fresh link. `version`, `confirm` and `unconfirm` are the buttons of cards posted before the group counted as one:
// they are still read so a press on such a card gets an answer, but no card draws them any more. Every version action names the accepted
// version it acts on.
export type ReviewComponent =
  | { tripId: Id; action: 'apply' | 'reject'; proposalId: Id }
  | { tripId: Id; action: VersionAction; planVersion: number }

export function parseReviewComponent(customId: unknown): ReviewComponent | null {
  if (typeof customId !== 'string' || customId.length > 100 || !customId.startsWith(cardPrefix)) return null
  const [action, tripId, target, ...rest] = customId.slice(cardPrefix.length).split(':')
  if (rest.length || !tripId || !target || !reviewId.test(tripId)) return null
  if (action === 'apply' || action === 'reject') {
    return reviewId.test(target) ? { tripId, action, proposalId: target } : null
  }
  if (!versionActions.has(action)) return null
  const planVersion = Number(target)
  if (!/^[1-9]\d{0,15}$/.test(target) || !Number.isSafeInteger(planVersion)) return null
  return { tripId, action: action as VersionAction, planVersion }
}

function commandButton(tripId: Id, action: ReviewComponent['action'], target: Id | number, label: string,
  style: Style): CommandButton {
  const custom_id = `${cardPrefix}${action}:${tripId}:${target}`
  if (!parseReviewComponent(custom_id)) throw new Error('Review button has an unsupported trip, proposal, or version ID.')
  return { type: 2, style, label, custom_id }
}

export function appHttpsOrigin(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Waymark app links require an HTTPS origin with no credentials or path.')
  }
  return url.origin
}

export function appButton(appOrigin: string, label: string, tripId: Id, target?: { proposalId: Id }): LinkButton {
  const proposalId = target?.proposalId
  if (!reviewId.test(tripId) || (proposalId !== undefined && !reviewId.test(proposalId))) {
    throw new Error('The app link has an unsupported trip or proposal ID.')
  }
  const path = `/trips/${tripId}` + (proposalId !== undefined ? `/proposals/${proposalId}` : '')
  return { type: 2, style: 5, label, url: new URL(path, appHttpsOrigin(appOrigin)).href }
}

// "Open in app" on the no-trip reply: the HTTPS create-trip page, with the guild and channel carried into the app form.
export function newTripButton(appOrigin: string, label: string, target: { guildId?: string; channelId: string }): LinkButton {
  const id = /^[A-Za-z0-9_-]{1,64}$/
  if (!id.test(target.channelId) || (target.guildId !== undefined && !id.test(target.guildId))) {
    throw new Error('The create-trip link has an unsupported guild or channel ID.')
  }
  const query = (target.guildId ? `guild=${target.guildId}&` : '') + `channel=${target.channelId}`
  return { type: 2, style: 5, label, url: new URL(`/trips/new?${query}`, appHttpsOrigin(appOrigin)).href }
}

export function clip(text: string, max: number): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()]
  return chars.length <= max ? chars.join('') : chars.slice(0, max - 1).join('') + '…'
}

function escape(text: string): string {
  return text.replace(/[\\`*_~|<>()[\]#!]/g, '\\$&')
}

// Member-supplied text is shortened, then escaped, so it can take up to twice `max` characters.
export function plain(text: string, max: number): string {
  return escape(clip(text, max))
}

// Angle brackets keep Discord from previewing links quoted from a source.
export function withLinks(text: string, max: number): string {
  return clip(text, max).split(/(https?:\/\/[^\s<>]+)/)
    .map((part, index) => index % 2 ? `<${part}>` : escape(part)).join('')
}

export function clock(time: string, timezone: string): string {
  const date = new Date(time)
  if (Number.isNaN(date.getTime())) return plain(time, 40)
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .format(date)
  } catch {
    return date.toISOString().slice(11, 16) + ' UTC'
  }
}

function readableTimes(text: string, timezone: string): string {
  return text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/g, time => clock(time, timezone))
}

export function lines(parts: (string | null | undefined)[]): string {
  return parts.filter(part => typeof part === 'string').join('\n').replace(/^\n+|\n+$/g, '')
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function message(embed: ReviewEmbed, buttons: ReviewButton[], ephemeral = false): ReviewMessage {
  return {
    content: '',
    embeds: [embed],
    components: buttons.length ? [{ type: 1, components: buttons }] : [],
    allowed_mentions: { parse: [] },
    ...(ephemeral ? { flags: 64 as const } : {}),
  }
}

// A card that reached its last state, shrunk to one short line: no embed, no buttons. It is an edit of the bot's own message, so the channel
// keeps one live card per review and the rest take one line each. Mentions are never parsed, so a `<@bot>` chip shows without a ping.
function closedLine(text: string): ReviewMessage {
  return { content: clip(text, 300), embeds: [] as unknown as [ReviewEmbed], components: [], allowed_mentions: { parse: [] } }
}

type Placed = { stop: Stop; name: string }
type Outcome = 'shortlist' | 'excluded' | number // A number is the preview day that still has the place.
type Change =
  | { kind: 'start'; day: number; from: string | null; to: string }
  | { kind: 'add'; day: number; at: Placed }
  | { kind: 'retime'; day: number; at: Placed; was: Stop }
  | { kind: 'remove'; day: number; at: Placed; outcome: Outcome }
  | { kind: 'other'; day: number }

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return '{' + Object.keys(record).filter(key => record[key] !== undefined).sort()
      .map(key => JSON.stringify(key) + ':' + canonical(record[key])).join(',') + '}'
  }
  return JSON.stringify(value) ?? 'null'
}

// Compares the proposal with the itinerary it was based on, matching days by date and stops by ID.
function compare(view: TripView, base: Itinerary, preview: Itinerary) {
  const labels = new Map(view.memory.candidates.map(candidate => [candidate.id, candidate]))
  const names = new Map(view.members.map(member => [member.id, member.name]))
  const dates = [...new Set([...base.days, ...preview.days].map(day => day.date))].sort()
  const firstDate = Date.parse(view.trip.firstDate + 'T00:00:00Z')
  function dayOf(date: string): number {
    const offset = (Date.parse(date + 'T00:00:00Z') - firstDate) / 86_400_000
    return Number.isSafeInteger(offset) && offset >= 0 ? offset + 1 : dates.indexOf(date) + 1
  }
  function placed(day: Day | undefined): Placed[] {
    if (!day) return []
    const label = (stop: Stop, memberIds?: Id[]) => {
      const name = labels.get(stop.candidateId)?.label ?? stop.candidateId
      return { stop, name: memberIds ? `${name} (${memberIds.map(id => names.get(id) ?? id).join(' · ')})` : name }
    }
    return [...day.stops.map(stop => label(stop)),
      ...(day.split?.branches.flatMap(branch => branch.stops.map(stop => label(stop, branch.memberIds))) ?? [])]
  }
  const scheduled = new Map<Id, number>()
  for (const day of preview.days) {
    for (const { stop } of placed(day)) if (!scheduled.has(stop.candidateId)) scheduled.set(stop.candidateId, dayOf(day.date))
  }
  const changes: Change[] = []
  const changed: number[] = []
  const unchanged: number[] = []
  for (const date of dates) {
    const before = base.days.find(day => day.date === date)
    const after = preview.days.find(day => day.date === date)
    const day = dayOf(date)
    if (canonical(before) === canonical(after)) {
      unchanged.push(day)
      continue
    }
    const rows: Change[] = []
    if (after && (!before || Date.parse(before.departAt) !== Date.parse(after.departAt))) {
      rows.push({ kind: 'start', day, from: before?.departAt ?? null, to: after.departAt })
    }
    const prior = new Map(placed(before).map(item => [item.stop.id, item]))
    for (const item of placed(after)) {
      const old = prior.get(item.stop.id)
      prior.delete(item.stop.id)
      if (!old) rows.push({ kind: 'add', day, at: item })
      else if (Date.parse(old.stop.start) !== Date.parse(item.stop.start) || Date.parse(old.stop.end) !== Date.parse(item.stop.end)) {
        rows.push({ kind: 'retime', day, at: item, was: old.stop })
      }
    }
    for (const item of prior.values()) {
      const kept = scheduled.get(item.stop.candidateId)
      const excluded = labels.get(item.stop.candidateId)?.state === 'excluded'
      rows.push({ kind: 'remove', day, at: item, outcome: kept ?? (excluded ? 'excluded' : 'shortlist') })
    }
    changes.push(...(rows.length ? rows : [{ kind: 'other' as const, day }]))
    changed.push(day)
  }
  return { changes, changed, unchanged }
}

function dayList(days: number[]): string {
  if (days.length > 3) return `${days.length} days`
  const names = days.map(day => `Day ${day}`)
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

const marks = { start: '`~`', add: '`+`', retime: '`~`', remove: '`−`', other: '`~`' } as const
// A proposal card shows this many change lines, however many there are: the headline sentence counts all of them.
const maxChangeLines = 4

// What one change line is about, which decides its order and what the headline counts. Taking a place out of the plan and putting a new
// one in matter most, then a place that moves to another day, then a changed time, and a shifted departure of a whole day last.
type Kind = 'add' | 'remove' | 'move' | 'retime' | 'start' | 'other'
const importance: Record<Kind, number> = { add: 0, remove: 0, move: 1, retime: 2, start: 3, other: 3 }
type Item = { kind: Kind; text: string }

type Described = { days: string | null; headline: string; lines: Item[]; summary: string }

// ", incl. 1 removal": how many of the lines a card does not show take a place out of the plan. A place that only moves to another day is
// not a removal.
function removals(count: number): string {
  return count ? `, incl. ${plural(count, 'removal')}` : ''
}

// "Adds 2 stops, moves 1, removes 1 on Day 2". Only the first part names the noun, so the sentence stays short.
function headlineOf(items: readonly Item[], changed: readonly number[]): string {
  const count = (kind: Kind) => items.filter(item => item.kind === kind).length
  const parts: [number, string, string][] = [
    [count('add'), 'adds', 'stop'], [count('move'), 'moves', 'stop'], [count('remove'), 'removes', 'stop'], [count('retime'), 're-times', 'stop'],
  ]
  const told = parts.filter(([n]) => n > 0).map(([n, verb, noun], index) => index === 0 ? `${verb} ${plural(n, noun)}` : `${verb} ${n}`)
  const starts = count('start')
  if (starts) told.push(starts === 1 ? 'shifts the start' : `shifts ${starts} starts`)
  if (count('other')) told.push('updates other details')
  if (!told.length) return 'No itinerary changes'
  const sentence = told.join(', ')
  const where = !changed.length ? '' : changed.length <= 3 ? ` on ${dayList([...changed])}` : ` across ${changed.length} days`
  return sentence[0].toUpperCase() + sentence.slice(1) + where
}

function describe(view: TripView, proposal: Proposal, base: Itinerary | null): Described {
  const timezone = view.trip.timezone
  if (!base) {
    // Without the base version, fall back to the stored change list in trip time.
    const items: Item[] = proposal.differences.slice(0, maxChangeLines).map(diff => ({ kind: 'other', text: `• ${plain(readableTimes(diff, timezone), 170)}` }))
    const count = proposal.differences.length
    const headline = count ? `${plural(count, 'change')} proposed` : 'No itinerary changes'
    return { days: null, headline, lines: items, summary: count ? plural(count, 'change') : 'No itinerary changes' }
  }
  const { changes, changed } = compare(view, base, proposal.preview)
  const time = (value: string) => clock(value, timezone)
  const span = (stop: Stop) => `${time(stop.start)}–${time(stop.end)}`
  const name = (at: Placed) => plain(at.name, 80)
  const prefix = (day: number) => changed.length > 1 ? `Day ${day} · ` : ''
  function outcome(change: Extract<Change, { kind: 'remove' }>, shortlist: string): string {
    if (change.outcome === 'shortlist') return shortlist
    if (change.outcome === 'excluded') return 'Removed from trip'
    return change.outcome === change.day ? 'Rescheduled' : `Moved to Day ${change.outcome}`
  }
  function summary(change: Change): string {
    switch (change.kind) {
      case 'start': return `Day ${change.day} starts ${time(change.to)}`
      case 'add': return `${name(change.at)} added to Day ${change.day}`
      case 'retime': return `${name(change.at)} now ${span(change.at.stop)}`
      case 'remove': {
        if (change.outcome === 'shortlist') return `${name(change.at)} on shortlist`
        if (change.outcome === 'excluded') return `${name(change.at)} removed`
        return `${name(change.at)} moved to Day ${change.outcome}`
      }
      case 'other': return `Day ${change.day} details updated`
    }
  }
  // A place that moves shows up twice (taken off one day, added to the other). It is told once, as the move, with its new time.
  const adds = changes.filter((change): change is Extract<Change, { kind: 'add' }> => change.kind === 'add')
  const pairedAdds = new Set<Change>()
  const items: Item[] = []
  for (const change of changes) {
    if (change.kind === 'remove' && typeof change.outcome === 'number') {
      const there = adds.find(add => add.at.stop.candidateId === change.at.stop.candidateId && add.day === change.outcome && !pairedAdds.has(add))
      if (there) pairedAdds.add(there)
      if (there && change.outcome === change.day) {
        items.push({ kind: 'retime', text: `${marks.retime} ${prefix(change.day)}${name(change.at)} ~~${span(change.at.stop)}~~ → **${span(there.at.stop)}**` })
      } else {
        const now = there ? ` **${span(there.at.stop)}**` : ''
        items.push({ kind: 'move', text: `${marks.retime} ${name(change.at)} · Day ${change.day} → Day ${change.outcome}${now}` })
      }
    } else if (change.kind === 'remove') {
      items.push({ kind: 'remove', text: `${marks.remove} ${prefix(change.day)}~~${name(change.at)}~~ · ${outcome(change, 'Back to shortlist')}` })
    }
  }
  const body: Item[] = changes.flatMap((change): Item[] => {
    switch (change.kind) {
      case 'add': return pairedAdds.has(change) ? [] : [{ kind: 'add', text: `${marks.add} ${prefix(change.day)}${name(change.at)} **${span(change.at.stop)}**` }]
      case 'retime': return [{ kind: 'retime', text: `${marks.retime} ${prefix(change.day)}${name(change.at)} ~~${span(change.was)}~~ → **${span(change.at.stop)}**` }]
      // The departure of a day that is new is not a shift of anything: its stops tell the story.
      case 'start': return change.from === null ? [] : [{ kind: 'start', text: `${marks.start} ${prefix(change.day)}Start ${change.from ? `~~${time(change.from)}~~ → ` : ''}**${time(change.to)}**` }]
      case 'other': return [{ kind: 'other', text: `${marks.other} ${prefix(change.day)}Other itinerary details updated` }]
      case 'remove': return []
    }
  })
  // Stable by importance: the planner's order is kept inside each group.
  const ordered = [...body, ...items].map((item, index) => ({ item, index }))
    .sort((a, b) => importance[a.item.kind] - importance[b.item.kind] || a.index - b.index).map(entry => entry.item)
  // The one-line summary of #21: the first three changes by name, then how many more.
  const told = changes.filter(change => !pairedAdds.has(change))
  const named = told.slice(0, 3).map(summary)
  if (told.length > named.length) {
    const taken = told.slice(3).filter(change => change.kind === 'remove' && typeof change.outcome !== 'number').length
    named.push(`+${told.length - named.length} more${removals(taken)}`)
  }
  return {
    days: changed.length ? dayList(changed) : null,
    headline: headlineOf(ordered, changed),
    lines: ordered,
    summary: named.length ? named.join(' · ') : 'No itinerary changes',
  }
}

// The itinerary a proposal was based on, when the trip view still holds it.
export function knownBase(view: TripView, proposal: Proposal): Itinerary | null {
  if (proposal.base.planVersion === 0) return { days: [] }
  return view.accepted?.version === proposal.base.planVersion ? view.accepted.itinerary : null
}

// What a planner warning is about, for choosing which few fit on a card. Warnings that tell the group something was left out, tied on
// votes or went against a constraint come first; the routine "opening hours unknown", "travel is tight" and "travel times are rough estimates" notes come last.
const routineWarnings = new Set(['HOURS_UNKNOWN', 'TRAVEL_TIGHT', 'TRAVEL_ESTIMATED'])
const importantCode = /VOTE|TIE|LEFT|OMIT|DROP|SKIP|EXCLUD|UNSCHEDUL|NOT_SCHEDUL|NOT_FIT|CONSTRAINT|MUST|CONFLICT|CLOSED|REQUIRE/i
const importantWords = /must[- ]?go|left out|leave out|leaving out|left off|did(?: not|n't) fit|could(?: not|n't) fit|no room|\btie\b|\btied\b|votes?\b|constraint|必去|沒有排|沒排|未排|排不下|平手|票數|投票|限制/i

function warningRank(warning: Warning): number {
  if (routineWarnings.has(warning.code)) return 2
  return importantCode.test(warning.code) || importantWords.test(warning.message) ? 0 : 1
}

// The warnings a card shows, most important first (each tier keeps the planner's order).
export function rankWarnings(warnings: readonly Warning[]): Warning[] {
  return warnings.map((warning, index) => ({ warning, index })).sort((a, b) => warningRank(a.warning) - warningRank(b.warning) || a.index - b.index)
    .map(item => item.warning)
}

// "**Notes**" with up to `max` bullets, each cut to `each` characters before escaping, and "+N more notes in the app" when some are left out.
function noteLines(warnings: readonly Warning[], max: number, each: number): string[] {
  const ranked = rankWarnings(warnings.filter(warning => warning.message.trim()))
  const shown = ranked.slice(0, max)
  if (!shown.length) return []
  const out = ranked.length === 1 ? [`**Note** ${plain(shown[0].message, each)}`]
    : ['**Notes**', ...shown.map(warning => `• ${plain(warning.message, each)}`)]
  if (ranked.length > shown.length) out.push(`+${ranked.length - shown.length} more ${ranked.length - shown.length === 1 ? 'note' : 'notes'} in the app`)
  return out
}

// The planner's words about a proposal, split in two. An alert is something the group should see before it applies: a member's wish or
// setting the plan breaks (WISH_UNMET, first), travel that does not fit, a closed place, a place that was left out. Everything else
// (opening hours unknown, travel times estimated, other remarks) is a note.
const alertCodes = new Set(['WISH_UNMET', 'TRAVEL_TIGHT', 'PLACE_CLOSED', 'OUTSIDE_HOURS'])

function isAlert(warning: Warning): boolean {
  return alertCodes.has(warning.code) || (warningRank(warning) === 0 && !routineWarnings.has(warning.code))
}

export function splitWarnings(warnings: readonly Warning[]): { alerts: Warning[]; notes: Warning[] } {
  const spoken = warnings.filter(warning => warning.message.trim())
  const ranked = rankWarnings(spoken)
  const wishes = ranked.filter(warning => warning.code === 'WISH_UNMET')
  return {
    alerts: [...wishes, ...ranked.filter(warning => warning.code !== 'WISH_UNMET' && isAlert(warning))],
    notes: ranked.filter(warning => !isAlert(warning)),
  }
}

// The one-tap "plan B" the planner may attach to a proposal. Read defensively: it is an optional field and older proposals do not have it.
export type Alternative = { label: string; instruction: string }
export function alternativeOf(proposal: Proposal): Alternative | null {
  const found = (proposal as { alternative?: { label?: unknown; instruction?: unknown } }).alternative
  if (typeof found?.label !== 'string' || typeof found.instruction !== 'string') return null
  const label = found.label.trim()
  const instruction = found.instruction.trim()
  return label && instruction ? { label, instruction } : null
}

// Discord's limit for an embed description is 4096. A card has at most 4 change lines, 3 warnings and 2 notes, so it is far below that;
// long names and long messages are still shortened step by step until it fits, and the last resort cuts the text at the limit.
const descriptionBudget = 3900
function fitted(make: (each: number) => string): string {
  for (const each of [160, 100, 60]) {
    const text = make(each)
    if (text.length <= descriptionBudget) return text
  }
  return [...make(40)].slice(0, descriptionBudget).join('')
}

// "Change it" and "Plan B" are the buttons of the #19 card family (`wm:generate:edit` opens the dialog, `wm:generate:planb` sends the
// planner's own alternative), so they are pressed on this card and handled by the card adapter. The ID is built here only because the
// card modules import each other one way.
function generateButton(tripId: Id, action: 'edit' | 'planb', proposalId: Id, label: string, style: Style): CommandButton {
  const custom_id = `wm:generate:${action}:${tripId}:${proposalId}`
  if (!reviewId.test(tripId) || !reviewId.test(proposalId)) throw new Error('Review button has an unsupported trip or proposal ID.')
  return { type: 2, style, label: clip(label, 80), custom_id }
}

// "Restore version 3" is the first line of a proposal made by the app's Restore this version.
function restoredVersion(proposal: Proposal): number | null {
  const match = /^Restore version (\d+)$/.exec(proposal.differences[0] ?? '')
  return match ? Number(match[1]) : null
}

// Whether a review card has reached a state that nothing will change any more: a proposal that was kept, went out of date or was replaced, an
// applied version once another version is the current one, a version card of a version that is no longer current. Such a card is drawn once
// more without buttons and the adapter stops watching it.
export function isClosedReview(card: 'proposal' | 'version', proposal: Proposal, view: TripView): boolean {
  if (proposal.status === 'stale' || proposal.status === 'rejected') return true
  if (proposal.status === 'pending') return false
  return (view.accepted?.version ?? 0) !== proposal.base.planVersion + 1 && (card === 'version' || (view.accepted?.version ?? 0) > proposal.base.planVersion + 1)
}

// What #20 needs to know to close itself when it went out of date. `botId` turns "Waymark" into a mention chip in the text. `newer` is the
// proposal that replaced this one (with the link to its Discord card when it has one). `appliedBy` is the name of the member who applied it.
export type ClosingContext = { botId?: string; newer?: { proposalId: Id; jumpUrl?: string | null } | null; appliedBy?: string }

// #20. `base` is the accepted itinerary at `proposal.base.planVersion`, or null to list stored differences. A pending proposal is short: one
// sentence that says what changes, at most four change lines (the important ones first), the warnings, and at most two notes. Whatever
// does not fit is in the app, behind the one "Open in app" link.
export function buildChangeProposalCard(view: TripView, proposal: Proposal, appOrigin: string,
  base: Itinerary | null = knownBase(view, proposal), closing: ClosingContext = {}): ReviewMessage {
  const tripId = view.trip.id
  const created = proposal.base.planVersion + 1
  const current = view.accepted?.version ?? 0
  const footer = { text: `Based on v${proposal.base.planVersion} · memory revision ${proposal.base.memoryRevision}` }
  const text = describe(view, proposal, base)
  const title = `Change proposal${text.days ? ` · ${text.days}` : ''}`
  const proposalLink = (label: string) => appButton(appOrigin, label, tripId, { proposalId: proposal.id })
  const restored = restoredVersion(proposal)
  const restore = restored === null ? null : `↩ **Restores version ${restored}**`
  switch (proposal.status) {
    case 'pending': {
      const { alerts, notes } = splitWarnings(proposal.warnings)
      const description = fitted(each => {
        const changes = text.lines.slice(0, maxChangeLines).map(item => item.text)
        const alertRows = alerts.slice(0, 3).map(warning => `⚠ ${plain(warning.message, each)}`)
        if (alerts.length > 3) alertRows.push(`+${alerts.length - 3} more in the app`)
        const noteRows = notes.slice(0, 2).map(warning => `• ${plain(warning.message, Math.min(each, 100))}`)
        return lines([restore, `**${text.headline}**`, ...(changes.length ? ['', ...changes] : []),
          ...(alertRows.length ? ['', ...alertRows] : []), ...(noteRows.length ? ['', ...noteRows] : [])])
      })
      const alternative = alternativeOf(proposal)
      const card = message({ title, color: colors.pending, description, footer }, [
        commandButton(tripId, 'apply', proposal.id, 'Apply', 3),
        generateButton(tripId, 'edit', proposal.id, 'Change it', 2),
        commandButton(tripId, 'reject', proposal.id, 'Keep original', 2),
        proposalLink('Open in app'),
      ])
      if (!alternative) return card
      return { ...card, components: [...card.components, { type: 1, components: [generateButton(tripId, 'planb', proposal.id, `Plan B: ${alternative.label}`, 1)] }] }
    }
    case 'accepted': {
      const isCurrent = current === created
      if (!isCurrent) return closedLine(`✓ Applied as version ${created}, then replaced by version ${current}.`)
      // Saved is final: one card, whichever message the version was applied on.
      if (view.collection === 'paused') return savedCard(appOrigin, view, created)
      // What changed is in the app; the card only says that it was applied, by whom, and what the change was in one sentence.
      const by = closing.appliedBy ? ` by ${plain(closing.appliedBy, 40)}` : ''
      return message({ title: `✓ Applied · Itinerary v${created}`, color: colors.applied, footer,
        description: lines([`**Applied as version ${created}${by}**`, restore, text.headline]) }, [
        commandButton(tripId, 'finish', created, 'Save & finish', 2),
        appButton(appOrigin, 'Open in app', tripId),
      ])
    }
    case 'rejected': {
      const kept = current === proposal.base.planVersion
      return closedLine(kept && current ? `✕ Kept original · still version ${current}.` : `✕ Kept original · version ${current} is now current.`)
    }
    case 'stale': {
      const bot = closing.botId && /^\d{1,25}$/.test(closing.botId) ? `<@${closing.botId}>` : 'Waymark'
      const newer = closing.newer
      // The old card sends people to the newest one: its Discord message when it has one, otherwise the proposal in the app.
      const where = newer && (newer.jumpUrl ? `Newest: <${newer.jumpUrl}>`
        : `Newest, in the app: <${appButton(appOrigin, 'Open in app', tripId, { proposalId: newer.proposalId }).url}>`)
      return closedLine(newer
        ? `**Replaced by a newer proposal.** ${where}`
        : `**Out of date:** the trip changed after this proposal. Mention ${bot} to ask again.`)
    }
  }
}

function acceptedVersion(proposal: Proposal): number {
  if (proposal.status !== 'accepted') throw new Error('The proposal has not been accepted.')
  return proposal.base.planVersion + 1
}

// The card of a saved trip: collection is paused, so only the app link and the calendar file are left.
function savedCard(appOrigin: string, view: TripView, version: number): ReviewMessage {
  return message({ title: 'Saved · collection paused', color: colors.closed, description: `Itinerary v${version}` },
    [appButton(appOrigin, 'Open in app', view.trip.id), commandButton(view.trip.id, 'download', version, 'Download .ics', 2)])
}

// A change a member made by hand (the app's edit mode, a route choice, a restore) is a proposal whose source reads "Manual edit…".
function isManualChange(view: TripView, proposal: Proposal): boolean {
  return proposal.sourceIds.some(id => {
    const source = view.memory.sources.find(item => item.id === id)
    return source?.origin === 'app' && source.text.startsWith('Manual edit')
  })
}

// #21, the version card: a version someone applied or changed in the app, posted by the bot when no #20 shows it. `appliedBy` is the name of
// that member. Whoever made the change, it counts for the whole group: there is nothing to confirm, only Save & finish and the app link.
export function buildVersionCard(view: TripView, proposal: Proposal, appOrigin: string,
  base: Itinerary | null = knownBase(view, proposal), appliedBy?: string): ReviewMessage {
  const tripId = view.trip.id
  const version = acceptedVersion(proposal)
  const summary = describe(view, proposal, base).summary
  const accepted = view.accepted
  if (accepted?.version !== version) {
    return closedLine(`Itinerary v${version} was replaced by version ${accepted?.version ?? 0}.`)
  }
  if (view.collection === 'paused') return savedCard(appOrigin, view, version)
  // What the group should know about the new version: the planner's notes, the ones about votes and left-out places first.
  const notes = lines(noteLines(proposal.warnings, 2, 140))
  const restored = restoredVersion(proposal)
  const name = appliedBy === undefined ? null : plain(appliedBy, 40)
  const who = name === null ? `**Version ${version}**`
    : restored !== null ? `**${name} restored version ${restored} · now version ${version}**`
      : isManualChange(view, proposal) ? `**${name} changed the plan · version ${version}**`
        : `**${name} applied version ${version}**`
  return message({ title: `Itinerary v${version}`, color: colors.version, description: lines([who, summary, ...(notes ? ['', notes] : [])]) },
    [commandButton(tripId, 'finish', version, 'Save & finish', 2), appButton(appOrigin, 'Open in app', tripId)])
}

// The ephemeral Save & finish dialog lists what stays saved before the member pauses collection.
export function buildFinishDialog(view: TripView, proposal: Proposal): ReviewMessage {
  const version = acceptedVersion(proposal)
  const accepted = view.accepted
  if (accepted?.version !== version) throw new Error('Only the current accepted version can be saved.')
  const days = accepted.itinerary.days
  const stops = days.reduce((sum, day) => sum + day.stops.length
    + (day.split?.branches.reduce((count, branch) => count + branch.stops.length, 0) ?? 0), 0)
  const places = view.memory.candidates.filter(candidate => candidate.state !== 'excluded').length
  return message({ title: 'Save & finish?', description: lines([
    `Version v${version} is kept. New messages are no longer collected.`, '',
    `• Itinerary v${version} · ${plural(days.length, 'day')} · ${plural(stops, 'stop')}`,
    `• Trip memory · ${plural(places, 'place')} · ${plural(view.memory.sources.length, 'source')}`,
  ]) }, [
    commandButton(view.trip.id, 'cancel', version, 'Cancel', 2),
    commandButton(view.trip.id, 'save', version, 'Save & finish', 4),
  ], true)
}

// Replaces the dialog after Save & finish; #21 itself is redrawn as Saved.
export function buildSavedNote(view: TripView, version: number): ReviewMessage {
  return message({ title: 'Saved · collection paused', color: colors.closed, description: `Itinerary v${version}` }, [])
}

// Private reply when Save & finish is pressed on a card that is already saved elsewhere.
export function buildAlreadySavedNote(view: TripView): ReviewMessage {
  const version = view.accepted ? `Itinerary v${view.accepted.version}` : undefined
  return message({ title: 'Already saved · collection is paused', color: colors.closed, description: version }, [], true)
}

// Private reply to Download .ics. The link is signed for the member who pressed the button and expires, so it never goes in the channel.
export function buildCalendarLinkNote(version: number, link: { url: string; expiresAt: string }): ReviewMessage {
  const minutes = Math.max(1, Math.round((Date.parse(link.expiresAt) - Date.now()) / 60_000))
  return message({ title: `Itinerary v${version} · calendar file`,
    description: `This link is only for you and works for about ${plural(minutes, 'minute')}. When it runs out, press Download .ics again for a new link.` },
  [{ type: 2, style: 5, label: 'Download .ics', url: link.url }], true)
}

// Shown when a Save & finish dialog is pressed after it expired or the bot restarted without it.
export function buildExpiredDialogNote(): ReviewMessage {
  return message({ title: 'This dialog has expired', description: 'Press Save & finish on the version card to open it again.' }, [])
}

export function buildCancelledNote(): ReviewMessage {
  return message({ title: 'Cancelled · nothing changed' }, [])
}

// Private answer to an old Confirm, Unconfirm or Confirm version button, from a card posted before the group counted as one.
export function buildNoConfirmNote(): ReviewMessage {
  return message({ title: 'Confirming is no longer needed',
    description: "Any member's change counts for the group. Use Save & finish when the trip is settled." }, [], true)
}
