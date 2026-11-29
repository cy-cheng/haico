import { randomUUID } from 'node:crypto'
import type { AcceptedPlan, Branch, Day, Itinerary, Leg, ManualChange, Member, Mode, RouteOption, SplitBranchDraft, Stop, StopIssue, TripView } from '@waymark/contracts'
import { isoWithOffset, localClock, localDate, offsetFor } from '../planner/time.js'
import { datesBetween, emptyDay } from '../trip/shift.js'
import { describe } from './describe.js'
import { TripError } from './service.js'

type Ref = { stopId?: string; otherStopId?: string; date?: string }

// Every refusal of a manual change is INFEASIBLE (422) and names what is wrong in `details.issues`.
function refuse(issues: StopIssue[], message = issues.map(issue => issue.message).slice(0, 3).join(' ') + (issues.length > 3 ? ` (and ${issues.length - 3} more)` : '')): never {
  throw new TripError(422, 'INFEASIBLE', message, undefined, { issues })
}

function invalid(message: string, code: string, ref: Ref = {}): never {
  return refuse([{ code, message, ...ref }])
}

function dateOf(time: string, timezone: string): string {
  if (!isoWithOffset.test(time) || !Number.isFinite(Date.parse(time))) {
    invalid('Use an ISO timestamp with a timezone offset.', 'INVALID_TIME')
  }
  return localDate(time, timezone)
}

type Names = Pick<TripView, 'memory'> | undefined

function labelOf(view: Names, candidateId: string): string {
  return view?.memory.candidates.find(item => item.id === candidateId)?.label ?? candidateId
}

// Everything wrong with one day, not only the first problem. `view` gives the stops their names; `members` (manual changes only) also
// checks who is in which group.
export function dayIssues(day: Day, timezone: string, view?: Names, members?: Member[]): StopIssue[] {
  const issues: StopIssue[] = []
  const add = (code: string, message: string, ref: Ref = {}) => issues.push({ code, message, date: day.date, ...ref })
  const clock = (iso: string) => {
    try {
      return localClock(iso, timezone)
    } catch {
      return iso
    }
  }
  const name = (stop: Stop) => `${labelOf(view, stop.candidateId)} ${clock(stop.start)}–${clock(stop.end)}`
  if (dateOf(day.departAt, timezone) !== day.date) add('DEPARTURE_OUTSIDE_DAY', `The departure ${clock(day.departAt)} is not on ${day.date} in ${timezone}.`)
  function sequence(stops: Stop[], earliest: number, latest: number, begins: string, meetup?: Stop) {
    let end = earliest
    let previous: Stop | undefined
    for (const stop of stops) {
      if (dateOf(stop.start, timezone) !== day.date || dateOf(stop.end, timezone) !== day.date) {
        add('OUTSIDE_DAY', `${name(stop)} is not within ${day.date} in ${timezone}.`, { stopId: stop.id })
        continue
      }
      const start = Date.parse(stop.start)
      const finish = Date.parse(stop.end)
      if (finish <= start) add('ENDS_BEFORE_START', `${labelOf(view, stop.candidateId)} must end after it starts (${clock(stop.start)}–${clock(stop.end)}).`, { stopId: stop.id })
      else if (start < end) {
        add('OVERLAP', `${name(stop)} starts before ${previous ? name(previous) + ' ends' : begins}.`,
          { stopId: stop.id, ...(previous && { otherStopId: previous.id }) })
      } else if (finish > latest) {
        add('PAST_MEETUP', `${name(stop)} runs past the meetup${meetup ? ` at ${name(meetup)}` : ''}.`, { stopId: stop.id, ...(meetup && { otherStopId: meetup.id }) })
      }
      end = Math.max(end, finish)
      previous = stop
    }
  }
  function travel(stops: Stop[], legs: Leg[]) {
    const byId = new Map(stops.map(stop => [stop.id, stop]))
    for (const leg of legs) {
      const from = byId.get(leg.fromStopId)
      const to = byId.get(leg.toStopId)
      if (!from || !to) {
        add('BAD_LEG', 'A travel leg is missing its departure or arrival stop.', { stopId: from ? leg.toStopId : leg.fromStopId })
        continue
      }
      const gap = Date.parse(to.start) - Date.parse(from.end)
      if (leg.minutes !== null && gap < leg.minutes * 60_000) {
        add('TRAVEL_TIME', `There is not enough time to get from ${labelOf(view, from.candidateId)} to ${labelOf(view, to.candidateId)}: it takes ${leg.minutes} min, `
          + `but only ${Math.max(0, Math.round(gap / 60_000))} min are left between ${clock(from.end)} and ${clock(to.start)}.`, { stopId: to.id, otherStopId: from.id })
      }
    }
  }
  sequence(day.stops, Date.parse(day.departAt), Infinity, `the day begins at ${clock(day.departAt)}`)
  travel(day.stops, day.legs)
  if (!day.split) return issues
  const start = day.stops.find(stop => stop.id === day.split?.afterStopId)
  const meet = day.stops.find(stop => stop.id === day.split?.meetingStopId)
  if (!start || !meet || Date.parse(start.end) > Date.parse(meet.start)) {
    add('BAD_SPLIT', 'The split and meetup need common stops in chronological order.', { stopId: day.split.meetingStopId })
    return issues
  }
  if (day.stops.indexOf(meet) !== day.stops.indexOf(start) + 1) {
    add('BAD_SPLIT', `The meetup (${name(meet)}) must be the whole-group stop right after the stop where the groups split (${name(start)}). Schedule other whole-group stops before the split or after the meetup.`,
      { stopId: meet.id, otherStopId: start.id })
  }
  const known = members && new Set(members.map(member => member.id))
  const seen = new Set<string>()
  for (const branch of day.split.branches) {
    for (const id of branch.memberIds) {
      if (known && !known.has(id)) add('NOT_A_MEMBER', `"${id}" is not a member of this trip.`)
      if (seen.has(id)) add('MEMBER_IN_BOTH_GROUPS', `${members?.find(member => member.id === id)?.name ?? id} is in both groups.`)
      seen.add(id)
    }
    sequence(branch.stops, Date.parse(start.end), Date.parse(meet.start), `the groups split after ${name(start)}`, meet)
    travel([start, ...branch.stops, meet], branch.legs)
  }
  return issues
}

