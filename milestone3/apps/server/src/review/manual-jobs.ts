import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AsyncCommand, Day, Itinerary, Job, JobRef, Leg, PlanRequest, Proposal, RouteOption, RoutesPort, Stop, TripView, Warning } from '@waymark/contracts'
import { estimateTravel } from '../planner/travel.js'
import type { FactsMap } from '../planner/check.js'
import { findRouteOption } from '../routes/store.js'
import { manualDifferences } from './manual-differences.js'
import { lookupFacts, type FactsLookup } from '../planner/facts.js'
import { hoursCodes, hoursWarnings, neededFacts } from './manual-hours.js'
import { manualPreview, type ManualContext } from './manual.js'
import { decide, getAccepted, memberTrip, pendingProposal, requireBase, runOperation, storeProposal, TripError } from './service.js'

export type ManualPlanCommand = Omit<Extract<AsyncCommand, { kind: 'plan' }>, 'request'> & {
  request: Extract<PlanRequest, { kind: 'manual' }>
}

export function getJob(db: DatabaseSync, view: TripView, id: string): Job {
  const row = db.prepare('SELECT payload FROM review_jobs WHERE trip_id = ? AND id = ?').get(view.trip.id, id)
  if (!row) throw new TripError(404, 'NOT_FOUND', 'Job not found.')
  return JSON.parse(String(row.payload)) as Job
}

// What a manual change may look outside the itinerary for: route options the app was shown, and the stored accepted versions.
export function manualContext(db: DatabaseSync, view: TripView): ManualContext {
  return {
    planVersion: view.accepted?.version, routeOption: id => findRouteOption(db, view.trip.id, id),
    version: number => {
      try {
        return getAccepted(db, view, number)
      } catch (error) {
        if (error instanceof TripError && error.status === 404) return null
        throw error
      }
    },
  }
}

// The ways Waymark found beforehand for the legs a manual change makes, by day and the two places (stop IDs are new on every run).
export type TravelFound = Map<string, { route: RouteOption; minutes: number | null; mode: Leg['mode'] }>
const travelKey = (date: string, from: string, to: string) => `${date}|${from}>${to}`
const pathsOf = (day: Day): { stops: Stop[]; legs: Leg[] }[] => [{ stops: day.stops, legs: day.legs },
  ...(day.split?.branches.map(branch => ({ stops: branch.stops, legs: branch.legs })) ?? [])]

// Gives the new legs of a manual change the ways found for them. A way longer than the gap keeps its route without minutes and is warned about.
function applyTravel(view: TripView, preview: Itinerary, travel: TravelFound | undefined): Warning[] {
  const warnings: Warning[] = []
  if (!travel?.size) return warnings
  const label = (stop: Stop) => view.memory.candidates.find(item => item.id === stop.candidateId)?.label ?? stop.candidateId
  for (const day of preview.days) {
    const stops = new Map(pathsOf(day).flatMap(path => path.stops).map(stop => [stop.id, stop]))
    for (const leg of pathsOf(day).flatMap(path => path.legs)) {
      const from = stops.get(leg.fromStopId)
      const to = stops.get(leg.toStopId)
      const found = from && to && leg.minutes === null && !leg.route ? travel.get(travelKey(day.date, from.candidateId, to.candidateId)) : undefined
      if (!found || !from || !to) continue
      Object.assign(leg, { route: structuredClone(found.route), auto: true, mode: found.mode, minutes: found.minutes })
      if (found.minutes === null && found.route.minutes !== null) {
        const gap = Math.round((Date.parse(to.start) - Date.parse(from.end)) / 60_000)
        warnings.push({ code: 'TRAVEL_TIGHT', stopId: to.id,
          message: `Getting from ${label(from)} to ${label(to)} takes about ${found.route.minutes} min, but only ${Math.max(0, gap)} min are left.` })
      }
    }
  }
  return warnings
}

function createProposal(
  db: DatabaseSync, view: TripView, command: ManualPlanCommand, replaced: Proposal | undefined, sourceId: string, facts: FactsMap,
  travel?: TravelFound,
): { proposal: Proposal; text: string } {
  if (!view.accepted) throw new TripError(422, 'INFEASIBLE', 'An accepted itinerary is needed for a manual change.', undefined,
    { issues: [{ code: 'NO_CHANGE', message: 'An accepted itinerary is needed for a manual change.' }] })
  const accepted = view.accepted.itinerary
  const { preview } = manualPreview(view, replaced?.preview ?? accepted, command.request.changes, manualContext(db, view))
  const travelWarnings = applyTravel(view, preview, travel)
  const { differences, sourceIds } = manualDifferences(view, accepted, preview)
  const restored = command.request.changes.find(change => change.kind === 'restore_version')
  if (restored) differences.unshift(`Restore version ${restored.version}`)
  // What this edit did on its own, in the words of the proposal's differences: the readable text of its source.
  const text = manualSourceText(restored ? [`Restore version ${restored.version}`] : [], manualDifferences(view, replaced?.preview ?? accepted, preview).differences)
  // Warnings the edited proposal already had stay while their stop does. Opening-hours warnings are worked out again for what is touched now.
  const stops = new Set(preview.days.flatMap(day => [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])].map(stop => stop.id)))
  const kept = (replaced?.warnings ?? []).filter(warning => !hoursCodes.includes(warning.code) && (!warning.stopId || stops.has(warning.stopId)))
  const proposal: Proposal = {
    id: randomUUID(), status: 'pending', base: command.base, preview, differences, warnings: [...kept, ...hoursWarnings(view, accepted, preview, facts), ...travelWarnings],
    sourceIds: [...new Set([...(replaced?.sourceIds ?? []), ...sourceIds, sourceId])],
  }
  storeProposal(db, view.trip.id, proposal)
  if (replaced) {
    storeProposal(db, view.trip.id, { ...replaced, status: 'stale' })
    view.pending = view.pending.filter(other => other.id !== replaced.id)
  }
  view.pending.push(proposal)
  return { proposal, text }
}

