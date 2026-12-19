// Pure itinerary helpers for the Trip screens (no React Native imports, so they are unit tested).
import { dayEndPoint, dayStartPoint, tripDays, type Branch, type Candidate, type Day, Leg, ManualChange, Member, Mode, RouteOption, Stop, StopIssue, TripView } from '@waymark/contracts'
import { categoryOf, groupColors } from '../../ui/tokens'
import { personLabels, type People } from './people'

/** A tappable leg between two stops (opens the transit card, then the Transport screen). */
export type Segment = {
  from: string; to: string; title: string
  fromLabel?: string; toLabel?: string
  fromTags?: string[]; toTags?: string[]
  /** Coordinates of the two stops, for the route map. */
  fromAt?: { lat: number; lng: number }; toAt?: { lat: number; lng: number }
}

export const hhmm = (iso: string) => iso.slice(11, 16)
/** Wall-clock minutes since midnight of an ISO timestamp written in trip-local time. */
export const clock = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16))
const pad = (value: number) => String(value).padStart(2, '0')
const offsetOf = (iso: string) => iso.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1] ?? 'Z'

/** Same day and offset as `iso`, at `minutes` past midnight (clamped to the day). */
export function atClock(iso: string, minutes: number) {
  const value = Math.min(Math.max(Math.round(minutes), 0), 23 * 60 + 59)
  return `${iso.slice(0, 10)}T${pad(Math.floor(value / 60))}:${pad(value % 60)}:00${offsetOf(iso)}`
}
export const shiftTime = (iso: string, delta: number) => atClock(iso, clock(iso) + delta)

export function allStops(day: Day) { return [...day.stops, ...(day.split?.branches.flatMap((branch) => branch.stops) ?? [])] }
export function allLegs(day: Day) { return [...day.legs, ...(day.split?.branches.flatMap((branch) => branch.legs) ?? [])] }

export const candidateOf = (view: TripView, id: string): Candidate | undefined => view.memory.candidates.find((entry) => entry.id === id)
export const stopName = (view: TripView, stop: Pick<Stop, 'candidateId'>) => candidateOf(view, stop.candidateId)?.label ?? stop.candidateId
/** Names joined with " · ": a member who left reads "Ben (left)", an id nobody knows "Former member" (see people.ts). */
export const memberNames = (people: People, ids: readonly string[]) => personLabels(people, ids)

/** "Day 2 · Sat 11/21" */
export function dayTitle(dates: readonly string[], date: string) {
  const index = dates.indexOf(date)
  const when = new Date(`${date}T00:00:00Z`)
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(when)
  const label = `${weekday} ${when.getUTCMonth() + 1}/${when.getUTCDate()}`
  return index >= 0 ? `Day ${index + 1} · ${label}` : label
}

/** Cities visited on the day, e.g. "New Taipei" or "Taipei · New Taipei". */
export function dayCities(view: TripView, day: Day | undefined) {
  const cities = [...new Set((day ? allStops(day) : []).flatMap((stop) => candidateOf(view, stop.candidateId)?.place?.city ?? []))]
  return cities.length ? cities.join(' · ') : view.trip.details?.cities.join(' · ') ?? ''
}

