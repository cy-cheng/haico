import type { AcceptedPlan, Day, Id, Itinerary, Proposal, Stop, TripView, Warning } from '@waymark/contracts'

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
  content: '' // Clears the text of a card posted before cards used embeds.
  embeds: [ReviewEmbed]
  components: ActionRow[]
  allowed_mentions: { parse: [] }
  flags?: 64 // Ephemeral: only the member who clicked sees it.
}

const cardPrefix = 'wm:review:'
export const reviewId = /^[A-Za-z0-9_-]{1,40}$/
type VersionAction = 'version' | 'confirm' | 'unconfirm' | 'finish' | 'save' | 'cancel' | 'download'
const versionActions = new Set<string>(['version', 'confirm', 'unconfirm', 'finish', 'save', 'cancel', 'download'])

// `version` is Confirm version on #20. `finish` opens the Save & finish dialog on #21, whose
// buttons are `cancel` and `save`. `download` is #21's Download .ics, answered privately with a fresh link. Every version action names the accepted version it acts on.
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

function sourceLines(view: TripView, proposal: Proposal): string[] {
  if (!proposal.sourceIds.length) return ['No source recorded.']
  const lines = proposal.sourceIds.slice(0, 2).map(id => {
    const source = view.memory.sources.find(item => item.id === id)
    const author = view.members.find(member => member.id === source?.authorId)?.name ?? source?.authorId
    if (!source || !author) return `${plain(id, 40)} · not in this snapshot`
    return `${plain(author, 40)} · ${withLinks(source.text, 160)}`
  })
  if (proposal.sourceIds.length > lines.length) lines.push('More sources in the app.')
  return lines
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
const maxRows = 8

type Described = { days: string | null; proposed: string[]; applied: string[]; unchanged: string | null; summary: string }

// ", incl. 1 removal": how many of the lines a card does not show take a place out of the plan. A place that only moves to another day is
// not a removal.
function removals(count: number): string {
  return count ? `, incl. ${plural(count, 'removal')}` : ''
}

function describe(view: TripView, proposal: Proposal, base: Itinerary | null, rowLimit = maxRows): Described {
  const timezone = view.trip.timezone
  if (!base) {
    // Without the base version, fall back to the stored change list in trip time.
    const rows = proposal.differences.slice(0, 4).map(diff => `• ${plain(readableTimes(diff, timezone), 170)}`)
    const hidden = proposal.differences.slice(rows.length)
    if (hidden.length) rows.push(`+${hidden.length} more changes in the app${removals(hidden.filter(diff => /\bremov/i.test(diff)).length)}.`)
    const count = proposal.differences.length
    return { days: null, proposed: rows.length ? rows : ['No itinerary changes.'], applied: rows.length ? rows : ['No itinerary changes.'],
      unchanged: null, summary: count ? plural(count, 'change') : 'No itinerary changes' }
  }
  const { changes, changed, unchanged } = compare(view, base, proposal.preview)
  const time = (value: string) => clock(value, timezone)
  const span = (stop: Stop) => `${time(stop.start)}–${time(stop.end)}`
  const name = (at: Placed) => plain(at.name, 80)
  const prefix = (day: number) => changed.length > 1 ? `Day ${day} · ` : ''
  function outcome(change: Extract<Change, { kind: 'remove' }>, shortlist: string): string {
    if (change.outcome === 'shortlist') return shortlist
    if (change.outcome === 'excluded') return 'Removed from trip'
    return change.outcome === change.day ? 'Rescheduled' : `Moved to Day ${change.outcome}`
  }
  function proposed(change: Change): string {
    const head = `${marks[change.kind]} ${prefix(change.day)}`
    switch (change.kind) {
      case 'start': return head + `Start ${change.from ? `~~${time(change.from)}~~ → ` : ''}**${time(change.to)}**`
      case 'add': return head + `${name(change.at)} **${span(change.at.stop)}**`
      case 'retime': return head + `${name(change.at)} ~~${span(change.was)}~~ → **${span(change.at.stop)}**`
      case 'remove': return head + `~~${name(change.at)}~~ · ${outcome(change, 'Back to shortlist')}`
      case 'other': return head + 'Other itinerary details updated'
    }
  }
  function applied(change: Change): string {
    switch (change.kind) {
      case 'start': return `${marks.start} Day ${change.day} **${time(change.to)}**`
      case 'add':
      case 'retime': return `${marks[change.kind]} ${prefix(change.day)}${name(change.at)} **${span(change.at.stop)}**`
      case 'remove': return `${marks.remove} ${prefix(change.day)}${name(change.at)} · ${outcome(change, 'On shortlist')}`
      case 'other': return `${marks.other} Day ${change.day} · Other itinerary details updated`
    }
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
  function rows(render: (change: Change) => string): string[] {
    const shown = changes.slice(0, rowLimit).map(render)
    const hidden = changes.slice(rowLimit)
    if (hidden.length) {
      const taken = hidden.filter(change => change.kind === 'remove' && typeof change.outcome !== 'number').length
      shown.push(`+${hidden.length} more changes in the app${removals(taken)}.`)
    }
    return shown.length ? shown : ['No itinerary changes.']
  }
  // A place moved to another day shows up twice (taken off one day, added to the other). The summary says it once, as the move.
  const moved = new Set(changes.flatMap(change => change.kind === 'remove' && typeof change.outcome === 'number'
    ? [`${change.at.stop.candidateId}@${change.outcome}`] : []))
  const told = changes.filter(change => !(change.kind === 'add' && moved.has(`${change.at.stop.candidateId}@${change.day}`)))
  const items = told.slice(0, 3).map(summary)
  if (told.length > items.length) {
    const taken = told.slice(3).filter(change => change.kind === 'remove' && typeof change.outcome !== 'number').length
    items.push(`+${told.length - items.length} more${removals(taken)}`)
  }
  return {
    days: changed.length ? dayList(changed) : null,
    proposed: rows(proposed),
    applied: rows(applied),
    unchanged: changed.length && unchanged.length
      ? `${unchanged.length > 3 ? `${unchanged.length} other days` : dayList(unchanged)} unchanged` : null,
    summary: items.length ? items.join(' · ') : 'No itinerary changes',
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

// Discord's limit for an embed description is 4096. The usual card is far below it; a card with long names and long notes is shortened
// step by step (fewer change lines, shorter notes) until it fits.
const descriptionBudget = 3900
function fitted(make: (rowLimit: number, each: number) => string): string {
  for (const [rowLimit, each] of [[maxRows, 180], [5, 120], [3, 80], [2, 50]] as const) {
    const text = make(rowLimit, each)
    if (text.length <= descriptionBudget) return text
  }
  return clip(make(1, 40), descriptionBudget)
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
// proposal that replaced this one (with the link to its Discord card when it has one).
export type ClosingContext = { botId?: string; newer?: { proposalId: Id; jumpUrl?: string | null } | null }

// #20. `base` is the accepted itinerary at `proposal.base.planVersion`, or null to list stored differences.
export function buildChangeProposalCard(view: TripView, proposal: Proposal, appOrigin: string,
  base: Itinerary | null = knownBase(view, proposal), closing: ClosingContext = {}): ReviewMessage {
  const tripId = view.trip.id
  const created = proposal.base.planVersion + 1
  const current = view.accepted?.version ?? 0
  const details = {
    fields: [{ name: 'Source', value: sourceLines(view, proposal).join('\n') }],
    footer: { text: `Based on v${proposal.base.planVersion} · memory revision ${proposal.base.memoryRevision}`
      + (view.trip.applyPolicy === 'organizer' && proposal.status === 'pending' ? ' · Only the organizer can apply' : '') },
  }
  const text = describe(view, proposal, base)
  const title = `Change proposal${text.days ? ` · ${text.days}` : ''}`
  const proposalLink = (label: string) => appButton(appOrigin, label, tripId, { proposalId: proposal.id })
  const restored = restoredVersion(proposal)
  const restore = restored === null ? null : `↩ **Restores version ${restored}**`
  switch (proposal.status) {
    case 'pending':
      return message({ title, color: colors.pending, ...details, description: fitted((rowLimit, each) => {
        const shown = describe(view, proposal, base, rowLimit)
        return lines([restore, ...shown.proposed, '', shown.unchanged, ...noteLines(proposal.warnings, 3, each)])
      }) }, [
        commandButton(tripId, 'apply', proposal.id, 'Apply', 3),
        commandButton(tripId, 'reject', proposal.id, 'Keep original', 2),
        proposalLink('Open in app'),
      ])
    case 'accepted': {
      const isCurrent = current === created
      return message({ title: `✓ Applied · Itinerary v${created}`, color: isCurrent ? colors.applied : colors.closed, ...details,
        description: fitted((rowLimit, each) => {
          const shown = describe(view, proposal, base, rowLimit)
          return lines(isCurrent ? [restore, ...shown.applied, '', ...noteLines(proposal.warnings, 3, each)]
            : [`**Replaced by version ${current}.**`, '', restore, ...shown.applied])
        }) }, [
        ...(isCurrent ? [commandButton(tripId, 'version', created, 'Confirm version', 1)] : []),
        appButton(appOrigin, 'Open in app', tripId),
      ])
    }
    case 'rejected': {
      const kept = current === proposal.base.planVersion
      return message({
        title: kept && current ? `✕ Kept original · still v${current}` : '✕ Kept original', color: colors.closed, ...details,
        ...(kept ? {} : { description: `Itinerary v${current} is now current.` }),
      }, [proposalLink('View proposal again')])
    }
    case 'stale': {
      const bot = closing.botId && /^\d{1,25}$/.test(closing.botId) ? `<@${closing.botId}>` : 'Waymark'
      const newer = closing.newer
      const reason = newer
        ? '**Replaced by a newer proposal.** Apply or keep the newer one instead.'
        : `**Out of date:** the trip changed after this proposal (for example a place was removed). Mention ${bot} to ask again.`
      const jump = newer?.jumpUrl ? [{ type: 2 as const, style: 5 as const, label: 'Jump to the newer proposal', url: newer.jumpUrl }] : []
      const open = newer ? appButton(appOrigin, 'Open newer proposal', tripId, { proposalId: newer.proposalId }) : proposalLink('Open in app')
      return message({ title, color: colors.closed, ...details, description: fitted((rowLimit, _each) => lines([
        reason, '', 'It proposed:', ...describe(view, proposal, base, Math.min(rowLimit, 4)).proposed,
      ])) }, [...jump, open])
    }
  }
}

function confirmations(view: TripView, plan: AcceptedPlan) {
  const confirmed = new Set(plan.confirmedBy)
  const shown = view.members.slice(0, 25).map(member => `${confirmed.has(member.id) ? '✓' : '○'} ${plain(member.name, 40)}`)
  if (view.members.length > shown.length) shown.push(`+${view.members.length - shown.length} more`)
  const members = view.members.filter(member => confirmed.has(member.id))
  return { list: shown.join(' '), count: `\`${members.length} / ${view.members.length}\``, names: members.map(member => plain(member.name, 40)) }
}

// "1 of 4 confirmed — waiting for Alex, Ben, Yuki", or that everyone has confirmed.
function progress(view: TripView, plan: AcceptedPlan): string {
  const confirmed = new Set(plan.confirmedBy)
  const missing = view.members.filter(member => !confirmed.has(member.id))
  const done = view.members.length - missing.length
  if (!missing.length) return `everyone has confirmed ✓ (${done} of ${view.members.length})`
  const names = missing.slice(0, 6).map(member => plain(member.name, 40))
  if (missing.length > names.length) names.push(`${missing.length - names.length} more`)
  return `${done} of ${view.members.length} confirmed — waiting for ${names.join(', ')}`
}

function acceptedVersion(proposal: Proposal): number {
  if (proposal.status !== 'accepted') throw new Error('The proposal has not been accepted.')
  return proposal.base.planVersion + 1
}

// #21, posted below #20 by Confirm version. It follows the accepted version the proposal created. `appliedBy` is the name of the member
// who applied it in the app, for the card the bot posts then: it opens with who applied it, how many have confirmed and who is missing.
export function buildVersionCard(view: TripView, proposal: Proposal, appOrigin: string,
  base: Itinerary | null = knownBase(view, proposal), appliedBy?: string): ReviewMessage {
  const tripId = view.trip.id
  const version = acceptedVersion(proposal)
  const summary = describe(view, proposal, base).summary
  const open = appButton(appOrigin, 'Open in app', tripId)
  const accepted = view.accepted
  if (accepted?.version !== version) {
    return message({ title: `Itinerary v${version}`, color: colors.closed, description: lines([
      `**Replaced by version ${accepted?.version ?? 0}.** Open the app to review it.`, '', summary,
    ]) }, [open])
  }
  const { list, count } = confirmations(view, accepted)
  const confirm = [
    commandButton(tripId, 'confirm', version, 'Confirm', 3),
    commandButton(tripId, 'unconfirm', version, 'Unconfirm', 2),
  ]
  if (view.collection === 'paused') {
    // Saved is final: the confirmations stay as a record and only the app link and the calendar file are left.
    return message({ title: 'Saved · collection paused', color: colors.closed, description: lines([
      `Itinerary v${version} · ${count} confirmed`, '', list,
    ]) }, [open, commandButton(tripId, 'download', version, 'Download .ics', 2)])
  }
  // What the group should know before confirming: the planner's notes, the ones about votes and left-out places first.
  const notes = lines(noteLines(proposal.warnings, 2, 140))
  const description = appliedBy === undefined ? lines([summary, '', list, count, ...(notes ? ['', notes] : [])])
    : lines([`**${plain(appliedBy, 40)} applied version ${version}** · ${progress(view, accepted)}`, summary, '', list, ...(notes ? ['', notes] : [])])
  return message({ title: `Itinerary v${version}`, color: colors.version, description },
    [...confirm, commandButton(tripId, 'finish', version, 'Save & finish', 2), open])
}

// The ephemeral Save & finish dialog lists what stays saved before the member pauses collection.
export function buildFinishDialog(view: TripView, proposal: Proposal): ReviewMessage {
  const version = acceptedVersion(proposal)
  const accepted = view.accepted
  if (accepted?.version !== version) throw new Error('Only the current accepted version can be saved.')
  const days = accepted.itinerary.days
  const stops = days.reduce((sum, day) => sum + day.stops.length
    + (day.split?.branches.reduce((count, branch) => count + branch.stops.length, 0) ?? 0), 0)
  const { count, names } = confirmations(view, accepted)
  const places = view.memory.candidates.filter(candidate => candidate.state !== 'excluded').length
  return message({ title: 'Save & finish?', description: lines([
    `Version v${version} is kept. New messages are no longer collected.`, '',
    `• Itinerary v${version} · ${plural(days.length, 'day')} · ${plural(stops, 'stop')}`,
    `• Confirmed ${count}${names.length ? ` · ${names.slice(0, 10).join(', ')}${names.length > 10 ? ' and others' : ''}` : ''}`,
    `• Trip memory · ${plural(places, 'place')} · ${plural(view.memory.sources.length, 'source')}`,
  ]) }, [
    commandButton(view.trip.id, 'cancel', version, 'Cancel', 2),
    commandButton(view.trip.id, 'save', version, 'Save & finish', 4),
  ], true)
}

// Replaces the dialog after Save & finish; #21 itself is redrawn as Saved.
export function buildSavedNote(view: TripView, version: number): ReviewMessage {
  const count = view.accepted?.version === version ? ` · ${confirmations(view, view.accepted).count} confirmed` : ''
  return message({ title: 'Saved · collection paused', color: colors.closed, description: `Itinerary v${version}${count}` }, [])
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