export function validateDay(day: Day, timezone: string, view?: Names, members?: Member[]): void {
  const issues = dayIssues(day, timezone, view, members)
  if (issues.length) refuse(issues)
}

// What `choose_route` needs from outside the itinerary: the route options the app was shown.
export type ManualContext = {
  routeOption?(optionId: string): { option: RouteOption; version: number; fromStopId: string; toStopId: string } | null
  // The accepted version the change is based on. A route option fetched for another version is refused.
  planVersion?: number
  // The accepted version `restore_version` asks for (any stored version of this trip), or null.
  version?(version: number): AcceptedPlan | null
  // Skip the final per-day feasibility check. The caller then runs its own, more detailed one (validateDay is exported).
  skipValidation?: boolean
}

type Path = { stops: Stop[]; legs: Leg[] }

// The sequences a traveller can follow in one day: the whole group's stops, then each branch between the split and the meetup.
function pathsOf(day: Day): Path[] {
  const paths: Path[] = [day]
  if (day.split) {
    const start = day.stops.find(stop => stop.id === day.split?.afterStopId)
    const meet = day.stops.find(stop => stop.id === day.split?.meetingStopId)
    if (start && meet) {
      for (const branch of day.split.branches) paths.push({ stops: [start, ...branch.stops, meet], legs: branch.legs })
    }
  }
  return paths
}

function routeMode(option: RouteOption): Leg['mode'] {
  const modes = option.steps.map(step => step.mode)
  if (modes.includes('rail') || modes.includes('bus')) return 'transit'
  return modes.find(mode => mode !== 'walk') ?? modes[0] ?? 'transit'
}

