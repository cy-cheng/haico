import type { Day, Itinerary, PlanRequest, PlaceFacts, Stop, TripView, Warning } from '@waymark/contracts'
import { canonical } from '../jobs/canonical.js'
import { validateDay } from '../review/manual.js'
import { TripError } from '../review/service.js'
import type { MemberLanguage } from './language.js'
import { planMessages } from './messages.js'
import { levelOf } from '../places/level.js'
import { localClock, localDate } from './time.js'

// A conflict is a real-world impossibility (overlap, closed, too little travel time). Other issues are the model
// breaking a rule it was given. When a plan stays invalid after the repair, conflicts become INFEASIBLE.
export type Issue = { message: string; conflict: boolean }

// `placeId|date` to the intervals Places reported. null: unknown. A missing key: not looked up.
// `regular` holds the keys whose intervals come from the usual weekly hours (Google's dated hours do not reach that date), so a conflict
// can say that a holiday may differ.
export type FactsMap = Map<string, PlaceFacts['openingIntervals']> & { regular?: Set<string> }
export const factsKey = (placeId: string, date: string) => placeId + '|' + date

export type CheckContext = {
  view: TripView
  base: Itinerary | null
  request: Extract<PlanRequest, { kind: 'draft' | 'revise' }>
  facts: FactsMap
  sourceIds: ReadonlySet<string>
  // The model said, with a warning, that nothing has to change (the time is left free on purpose). The plan may then equal the base.
  allowNoChange?: boolean
  // The members' language for the warnings and conflicts written here. English when absent.
  language?: MemberLanguage
}

const MINUTE = 60_000

// A request about one day may still move a place between that day and another one (the members look at Day 2 and ask to bring
// the night market over from Day 3). The other day may then only lose the places that moved to the request's day, or gain the
// ones that moved away from it; every other stop keeps its place and time. Split days are never changed this way.
function movedOnly(earlier: Day | undefined, day: Day, contextBefore: Day | undefined, contextAfter: Day | undefined): boolean {
  if (!earlier || earlier.split || day.split) return false
  const candidates = (item: Day | undefined) => new Set(item ? stopsOf(item).map(stop => stop.candidateId) : [])
  const before = candidates(contextBefore)
  const after = candidates(contextAfter)
  const movedIn = new Set([...after].filter(id => !before.has(id)))
  const movedOut = new Set([...before].filter(id => !after.has(id)))
  const ids = (stops: Stop[]) => new Set(stops.map(stop => stop.id))
  const removed = earlier.stops.filter(stop => !ids(day.stops).has(stop.id))
  const added = day.stops.filter(stop => !ids(earlier.stops).has(stop.id))
  if (removed.length + added.length === 0) return false
  if (!removed.every(stop => movedIn.has(stop.candidateId)) || !added.every(stop => movedOut.has(stop.candidateId))) return false
  const key = (stop: Stop) => `${stop.candidateId}@${Date.parse(stop.start)}-${Date.parse(stop.end)}`
  const kept = earlier.stops.filter(stop => !removed.includes(stop)).map(key)
  const still = day.stops.filter(stop => !added.includes(stop)).map(key)
  return kept.length === still.length && kept.every((item, index) => item === still[index])
}