// "Manual edit: Day 2 · Remove Longshan Temple; Day 3 · Add Din Tai Fung 12:00–13:00". Capped, so a big edit stays a line a person can read.
export function manualSourceText(lead: string[], differences: string[]): string {
  const lines = [...lead, ...differences]
  const text = lines.join('; ')
  return 'Manual edit' + (lines.length ? ': ' + (text.length > 300 ? text.slice(0, 299) + '…' : text) : '')
}

// `facts` are the opening hours looked up beforehand (the lookup is a network call, and this runs inside a transaction). None: no hours check.
export function runManualJob(db: DatabaseSync, tripId: string, memberId: string, key: string, command: ManualPlanCommand, facts: FactsMap = new Map(),
  travel?: TravelFound): JobRef {
  // All work is bounded local itinerary processing. The terminal job, source, proposal
  // and retry receipt commit together before the HTTP acknowledgement.
  return runOperation(db, tripId, memberId, key, command, view => {
    requireBase(view, command.base)
    const replaced = command.replacesProposalId ? pendingProposal(db, view, command.replacesProposalId) : undefined
    if (replaced) requireBase(view, replaced.base)
    const sourceId = randomUUID()
    const id = randomUUID()
    let job: Job
    try {
      const { proposal, text } = createProposal(db, view, command, replaced, sourceId, facts, travel)
      // The edit is a source of the trip only once it has worked. A refused edit leaves nothing behind for the planner to read; its failed
      // job keeps `sourceId` only as a label, and no source of that id exists.
      view.memory.sources.push({ id: sourceId, origin: 'app', authorId: memberId, at: new Date().toISOString(), url: null, text })
      // A member's own change is made at once, as the next version: the group trusts its members, and the version history can undo it.
      decide(db, view, proposal.id, 'apply', memberId)
      job = { id, status: 'succeeded', result: { kind: 'proposal', proposalId: proposal.id, applied: true } }
    } catch (error) {
      if (!(error instanceof TripError) || error.code !== 'INFEASIBLE') throw error
      job = { id, status: 'failed', error: error.body().error }
    }
    db.prepare('INSERT INTO review_jobs (trip_id, id, source_id, payload) VALUES (?, ?, ?, ?)')
      .run(tripId, id, sourceId, JSON.stringify(job))
    return { jobId: id }
  })
}

// The opening hours of the places a manual change would add or move, looked up before the change runs (the lookup is a network call, and the
// change itself runs inside a database transaction). Does a dry run of the change to find those stops; if the change is not feasible there is
// nothing to look up, and the real run reports why. A retried key repeats its first answer, so it looks nothing up.
export async function prefetchManualFacts(
  db: DatabaseSync, tripId: string, memberId: string, key: string, command: ManualPlanCommand, lookup: FactsLookup, nowMs = Date.now(),
): Promise<FactsMap | undefined> {
  if (db.prepare('SELECT 1 FROM review_operations WHERE trip_id = ? AND member_id = ? AND key = ?').get(tripId, memberId, key)) return
  let view: TripView
  let pairs: [string, string][]
  try {
    view = memberTrip(db, tripId, memberId)
    if (!view.accepted) return
    const replaced = command.replacesProposalId ? view.pending.find(proposal => proposal.id === command.replacesProposalId) : undefined
    const { preview } = manualPreview(view, replaced?.preview ?? view.accepted.itinerary, command.request.changes,
      { ...manualContext(db, view), skipValidation: true })
    pairs = neededFacts(view, view.accepted.itinerary, preview, nowMs)
  } catch {
    return
  }
  return pairs.length ? lookupFacts(pairs, lookup, view.trip.timezone) : undefined
}

// How to get between the stops a manual change puts next to each other (a café added between two stops left both legs blank), looked up
// before the change runs, like the opening hours above: a dry run of the change, then Routes for its new legs in the trip's travel mode.
export async function prefetchManualTravel(
  db: DatabaseSync, tripId: string, memberId: string, key: string, command: ManualPlanCommand, routes: RoutesPort,
): Promise<TravelFound | undefined> {
  if (db.prepare('SELECT 1 FROM review_operations WHERE trip_id = ? AND member_id = ? AND key = ?').get(tripId, memberId, key)) return
  let view: TripView
  let base: Itinerary
  let preview: Itinerary
  try {
    view = memberTrip(db, tripId, memberId)
    if (!view.accepted) return
    const replaced = command.replacesProposalId ? view.pending.find(proposal => proposal.id === command.replacesProposalId) : undefined
    base = replaced?.preview ?? view.accepted.itinerary
    preview = manualPreview(view, base, command.request.changes, { ...manualContext(db, view), skipValidation: true }).preview
  } catch {
    return
  }
  try {
    await estimateTravel(view, base, preview, routes)
  } catch {
    return
  }
  const found: TravelFound = new Map()
  for (const day of preview.days) {
    const stops = new Map(pathsOf(day).flatMap(path => path.stops).map(stop => [stop.id, stop]))
    for (const leg of pathsOf(day).flatMap(path => path.legs)) {
      const from = stops.get(leg.fromStopId)
      const to = stops.get(leg.toStopId)
      if (from && to && leg.auto && leg.route) found.set(travelKey(day.date, from.candidateId, to.candidateId), { route: leg.route, minutes: leg.minutes, mode: leg.mode })
    }
  }
  return found.size ? found : undefined
}