export function durationText(minutes: number | null | undefined) {
  if (minutes == null) return 'Time not set'
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`
}

export function fareText(fare: RouteOption['fare'] | null | undefined) {
  if (!fare) return null
  if (fare.currency === 'JPY') return `¥${Math.round(fare.amount).toLocaleString('en-US')}`
  if (fare.currency === 'TWD') return `NT$${Math.round(fare.amount).toLocaleString('en-US')}`
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: fare.currency }).format(fare.amount) }
  catch { return `${fare.amount} ${fare.currency}` }
}

export const modeLabels: Record<Mode | 'transit', string> = {
  rail: 'Train', bus: 'Bus', walk: 'Walk', taxi: 'Taxi', bike: 'Bike', drive: 'Drive', scooter: 'Scooter', transit: 'Transit',
}

/** Main mode of a leg: the chosen route's first non-walking step, else the leg's own mode. */
export function legMode(leg: Leg): Mode | 'transit' {
  return leg.route?.steps.find((step) => step.mode !== 'walk')?.mode ?? leg.route?.steps[0]?.mode ?? leg.mode
}
export function legMinutes(leg: Leg) { return leg.route?.minutes ?? leg.minutes }
export function legLabel(leg: Leg) {
  const minutes = legMinutes(leg)
  return `${modeLabels[legMode(leg)]}${minutes == null ? '' : ` · ${minutes} min`}`
}
/** Coloured chips for a leg: the chosen route's steps, or the leg's own mode. */
export function legChips(leg: Leg): { mode: Mode | 'transit'; minutes: number | null }[] {
  return leg.route?.steps.length ? leg.route.steps.map((step) => ({ mode: step.mode, minutes: step.minutes })) : [{ mode: leg.mode, minutes: leg.minutes }]
}

// ---------------------------------------------------------------------------------------------------------------
// Timeline items (list view and rail)

/** Free windows shorter than this (minutes) are not offered to fill. */
export const minimumGap = 60
/** Free time after the last stop runs until this wall-clock minute. */
export const freeUntil = 21 * 60

export type StopStatus = 'same' | 'added' | 'removed' | 'changed'
export type LaneStop = { stop: Stop; label: string; tags?: string[] }
export type Lane = { key: string; who: string; color: string; memberIds: string[]; stops: LaneStop[] }
export type Item =
  // `time` is null for the trip's end place when it has no be-there-by time.
  | { kind: 'anchor'; key: string; time: string | null; oldTime?: string; label: string; stop?: Stop }
  | { kind: 'move'; key: string; leg: Leg; from: Stop; to: Stop; label: string }
  | { kind: 'stop'; key: string; stop: Stop; label: string; candidate?: Candidate; status: StopStatus; oldStart?: string; oldEnd?: string
    /** The split and meetup stops cannot be removed by a manual change. */ fixed: boolean }
  | { kind: 'gap'; key: string; start: string; end: string }
  | { kind: 'branch'; key: string; time: string; end: string; lanes: Lane[] }

/**
 * Timeline rows for one day: the start anchor (where the day starts: the trip's start, or the stay of the night before; else
 * "Departure"), stops with their travel legs, free windows, the split lanes, the meetup anchor and, on the last day, the trip's end place. With `baseline` (the accepted day), rows carry the
 * proposal diff: a changed departure, retimed, added and removed stops.
 */
export function buildItems(view: TripView, day: Day, baseline?: Day | null): Item[] {
  const items: Item[] = []
  const split = day.split
  const departChanged = baseline && baseline.departAt !== day.departAt
  const dates = tripDays(view.trip.firstDate, view.trip.lastDate)
  items.push({ kind: 'anchor', key: 'start', time: day.departAt, ...(departChanged ? { oldTime: baseline.departAt } : {}), label: dayStartPoint(view.trip.details, dates, day.date)?.label || 'Departure' })
  const kept = new Set(allStops(day).map((stop) => stop.id))
  const removed = baseline ? baseline.stops.filter((stop) => !kept.has(stop.id)) : []
  const merged = [...day.stops.map((stop) => ({ stop, gone: false })), ...removed.map((stop) => ({ stop, gone: true }))]
    .sort((a, b) => clock(a.stop.start) - clock(b.stop.start))
  const before = new Map((baseline ? allStops(baseline) : []).map((stop) => [stop.id, stop]))
  let previous: Stop | null = null
  // Time between the departure and the first stop is free too.
  const firstStop = merged.find((entry) => !entry.gone)?.stop
  if (firstStop && clock(firstStop.start) - clock(day.departAt) >= minimumGap) {
    items.push({ kind: 'gap', key: 'gap-start', start: day.departAt, end: firstStop.start })
  }
  for (const { stop, gone } of merged) {
    const label = stopName(view, stop)
    if (gone) {
      items.push({ kind: 'stop', key: stop.id, stop, label, candidate: candidateOf(view, stop.candidateId), status: 'removed', fixed: true })
      continue
    }
    if (previous) {
      const leg = day.legs.find((entry) => entry.fromStopId === previous!.id && entry.toStopId === stop.id)
      const free = clock(stop.start) - (leg ? legMinutes(leg) ?? 0 : 0) - clock(previous.end)
      const insideSplit = split && previous.id === split.afterStopId && stop.id === split.meetingStopId
      if (!insideSplit && free >= minimumGap) items.push({ kind: 'gap', key: `gap-${stop.id}`, start: previous.end, end: atClock(stop.start, clock(stop.start) - (leg ? legMinutes(leg) ?? 0 : 0)) })
      if (leg) items.push({ kind: 'move', key: `${leg.fromStopId}>${leg.toStopId}`, leg, from: previous, to: stop, label: legLabel(leg) })
    }
    if (split && stop.id === split.meetingStopId) {
      items.push({ kind: 'anchor', key: stop.id, time: stop.start, label, stop })
    } else {
      const old = before.get(stop.id)
      const status: StopStatus = !baseline ? 'same' : !old ? 'added' : old.start !== stop.start || old.end !== stop.end ? 'changed' : 'same'
      items.push({
        kind: 'stop', key: stop.id, stop, label, candidate: candidateOf(view, stop.candidateId), status,
        ...(status === 'changed' && old ? { oldStart: old.start, oldEnd: old.end } : {}),
        fixed: !!split && (stop.id === split.afterStopId || stop.id === split.meetingStopId),
      })
    }
    if (split && stop.id === split.afterStopId) {
      const meet = day.stops.find((entry) => entry.id === split.meetingStopId)
      items.push({
        kind: 'branch', key: `split-${stop.id}`, time: stop.end, end: meet?.start ?? stop.end,
        lanes: split.branches.map((branch, index) => ({
          key: `lane-${index}`, who: memberNames(view, branch.memberIds) || `Group ${index + 1}`, color: groupColors[index % groupColors.length],
          memberIds: branch.memberIds,
          stops: branch.stops.map((entry) => ({ stop: entry, label: stopName(view, entry), tags: candidateOf(view, entry.candidateId)?.tags })),
        })),
      })
    }
    previous = stop
  }
  if (previous && freeUntil - clock(previous.end) >= minimumGap) {
    items.push({ kind: 'gap', key: 'gap-end', start: previous.end, end: atClock(previous.end, freeUntil) })
  }
  // The last day ends where the group splits up, when the trip says so. Other days end at the next row's start, so they show nothing here.
  const end = day.date === dates.at(-1) ? dayEndPoint(view.trip.details, dates, day.date) : null
  if (end) items.push({ kind: 'anchor', key: 'end', time: end.time ? atClock(day.departAt, Number(end.time.slice(0, 2)) * 60 + Number(end.time.slice(3, 5))) : null, label: end.label })
  return items
}

/** One bar per segment; a split draws a single capsule cut vertically into one stripe per group colour. */
export type RailBar = { width: number; colors: string[] }
/**
 * `capTop` / `capBottom`: rounded ends. Solid blocks (stops, free time, the split) that touch with no travel between
 * them join flat; `seam` marks a flat join between two blocks of the same colour, drawn as a hairline.
 */
export type RailSegment = { key: string; f: number; text: string; stopId?: string; bar: RailBar; solid: boolean; capTop: boolean; capBottom: boolean; seam: boolean }
export type RailColors = { ink: string; draft: string }

/** Rail segments in proportion to time: stops (category colour), travel (thin ink), free windows (draft), the split (one capsule striped by group). */
export function buildRail(items: readonly Item[], colors: RailColors): RailSegment[] {
  type Draft = Pick<RailSegment, 'key' | 'f' | 'text' | 'stopId' | 'bar' | 'solid'>
  const out: Draft[] = []
  const anchor = items.find((item) => item.kind === 'anchor')
  let cursor = anchor?.time ? clock(anchor.time) : 0
  let travel = ''
  const thin = (color: string): RailBar => ({ width: 3, colors: [color] })
  const wide = (...fill: string[]): RailBar => ({ width: 14, colors: fill })
  const fill = (until: number, key: string) => {
    if (until > cursor) out.push({ key: `fill-${key}`, f: until - cursor, text: travel, bar: thin(colors.ink), solid: false })
    cursor = Math.max(cursor, until)
    travel = ''
  }
  for (const item of items) {
    if (item.kind === 'move') travel = item.label
    else if (item.kind === 'gap') {
      fill(clock(item.start), item.key)
      out.push({ key: item.key, f: Math.max(1, clock(item.end) - clock(item.start)), text: `${hhmm(item.start)} Free time`, bar: wide(colors.draft), solid: true })
      cursor = Math.max(cursor, clock(item.end))
    } else if (item.kind === 'stop' && item.status !== 'removed') {
      fill(clock(item.stop.start), item.key)
      out.push({
        key: item.key, f: Math.max(1, clock(item.stop.end) - clock(item.stop.start)), text: `${hhmm(item.stop.start)} ${item.label}`,
        stopId: item.stop.id, bar: wide(categoryOf(item.candidate?.tags).pin), solid: true,
      })
      cursor = Math.max(cursor, clock(item.stop.end))
    } else if (item.kind === 'branch') {
      fill(clock(item.time), item.key)
      out.push({
        key: item.key, f: Math.max(1, clock(item.end) - clock(item.time)), text: `${hhmm(item.time)} ${item.lanes.map((lane) => lane.who).join(' / ')}`,
        stopId: item.lanes[0]?.stops[0]?.stop.id, bar: wide(...(item.lanes.length ? item.lanes.map((lane) => lane.color) : [colors.ink])), solid: true,
      })
      cursor = Math.max(cursor, clock(item.end))
    } else if (item.kind === 'anchor' && item.stop) {
      fill(clock(item.stop.start), item.key)
      out.push({ key: item.key, f: Math.max(1, clock(item.stop.end) - clock(item.stop.start)), text: `${hhmm(item.stop.start)} ${item.label}`, stopId: item.stop.id, bar: thin(colors.ink), solid: false })
      cursor = Math.max(cursor, clock(item.stop.end))
    }
  }
  const joined = (a?: Draft, b?: Draft) => !!a?.solid && !!b?.solid
  return out.map((entry, index) => {
    const before = out[index - 1]
    return {
      ...entry,
      capTop: !joined(before, entry),
      capBottom: !joined(entry, out[index + 1]),
      seam: joined(before, entry) && before.bar.colors.join() === entry.bar.colors.join(),
    }
  })
}

/** Segment at fraction `f` (0–1) of the rail. */
export function railAt(rail: readonly RailSegment[], f: number) {
  const total = rail.reduce((sum, entry) => sum + entry.f, 0)
  let acc = 0
  for (const entry of rail) {
    acc += entry.f
    if (f * total <= acc) return entry
  }
  return rail.at(-1)
}

/** Stop nearest to fraction `f`: the segment's own stop, else the closest earlier one, else the next one. */
export function railStopAt(rail: readonly RailSegment[], f: number) {
  const hit = railAt(rail, f)
  if (!hit) return undefined
  const index = rail.indexOf(hit)
  for (let i = index; i >= 0; i -= 1) if (rail[i].stopId) return rail[i].stopId
  for (let i = index; i < rail.length; i += 1) if (rail[i].stopId) return rail[i].stopId
  return undefined
}

/** Last time on the day's timeline (for the rail's end label). */
export function dayEnd(day: Day) {
  const ends = allStops(day).map((stop) => stop.end)
  return ends.length ? ends.reduce((a, b) => (clock(b) > clock(a) ? b : a)) : day.departAt
}

// ---------------------------------------------------------------------------------------------------------------
// Edit mode: local edits turned into manual-plan changes the contract and server preview support

export type DraftStop = { id: string; candidateId: string; start: string; end: string; added?: boolean }
/** A stop sent to another day: `move_stop`, or `add_stop` on that day when the stop is new in this draft. */
export type DraftMove = { stop: DraftStop; toDate: string; start: string; end: string }
/** A stop of one group of a split being made. `key` is local only; the server makes the real stop IDs. */
export type SplitStop = { key: string; candidateId: string; start: string; end: string }
/** A manual split (`split_day`): who goes with which group, the groups' stops, and where everyone meets again. */
export type SplitDraft = {
  afterStopId: string
  groups: [string[], string[]]
  stops: [SplitStop[], SplitStop[]]
  meeting: { stopId: string } | { candidateId: string; start: string; end: string }
}
/** `moves`, `split` and `merge` are left out until used: `draftOf` makes the plain form. */
export type DayDraft = { departAt: string; stops: DraftStop[]; moves?: DraftMove[]; split?: SplitDraft | null; merge?: boolean }

export const draftOf = (day: Day): DayDraft => ({
  departAt: day.departAt, stops: day.stops.map(({ id, candidateId, start, end }) => ({ id, candidateId, start, end })),
})

const byStart = <T extends { start: string }>(list: readonly T[]): T[] => [...list].sort((a, b) => clock(a.start) - clock(b.start))
const quarter = (minutes: number) => Math.ceil(minutes / 15) * 15
/** Latest end for a new stop, so that it still ends the same day. */
const latestEnd = 23 * 60 + 45

/** The day's own split, unless the draft merges it. */
export const splitOf = (day: Day, draft?: DayDraft | null) => draft?.merge ? null : day.split

/** Draft stops that are the server's stops as they are (same place), not new and not replaced: the ones a split or meetup can name. */
export function keptStops(day: Day, draft: DayDraft): DraftStop[] {
  const moved = new Set((draft.moves ?? []).map((move) => move.stop.id))
  return draft.stops.filter((stop) => !moved.has(stop.id) && day.stops.some((entry) => entry.id === stop.id && entry.candidateId === stop.candidateId))
}

function draftSplit(stops: Stop[], plan: SplitDraft): { stops: Stop[]; split: NonNullable<Day['split']> } | null {
  const after = stops.find((stop) => stop.id === plan.afterStopId)
  if (!after) return null
  let meeting: Stop | undefined
  let all = stops
  if ('stopId' in plan.meeting) {
    const id = plan.meeting.stopId
    meeting = stops.find((stop) => stop.id === id)
  } else {
    meeting = { id: 'draft-meeting', candidateId: plan.meeting.candidateId, start: plan.meeting.start, end: plan.meeting.end, sourceIds: [] }
    all = byStart([...stops, meeting])
  }
  if (!meeting) return null
  const together = meeting
  const branches = plan.stops.map((list, lane): Branch => {
    const branchStops = byStart(list).map((entry): Stop => ({ id: entry.key, candidateId: entry.candidateId, start: entry.start, end: entry.end, sourceIds: [] }))
    const chain = [after, ...branchStops, together]
    return {
      memberIds: plan.groups[lane], stops: branchStops,
      legs: chain.slice(1).map((to, index): Leg => ({ fromStopId: chain[index].id, toStopId: to.id, mode: 'transit', minutes: null })),
    }
  }) as [Branch, Branch]
  return { stops: all, split: { afterStopId: after.id, meetingStopId: together.id, branches } }
}

/** The accepted day with the draft's stops, departure and split, for rendering the list while editing. */
export function applyDraft(day: Day, draft: DayDraft): Day {
  const ids = new Set(draft.stops.map((stop) => stop.id))
  const original = new Map(day.stops.map((stop) => [stop.id, stop]))
  const stops = draft.stops.map((entry) => ({ ...(original.get(entry.id) ?? { sourceIds: [] }), ...entry }))
    .sort((a, b) => clock(a.start) - clock(b.start))
  let legs = day.legs.filter((leg) => ids.has(leg.fromStopId) && ids.has(leg.toStopId)
    && original.get(leg.fromStopId)?.candidateId === draft.stops.find((stop) => stop.id === leg.fromStopId)?.candidateId
    && original.get(leg.toStopId)?.candidateId === draft.stops.find((stop) => stop.id === leg.toStopId)?.candidateId)
  let split = splitOf(day, draft)
  let shown: Stop[] = stops
  if (!split && draft.split) {
    const made = draftSplit(stops, draft.split)
    if (made) {
      shown = made.stops
      split = made.split
      // The groups travel between the two common stops; there is no direct leg between them.
      legs = legs.filter((leg) => !(leg.fromStopId === made.split.afterStopId && leg.toStopId === made.split.meetingStopId))
    }
  }
  return { ...day, departAt: draft.departAt, stops: shown, legs, split }
}

/**
 * What the server's `reorder` does to times: the stops swap places, each keeps its length, and the gaps between positions stay as
 * they were, starting at the first position's start. With a split the stops before it and after the meetup are ordered separately and
 * the two split stops stay put (`anchors`). `stops` are in their current order, `order` is the new order of the same IDs.
 */
export function reorderTimes(stops: readonly { id: string; start: string; end: string }[], order: readonly string[], anchors: readonly string[] = []): Map<string, { start: string; end: string }> {
  const ids = stops.map((stop) => stop.id)
  const length = new Map(stops.map((stop) => [stop.id, clock(stop.end) - clock(stop.start)]))
  const segments: [number, number][] = anchors.length === 2 && ids.includes(anchors[0]) && ids.includes(anchors[1])
    ? [[0, ids.indexOf(anchors[0]) - 1], [ids.indexOf(anchors[1]) + 1, ids.length - 1]]
    : [[0, ids.length - 1]]
  const times = new Map<string, { start: string; end: string }>()
  for (const [first, last] of segments) {
    if (first > last) continue
    let cursor = clock(stops[first].start)
    for (let index = first; index <= last; index += 1) {
      const id = order[index]
      const end = cursor + (length.get(id) ?? 0)
      times.set(id, { start: atClock(stops[first].start, cursor), end: atClock(stops[first].start, end) })
      cursor = end + (index < last ? clock(stops[index + 1].start) - clock(stops[index].end) : 0)
    }
  }
  return times
}

/**
 * Moves a stop one place earlier (`-1`) or later (`1`) in the day's order, as the server's `reorder` would: the stops keep their
 * lengths and the gaps between positions, so the list shows the new times before anything is sent. Null when it cannot move: the
 * edge of the day, a stop where the groups split or meet (they stay in place), or while a split is being made.
 */
export function reorderDraft(day: Day, draft: DayDraft, stopId: string, direction: -1 | 1): DayDraft | null {
  if (draft.split) return null
  const sorted = byStart(draft.stops)
  const from = sorted.findIndex((stop) => stop.id === stopId)
  const to = from + direction
  if (from < 0 || to < 0 || to >= sorted.length) return null
  const split = splitOf(day, draft)
  const anchors = split ? [split.afterStopId, split.meetingStopId] : []
  if ([sorted[from].id, sorted[to].id].some((id) => anchors.includes(id))) return null
  const order = sorted.map((stop) => stop.id)
  ;[order[from], order[to]] = [order[to], order[from]]
  const times = reorderTimes(sorted, order, anchors)
  return { ...draft, stops: draft.stops.map((stop) => ({ ...stop, ...(times.get(stop.id) ?? {}) })) }
}

/**
 * Manual changes for a draft, in the order the server should apply them: a merge, a new departure (retime_day), removed and
 * replaced stops (remove_stop), stops sent to other days (move_stop), the new order (reorder), new times (retime), added stops
 * (add_stop, also for replacements and for new stops sent to another day) and last a split (split_day). Removals come before
 * additions so a replacement never overlaps the stop it replaces; retimes come after the reorder, which already moved the times.
 */
export function draftChanges(day: Day, draft: DayDraft): ManualChange[] {
  const merge: ManualChange[] = day.split && draft.merge ? [{ kind: 'split', date: day.date, split: null }] : []
  const departure: ManualChange[] = draft.departAt !== day.departAt ? [{ kind: 'retime_day', date: day.date, departAt: draft.departAt }] : []
  const removals: ManualChange[] = []
  const sends: ManualChange[] = []
  const retimes: ManualChange[] = []
  const additions: ManualChange[] = []
  const moves = draft.moves ?? []
  const moved = new Map(moves.map((move) => [move.stop.id, move]))
  for (const stop of day.stops) {
    const sent = moved.get(stop.id)
    const next = sent?.stop ?? draft.stops.find((entry) => entry.id === stop.id)
    if (sent && next && next.candidateId === stop.candidateId) {
      sends.push({ kind: 'move_stop', stopId: stop.id, toDate: sent.toDate, start: sent.start, end: sent.end })
    } else if (!next || next.candidateId !== stop.candidateId) {
      removals.push({ kind: 'remove_stop', stopId: stop.id })
      if (sent && next) additions.push({ kind: 'add_stop', date: sent.toDate, candidateId: next.candidateId, start: sent.start, end: sent.end })
      else if (next) additions.push({ kind: 'add_stop', date: day.date, candidateId: next.candidateId, start: next.start, end: next.end })
    }
  }
  for (const move of moves) {
    if (!day.stops.some((stop) => stop.id === move.stop.id)) additions.push({ kind: 'add_stop', date: move.toDate, candidateId: move.stop.candidateId, start: move.start, end: move.end })
  }
  for (const entry of draft.stops) {
    if (!day.stops.some((stop) => stop.id === entry.id)) additions.push({ kind: 'add_stop', date: day.date, candidateId: entry.candidateId, start: entry.start, end: entry.end })
  }
  // The stops the server still has when it reaches the reorder, in its order, and the order the draft shows them in.
  const kept = day.stops.filter((stop) => keptStops(day, draft).some((entry) => entry.id === stop.id))
  const wanted = byStart(kept.map((stop) => draft.stops.find((entry) => entry.id === stop.id)!)).map((entry) => entry.id)
  const reordered = wanted.some((id, index) => id !== kept[index]?.id)
  const split = splitOf(day, draft)
  const after = reordered ? reorderTimes(kept, wanted, split ? [split.afterStopId, split.meetingStopId] : []) : new Map<string, { start: string; end: string }>()
  const reorder: ManualChange[] = reordered ? [{ kind: 'reorder', date: day.date, stopIds: wanted }] : []
  for (const stop of kept) {
    const next = draft.stops.find((entry) => entry.id === stop.id)!
    const expected = after.get(stop.id) ?? stop
    if (next.start !== expected.start || next.end !== expected.end) retimes.push({ kind: 'retime', stopId: stop.id, start: next.start, end: next.end })
  }
  const later: ManualChange[] = draft.split && !splitOf(day, draft) ? [{
    kind: 'split_day', date: day.date, afterStopId: draft.split.afterStopId,
    branches: draft.split.groups.map((memberIds, lane) => ({ memberIds, stops: byStart(draft.split!.stops[lane]).map(({ candidateId, start, end }) => ({ candidateId, start, end })) })),
    meeting: draft.split.meeting,
  }] : []
  return [...merge, ...departure, ...removals, ...sends, ...reorder, ...retimes, ...additions, ...later]
}

/**
 * The next free slot of `minutes` (default 60) on the day, on the quarter hour: after the departure or the end of a stop, with a
 * 15-minute margin for getting there, in the first gap that is long enough, else after the last stop. Branch stops of a split day count as busy.
 */
export function nextSlot(day: Day, draft: DayDraft, minutes = 60) {
  const busy = [...draft.stops, ...(day.split ? allStops(day) : [])]
    .map((stop) => ({ start: clock(stop.start), end: clock(stop.end) })).sort((a, b) => a.start - b.start)
  let cursor = quarter(clock(draft.departAt) + 15)
  for (const entry of busy) {
    if (cursor + minutes + 15 <= entry.start) break
    cursor = Math.max(cursor, quarter(entry.end + 15))
  }
  const start = Math.min(cursor, latestEnd - minutes)
  return { start: atClock(draft.departAt, start), end: atClock(draft.departAt, Math.min(start + minutes, latestEnd)) }
}

/** Where a stop of `minutes` goes on another day: its next free slot, counting the stops this draft already sends there. */
export function moveSlot(target: Day, movedIn: readonly { start: string; end: string }[], minutes: number) {
  const sent: DraftStop[] = movedIn.map((entry, index) => ({ id: `moving-${index}`, candidateId: '', start: entry.start, end: entry.end }))
  return nextSlot(target, { departAt: target.departAt, stops: [...target.stops, ...sent] }, minutes)
}

/** The day's free windows (an hour or longer), for the day picker: "09:00–12:00". */
export function freeWindows(view: TripView, day: Day): { start: string; end: string }[] {
  // A day with no stop is free from its departure on; the timeline draws no free-time row for it.
  if (allStops(day).length === 0) return [{ start: day.departAt, end: atClock(day.departAt, freeUntil) }]
  return buildItems(view, day).flatMap((item) => item.kind === 'gap' ? [{ start: item.start, end: item.end }] : [])
}
export const windowText = (windows: readonly { start: string; end: string }[]) => windows.length ? windows.map((entry) => `${hhmm(entry.start)}–${hhmm(entry.end)}`).join(', ') : 'No free hour'

/** A day with no stops, for a trip date the accepted itinerary does not list. `offsetMinutes` is the trip zone's UTC offset that day. */
export function emptyDay(date: string, offsetMinutes: number): Day {
  const sign = offsetMinutes < 0 ? '-' : '+'
  const abs = Math.abs(offsetMinutes)
  return { date, departAt: `${date}T09:00:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`, stops: [], legs: [], split: null }
}

// ---------------------------------------------------------------------------------------------------------------
// Manual split

export const groupNames = ['Group A', 'Group B'] as const

/** A split to start from: after the first stop the server already has, members shared out between the two groups, the next stop as the meetup (or a new one). */
export function defaultSplit(day: Day, draft: DayDraft, members: readonly Member[]): SplitDraft | null {
  const whole = byStart(draft.stops)
  const eligible = keptStops(day, draft)
  const after = byStart(eligible).find((stop) => whole.indexOf(stop) < whole.length - 1) ?? byStart(eligible).at(-1)
  if (!after) return null
  const next = whole[whole.findIndex((stop) => stop.id === after.id) + 1]
  const half = Math.ceil(members.length / 2)
  const groups: [string[], string[]] = [members.slice(0, half).map((member) => member.id), members.slice(half).map((member) => member.id)]
  const meeting: SplitDraft['meeting'] = next && eligible.some((stop) => stop.id === next.id) ? { stopId: next.id } : { candidateId: '', ...meetSlot(after, next) }
  return { afterStopId: after.id, groups, stops: [[], []], meeting }
}

/** The stop after which the split's groups part, and the whole-group stop that follows it in the draft (if the server has it already: a possible meetup). */
export function splitAfter(day: Day, draft: DayDraft, afterStopId: string) {
  const whole = byStart(draft.stops)
  const after = whole.find((stop) => stop.id === afterStopId)
  const next = after ? whole[whole.indexOf(after) + 1] : undefined
  const existing = next && keptStops(day, draft).some((stop) => stop.id === next.id) ? next : undefined
  return { after, next, existing }
}

/** The split with another stop to split after. The meetup follows it (the next stop, or a new place); groups and their stops stay as they are. */
export function changeSplitAfter(day: Day, draft: DayDraft, plan: SplitDraft, afterStopId: string): SplitDraft {
  const { after, next, existing } = splitAfter(day, draft, afterStopId)
  if (!after) return plan
  const place = 'candidateId' in plan.meeting ? plan.meeting.candidateId : ''
  return { ...plan, afterStopId, meeting: existing ? { stopId: existing.id } : { candidateId: place, ...meetSlot(after, next) } }
}

/** The split's meetup as the stop that follows the split stop (`existing`) or as a new place at a time of its own. */
export function changeSplitMeeting(day: Day, draft: DayDraft, plan: SplitDraft, kind: 'existing' | 'new'): SplitDraft {
  const { after, next, existing } = splitAfter(day, draft, plan.afterStopId)
  if (!after) return plan
  if (kind === 'existing') return existing ? { ...plan, meeting: { stopId: existing.id } } : plan
  return { ...plan, meeting: { candidateId: '', ...meetSlot(after, next) } }
}

/** A time for a new meetup after `after` and before `next`: two hours on, kept clear of the next stop. */
export function meetSlot(after: { end: string }, next?: { start: string }, minutes = 60) {
  const early = quarter(clock(after.end) + 30)
  const late = (next ? clock(next.start) - minutes - 15 : latestEnd - minutes)
  const start = Math.max(early, Math.min(quarter(clock(after.end) + 120), late))
  return { start: atClock(after.end, start), end: atClock(after.end, Math.min(start + minutes, latestEnd)) }
}

/** A time for a new stop of one group between the split stop and the meetup, after the group's other stops. */
export function branchSlot(window: { start: string; end: string }, taken: readonly { start: string; end: string }[], minutes = 60) {
  let cursor = quarter(clock(window.start) + 15)
  for (const entry of byStart(taken)) cursor = Math.max(cursor, quarter(clock(entry.end) + 15))
  const limit = clock(window.end)
  const start = Math.min(cursor, Math.max(clock(window.start), limit - 15))
  return { start: atClock(window.start, start), end: atClock(window.start, Math.max(start + 15, Math.min(start + minutes, limit))) }
}

/** The times a split's groups have to stay inside: from the end of the split stop to the start of the meetup. */
export function splitWindow(day: Day, draft: DayDraft, plan: SplitDraft): { start: string; end: string } | null {
  const made = draftSplit(applyDraft(day, { ...draft, split: null, merge: draft.merge }).stops, plan)
  if (!made) return null
  const after = made.stops.find((stop) => stop.id === made.split.afterStopId)!
  const meeting = made.stops.find((stop) => stop.id === made.split.meetingStopId)!
  return { start: after.end, end: meeting.start }
}

export type SplitIssue = StopIssue & { group?: 0 | 1 }

/**
 * What is wrong with a split before it is sent, with the server's own rules and codes: every member in exactly one of two groups, a
 * stop for at least one group, the meetup right after the split stop and after the end of it, group stops in order, inside the window
 * and not overlapping, none running past the meetup.
 */
export function splitIssues(day: Day, draft: DayDraft, plan: SplitDraft, members: readonly Member[], label: (candidateId: string) => string): SplitIssue[] {
  const issues: SplitIssue[] = []
  const add = (code: string, message: string, rest: Partial<SplitIssue> = {}) => issues.push({ code, message, date: day.date, ...rest })
  if (splitOf(day, draft)) add('ALREADY_SPLIT', `${day.date} is already split. Merge the groups back first.`)
  const whole = byStart(draft.stops)
  const after = whole.find((stop) => stop.id === plan.afterStopId)
  const eligible = keptStops(day, draft).some((stop) => stop.id === plan.afterStopId)
  if (!after || !eligible) add('UNKNOWN_STOP', 'Choose a stop the plan already has to split after.', { stopId: plan.afterStopId })
  const name = (id: string) => members.find((member) => member.id === id)?.name ?? id
  const owner = new Map<string, number>()
  plan.groups.forEach((ids, lane) => {
    if (!ids.length) add('TOO_FEW_GROUPS', `${groupNames[lane]} has nobody in it.`, { group: lane as 0 | 1 })
    for (const id of ids) {
      if (!members.some((member) => member.id === id)) add('NOT_A_MEMBER', `"${id}" is not a member of this trip.`)
      else if (owner.has(id)) add('MEMBER_IN_BOTH_GROUPS', `${name(id)} is in both groups.`)
      owner.set(id, lane)
    }
  })
  for (const member of members) if (!owner.has(member.id)) add('MEMBER_UNASSIGNED', `${member.name} is in neither group. Every member goes with one group.`)
  if (plan.stops.every((list) => list.length === 0)) add('BAD_SPLIT', 'A split needs at least one stop for a group.')
  if (!after) return issues
  const next = whole[whole.indexOf(after) + 1]
  let meetStart: number | null = null
  if ('stopId' in plan.meeting) {
    const meetId = plan.meeting.stopId
    if (!next || next.id !== meetId || !keptStops(day, draft).some((stop) => stop.id === meetId)) {
      add('BAD_SPLIT', `The meetup must be the whole-group stop right after ${label(after.candidateId)}. Pick that stop or a new place.`, { stopId: meetId })
    } else meetStart = clock(next.start)
  } else {
    const { candidateId, start, end } = plan.meeting
    if (!candidateId) add('UNRESOLVED_PLACE', 'Choose the place where the groups meet again.')
    if (clock(end) <= clock(start)) add('ENDS_BEFORE_START', `The meetup must end after it starts (${hhmm(start)}–${hhmm(end)}).`)
    else if (clock(start) < clock(after.end)) add('BAD_SPLIT', `The meetup (${hhmm(start)}) must start after ${label(after.candidateId)} ends at ${hhmm(after.end)}.`)
    else if (next && clock(end) > clock(next.start)) add('OVERLAP', `The meetup ends at ${hhmm(end)}, after ${label(next.candidateId)} starts at ${hhmm(next.start)}.`, { stopId: next.id })
    else meetStart = clock(start)
  }
  plan.stops.forEach((list, lane) => {
    let end = clock(after.end)
    let previous: SplitStop | undefined
    for (const stop of byStart(list)) {
      const at = `${label(stop.candidateId)} ${hhmm(stop.start)}–${hhmm(stop.end)}`
      const group = lane as 0 | 1
      if (clock(stop.end) <= clock(stop.start)) add('ENDS_BEFORE_START', `${label(stop.candidateId)} must end after it starts (${hhmm(stop.start)}–${hhmm(stop.end)}).`, { group })
      else if (clock(stop.start) < end) add('OVERLAP', `${at} starts before ${previous ? `${label(previous.candidateId)} ends` : `the groups split after ${label(after.candidateId)}`}.`, { group })
      else if (meetStart !== null && clock(stop.end) > meetStart) add('PAST_MEETUP', `${at} runs past the meetup at ${hhmm(atClock(after.end, meetStart))}.`, { group })
      end = Math.max(end, clock(stop.end))
      previous = stop
    }
  })
  return issues
}

// ---------------------------------------------------------------------------------------------------------------
// Why a manual change was refused: the server's per-stop issues, matched to the rows of the draft

export type RowIssues = {
  /** Messages to show under the row of a stop. */ rows: Map<string, string[]>
  /** The earlier stop of a clash: marked too, with a short note. */ related: Map<string, string[]>
  /** About another day of the trip (a move made it overlap there). */ other: StopIssue[]
  /** Not tied to a row: new stops have IDs only the server knows, so they match by name and time when they can. */ general: StopIssue[]
}
export type IssueRow = { id: string; label: string; start: string; end: string; added?: boolean }

export function mapIssues(issues: readonly StopIssue[], date: string, rows: readonly IssueRow[]): RowIssues {
  const out: RowIssues = { rows: new Map(), related: new Map(), other: [], general: [] }
  const push = (map: Map<string, string[]>, id: string, message: string) => map.set(id, [...(map.get(id) ?? []), message])
  const known = new Map(rows.map((row) => [row.id, row]))
  for (const issue of issues) {
    if (issue.date && issue.date !== date) { out.other.push(issue); continue }
    let row = issue.stopId ? known.get(issue.stopId) : undefined
    // A stop added by this draft has an ID only the server knows. Its messages start with its name and times.
    row ??= rows.find((entry) => entry.added && (issue.message.startsWith(`${entry.label} ${hhmm(entry.start)}–${hhmm(entry.end)}`) || issue.message.startsWith(`${entry.label} must end`)))
    if (!row) { out.general.push(issue); continue }
    push(out.rows, row.id, issue.message)
    const other = issue.otherStopId ? known.get(issue.otherStopId) : undefined
    if (other && other.id !== row.id) push(out.related, other.id, `Clashes with ${row.label}.`)
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// Running late

/** Minutes since midnight now, on the wall clock of `timeZone` (the trip's own). */
export function localMinutes(timeZone: string, now: number): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now))
    const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0)
    return part('hour') * 60 + part('minute')
  } catch {
    const date = new Date(now)
    return date.getUTCHours() * 60 + date.getUTCMinutes()
  }
}

export type LateShift = { changes: ManualChange[]; stops: { id: string; from: string; to: string }[]; blocked: string | null }

/**
 * `retime` changes that push every stop starting at or after `now` (minutes since midnight) later by `delta` minutes, the whole group's
 * and the split groups' alike, so their order and the gaps between them are kept. A stop that has begun stays. If a shifted stop would
 * end after midnight nothing is sent and `blocked` says why.
 */
export function runningLate(day: Day, now: number, delta: number): LateShift {
  const remaining = byStart(allStops(day).filter((stop) => clock(stop.start) >= now))
  const stops = remaining.map((stop) => ({ id: stop.id, from: stop.start, to: shiftTime(stop.start, delta) }))
  const past = remaining.filter((stop) => clock(stop.end) + delta > 23 * 60 + 59)
  if (past.length) return { changes: [], stops, blocked: `${past.length === 1 ? 'A stop' : `${past.length} stops`} would end after midnight. Move ${past.length === 1 ? 'it' : 'them'} by hand instead.` }
  return {
    changes: remaining.map((stop): ManualChange => ({ kind: 'retime', stopId: stop.id, start: shiftTime(stop.start, delta), end: shiftTime(stop.end, delta) })),
    stops, blocked: null,
  }
}