function stopsOf(day: Day): Stop[] {
  return [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
}

function splitSignature(day: Day | undefined, view: TripView): string | null {
  if (!day?.split) return null
  const candidate = (id: string) => day.stops.find(stop => stop.id === id)?.candidateId ?? id
  const meet = day.stops.find(stop => stop.id === day.split!.meetingStopId)
  return JSON.stringify({
    after: candidate(day.split.afterStopId), meet: meet?.candidateId, start: meet && Date.parse(meet.start), end: meet && Date.parse(meet.end),
    groups: day.split.branches.map(branch => [...branch.memberIds].sort()).sort(),
  })
}

export function checkPreview({ view, base, request, facts, sourceIds, allowNoChange, language }: CheckContext, preview: Itinerary): { issues: Issue[]; warnings: Warning[] } {
  const issues: Issue[] = []
  const warnings: Warning[] = []
  const zone = view.trip.timezone
  const text = planMessages(language)
  const label = (candidateId: string) => view.memory.candidates.find(item => item.id === candidateId)?.label ?? candidateId
  const clock = (iso: string) => localClock(iso, zone)
  const fail = (message: string, conflict = false) => issues.push({ message, conflict })
  const context = request.context
  let changedDays = 0
  // One warning for the whole proposal lists the places whose hours are not known, instead of one per stop.
  const unknownHours = new Map<string, { label: string; dates: Set<string> }>()

  const contextBefore = context ? base?.days.find(item => item.date === context.date) : undefined
  const contextAfter = context ? preview.days.find(item => item.date === context.date) : undefined
  for (const day of preview.days) {
    const earlier = base?.days.find(item => item.date === day.date)
    const changed = !earlier || canonical(earlier) !== canonical(day)
    if (!changed) continue
    changedDays++
    if (base && context && day.date !== context.date && !movedOnly(earlier, day, contextBefore, contextAfter)) {
      fail(`${day.date} must stay as it is: the request is only about ${context.date}. Another day may change only by losing a place that moves to ${context.date}, or gaining one that moves away from it.`)
      continue
    }
    // A first plan for one day leaves the other days empty: the members asked about that day only.
    if (!base && context && day.date !== context.date && stopsOf(day).length > 0) {
      fail(`Leave ${day.date} with no stops: the request is only about ${context.date}. Plan the other days when the members ask for them.`)
      continue
    }
    for (const stop of stopsOf(day)) {
      const candidate = view.memory.candidates.find(item => item.id === stop.candidateId)
      if (!candidate || candidate.state !== 'resolved') fail(`Stop ${stop.id} uses "${stop.candidateId}", which is not a resolved candidate of this trip.`)
      // Only a new stop: a city already in an accepted day (saved before levels existed) does not block every later change to that day.
      else if (levelOf(candidate) === 'city' && !base?.days.some(item => [...item.stops, ...(item.split?.branches.flatMap(branch => branch.stops) ?? [])].some(old => old.id === stop.id))) fail(`Stop ${stop.id} uses "${candidate.label}", which is a city, not a place to visit. Leave it out and schedule the places inside it.`)
      for (const id of stop.sourceIds) if (!sourceIds.has(id)) fail(`Stop ${stop.id} cites unknown source "${id}".`)
    }
    checkDay(day, view, label, clock, fail)

    // Only stops that are new or moved are held to the window and the opening hours. The rest were already accepted.
    const before = new Map(earlier ? stopsOf(earlier).map(stop => [stop.id, stop]) : [])
    const touched = stopsOf(day).filter(stop => {
      const prior = before.get(stop.id)
      return !prior || prior.candidateId !== stop.candidateId || Date.parse(prior.start) !== Date.parse(stop.start) || Date.parse(prior.end) !== Date.parse(stop.end)
    })
    const window = context?.window && day.date === context.date ? { start: Date.parse(context.window.start), end: Date.parse(context.window.end) } : null
    for (const stop of touched) {
      if (window && (Date.parse(stop.start) < window.start || Date.parse(stop.end) > window.end)) {
        fail(`${label(stop.candidateId)} (${clock(stop.start)}–${clock(stop.end)}) is outside the requested window ${clock(context!.window!.start)}–${clock(context!.window!.end)}.`)
      }
      const candidate = view.memory.candidates.find(item => item.id === stop.candidateId)
      const placeId = candidate?.place?.id
      const key = placeId ? factsKey(placeId, day.date) : undefined
      if (!key || !facts.has(key)) continue
      const intervals = facts.get(key)
      const when = `${clock(stop.start)}–${clock(stop.end)}`
      const usual = facts.regular?.has(key) === true
      if (intervals === null || intervals === undefined) {
        const entry = unknownHours.get(candidate!.id) ?? { label: label(stop.candidateId), dates: new Set<string>() }
        entry.dates.add(day.date)
        unknownHours.set(candidate!.id, entry)
      } else if (intervals.length === 0) {
        fail(text.closed({ name: label(stop.candidateId), date: day.date, usual }), true)
      } else if (!intervals.some(item => Date.parse(item.start) <= Date.parse(stop.start) && Date.parse(stop.end) <= Date.parse(item.end))) {
        const open = intervals.map(item => `${clock(item.start)}–${clock(item.end)}`).join(', ')
        fail(text.openOnly({ name: label(stop.candidateId), date: day.date, usual, open, when }), true)
      }
    }
    // Stops outside the window stay exactly as accepted.
    if (window && earlier) {
      for (const prior of stopsOf(earlier)) {
        if (Date.parse(prior.start) >= window.start && Date.parse(prior.end) <= window.end) continue
        const kept = stopsOf(day).find(stop => stop.id === prior.id)
        if (!kept || Date.parse(kept.start) !== Date.parse(prior.start) || Date.parse(kept.end) !== Date.parse(prior.end)) {
          fail(`${label(prior.candidateId)} (${clock(prior.start)}–${clock(prior.end)}) is outside the requested window and must be kept as it is.`)
        }
      }
    }
    // The split groups and the meetup change only when the request names them: a window that covers the meetup.
    if (earlier?.split) {
      const meet = earlier.stops.find(stop => stop.id === earlier.split!.meetingStopId)
      const targeted = Boolean(window && meet && Date.parse(meet.start) < window.end && Date.parse(meet.end) > window.start)
      if (!targeted && splitSignature(earlier, view) !== splitSignature(day, view)) {
        fail(`${day.date} has a split with a meetup${meet ? ` at ${label(meet.candidateId)} ${clock(meet.start)}` : ''}. Keep the split groups and the meetup exactly as they are.`)
      }
    }
    try {
      // The itinerary editor's own check is the final word, so an accepted plan can always be edited again.
      validateDay(day, zone, view)
    } catch (error) {
      if (!(error instanceof TripError)) throw error
      fail(`${day.date}: ${error.message}`, true)
    }
  }
  if (unknownHours.size > 0) {
    const places = [...unknownHours.values()]
    const dates = new Set(places.flatMap(place => [...place.dates]))
    warnings.push({ code: 'HOURS_UNKNOWN', ...(dates.size === 1 ? { date: [...dates][0] } : {}),
      message: text.hoursUnknown({ names: places.map(place => place.label), date: dates.size === 1 ? [...dates][0] : null }) })
  }
  if (base && changedDays === 0 && issues.length === 0 && !allowNoChange) {
    fail('The plan changes nothing. Make the change that was asked for. If nothing has to change because the members want the time left free, answer with a patch with no changes and one warning that says so.')
  }
  return { issues, warnings }
}

function checkDay(day: Day, view: TripView, label: (id: string) => string, clock: (iso: string) => string, fail: (message: string, conflict?: boolean) => void): void {
  const zone = view.trip.timezone
  const name = (stop: Stop) => `${label(stop.candidateId)} ${clock(stop.start)}–${clock(stop.end)}`
  if (localDate(day.departAt, zone) !== day.date) fail(`${day.date}: departAt ${day.departAt} is not on that day in ${zone}.`)
  const sequence = (stops: Stop[], earliest: number, latest: number, where: string) => {
    let end = earliest
    let previous: Stop | undefined
    for (const stop of stops) {
      if (localDate(stop.start, zone) !== day.date || localDate(stop.end, zone) !== day.date) {
        fail(`${name(stop)} is not within ${day.date} in ${zone}.`)
        continue
      }
      const start = Date.parse(stop.start)
      const finish = Date.parse(stop.end)
      if (finish <= start) fail(`${label(stop.candidateId)} must end after it starts.`)
      else if (start < end) fail(`${name(stop)} starts before ${previous ? name(previous) + ' ends' : 'the day begins'} ${where}.`, true)
      else if (finish > latest) fail(`${name(stop)} runs past the meetup ${where}.`, true)
      end = Math.max(end, finish)
      previous = stop
    }
  }
  sequence(day.stops, Date.parse(day.departAt), Infinity, 'on the shared route')
  const times = new Map(stopsOf(day).map(stop => [stop.id, stop]))
  const gaps = (legs: Day['legs']) => {
    for (const leg of legs) {
      const from = times.get(leg.fromStopId)
      const to = times.get(leg.toStopId)
      if (!from || !to) fail('A travel leg refers to a stop that is not in this day.')
      else if (leg.minutes !== null && Date.parse(to.start) - Date.parse(from.end) < leg.minutes * MINUTE) {
        fail(`Travel from ${label(from.candidateId)} to ${label(to.candidateId)} takes ${leg.minutes} min, but only ${Math.round((Date.parse(to.start) - Date.parse(from.end)) / MINUTE)} min are left between ${clock(from.end)} and ${clock(to.start)}.`, true)
      }
    }
  }
  gaps(day.legs)
  const split = day.split
  if (!split) return
  const after = day.stops.find(stop => stop.id === split.afterStopId)
  const meet = day.stops.find(stop => stop.id === split.meetingStopId)
  if (!after || !meet || day.stops.indexOf(meet) !== day.stops.indexOf(after) + 1) {
    fail(`${day.date}: the meetup must be the whole-group stop right after the stop where the groups split.`)
    return
  }
  // Someone who left stays in the groups of a day that was planned with them; only the people still in the trip are checked as members.
  const members = new Set([...view.members, ...(view.formerMembers ?? [])].map(member => member.id))
  const seen = new Set<string>()
  for (const branch of split.branches) {
    for (const id of branch.memberIds) {
      if (!members.has(id)) fail(`${day.date}: "${id}" is not a member of this trip.`)
      if (seen.has(id)) fail(`${day.date}: "${id}" is in both groups.`)
      seen.add(id)
    }
    sequence(branch.stops, Date.parse(after.end), Date.parse(meet.start), `before the group meets at ${label(meet.candidateId)} ${clock(meet.start)}`)
    gaps(branch.legs)
  }
}
