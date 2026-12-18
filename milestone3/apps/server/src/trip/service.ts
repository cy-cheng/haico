import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  AcceptedPlan, Actor, AsyncCommand, ChatPage, Command, ExitCommand, Job, JobRef, NewTrip, Outcome, Proposal, Source, SyncCommand, TripExit, TripInfo, TripPort, TripView,
  VersionSummary,
  RoutesPort,
} from '@waymark/contracts'
import { findMember } from '../auth/store.js'
import type { ChannelAccess } from '../auth/discord.js'
import { readTrip, saveTrip, transaction } from '../db/index.js'
import type { JobQueue } from '../jobs/queue.js'
import { toCalendar } from '../review/calendar.js'
import type { FactsLookup } from '../planner/facts.js'
import { getJob, prefetchManualFacts, prefetchManualTravel, runManualJob, type ManualPlanCommand } from '../review/manual-jobs.js'
import { getAccepted, getProposal, listVersions, memberTrip, pendingProposal, requireBase, runCommand, runExit, TripError } from '../review/service.js'
import { localDate } from '../planner/time.js'
import { appendChat, listChat, planSteps, type NewChatEntry } from '../chat/index.js'
import { createTrip, joinTrip } from './lifecycle.js'
import { refuseWhenArchived } from './admin.js'
import { planRequestText } from './request-text.js'
import { presentView, tripSummary } from './roles.js'

// Job kinds for the commands that run in the background. A module that serves one registers a handler under the same name.
export type JobKind = 'plan.draft' | 'plan.revise' | 'summarize' | 'retry_import' | 'answer' | 'suggest' | 'set_travel'
export type BackgroundCommand = Exclude<AsyncCommand, { kind: 'plan'; request: { kind: 'manual' } }>
export type PlanCommand = Extract<AsyncCommand, { kind: 'plan' }>

export function jobKind(command: BackgroundCommand): JobKind {
  return command.kind === 'plan' ? (command.request.kind === 'draft' ? 'plan.draft' : 'plan.revise') : command.kind
}

// Trips that are still ahead or under way come first, soonest start first; finished trips follow, the most recently finished first; archived trips
// come last, in the same order as finished ones. "Today" is the date in each trip's own time zone, and a trip is over once its last date is before it.
export function orderTrips(trips: TripInfo[], nowMs: number): TripInfo[] {
  const instant = new Date(nowMs).toISOString()
  const over = (trip: TripInfo) => trip.lastDate < localDate(instant, trip.timezone)
  const by = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
  const tie = (a: TripInfo, b: TripInfo) => by(a.name, b.name) || by(a.id, b.id)
  const order = (group: TripInfo[]) => [...group.filter(trip => !over(trip))].sort((a, b) => by(a.firstDate, b.firstDate) || by(a.lastDate, b.lastDate) || tie(a, b))
    .concat([...group.filter(over)].sort((a, b) => by(b.lastDate, a.lastDate) || by(b.firstDate, a.firstDate) || tie(a, b)))
  return [...order(trips.filter(trip => !trip.archived)), ...order(trips.filter(trip => trip.archived))]
}

export type RequestMeta = { requestSourceId: string | null }

export type LocalTripPort = Pick<TripPort, 'list' | 'forChannel' | 'create' | 'join' | 'view' | 'proposal' | 'job' | 'calendar' | 'run'> & {
  // The shared AI chat, newest last (GET /trips/{t}/chat). `before` is an entry id.
  chat(actor: Actor, tripId: string, options?: { before?: number; limit?: number }): Promise<ChatPage>
  acceptedVersion(actor: Actor, tripId: string, version: number): Promise<AcceptedPlan>
  // Every stored accepted version, newest first (GET /trips/{t}/versions).
  versions(actor: Actor, tripId: string): Promise<VersionSummary[]>
}

export type TripServiceDeps = {
  db: DatabaseSync; queue: JobQueue; channelAccess: ChannelAccess; now?: () => number
  // Looks up opening hours for the places a manual change adds or moves, so they can come back as proposal warnings. Without it manual changes
  // get no hours check. Takes the trip so the call is recorded against it.
  facts?: (tripId: string) => FactsLookup | undefined
  // Routes for the legs a manual change makes, in the trip's travel mode. Without it those legs stay blank until a member picks a way.
  routes?: (tripId: string) => RoutesPort | undefined
}

function person(db: DatabaseSync, memberId: string) {
  const member = findMember(db, memberId)
  if (!member) throw new TripError(403, 'FORBIDDEN', 'Sign in with Discord to use trips.')
  return member
}