// Keeps a leg only where its two stops are still next to each other, and gives every other neighbouring pair an unknown one.
export function relinkLegs(day: Day): void {
  const pairs = day.stops.slice(1).map((stop, index) => [day.stops[index], stop] as const)
    .filter(([from, to]) => !(day.split && from.id === day.split.afterStopId && to.id === day.split.meetingStopId))
  day.legs = pairs.map(([from, to]) => day.legs.find(leg => leg.fromStopId === from.id && leg.toStopId === to.id)
    ?? { fromStopId: from.id, toStopId: to.id, mode: 'transit' as Mode | 'transit', minutes: null })
}

function reorderDay(view: TripView, day: Day, stopIds: string[]): string {
  const ids = day.stops.map(stop => stop.id)
  if (stopIds.length !== ids.length || new Set(stopIds).size !== ids.length || !stopIds.every(id => ids.includes(id))) {
    invalid('List every whole-group stop of the day exactly once.', 'UNKNOWN_STOP', { date: day.date })
  }
  if (stopIds.every((id, index) => id === ids[index])) invalid('The stops are already in that order.', 'NO_CHANGE', { date: day.date })
  for (const anchor of day.split ? [day.split.afterStopId, day.split.meetingStopId] : []) {
    if (stopIds.indexOf(anchor) !== ids.indexOf(anchor)) invalid('Keep the split and meetup stops where they are.', 'PROTECTED_STOP', { stopId: anchor, date: day.date })
  }
  const byId = new Map(day.stops.map(stop => [stop.id, stop]))
  const original = [...day.stops]
  // Stops before the split, and stops after the meetup, are reordered separately. The split and meetup keep their times.
  const afterIndex = day.split ? ids.indexOf(day.split.afterStopId) : -1
  const meetIndex = day.split ? ids.indexOf(day.split.meetingStopId) : -1
  const segments: [number, number][] = day.split ? [[0, afterIndex - 1], [meetIndex + 1, ids.length - 1]] : [[0, ids.length - 1]]
  const duration = new Map(original.map(stop => [stop.id, Date.parse(stop.end) - Date.parse(stop.start)]))
  const timed = new Map<string, { start: string; end: string }>()
  for (const [first, last] of segments) {
    if (first > last) continue
    // Each stop keeps its length, and the gaps between positions stay as they were.
    let cursor = Date.parse(original[first].start)
    for (let index = first; index <= last; index++) {
      const id = stopIds[index]
      const end = cursor + duration.get(id)!
      timed.set(id, { start: new Date(cursor).toISOString(), end: new Date(end).toISOString() })
      cursor = end + (index < last ? Date.parse(original[index + 1].start) - Date.parse(original[index].end) : 0)
    }
  }
  const offset = day.departAt.match(/([+-]\d{2}:\d{2}|Z)$/)?.[1] ?? 'Z'
  const sameOffset = (iso: string) => offset === 'Z' ? iso : toOffset(iso, offset)
  for (const [id, time] of timed) {
    const stop = byId.get(id)!
    stop.start = sameOffset(time.start)
    stop.end = sameOffset(time.end)
  }
  day.stops = stopIds.map(id => byId.get(id)!)
  relinkLegs(day)
  const label = (stop: Stop) => view.memory.candidates.find(item => item.id === stop.candidateId)?.label ?? stop.candidateId
  return describe.reorder(view.trip, day.date, day.stops.map(label))
}

// Writes a UTC instant with a fixed offset like +08:00, the form the rest of the itinerary uses.
function toOffset(iso: string, offset: string): string {
  const sign = offset.startsWith('-') ? -1 : 1
  const minutes = sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)))
  const shifted = new Date(Date.parse(iso) + minutes * 60_000).toISOString().slice(0, 19)
  return shifted + offset
}

