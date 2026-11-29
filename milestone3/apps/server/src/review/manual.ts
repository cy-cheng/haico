import { randomUUID } from 'node:crypto'
import type { Day, Itinerary, Leg, ManualChange, Mode, RouteOption, Stop, TripView } from '@waymark/contracts'
import { emptyDay } from '../trip/shift.js'
import { TripError } from './service.js'

function invalid(message: string): never {
  throw new TripError(422, 'INFEASIBLE', message)
}

function localDate(time: string, timezone: string): string {
  if (!time.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/) || !Number.isFinite(Date.parse(time))) {
    invalid('Use an ISO timestamp with a timezone offset.')
  }
  const fields = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(time))
  return ['year','month','day'].map(key => fields.find(field => field.type === key)?.value).join('-')
}

export function validateDay(day: Day, timezone: string): void {
  const departure = Date.parse(day.departAt)
  if (localDate(day.departAt, timezone) !== day.date) invalid('Departure is outside the selected day.')
  function validateSequence(stops: Stop[], earliest: number, latest = Infinity) {
    let end = earliest
    for (const stop of stops) {
      if (localDate(stop.start, timezone) !== day.date || localDate(stop.end, timezone) !== day.date) invalid('Stop is outside the selected day.')
      const start = Date.parse(stop.start)
      const finish = Date.parse(stop.end)
      if (start < end || finish <= start || finish > latest) invalid('Stop times overlap or miss the meetup.')
      end = finish
    }
  }
  function validateTravel(stops: Stop[], legs: Leg[]) {
    const times = new Map(stops.map(stop => [stop.id, stop]))
    for (const leg of legs) {
      const from = times.get(leg.fromStopId)
      const to = times.get(leg.toStopId)
      if (!from || !to) invalid('A travel leg is missing its departure or arrival stop.')
      if (leg.minutes !== null && Date.parse(to.start) - Date.parse(from.end) < leg.minutes * 60_000) {
        invalid('There is not enough time for the trip between these stops.')
      }
    }
  }
  validateSequence(day.stops, departure)
  validateTravel(day.stops, day.legs)
  if (day.split) {
    const start = day.stops.find(stop => stop.id === day.split?.afterStopId)
    const meet = day.stops.find(stop => stop.id === day.split?.meetingStopId)
    if (!start || !meet || Date.parse(start.end) > Date.parse(meet.start)) invalid('The split and meetup need common stops in chronological order.')
    if (day.stops.indexOf(meet) !== day.stops.indexOf(start) + 1) {
      invalid('Schedule a whole-group stop before the split or after the meetup.')
    }
    for (const branch of day.split.branches) {
      validateSequence(branch.stops, Date.parse(start.end), Date.parse(meet.start))
      validateTravel([start, ...branch.stops, meet], branch.legs)
    }
  }
}

// What `choose_route` needs from outside the itinerary: the route options the app was shown.
export type ManualContext = {
  routeOption?(optionId: string): { option: RouteOption; version: number; fromStopId: string; toStopId: string } | null
  // The accepted version the change is based on. A route option fetched for another version is refused.
  planVersion?: number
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
    invalid('List every whole-group stop of the day exactly once.')
  }
  if (stopIds.every((id, index) => id === ids[index])) invalid('The stops are already in that order.')
  for (const anchor of day.split ? [day.split.afterStopId, day.split.meetingStopId] : []) {
    if (stopIds.indexOf(anchor) !== ids.indexOf(anchor)) invalid('Keep the split and meetup stops where they are.')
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
  return `Reorder ${day.date}: ${day.stops.map(label).join(' → ')}`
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
    invalid('Choose one of the route options listed for this leg of the current version. Load the options again.')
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
      return { day, difference: `Use ${found.option.steps.map(step => step.mode).join(' + ') || leg.mode} (${minutes}) from ${label(path.stops[index])} to ${label(path.stops[index + 1])}` }
    }
  }
  return invalid('Route options apply to two neighbouring stops of the same day.')
}

// A day of the trip. A trip day the plan has no entry for yet (the trip was made longer after the plan was accepted) starts empty.
function dayOf(view: TripView, preview: Itinerary, date: string): Day {
  const found = preview.days.find(item => item.date === date)
  if (found) return found
  if (date < view.trip.firstDate || date > view.trip.lastDate) invalid('Unknown trip day.')
  const day = emptyDay(date, view.trip.timezone)
  preview.days.push(day)
  preview.days.sort((a, b) => a.date.localeCompare(b.date))
  return day
}

export function manualPreview(view: TripView, original: Itinerary, changes: ManualChange[], context: ManualContext = {}) {
  const preview = structuredClone(original)
  const differences: string[] = []
  const modified = new Set<Day>()
  for (const change of changes) {
    if (change.kind === 'retime_day' || change.kind === 'add_stop') {
      const day = dayOf(view, preview, change.date)
      if (change.kind === 'retime_day') {
        differences.push(`Departure on ${day.date}: ${day.departAt} → ${change.departAt}`)
        day.departAt = change.departAt
      } else {
        const candidate = view.memory.candidates.find(item => item.id === change.candidateId && item.state === 'resolved')
        if (!candidate) invalid('Select a resolved candidate from this trip.')
        const stop = { id: randomUUID(), candidateId: candidate.id, start: change.start, end: change.end, sourceIds: [...candidate.sourceIds] }
        day.stops.push(stop)
        day.stops.sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
        const position = day.stops.indexOf(stop)
        const before = day.stops[position - 1]?.id
        const after = day.stops[position + 1]?.id
        day.legs = day.legs.filter(leg => leg.fromStopId !== before || leg.toStopId !== after)
        differences.push(`Add ${candidate.label} on ${day.date}`)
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
          const label = view.memory.candidates.find(item => item.id === stop.candidateId)?.label ?? stop.candidateId
          if (change.kind === 'remove_stop') {
            if (day.split && [day.split.afterStopId, day.split.meetingStopId].includes(stop.id)) invalid('Preserve the split and meetup stops.')
            path.stops = path.stops.filter(item => item.id !== stop.id)
            path.legs = path.legs.filter(leg => leg.fromStopId !== stop.id && leg.toStopId !== stop.id)
            differences.push(`Remove ${label} from ${day.date}; keep the place in Drafts`)
          } else {
            stop.start = change.start
            stop.end = change.end
            differences.push(`Change ${label} to ${change.start}–${change.end}`)
          }
          modified.add(day)
        }
      }
      if (!found) invalid('Unknown stop.')
    } else if (change.kind === 'reorder') {
      const day = preview.days.find(item => item.date === change.date)
      if (!day) invalid('Unknown trip day.')
      differences.push(reorderDay(view, day, change.stopIds))
      modified.add(day)
    } else if (change.kind === 'choose_route') {
      const chosen = chooseRoute(view, preview, change, context)
      differences.push(chosen.difference)
      modified.add(chosen.day)
    } else {
      throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This manual change is not yet supported in the local preview.')
    }
  }
  if (!context.skipValidation) for (const day of modified) validateDay(day, view.trip.timezone)
  return { preview, differences }
}