// The in-process implementation of the parts of TripPort that exist today. Every method checks membership itself.
export function createTripService({ db, queue, channelAccess, now = Date.now, facts, routes }: TripServiceDeps): LocalTripPort {
  // What a member's request says, as the planner reads it and the app shows it as a source: their own words, never the command's JSON.
  function requestText(view: TripView, command: BackgroundCommand): string {
    if (command.kind === 'plan') return command.request.kind === 'manual' ? '' : planRequestText(view, command.request)
    if (command.kind === 'answer') {
      if (command.text?.trim()) return command.text.trim()
      const row = db.prepare('SELECT result FROM job_queue WHERE trip_id = ? AND id = ?').get(view.trip.id, command.jobId)
      const clarify = row?.result ? JSON.parse(String(row.result)) as Extract<Outcome, { kind: 'clarify' }> : null
      return clarify?.options?.find(option => option.id === command.optionId)?.label ?? 'Picked an option'
    }
    return ''
  }

  function requestSource(view: TripView, memberId: string, command: BackgroundCommand, discordSource?: Source): string | null {
    if (command.kind === 'suggest') {
      // From Discord the member's message is the source of the places found; from the app the job writes a short one itself.
      if (!discordSource) return null
      view.memory.sources.push(discordSource)
      return discordSource.id
    }
    if (command.kind !== 'plan' && command.kind !== 'answer') return null
    if (discordSource) {
      view.memory.sources.push(discordSource)
      return discordSource.id
    }
    const source: Source = {
      id: randomUUID(), origin: 'app', authorId: memberId, at: new Date().toISOString(), url: null, text: requestText(view, command),
    }
    view.memory.sources.push(source)
    return source.id
  }

  // What the chat shows for a request that has just been accepted: the member's message or pick, then the progress line.
  function requestEntries(view: TripView, memberId: string, command: BackgroundCommand, jobId: string): NewChatEntry[] {
    let root: PlanCommand | null = null
    let answers: string | undefined
    let clarify: Extract<Outcome, { kind: 'clarify' }> | null = null
    if (command.kind === 'set_travel') {
      const label = { transit: 'public transport', drive: 'car', scooter: 'scooter', walk: 'walking', bike: 'bike' }[command.travel]
      return [
        { kind: 'message', memberId, jobId, text: `Travel by ${label} for the whole trip.` },
        { kind: 'status', jobId, state: 'working', steps: ['Switching every leg', 'Working out travel times'] },
      ]
    }
    if (command.kind === 'suggest') {
      return [
        { kind: 'message', memberId, jobId, text: command.text?.trim() || 'Suggest places for this trip.', ...(command.date && { context: { date: command.date } }) },
        { kind: 'status', jobId, state: 'working', steps: ['Searching the web for places', 'Finding them on Google Maps', 'Adding them as suggestions'] },
      ]
    }
    if (command.kind === 'plan' && command.request.kind !== 'manual') root = command
    else if (command.kind === 'answer') {
      const row = db.prepare('SELECT payload, result FROM job_queue WHERE trip_id = ? AND id = ?').get(view.trip.id, command.jobId)
      if (row) {
        root = JSON.parse(String(row.payload)) as PlanCommand
        clarify = row.result ? JSON.parse(String(row.result)) as Extract<Outcome, { kind: 'clarify' }> : null
        answers = command.jobId
      }
    }
    if (!root) return []
    const context = root.request.kind === 'manual' ? undefined : root.request.context
    const asking = { memberId, jobId, ...(context && { context }), ...(answers && { answers }) }
    let first: NewChatEntry
    if (command.kind === 'answer' && command.optionId !== undefined) {
      first = { kind: 'pick', ...asking, optionId: command.optionId, label: clarify?.options?.find(option => option.id === command.optionId)?.label ?? command.optionId }
    } else if (command.kind === 'answer') {
      first = { kind: 'message', ...asking, text: command.text ?? '' }
    } else if (context?.selectedOption) {
      const option = context.selectedOption
      const label = view.memory.summaries.find(item => item.id === option.summaryId)?.poll?.options.find(item => item.id === option.optionId)?.label
      first = { kind: 'pick', ...asking, optionId: option.optionId, label: label ?? option.optionId }
    } else {
      first = { kind: 'message', ...asking, text: root.request.kind !== 'manual' && root.request.instruction ? root.request.instruction : 'Plan the whole trip.' }
    }
    return [first, { kind: 'status', jobId, state: 'working', steps: planSteps(view, root) }]
  }

  function background(memberId: string, tripId: string, command: BackgroundCommand, key: string, discordSource?: Source): JobRef {
    // Fail before anything is stored: an archived trip first (whatever is served), then a command no module serves.
    refuseWhenArchived(memberTrip(db, tripId, memberId), command.kind)
    if (!queue.has(jobKind(command))) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This command is not available on this server yet.')
    return transaction(db, () => {
      refuseWhenArchived(memberTrip(db, tripId, memberId), command.kind)
      const accepted: { view: TripView | null } = { view: null }
      const ref = queue.enqueue<BackgroundCommand, RequestMeta>({
        tripId, memberId, kind: jobKind(command), payload: command, key,
        beforeInsert: () => {
          // Runs only for a new job, so a retried key does not add a second request source.
          const view = memberTrip(db, tripId, memberId)
          if (command.kind === 'plan') {
            requireBase(view, command.base)
            if (command.replacesProposalId) {
              const replaced = pendingProposal(db, view, command.replacesProposalId)
              requireBase(view, replaced.base)
            }
          }
          // The progress line counts what the trip had before this request added its own message.
          accepted.view = { ...view, memory: { ...view.memory, sources: [...view.memory.sources] } }
          const requestSourceId = requestSource(view, memberId, command, discordSource)
          if (requestSourceId) saveTrip(db, view)
          return { requestSourceId }
        },
      })
      // The job's id exists only now. A retried key finds its job already stored and writes nothing.
      if (accepted.view) for (const entry of requestEntries(accepted.view, memberId, command, ref.jobId)) appendChat(db, tripId, entry, now)
      return ref
    })
  }

  const service: LocalTripPort = {
    async list(actor) {
      const rows = db.prepare(`SELECT json_extract(snapshot, '$.trip') AS info, json_array_length(snapshot, '$.members') AS members FROM trips
        WHERE EXISTS (SELECT 1 FROM json_each(snapshot, '$.members') AS member WHERE json_extract(member.value, '$.id') = ?)`)
        .all(actor.memberId).map(row => ({ ...tripSummary(JSON.parse(String(row.info)) as TripInfo), memberCount: Number(row.members) }))
      return orderTrips(rows, now())
    },
    async forChannel(_actor, channelId) {
      const row = db.prepare('SELECT id FROM trips WHERE channel_id = ?').get(channelId)
      return row ? tripSummary(readTrip(db, String(row.id))!.trip) : null
    },
    async create(actor, input: NewTrip, key) {
      return createTrip(db, channelAccess, person(db, actor.memberId), input, key)
    },
    async join(actor, tripId, key, invite) {
      return presentView(db, await joinTrip(db, channelAccess, person(db, actor.memberId), tripId, key, invite))
    },
    async view(actor, tripId) {
      return presentView(db, memberTrip(db, tripId, actor.memberId))
    },
    async chat(actor, tripId, options) {
      memberTrip(db, tripId, actor.memberId)
      return listChat(db, tripId, options)
    },
    async proposal(actor, tripId, proposalId): Promise<Proposal> {
      return getProposal(db, memberTrip(db, tripId, actor.memberId), proposalId)
    },
    async job(actor, tripId, jobId): Promise<Job> {
      const view = memberTrip(db, tripId, actor.memberId)
      let manual: Job | null = null
      try {
        manual = getJob(db, view, jobId)
      } catch (error) {
        if (!(error instanceof TripError) || error.status !== 404) throw error
      }
      const job = manual ?? queue.get(tripId, jobId)
      if (!job) throw new TripError(404, 'NOT_FOUND', 'Job not found.')
      return job
    },
    async calendar(actor, tripId, version) {
      const view = memberTrip(db, tripId, actor.memberId)
      return toCalendar(view, getAccepted(db, view, version))
    },
    async acceptedVersion(actor, tripId, version) {
      return getAccepted(db, memberTrip(db, tripId, actor.memberId), version)
    },
    async versions(actor, tripId) {
      return listVersions(db, memberTrip(db, tripId, actor.memberId))
    },
    run: (async (actor: Actor, tripId: string, command: Command | ManualPlanCommand, key: string, discordSource?: Source) => {
      if (command.kind === 'plan' && command.request.kind === 'manual') {
        const lookup = facts?.(tripId)
        const hours = lookup ? await prefetchManualFacts(db, tripId, actor.memberId, key, command as ManualPlanCommand, lookup, now()) : undefined
        const ways = routes?.(tripId)
        const travel = ways ? await prefetchManualTravel(db, tripId, actor.memberId, key, command as ManualPlanCommand, ways) : undefined
        return runManualJob(db, tripId, actor.memberId, key, command as ManualPlanCommand, hours, travel)
      }
      if (['plan', 'summarize', 'retry_import', 'answer', 'suggest', 'set_travel'].includes(command.kind)) {
        return background(actor.memberId, tripId, command as BackgroundCommand, key, discordSource)
      }
      if (command.kind === 'leave_trip' || command.kind === 'delete_trip') {
        return runExit(db, tripId, actor.memberId, key, command as ExitCommand, queue) as TripExit
      }
      return presentView(db, runCommand(db, tripId, actor.memberId, key, command as SyncCommand, queue))
    }) as LocalTripPort['run'],
    // Not implemented here: searchPlaces, routeOptions and onMessage belong to later work packages.
  } as LocalTripPort
  return service
}