function chooseRoute(view: TripView, preview: Itinerary, change: Extract<ManualChange, { kind: 'choose_route' }>, context: ManualContext): { day: Day; difference: string } {
  const found = context.routeOption?.(change.optionId)
  if (!found || found.fromStopId !== change.fromStopId || found.toStopId !== change.toStopId
    || (context.planVersion !== undefined && found.version !== context.planVersion)) {
    invalid('Choose one of the route options listed for this leg of the current version. Load the options again.', 'BAD_LEG', { stopId: change.toStopId })
  }
  for (const day of preview.days) {
    for (const path of pathsOf(day)) {
      const index = path.stops.findIndex(stop => stop.id === change.fromStopId)
      if (index < 0 || path.stops[index + 1]?.id !== change.toStopId) continue
      let leg = path.legs.find(item => item.fromStopId === change.fromStopId && item.toStopId === change.toStopId)
      if (!leg) {
        leg = { fromStopId: change.fromStopId, toStopId: change.toStopId, mode: 'transit', minutes: null }
        path.legs.push(leg)
      }
      leg.route = structuredClone(found.option)
      leg.minutes = found.option.minutes
      leg.mode = routeMode(found.option)
      const label = (stop: Stop) => view.memory.candidates.find(item => item.id === stop.candidateId)?.label ?? stop.candidateId
      const minutes = found.option.minutes === null ? 'unknown time' : `${found.option.minutes} min`
      return { day, difference: describe.route(view.trip, day.date, `Use ${found.option.steps.map(step => step.mode).join(' + ') || leg.mode} (${minutes}) from ${label(path.stops[index])} to ${label(path.stops[index + 1])}`) }
    }
  }
  return invalid('Route options apply to two neighbouring stops of the same day.', 'BAD_LEG', { stopId: change.toStopId })
}

// A day of the trip. A trip day the plan has no entry for yet (the trip was made longer after the plan was accepted) starts empty.
function dayOf(view: TripView, preview: Itinerary, date: string): Day {
  const found = preview.days.find(item => item.date === date)
  if (found) return found
  if (date < view.trip.firstDate || date > view.trip.lastDate) {
    invalid(`${date} is not a day of this trip (${view.trip.firstDate} to ${view.trip.lastDate}).`, 'OUTSIDE_TRIP', { date })
  }
  const day = emptyDay(date, view.trip.timezone)
  preview.days.push(day)
  preview.days.sort((a, b) => a.date.localeCompare(b.date))
  return day
}

