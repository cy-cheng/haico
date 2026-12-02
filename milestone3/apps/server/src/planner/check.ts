import type { Day, Itinerary, PlanRequest, PlaceFacts, Stop, TripView, Warning } from '@waymark/contracts'
import { canonical } from '../jobs/canonical.js'
import { validateDay } from '../review/manual.js'
import { TripError } from '../review/service.js'
import { localClock, localDate } from './time.js'

// A conflict is a real-world impossibility (overlap, closed, too little travel time). Other issues are the model
// breaking a rule it was given. When a plan stays invalid after the repair, conflicts become INFEASIBLE.
export type Issue = { message: string; conflict: boolean }

// `placeId|date` to the intervals Places reported. null: unknown. A missing key: not looked up.
export type FactsMap = Map<string, PlaceFacts['openingIntervals']>
export const factsKey = (placeId: string, date: string) => placeId + '|' + date

export type CheckContext = {
  view: TripView
  base: Itinerary | null
  request: Extract<PlanRequest, { kind: 'draft' | 'revise' }>
  facts: FactsMap
  sourceIds: ReadonlySet<string>
  // The model said, with a warning, that nothing has to change (the time is left free on purpose). The plan may then equal the base.
  allowNoChange?: boolean
}

const MINUTE = 60_000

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

export function checkPreview({ view, base, request, facts, sourceIds, allowNoChange }: CheckContext, preview: Itinerary): { issues: Issue[]; warnings: Warning[] } {
  const issues: Issue[] = []
  const warnings: Warning[] = []
  const zone = view.trip.timezone
  const label = (candidateId: string) => view.memory.candidates.find(item => item.id === candidateId)?.label ?? candidateId
  const clock = (iso: string) => localClock(iso, zone)
  const fail = (message: string, conflict = false) => issues.push({ message, conflict })
  const context = request.context
  let changedDays = 0

  for (const day of preview.days) {
    const earlier = base?.days.find(item => item.date === day.date)
    const changed = !earlier || canonical(earlier) !== canonical(day)
    if (!changed) continue
    changedDays++
    if (base && context && day.date !== context.date) {
      fail(`${day.date} must stay as it is: the request is only about ${context.date}.`)
      continue
    }
    for (const stop of stopsOf(day)) {
      const candidate = view.memory.candidates.find(item => item.id === stop.candidateId)
      if (!candidate || candidate.state !== 'resolved') fail(`Stop ${stop.id} uses "${stop.candidateId}", which is not a resolved candidate of this trip.`)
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
      const placeId = view.memory.candidates.find(item => item.id === stop.candidateId)?.place?.id
      const key = placeId ? factsKey(placeId, day.date) : undefined
      if (!key || !facts.has(key)) continue
      const intervals = facts.get(key)
      const when = `${clock(stop.start)}–${clock(stop.end)}`
      if (intervals === null || intervals === undefined) {
        warnings.push({ code: 'HOURS_UNKNOWN', stopId: stop.id,
          message: `Opening hours for ${label(stop.candidateId)} on ${day.date} are not known. Check them before you go.` })
      } else if (intervals.length === 0) {
        fail(`${label(stop.candidateId)} is closed on ${day.date}.`, true)
      } else if (!intervals.some(item => Date.parse(item.start) <= Date.parse(stop.start) && Date.parse(stop.end) <= Date.parse(item.end))) {
        const open = intervals.map(item => `${clock(item.start)}–${clock(item.end)}`).join(', ')
        fail(`${label(stop.candidateId)} is open ${open} on ${day.date}, not ${when}.`, true)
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
