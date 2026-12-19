import type { Day, Itinerary, Stop, TripView } from '@waymark/contracts'
import { describe } from './describe.js'

function stopsOf(day: Day): Stop[] {
  return [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
}

// Manual commands preserve days and branch membership. Stable stop IDs also identify
// a stop whose time was changed more than once while editing a proposal.
export function manualDifferences(view: TripView, accepted: Itinerary, preview: Itinerary) {
  const differences: string[] = []
  const sourceIds = new Set<string>()
  const names = new Map(view.memory.candidates.map(candidate => [candidate.id, candidate.label]))
  const trip = view.trip
  function describe_(stop: Stop, action: string) {
    differences.push(action)
    for (const source of stop.sourceIds) sourceIds.add(source)
  }
  // A stop that left one day and is on another day of the preview is a move, not a removal plus an addition.
  const dateBefore = new Map(accepted.days.flatMap(day => stopsOf(day).map(stop => [stop.id, day.date] as const)))
  const dateAfter = new Map(preview.days.flatMap(day => stopsOf(day).map(stop => [stop.id, day.date] as const)))
  const members = new Map(view.members.map(member => [member.id, member.name]))
  for (const day of preview.days) {
    const original = accepted.days.find(item => item.date === day.date) ?? { date: day.date, departAt: day.departAt, stops: [], legs: [], split: null }
    // The start of a day with no stops is not a change anyone would look for.
    if (Date.parse(original.departAt) !== Date.parse(day.departAt) && (stopsOf(day).length > 0 || stopsOf(original).length > 0)) {
      differences.push(describe.departure(trip, day.date, original.departAt, day.departAt))
    }
    const before = new Map(stopsOf(original).map(stop => [stop.id, stop]))
    for (const stop of stopsOf(day)) {
      const name = names.get(stop.candidateId) ?? stop.candidateId
      const prior = before.get(stop.id)
      if (!prior && dateBefore.has(stop.id)) {
        describe_(stop, describe.move(trip, dateBefore.get(stop.id)!, day.date, name, stop.start, stop.end))
      } else if (!prior) {
        describe_(stop, describe.add(trip, day.date, name, stop.start, stop.end))
      } else if (Date.parse(prior.start) !== Date.parse(stop.start) || Date.parse(prior.end) !== Date.parse(stop.end)) {
        describe_(stop, describe.change(trip, day.date, name, [prior.start, prior.end], [stop.start, stop.end]))
      }
      before.delete(stop.id)
    }
    for (const removed of before.values()) {
      if (dateAfter.has(removed.id)) continue
      describe_(removed, describe.remove(trip, day.date, names.get(removed.candidateId) ?? removed.candidateId))
    }
    // The split itself: whether the day has one, who goes where, and where the groups meet.
    const groups = (item: Day) => item.split?.branches.map(branch => branch.memberIds.map(id => members.get(id) ?? id).join(' + ')).join(' | ')
    const labelOf = (item: Day, id: string | undefined) => {
      const stop = item.stops.find(entry => entry.id === id)
      return stop ? { name: names.get(stop.candidateId) ?? stop.candidateId, start: stop.start } : { name: '', start: day.departAt }
    }
    const splitLine = (change: boolean) => {
      const after = labelOf(day, day.split?.afterStopId)
      const meet = labelOf(day, day.split?.meetingStopId)
      return describe.split(trip, day.date, after.name, groups(day) ?? '', meet.name, meet.start, change)
    }
    const signature = (item: Day) => `${groups(item)}|${labelOf(item, item.split?.meetingStopId).name}|${Date.parse(labelOf(item, item.split?.meetingStopId).start)}|${item.split?.afterStopId}`
    if (!original.split && day.split) differences.push(splitLine(false))
    else if (original.split && !day.split) differences.push(describe.merge(trip, day.date))
    else if (original.split && day.split && signature(original) !== signature(day)) differences.push(splitLine(true))
    const shared = new Map(day.stops.map(stop => [stop.id, stop]))
    for (const leg of original.legs) {
      const from = shared.get(leg.fromStopId)
      const to = shared.get(leg.toStopId)
      if (from && to && !day.legs.some(item => item.fromStopId === from.id && item.toStopId === to.id)) {
        differences.push(describe.leg(trip, day.date, names.get(from.candidateId) ?? from.candidateId, names.get(to.candidateId) ?? to.candidateId))
      }
    }
    // A chosen route is a change to a leg, in the whole group's stops or on a branch. The way Waymark picked for a leg itself is not: every new
    // leg gets one, and listing them would bury the real changes.
    const legsOf = (item: Day) => [...item.legs, ...(item.split?.branches.flatMap(branch => branch.legs) ?? [])]
    const earlier = new Map(legsOf(original).map(leg => [leg.fromStopId + '>' + leg.toStopId, leg.route?.id]))
    const stops = new Map(stopsOf(day).map(stop => [stop.id, stop]))
    const named = (id: string) => {
      const stop = stops.get(id) ?? stopsOf(original).find(item => item.id === id)
      return stop ? names.get(stop.candidateId) ?? stop.candidateId : id
    }
    for (const leg of legsOf(day)) {
      if (!leg.route || leg.auto || leg.route.id === earlier.get(leg.fromStopId + '>' + leg.toStopId)) continue
      const minutes = leg.route.minutes === null ? 'unknown time' : `${leg.route.minutes} min`
      differences.push(describe.route(trip, day.date, `Use ${leg.route.steps.map(step => step.mode).join(' + ') || leg.mode} (${minutes}) from ${named(leg.fromStopId)} to ${named(leg.toStopId)}`))
    }
  }
  return { differences, sourceIds: [...sourceIds] }
}