function stopsOf(day: Day): Stop[] {
  return [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
}

function resolvedCandidate(view: TripView, candidateId: string, ref: Ref = {}) {
  const candidate = view.memory.candidates.find(item => item.id === candidateId && item.state === 'resolved')
  if (!candidate) invalid('Select a resolved candidate from this trip.', 'UNRESOLVED_PLACE', ref)
  return candidate
}

// Puts a whole-group stop on a day in time order. The day's legs lose a direct leg the new stop now sits in the middle of.
function insertStop(day: Day, stop: Stop): void {
  day.stops.push(stop)
  day.stops.sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  const position = day.stops.indexOf(stop)
  const before = day.stops[position - 1]?.id
  const after = day.stops[position + 1]?.id
  day.legs = day.legs.filter(leg => leg.fromStopId !== before || leg.toStopId !== after)
}

type SplitSpec = {
  date: string; afterStopId: string; branches: (Omit<SplitBranchDraft, 'stops'> & { stops: (SplitBranchDraft['stops'][number] & { id?: string })[] })[]
  meeting: { stopId: string } | { candidateId: string; start: string; end: string }
}

// Splits a day in two groups after one of its whole-group stops. The stops, IDs and legs are made here, the way the planner's builder makes them.
function splitDay(view: TripView, preview: Itinerary, spec: SplitSpec): { day: Day; difference: string } {
  const day = dayOf(view, preview, spec.date)
  if (day.split) invalid(`${day.date} is already split. Merge the groups back first.`, 'ALREADY_SPLIT')
  const after = day.stops.find(stop => stop.id === spec.afterStopId)
  if (!after) invalid('Choose a whole-group stop of this day to split after.', 'UNKNOWN_STOP', { stopId: spec.afterStopId, date: day.date })
  if (spec.branches.length < 2) invalid('A split needs at least two groups.', 'TOO_FEW_GROUPS', { date: day.date })
  if (spec.branches.length > 2) invalid('A split has exactly two groups.', 'TOO_MANY_GROUPS', { date: day.date })
  // Everyone goes with exactly one group.
  const issues: StopIssue[] = []
  const owner = new Map<string, number>()
  for (const [index, branch] of spec.branches.entries()) {
    if (!branch.memberIds.length) issues.push({ code: 'TOO_FEW_GROUPS', message: `Group ${index + 1} has nobody in it.`, date: day.date })
    for (const id of branch.memberIds) {
      const member = view.members.find(item => item.id === id)
      if (!member) issues.push({ code: 'NOT_A_MEMBER', message: `"${id}" is not a member of this trip.`, date: day.date })
      else if (owner.has(id)) issues.push({ code: 'MEMBER_IN_BOTH_GROUPS', message: `${member.name} is in both groups.`, date: day.date })
      owner.set(id, index)
    }
  }
  for (const member of view.members) {
    if (!owner.has(member.id)) issues.push({ code: 'MEMBER_UNASSIGNED', message: `${member.name} is in neither group. Every member goes with one group.`, date: day.date })
  }
  if (issues.length) refuse(issues)
  if (spec.branches.every(branch => !branch.stops.length)) invalid('A split needs at least one stop for a group.', 'BAD_SPLIT', { date: day.date })

  let meet: Stop
  if ('stopId' in spec.meeting) {
    const found = day.stops.find(stop => stop.id === (spec.meeting as { stopId: string }).stopId)
    if (!found) invalid('Choose a whole-group stop of this day for the meetup.', 'UNKNOWN_STOP', { stopId: spec.meeting.stopId, date: day.date })
    meet = found
  } else {
    const candidate = resolvedCandidate(view, spec.meeting.candidateId, { date: day.date })
    meet = { id: randomUUID(), candidateId: candidate.id, start: spec.meeting.start, end: spec.meeting.end, sourceIds: [...candidate.sourceIds] }
    day.stops.splice(day.stops.indexOf(after) + 1, 0, meet)
  }
  const taken = new Set(preview.days.flatMap(item => stopsOf(item).map(stop => stop.id)))
  const branches = spec.branches.map((branch): Branch => {
    const stops = branch.stops.map((item): Stop => {
      const candidate = resolvedCandidate(view, item.candidateId, { date: day.date })
      if (item.id !== undefined && taken.has(item.id)) invalid(`Stop ID "${item.id}" is already in use.`, 'BAD_SPLIT', { stopId: item.id, date: day.date })
      const stop: Stop = { id: item.id ?? randomUUID(), candidateId: candidate.id, start: item.start, end: item.end, sourceIds: [...candidate.sourceIds] }
      taken.add(stop.id)
      return stop
    }).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    const chain = [after, ...stops, meet]
    const legs: Leg[] = chain.slice(1).map((to, index) => ({ fromStopId: chain[index].id, toStopId: to.id, mode: 'transit', minutes: null }))
    return { memberIds: [...branch.memberIds], stops, legs }
  }) as [Branch, Branch]
  day.split = { afterStopId: after.id, meetingStopId: meet.id, branches }
  relinkLegs(day)
  const names = (ids: string[]) => ids.map(id => view.members.find(member => member.id === id)?.name ?? id).join(' + ')
  return { day, difference: describe.split(view.trip, day.date, labelOf(view, after.candidateId), spec.branches.map(branch => names(branch.memberIds)).join(' | '), labelOf(view, meet.candidateId), meet.start) }
}

function mergeDay(view: TripView, preview: Itinerary, date: string): { day: Day; difference: string } {
  const day = preview.days.find(item => item.date === date)
  if (!day) invalid(`${date} is not a day of this trip.`, 'UNKNOWN_DAY', { date })
  if (!day.split) invalid(`${date} is not split.`, 'NO_CHANGE', { date })
  day.split = null
  relinkLegs(day)
  return { day, difference: describe.merge(view.trip, date) }
}

// An earlier accepted version as the itinerary of a new proposal. Its days must still be days of the trip (and in the same time zone offset);
// trip days it does not cover start empty.
function restoreItinerary(view: TripView, plan: AcceptedPlan): Itinerary {
  const { firstDate, lastDate, timezone } = view.trip
  const dates = datesBetween(firstDate, lastDate)
  const outside = plan.itinerary.days.filter(day => !dates.includes(day.date)).map(day => day.date)
  if (outside.length) {
    throw new TripError(409, 'TRIP_DATES_CHANGED', `Version ${plan.version} plans ${outside.join(', ')}, which ${outside.length === 1 ? 'is' : 'are'} no longer in the trip `
      + `(${firstDate} to ${lastDate}). Its days cannot be moved onto the new dates, so it cannot be restored.`)
  }
  for (const day of plan.itinerary.days) {
    const offset = day.departAt.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1]
    if ((offset === 'Z' ? '+00:00' : offset) !== offsetFor(day.date, timezone)) {
      throw new TripError(409, 'TRIP_DATES_CHANGED', `Version ${plan.version} was planned in another time zone than ${timezone}, so it cannot be restored.`)
    }
  }
  const days = structuredClone(plan.itinerary.days)
  for (const date of dates) if (!days.some(day => day.date === date)) days.push(emptyDay(date, timezone))
  days.sort((a, b) => a.date.localeCompare(b.date))
  return { days }
}

