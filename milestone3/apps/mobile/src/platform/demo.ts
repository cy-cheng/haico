import type {
  AcceptedPlan, AsyncCommand, Candidate, Command, Day, ExitCommand, Itinerary, Job, JobRef, ManualChange,
  Member, Outcome, Place, PlanContext, Proposal, RouteOption, Source, Stop, StopIssue, SyncCommand, TripExit, TripView, VersionSummary,
} from '@waymark/contracts'
import data from '../../../../fixtures/trip-view.json'
import day3Patch from '../../../../fixtures/day3-patch.json'
import { allCapabilities, RequestError, type WaymarkClient } from './api'
import { todayIn } from './trips'
import { reorderTimes } from '../features/trip/model'

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const dayMs = 86_400_000
const dateAt = /\d{4}-\d{2}-\d{2}/g
/** Every date in `text` (a bare date or the date part of a timestamp) moved by `days`. */
const moveDates = (text: string, days: number) => days === 0 ? text : text.replace(dateAt, (date) => new Date(Date.parse(`${date}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10))

/** How the sample trip's dates move: none by default (so tests see the fixture's dates), else to start `startsIn` days after today in the trip's zone. */
export type DemoOptions = { now?: number; startsIn?: number }
export function demoShift(options: DemoOptions = {}): number {
  if (options.now === undefined) return 0
  const first = (data as TripView).trip.firstDate
  const start = Date.parse(`${todayIn((data as TripView).trip.timezone, options.now)}T00:00:00Z`) + (options.startsIn ?? 14) * dayMs
  return Math.round((start - Date.parse(`${first}T00:00:00Z`)) / dayMs)
}
const asTime = (date: string, time: string) => `${date}T${time}:00+08:00`
const stop = (day: Day, id: string, candidate: Candidate, start: string, end: string): Stop => ({
  id, candidateId: candidate.id, start: asTime(day.date, start), end: asTime(day.date, end), sourceIds: [...candidate.sourceIds],
})

const café: Place = {
  id: 'place-cafe', name: 'Riverside Café (sample)', city: 'New Taipei City', address: 'Danshui Riverside, Tamsui District, New Taipei City (sample)',
  coordinates: { lat: 25.1675, lng: 121.4430 },
}

const sampleRoutes: RouteOption[] = [
  { id: 'demo-rail', minutes: 22, fare: { amount: 25, currency: 'TWD' }, transfers: 1, steps: [
    { mode: 'walk', label: 'Walk to the station', minutes: 6 },
    { mode: 'rail', label: 'Take the MRT', minutes: 11 },
    { mode: 'walk', label: 'Walk to the next stop', minutes: 5 },
  ] },
  { id: 'demo-bus', minutes: 31, fare: null, transfers: 0, steps: [
    { mode: 'bus', label: 'Take the local bus', minutes: 24 },
    { mode: 'walk', label: 'Walk to the next stop', minutes: 7 },
  ] },
  { id: 'demo-walk', minutes: 38, fare: null, transfers: null, steps: [{ mode: 'walk', label: 'Walk', minutes: 38 }] },
  { id: 'demo-scooter', minutes: 11, fare: null, transfers: null, steps: [{ mode: 'scooter', label: 'Ride', minutes: 11 }] },
  { id: 'demo-drive', minutes: 14, fare: null, transfers: null, steps: [{ mode: 'drive', label: 'Drive', minutes: 14 }] },
]

const baseFixture = (source: TripView, moved: (text: string) => string): TripView => {
  const trip = copy(source)
  if (!trip.memory.candidates.some((candidate) => candidate.id === 'riverside')) {
    trip.memory.candidates.push({ id: 'riverside', label: 'Riverside café', state: 'unresolved', place: null, choices: [café], sourceIds: ['demo-cafe'], votes: [], tags: ['Food'] })
    trip.memory.sources.push({ id: 'demo-cafe', origin: 'discord', authorId: 'ben', url: null, at: moved('2026-11-19T18:07:00+08:00'),
      text: 'Could we stop at the Riverside café?', importState: { status: 'needs_details', jobId: 'demo-cafe' } })
  }
  if (!trip.memory.sources.some((source) => source.importState?.status === 'failed')) {
    trip.memory.sources.push({ id: 'demo-failed', origin: 'discord', authorId: 'yuki', url: null, at: moved('2026-11-19T18:08:00+08:00'),
      text: 'Shared a clip with no accessible location.', importState: { status: 'failed', jobId: 'demo-failed', reason: 'The original clip was not accessible.' } })
  }
  for (const source of trip.memory.sources) {
    if (source.id === 'm0' || source.id === 'm1' || source.id === 'ky1') source.importState ??= { status: 'imported', jobId: source.id }
  }
  if (!trip.memory.sources.some((source) => source.id === 'm3')) trip.memory.sources.push({
    id: 'm3', origin: 'discord', authorId: 'mia', url: null, at: moved('2026-11-19T18:09:00+08:00'),
    text: 'On Day 3, leave at 11:00 and skip Chiang Kai-shek Memorial Hall.',
  })
  return trip
}

export function createDemoClient(memberId = 'alex', scenario: 'standard' | 'no-summary' | 'empty' = 'standard', options: DemoOptions = {}): WaymarkClient {
  const shift = demoShift(options)
  const moved = (text: string) => moveDates(text, shift)
  const fixture = shift ? JSON.parse(moved(JSON.stringify(data))) as TripView : data as TripView
  const patch = shift ? JSON.parse(moved(JSON.stringify(day3Patch))) as typeof day3Patch : day3Patch
  const state = baseFixture(fixture, moved)
  // The demo trip leaves from and ends at the main station, so the start and end of the trip show in the itinerary and the trip form.
  if (state.trip.details) state.trip.details = { ...state.trip.details, start: { label: 'Taipei Main Station', time: '10:00' }, end: { label: 'Taipei Main Station', time: '18:00' } }
  const actor = state.members.find((member) => member.id === memberId) ?? state.members[0]
  const jobs = new Map<string, Job>()
  const proposals = new Map<string, Proposal>()
  const versions = new Map<number, AcceptedPlan>()
  /** What the history shows for each accepted version: when, by whom and what it changed. */
  const history = new Map<number, { acceptedAt?: string; acceptedBy?: string; differences: string[] }>()
  const seen = new Map<string, { command: string; result: TripView | JobRef }>()
  let sequence = 0
  if (scenario === 'no-summary') state.memory.summaries = []
  if (scenario === 'empty') state.accepted = null
  if (state.accepted) { versions.set(state.accepted.version, copy(state.accepted)); history.set(state.accepted.version, { differences: [] }) }

  const current = () => ({ planVersion: state.accepted?.version ?? 0, memoryRevision: state.memory.revision })
  const snapshot = () => copy({ ...state, pending: Array.from(proposals.values()).filter((proposal) => proposal.status === 'pending') })
  /** A manual change the server would refuse as INFEASIBLE, with the per-stop reasons (details.issues). */
  const refuse = (issues: StopIssue[]): never => { throw new RequestError(422, { code: 'INFEASIBLE', message: issues.map((issue) => issue.message).join(' '), details: { issues } }) }
  const fail = (status: number, code: string, message: string): never => { throw new RequestError(status, { code, message, ...(status === 409 ? { current: current() } : {}) }) }
  const checkTrip = (id: string) => { if (id !== state.trip.id) fail(404, 'NOT_FOUND', 'This trip is not in the preview.') }
  const candidate = (id: string): Candidate => state.memory.candidates.find((entry) => entry.id === id) ?? fail(404, 'NOT_FOUND', 'This place does not exist.')
  const source = (id: string): Source => state.memory.sources.find((entry) => entry.id === id) ?? fail(404, 'NOT_FOUND', 'This source does not exist.')
  const proposal = (id: string): Proposal => proposals.get(id) ?? fail(404, 'NOT_FOUND', 'This preview does not exist.')
  const job = (id: string): Job => jobs.get(id) ?? fail(404, 'NOT_FOUND', 'This work item does not exist.')

  function finish(result: Outcome, id = `j-demo-${++sequence}`): JobRef {
    jobs.set(id, { id, status: 'succeeded', result })
    return { jobId: id }
  }

  /** Makes a proposal the accepted itinerary (a new version) and puts every other pending one out of date. */
  function acceptProposal(change: Proposal) {
    change.status = 'accepted'
    state.accepted = { version: current().planVersion + 1, itinerary: copy(change.preview), confirmedBy: [] }
    versions.set(state.accepted.version, copy(state.accepted))
    history.set(state.accepted.version, { acceptedAt: new Date().toISOString(), acceptedBy: actor.id, differences: [...change.differences] })
    for (const other of proposals.values()) if (other.status === 'pending') other.status = 'stale'
  }

  function makeProposal(preview: Itinerary, differences: string[], sourceIds: string[], id = `p-demo-${++sequence}`) {
    proposals.set(id, { id, base: current(), status: 'pending', preview, differences, warnings: [], sourceIds })
    return id
  }

  function manual(preview: Itinerary, changes: ManualChange[]) {
    const differences: string[] = []
    const dayName = (date: string) => `Day ${preview.days.findIndex((entry) => entry.date === date) + 1}`
    for (const change of changes) {
      if (change.kind === 'split' || change.kind === 'split_day') fail(422, 'UNSUPPORTED_COMMAND', 'Splitting or merging the group needs a connected server. The offline demo cannot do it.')
      if (change.kind === 'restore_version') {
        if (changes.length !== 1) refuse([{ code: 'NO_CHANGE', message: 'Restore a version on its own, not together with other changes.' }])
        const plan = versions.get(change.version) ?? fail(404, 'NOT_FOUND', 'Accepted version not found.')
        if (plan.version === current().planVersion) refuse([{ code: 'NO_CHANGE', message: `Version ${plan.version} is the one the trip has now.` }])
        preview.days = copy(plan.itinerary.days)
        differences.push(`Restore version ${plan.version}`)
        continue
      }
      if (change.kind === 'reorder') {
        const day = preview.days.find((entry) => entry.date === change.date) ?? fail(422, 'UNSUPPORTED_COMMAND', `${change.date} is not a day of this trip.`)
        const ids = day.stops.map((entry) => entry.id)
        if (change.stopIds.length !== ids.length || new Set(change.stopIds).size !== ids.length || !change.stopIds.every((id) => ids.includes(id))) refuse([{ code: 'UNKNOWN_STOP', message: 'List every whole-group stop of the day exactly once.', date: day.date }])
        if (change.stopIds.every((id, index) => id === ids[index])) refuse([{ code: 'NO_CHANGE', message: 'The stops are already in that order.', date: day.date }])
        const anchors = day.split ? [day.split.afterStopId, day.split.meetingStopId] : []
        for (const anchor of anchors) if (change.stopIds.indexOf(anchor) !== ids.indexOf(anchor)) refuse([{ code: 'PROTECTED_STOP', message: 'Keep the split and meetup stops where they are.', stopId: anchor, date: day.date }])
        const timed = reorderTimes(day.stops, change.stopIds, anchors)
        const byId = new Map(day.stops.map((entry) => [entry.id, entry]))
        for (const [id, time] of timed) Object.assign(byId.get(id)!, time)
        day.stops = change.stopIds.map((id) => byId.get(id)!)
        day.legs = day.stops.slice(1).map((to, index) => day.legs.find((leg) => leg.fromStopId === day.stops[index].id && leg.toStopId === to.id) ?? { fromStopId: day.stops[index].id, toStopId: to.id, mode: 'transit' as const, minutes: null })
        differences.push(`${dayName(day.date)} · Reorder: ${day.stops.map((entry) => candidate(entry.candidateId).label).join(' → ')}`)
        continue
      }
      if (change.kind === 'move_stop') {
        const from = preview.days.find((entry) => entry.stops.some((item) => item.id === change.stopId)) ?? fail(422, 'INVALID_INPUT', 'That stop is not in the itinerary.')
        const moving = from.stops.find((item) => item.id === change.stopId)!
        const to = preview.days.find((entry) => entry.date === change.toDate) ?? fail(422, 'INVALID_INPUT', `${change.toDate} is not a day of this trip.`)
        if (from.split && [from.split.afterStopId, from.split.meetingStopId].includes(moving.id)) refuse([{ code: 'PROTECTED_STOP', message: 'Preserve the split and meetup stops.', stopId: moving.id, date: from.date }])
        if (to.date === from.date) refuse([{ code: 'NO_CHANGE', message: 'It is already on that day. Change its time instead.', stopId: moving.id, date: from.date }])
        const clash = [...to.stops, ...(to.split?.branches.flatMap((branch) => branch.stops) ?? [])].find((existing) => existing.start < change.end && change.start < existing.end)
        if (clash) refuse([{ code: 'OVERLAP', message: `${candidate(moving.candidateId).label} ${change.start.slice(11, 16)}–${change.end.slice(11, 16)} starts before ${candidate(clash.candidateId).label} ${clash.start.slice(11, 16)}–${clash.end.slice(11, 16)} ends.`, stopId: moving.id, otherStopId: clash.id, date: to.date }])
        from.stops = from.stops.filter((item) => item.id !== moving.id)
        from.legs = from.legs.filter((leg) => leg.fromStopId !== moving.id && leg.toStopId !== moving.id)
        to.stops.push({ ...moving, start: change.start, end: change.end })
        to.stops.sort((a, b) => a.start.localeCompare(b.start))
        differences.push(`${dayName(from.date)} · Move ${candidate(moving.candidateId).label} to ${dayName(to.date)} ${change.start.slice(11, 16)}–${change.end.slice(11, 16)}`)
        continue
      }
      if (change.kind === 'retime_day' || change.kind === 'add_stop') {
        let day = preview.days.find((entry) => entry.date === change.date)
        if (!day && change.kind === 'add_stop') {
          day = { date: change.date, departAt: change.start, stops: [], legs: [], split: null }
          preview.days.push(day)
          preview.days.sort((a, b) => a.date.localeCompare(b.date))
        }
        if (!day) continue
        if (change.kind === 'retime_day') {
          differences.push(`Day ${preview.days.indexOf(day) + 1} departure: ${day.departAt.slice(11, 16)} → ${change.departAt.slice(11, 16)}`)
          day.departAt = change.departAt
        } else {
          const entry = candidate(change.candidateId)
          const stops = [...day.stops, ...(day.split?.branches.flatMap((branch) => branch.stops) ?? [])]
          if (stops.some((existing) => existing.start < change.end && change.start < existing.end)) {
            fail(422, 'INVALID_INPUT', 'That time overlaps an existing stop. Choose a free slot.')
          }
          if (change.start < day.departAt) day.departAt = change.start
          day.stops.push({ id: `s-demo-${++sequence}`, candidateId: entry.id, start: change.start, end: change.end, sourceIds: [...entry.sourceIds] })
          day.stops.sort((a, b) => a.start.localeCompare(b.start))
          differences.push(`Add ${entry.label} at ${change.start.slice(11, 16)}`)
        }
      }
      if (change.kind === 'remove_stop') {
        for (const day of preview.days) {
          const entry = day.stops.find((s) => s.id === change.stopId)
          if (!entry) continue
          day.stops = day.stops.filter((s) => s.id !== change.stopId)
          day.legs = day.legs.filter((leg) => leg.fromStopId !== change.stopId && leg.toStopId !== change.stopId)
          differences.push(`Remove ${candidate(entry.candidateId).label} from the day and return it to Drafts`)
        }
      }
      if (change.kind === 'retime') {
        // Trip edit mode (T5): new start/end for a stop, as the server's manual preview does.
        const entry = preview.days.flatMap((day) => [...day.stops, ...(day.split?.branches.flatMap((branch) => branch.stops) ?? [])])
          .find((s) => s.id === change.stopId) ?? fail(422, 'INVALID_INPUT', 'That stop is no longer in the itinerary.')
        if (change.end <= change.start) fail(422, 'INVALID_INPUT', 'A stop has to end after it starts.')
        differences.push(`${candidate(entry.candidateId).label}: ${entry.start.slice(11, 16)}–${entry.end.slice(11, 16)} → ${change.start.slice(11, 16)}–${change.end.slice(11, 16)}`)
        entry.start = change.start
        entry.end = change.end
        for (const day of preview.days) day.stops.sort((a, b) => a.start.localeCompare(b.start))
      }
      if (change.kind === 'choose_route') {
        const route = sampleRoutes.find((entry) => entry.id === change.optionId) ?? fail(422, 'INVALID_INPUT', 'No preview route matches that option.')
        const leg = preview.days.flatMap((day) => [...day.legs, ...(day.split?.branches.flatMap((branch) => branch.legs) ?? [])])
          .find((entry) => entry.fromStopId === change.fromStopId && entry.toStopId === change.toStopId)
        if (!leg) fail(422, 'INVALID_INPUT', 'That transport segment is no longer in the itinerary.')
        if (leg) {
          const moving = route.steps.find((step) => step.mode !== 'walk')?.mode
          Object.assign(leg, { mode: moving === 'rail' || moving === 'bus' ? 'transit' : moving ?? 'walk', route, minutes: route.minutes })
          delete leg.auto
        }
        differences.push(`Use the ${route.steps.some((step) => step.mode === 'rail') ? 'rail' : 'bus'} route (${route.minutes} min)`)
      }
    }
    return differences
  }

  function seedDay3(preview: Itinerary) {
    return manual(preview, patch.changes as ManualChange[])
  }

  if (state.accepted && scenario === 'standard') {
    const preview = copy(state.accepted.itinerary)
    makeProposal(preview, seedDay3(preview), patch.sourceIds, 'p7')
    finish({ kind: 'proposal', proposalId: 'p7' }, 'j7')
  }

  const directions = [
    { id: 'wharf', label: "Fisherman's Wharf", sourceIds: ['ky2'] },
    { id: 'dadaocheng', label: 'Dadaocheng · Old-town stroll', sourceIds: ['ky1'] },
    { id: 'rest', label: 'Keep time free', sourceIds: ['ky2'] },
  ]

  // The scripted afternoon flow plans the day the request names (its context), Day 2 when it names none. The stops sit at 14:00-16:30,
  // inside the free windows of Day 1 and Day 2 in the sample trip.
  const scriptedDate = moved('2026-11-21')
  const dayName = (date: string) => `Day ${Math.max(0, state.trip.firstDate <= date ? Math.round((Date.parse(date) - Date.parse(state.trip.firstDate)) / 86_400_000) : 0) + 1}`
  const hours = (window: { start: string; end: string }) => `${window.start.slice(11, 16)} to ${window.end.slice(11, 16)}`
  /** The day and window each open question was about, so the answer plans the same day. */
  const asked = new Map<string, PlanContext | undefined>()

  function afternoon(preview: Itinerary, option: string, context?: PlanContext) {
    const date = context?.date ?? scriptedDate
    const name = dayName(date)
    const day = preview.days.find((day) => day.date === date)
    if (!day) return ['Preview the trip draft']
    if (option === 'rest') return [`Keep ${name}${context?.window ? ` from ${hours(context.window)}` : ''} free`]
    if (option === 'wharf') {
      day.stops.push(stop(day, `s-demo-${++sequence}`, candidate('wharf'), '14:30', '16:30'))
      const from = day.stops.at(-2)
      if (from) day.legs.push({ fromStopId: from.id, toStopId: day.stops.at(-1)!.id, mode: 'transit', minutes: null })
      return [`${name} · Add Fisherman\'s Wharf from 14:30 to 16:30`]
    }
    if (option !== 'dadaocheng') fail(422, 'INVALID_INPUT', 'Choose one of the afternoon options.')
    const previous = day.stops.at(-1)
    const bopiliao = stop(day, `s-demo-${++sequence}`, candidate('bopiliao'), '14:00', '14:45')
    const dihua = stop(day, `s-demo-${++sequence}`, candidate('dihua'), '15:00', '16:30')
    if (previous) day.legs.push({ fromStopId: previous.id, toStopId: bopiliao.id, mode: 'transit', minutes: null })
    day.legs.push({ fromStopId: bopiliao.id, toStopId: dihua.id, mode: 'walk', minutes: 10 })
    day.stops.push(bopiliao, dihua)
    return [`${name} · Add Bopiliao Historic Block from 14:00 to 14:45`, `${name} · Add Dihua Street from 15:00 to 16:30`]
  }

  function run(command: Command): TripView | JobRef {
    switch (command.kind) {
      case 'plan':
      case 'answer': {
        if (command.kind === 'plan' && (command.base.planVersion !== current().planVersion || command.base.memoryRevision !== current().memoryRevision))
          fail(409, 'STALE_BASE', 'The trip changed. Review the latest version and try again.')
        const replacing = command.kind === 'plan' && command.replacesProposalId ? proposal(command.replacesProposalId) : null
        const request = command.kind === 'plan' ? command.request : null
        const instruction = request && request.kind !== 'manual' ? request.instruction ?? '' : ''
        const named = (text: string) => /dadaocheng|大稻埕/i.test(text) ? 'dadaocheng' : /wharf|fisherman|漁人碼頭/i.test(text) ? 'wharf' : /free|rest|easy/i.test(text) ? 'rest' : undefined
        // A typed answer names a direction; a revise that replaces an earlier pick ("Switch to Dadaocheng instead") names the new one.
        const selected = command.kind === 'answer'
          ? command.optionId ?? named(command.text ?? '') ?? 'rest'
          : request?.kind !== 'manual' ? request?.context?.selectedOption?.optionId ?? (replacing && request?.kind === 'revise' ? named(instruction) : undefined) : undefined
        // A draft starts from the saved places (the sample itinerary), a new direction from the accepted plan, anything else
        // from the proposal it replaces. Nothing here touches the accepted itinerary until Apply.
        const fresh = fixture.accepted!.itinerary
        const preview = copy(request?.kind === 'draft' ? fresh : selected ? state.accepted?.itinerary ?? fresh : replacing?.preview ?? state.accepted?.itinerary ?? fresh)
        // The context a question was asked with, carried to its answer.
        const context = request && request.kind !== 'manual' ? request.context : command.kind === 'answer' ? asked.get(command.jobId) : undefined
        const day3 = /day 3|third day|memorial|中正紀念堂|第三天/i.test(instruction) || (request?.kind === 'revise' && request.context?.date === moved('2026-11-22'))
        if (command.kind === 'answer') {
          const previous = job(command.jobId)
          if (previous.status !== 'succeeded' || previous.result.kind !== 'clarify') fail(422, 'INVALID_INPUT', 'That prompt is no longer available.')
        }
        if (request?.kind === 'revise' && !selected && !day3 && !replacing) {
          const date = context?.date ?? scriptedDate
          const free = context?.window ?? { start: `${scriptedDate}T13:15:00+08:00`, end: `${scriptedDate}T17:30:00+08:00` }
          const asking = finish({ kind: 'clarify', question: `How should we spend ${dayName(date)} from ${free.start.slice(11, 16)} to ${free.end.slice(11, 16)}?`, options: directions })
          asked.set(asking.jobId, context)
          return asking
        }
        if (selected && preview.days.find((day) => day.date === (context?.date ?? scriptedDate))?.stops.some((s) => ['bopiliao', 'dihua', 'wharf'].includes(s.candidateId))) {
          fail(422, 'INVALID_INPUT', 'There is already a plan for this afternoon.')
        }
        const differences = request?.kind === 'manual' ? manual(preview, request.changes)
          : selected ? afternoon(preview, selected, context) : day3 && request?.kind !== 'draft' ? seedDay3(preview) : [`Draft ${preview.days.length} days in Taipei City and New Taipei City`]
        const id = makeProposal(preview, differences, selected ? directions.find((option) => option.id === selected)?.sourceIds ?? [] : day3 ? ['m3'] : ['m1', 'm2'])
        if (replacing) replacing.status = 'stale'
        // A member's own change is made at once for the group, as the server does.
        if (request?.kind === 'manual') { acceptProposal(proposal(id)); return finish({ kind: 'proposal', proposalId: id, applied: true }) }
        return finish({ kind: 'proposal', proposalId: id })
      }
      case 'decide': {
        const change = proposal(command.proposalId)
        if (change.status !== 'pending' || change.base.planVersion !== current().planVersion || change.base.memoryRevision !== current().memoryRevision) {
          if (change.status === 'pending') change.status = 'stale'
          fail(409, 'STALE_BASE', 'This preview is out of date. The current version has been refreshed.')
        }
        if (command.action === 'reject') change.status = 'rejected'
        else acceptProposal(change)
        return snapshot()
      }
      case 'confirm':
      case 'unconfirm': {
        const accepted = state.accepted
        if (!accepted || command.planVersion !== accepted.version) return fail(409, 'STALE_BASE', 'Confirm the current itinerary version.')
        accepted.confirmedBy = accepted.confirmedBy.filter((id) => id !== actor.id)
        if (command.kind === 'confirm') accepted.confirmedBy.push(actor.id)
        return snapshot()
      }
      case 'edit_memory': {
        if (state.memory.revision !== command.memoryRevision) fail(409, 'STALE_BASE', 'The trip memory has changed.')
        const edit = command.edit
        if (edit.kind === 'vote') {
          const entry = candidate(edit.candidateId)
          entry.votes = entry.votes.filter((vote) => vote.memberId !== actor.id)
          if (edit.value) entry.votes.push({ memberId: actor.id, value: edit.value })
        } else if (edit.kind === 'set_candidate_note') {
          const entry = candidate(edit.candidateId)
          entry.notes = (entry.notes ?? []).filter((note) => note.memberId !== actor.id)
          if (edit.text) entry.notes.push({ memberId: actor.id, text: edit.text })
        } else if (edit.kind === 'resolve') {
          const entry = candidate(edit.candidateId)
          const place = [...entry.choices, café].find((p) => p.id === edit.placeId) ?? fail(422, 'INVALID_INPUT', 'Choose a matching place.')
          entry.place = place
          entry.label = place.name
          entry.state = 'resolved'
          for (const id of entry.sourceIds) {
            const original = source(id)
            if (original.importState?.status === 'needs_details') original.importState = { ...original.importState, status: 'imported' }
          }
        } else if (edit.kind === 'exclude') {
          candidate(edit.candidateId).state = 'excluded'
        } else if (edit.kind === 'restore') {
          const entry = candidate(edit.candidateId)
          if (entry.state === 'excluded') entry.state = entry.place ? 'resolved' : 'unresolved'
        } else if (edit.kind === 'edit_note') {
          const summary = state.memory.summaries.find((entry) => entry.id === edit.summaryId) ?? fail(404, 'NOT_FOUND', 'This summary does not exist.')
          const note = summary.notes.find((entry) => entry.id === edit.noteId) ?? fail(404, 'NOT_FOUND', 'This note does not exist.')
          if (!edit.text.trim()) fail(422, 'INVALID_INPUT', 'A note cannot be empty.')
          note.text = edit.text.trim()
        } else {
          fail(422, 'INVALID_INPUT', 'This edit is not available in the preview.')
        }
        if (edit.kind !== 'vote' && edit.kind !== 'set_candidate_note') {
          state.memory.revision += 1
          for (const change of proposals.values()) if (change.status === 'pending') change.status = 'stale'
        }
        return snapshot()
      }
      case 'retry_import': {
        const original = source(command.sourceId)
        if (original.importState?.status !== 'failed' || state.collection !== 'active') fail(422, 'INVALID_INPUT', 'Only failed imports can be retried while collection is active.')
        const id = `j-demo-${++sequence}`
        const reason = 'The original clip is still inaccessible in this preview.'
        original.importState = { status: 'failed', jobId: id, reason }
        jobs.set(id, { id, status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: reason } })
        return { jobId: id }
      }
      case 'summarize': {
        const summary = state.memory.summaries.at(-1) ?? fail(422, 'INVALID_INPUT', 'The preview has no saved summary.')
        return finish({ kind: 'summary', summaryId: summary.id, sourceIds: summary.notes.flatMap((note) => note.sourceIds) })
      }
      case 'collect':
        state.collection = 'active'
        state.scope = command.scope
        state.epoch += 1
        return snapshot()
      case 'pause':
        state.collection = 'paused'
        return snapshot()
      case 'update_trip': {
        // The preview edits the name and details only; moving dates or the time zone needs the server.
        if (command.firstDate || command.lastDate || command.timezone) fail(422, 'UNSUPPORTED_COMMAND', 'Changing dates or the time zone needs a connected server.')
        if (command.applyPolicy) fail(422, 'UNSUPPORTED_COMMAND', 'Changing who can apply changes needs a connected server.')
        if (command.name !== undefined) {
          if (!command.name.trim()) fail(422, 'INVALID_INPUT', 'A trip needs a name.')
          state.trip.name = command.name.trim()
        }
        if (command.details) state.trip.details = { ...(state.trip.details ?? { cities: [], stay: null, flights: null, pace: [] }), ...command.details }
        return snapshot()
      }
      default:
        // Roles, leaving, invites, archiving and deleting belong to a trip on a server.
        return fail(422, 'UNSUPPORTED_COMMAND', 'This needs a connected server.')
    }
  }

  function command(id: string, action: SyncCommand, key: string): Promise<TripView>
  function command(id: string, action: ExitCommand, key: string): Promise<TripExit>
  function command(id: string, action: AsyncCommand, key: string): Promise<JobRef>
  async function command(id: string, action: Command, key: string): Promise<TripView | TripExit | JobRef> {
    checkTrip(id)
    const previously = seen.get(key)
    const serialized = JSON.stringify(action)
    if (previously) {
      if (previously.command !== serialized) fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used.')
      return copy(previously.result)
    }
    const result = run(action)
    seen.set(key, { command: serialized, result: copy(result) })
    return copy(result)
  }

  const stamp = (iso: string) => new Date(iso).toISOString().replaceAll('-', '').replaceAll(':', '').replace('.000', '')
  const escape = (str: string) => str.replaceAll('\\', '\\\\').replaceAll(',', '\\,').replaceAll(';', '\\;').replace(/\r?\n/g, '\\n')
  return {
    capabilities: async () => ({ ...allCapabilities }),
    me: async (): Promise<Member> => copy(actor),
    trips: async () => [{ ...copy(state.trip), memberCount: state.members.length }],
    create: async () => fail(422, 'INVALID_INPUT', 'The preview has one trip.'),
    join: async (id) => { checkTrip(id); return snapshot() },
    // The preview keeps its conversation on the device (App.tsx); there is no shared thread to read.
    chat: async (id) => { checkTrip(id); return { entries: [], hasMore: false, revision: 0 } },
    view: async (id) => { checkTrip(id); return snapshot() },
    proposal: async (id, p) => { checkTrip(id); return copy(proposal(p)) },
    job: async (id, j) => { checkTrip(id); return copy(job(j)) },
    channel: async (id) => ({ channelId: id, name: null, guildName: null, canRead: null, resolved: false, hasTrip: false, note: 'The offline demo cannot look up Discord channels.' }),
    search: async (id, query) => {
      checkTrip(id)
      return copy([café, ...state.memory.candidates.flatMap((entry) => entry.place ? [entry.place] : [])]
        .filter((place) => `${place.name} ${place.address ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())))
    },
    routes: async (id, version, _from, _to, modes) => {
      checkTrip(id)
      if (version !== current().planVersion) fail(409, 'STALE_BASE', 'This route belongs to a previous version.')
      return copy(sampleRoutes.filter((route) => route.steps.some((step) => modes.includes(step.mode))))
    },
    versions: async (id) => {
      checkTrip(id)
      return [...versions.values()].sort((a, b) => b.version - a.version).map((plan): VersionSummary => ({
        version: plan.version, ...history.get(plan.version), differences: history.get(plan.version)?.differences ?? [],
        confirmedBy: plan.version === state.accepted?.version ? [...state.accepted.confirmedBy] : [...plan.confirmedBy], current: plan.version === state.accepted?.version,
      }))
    },
    version: async (id, version) => {
      checkTrip(id)
      return copy(versions.get(version) ?? fail(404, 'NOT_FOUND', 'That accepted version is not available.'))
    },
    calendar: async (id, version) => {
      checkTrip(id)
      const plan = versions.get(version) ?? fail(404, 'NOT_FOUND', 'That accepted version is not available.')
      const events = plan.itinerary.days.flatMap((day) => [...day.stops, ...(day.split?.branches.flatMap((branch) => branch.stops) ?? [])])
        .flatMap((entry) => ['BEGIN:VEVENT', `UID:${entry.id}-v${version}@waymark.preview`, `DTSTAMP:${stamp(new Date().toISOString())}`,
          `DTSTART:${stamp(entry.start)}`, `DTEND:${stamp(entry.end)}`, `SUMMARY:${escape(candidate(entry.candidateId).label)}`, 'END:VEVENT'])
      return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Waymark//Preview//EN', ...events, 'END:VCALENDAR', ''].join('\r\n')
    },
    command,
  }
}
