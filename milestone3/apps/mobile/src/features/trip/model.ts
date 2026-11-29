// Pure itinerary helpers for the Trip screens (no React Native imports, so they are unit tested).
import type { Candidate, Day, Leg, ManualChange, Member, Mode, RouteOption, Stop, TripView } from '@waymark/contracts'
import { categoryOf, groupColors } from '../../ui/tokens'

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
export const stopName = (view: TripView, stop: Stop) => candidateOf(view, stop.candidateId)?.label ?? stop.candidateId
export const memberNames = (members: readonly Member[], ids: readonly string[]) =>
  ids.map((id) => members.find((member) => member.id === id)?.name ?? id).join(' · ')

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
  rail: 'Train', bus: 'Bus', walk: 'Walk', taxi: 'Taxi', bike: 'Bike', drive: 'Drive', transit: 'Transit',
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
  | { kind: 'anchor'; key: string; time: string; oldTime?: string; label: string; stop?: Stop }
  | { kind: 'move'; key: string; leg: Leg; from: Stop; to: Stop; label: string }
  | { kind: 'stop'; key: string; stop: Stop; label: string; candidate?: Candidate; status: StopStatus; oldStart?: string; oldEnd?: string
    /** The split and meetup stops cannot be removed by a manual change. */ fixed: boolean }
  | { kind: 'gap'; key: string; start: string; end: string }
  | { kind: 'branch'; key: string; time: string; end: string; lanes: Lane[] }

/**
 * Timeline rows for one day: the start anchor (the stay, or "Departure"), stops with their travel legs,
 * free windows, the split lanes and the meetup anchor. With `baseline` (the accepted day), rows carry the
 * proposal diff: a changed departure, retimed, added and removed stops.
 */
export function buildItems(view: TripView, day: Day, baseline?: Day | null): Item[] {
  const items: Item[] = []
  const split = day.split
  const departChanged = baseline && baseline.departAt !== day.departAt
  items.push({ kind: 'anchor', key: 'start', time: day.departAt, ...(departChanged ? { oldTime: baseline.departAt } : {}), label: view.trip.details?.stay || 'Departure' })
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
          key: `lane-${index}`, who: memberNames(view.members, branch.memberIds) || `Group ${index + 1}`, color: groupColors[index % groupColors.length],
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
  let cursor = anchor ? clock(anchor.time) : 0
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
export type DayDraft = { departAt: string; stops: DraftStop[] }

export const draftOf = (day: Day): DayDraft => ({
  departAt: day.departAt, stops: day.stops.map(({ id, candidateId, start, end }) => ({ id, candidateId, start, end })),
})

/** The accepted day with the draft's stops and departure, for rendering the list while editing. */
export function applyDraft(day: Day, draft: DayDraft): Day {
  const ids = new Set(draft.stops.map((stop) => stop.id))
  const original = new Map(day.stops.map((stop) => [stop.id, stop]))
  const stops = draft.stops.map((entry) => ({ ...(original.get(entry.id) ?? { sourceIds: [] }), ...entry }))
    .sort((a, b) => clock(a.start) - clock(b.start))
  return {
    ...day, departAt: draft.departAt, stops,
    legs: day.legs.filter((leg) => ids.has(leg.fromStopId) && ids.has(leg.toStopId)
      && original.get(leg.fromStopId)?.candidateId === draft.stops.find((stop) => stop.id === leg.fromStopId)?.candidateId
      && original.get(leg.toStopId)?.candidateId === draft.stops.find((stop) => stop.id === leg.toStopId)?.candidateId),
  }
}

/**
 * Manual changes for a draft: a new departure (retime_day), removed stops (remove_stop), replaced places
 * (remove_stop + add_stop at the same times), new times (retime) and added stops (add_stop). Removals come
 * before additions so a replacement never overlaps the stop it replaces.
 */
export function draftChanges(day: Day, draft: DayDraft): ManualChange[] {
  const departure: ManualChange[] = draft.departAt !== day.departAt ? [{ kind: 'retime_day', date: day.date, departAt: draft.departAt }] : []
  const removals: ManualChange[] = []
  const retimes: ManualChange[] = []
  const additions: ManualChange[] = []
  for (const stop of day.stops) {
    const next = draft.stops.find((entry) => entry.id === stop.id)
    if (!next || next.candidateId !== stop.candidateId) {
      removals.push({ kind: 'remove_stop', stopId: stop.id })
      if (next) additions.push({ kind: 'add_stop', date: day.date, candidateId: next.candidateId, start: next.start, end: next.end })
    } else if (next.start !== stop.start || next.end !== stop.end) {
      retimes.push({ kind: 'retime', stopId: stop.id, start: next.start, end: next.end })
    }
  }
  for (const entry of draft.stops) {
    if (!day.stops.some((stop) => stop.id === entry.id)) additions.push({ kind: 'add_stop', date: day.date, candidateId: entry.candidateId, start: entry.start, end: entry.end })
  }
  return [...departure, ...removals, ...retimes, ...additions]
}

const quarter = (minutes: number) => Math.ceil(minutes / 15) * 15
/** Latest start for a new stop, so that it can still end the same day. */
const latestEnd = 23 * 60 + 45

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

/** A day with no stops, for a trip date the accepted itinerary does not list. `offsetMinutes` is the trip zone's UTC offset that day. */
export function emptyDay(date: string, offsetMinutes: number): Day {
  const sign = offsetMinutes < 0 ? '-' : '+'
  const abs = Math.abs(offsetMinutes)
  return { date, departAt: `${date}T09:00:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`, stops: [], legs: [], split: null }
}