export function manualPreview(view: TripView, original: Itinerary, changes: ManualChange[], context: ManualContext = {}) {
  const preview = structuredClone(original)
  const differences: string[] = []
  const modified = new Set<Day>()
  for (const change of changes) {
    if (change.kind === 'retime_day' || change.kind === 'add_stop') {
      const day = dayOf(view, preview, change.date)
      if (change.kind === 'retime_day') {
        differences.push(describe.departure(view.trip, day.date, day.departAt, change.departAt))
        day.departAt = change.departAt
      } else {
        const candidate = resolvedCandidate(view, change.candidateId, { date: day.date })
        insertStop(day, { id: randomUUID(), candidateId: candidate.id, start: change.start, end: change.end, sourceIds: [...candidate.sourceIds] })
        differences.push(describe.add(view.trip, day.date, candidate.label, change.start, change.end))
      }
      modified.add(day)
    } else if (change.kind === 'remove_stop' || change.kind === 'retime') {
      let found = false
      for (const day of preview.days) {
        const paths = [day, ...(day.split?.branches ?? [])]
        for (const path of paths) {
          const stop = path.stops.find(item => item.id === change.stopId)
          if (!stop) continue
          found = true
          const label = labelOf(view, stop.candidateId)
          if (change.kind === 'remove_stop') {
            if (day.split && [day.split.afterStopId, day.split.meetingStopId].includes(stop.id)) {
              invalid(`Preserve the split and meetup stops: ${label} is where the groups split or meet.`, 'PROTECTED_STOP', { stopId: stop.id, date: day.date })
            }
            path.stops = path.stops.filter(item => item.id !== stop.id)
            path.legs = path.legs.filter(leg => leg.fromStopId !== stop.id && leg.toStopId !== stop.id)
            differences.push(describe.remove(view.trip, day.date, label))
          } else {
            differences.push(describe.change(view.trip, day.date, label, [stop.start, stop.end], [change.start, change.end]))
            stop.start = change.start
            stop.end = change.end
          }
          modified.add(day)
        }
      }
      if (!found) invalid('This stop is not in the itinerary.', 'UNKNOWN_STOP', { stopId: change.stopId })
    } else if (change.kind === 'move_stop') {
      const from = preview.days.find(item => item.stops.some(stop => stop.id === change.stopId))
      const stop = from?.stops.find(item => item.id === change.stopId)
      if (!from || !stop) {
        const branch = preview.days.find(item => item.split?.branches.some(group => group.stops.some(item => item.id === change.stopId)))
        if (branch) invalid('A stop of one split group cannot be moved to another day. Remove it and add it there instead.', 'PROTECTED_STOP', { stopId: change.stopId, date: branch.date })
        invalid('This stop is not in the itinerary.', 'UNKNOWN_STOP', { stopId: change.stopId })
      }
      const label = labelOf(view, stop.candidateId)
      if (from.split && [from.split.afterStopId, from.split.meetingStopId].includes(stop.id)) {
        invalid(`Preserve the split and meetup stops: ${label} is where the groups split or meet.`, 'PROTECTED_STOP', { stopId: stop.id, date: from.date })
      }
      if (change.toDate === from.date) invalid(`${label} is already on ${from.date}. Change its time instead.`, 'NO_CHANGE', { stopId: stop.id, date: from.date })
      const to = dayOf(view, preview, change.toDate)
      from.stops = from.stops.filter(item => item.id !== stop.id)
      from.legs = from.legs.filter(leg => leg.fromStopId !== stop.id && leg.toStopId !== stop.id)
      insertStop(to, { ...stop, start: change.start, end: change.end })
      differences.push(describe.move(view.trip, from.date, to.date, label, change.start, change.end))
      modified.add(from)
      modified.add(to)
    } else if (change.kind === 'reorder') {
      const day = preview.days.find(item => item.date === change.date)
      if (!day) invalid(`${change.date} is not a day of this trip.`, 'UNKNOWN_DAY', { date: change.date })
      differences.push(reorderDay(view, day, change.stopIds))
      modified.add(day)
    } else if (change.kind === 'choose_route') {
      const chosen = chooseRoute(view, preview, change, context)
      differences.push(chosen.difference)
      modified.add(chosen.day)
    } else if (change.kind === 'split_day' || (change.kind === 'split' && change.split)) {
      const spec: SplitSpec = change.kind === 'split_day' ? change : {
        date: change.date, afterStopId: change.split!.afterStopId, meeting: { stopId: change.split!.meetingStopId },
        branches: change.split!.branches.map(branch => ({ memberIds: branch.memberIds, stops: branch.stops.map(stop => ({ id: stop.id, candidateId: stop.candidateId, start: stop.start, end: stop.end })) })),
      }
      const made = splitDay(view, preview, spec)
      differences.push(made.difference)
      modified.add(made.day)
    } else if (change.kind === 'split') {
      const merged = mergeDay(view, preview, change.date)
      differences.push(merged.difference)
      modified.add(merged.day)
    } else if (change.kind === 'restore_version') {
      if (changes.length !== 1) invalid('Restore a version on its own, not together with other changes.', 'NO_CHANGE')
      const plan = context.version?.(change.version)
      if (!plan) throw new TripError(404, 'NOT_FOUND', 'Accepted version not found.')
      if (plan.version === context.planVersion) invalid(`Version ${plan.version} is the one the trip has now.`, 'NO_CHANGE')
      preview.days = restoreItinerary(view, plan).days
      for (const day of preview.days) {
        for (const stop of stopsOf(day)) {
          if (!view.memory.candidates.some(item => item.id === stop.candidateId && item.state === 'resolved')) {
            invalid(`${labelOf(view, stop.candidateId)} (on ${day.date}) is no longer a place in this trip's list, so version ${plan.version} cannot be restored as it was. Bring the place back first.`,
              'UNRESOLVED_PLACE', { stopId: stop.id, date: day.date })
          }
        }
        modified.add(day)
      }
      if (JSON.stringify(preview) === JSON.stringify(original)) invalid(`Version ${plan.version} is the same as the current plan.`, 'NO_CHANGE')
      differences.push(`Restore version ${plan.version}`)
    } else {
      throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This manual change is not yet supported in the local preview.')
    }
  }
  if (!context.skipValidation) {
    const issues = [...modified].flatMap(day => dayIssues(day, view.trip.timezone, view, [...view.members, ...(view.formerMembers ?? [])]))
    if (issues.length) refuse(issues)
  }
  return { preview, differences }
}
