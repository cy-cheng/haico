import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  AcceptedPlan, Actor, AsyncCommand, Command, Job, JobRef, NewTrip, Proposal, Source, SyncCommand, TripInfo, TripPort, TripView, VersionSummary,
} from '@waymark/contracts'
import { findMember } from '../auth/store.js'
import type { ChannelAccess } from '../auth/discord.js'
import { readTrip, saveTrip, transaction } from '../db/index.js'
import type { JobQueue } from '../jobs/queue.js'
import { toCalendar } from '../review/calendar.js'
import type { FactsLookup } from '../planner/facts.js'
import { getJob, prefetchManualFacts, runManualJob, type ManualPlanCommand } from '../review/manual-jobs.js'
import { getAccepted, getProposal, listVersions, memberTrip, pendingProposal, requireBase, runCommand, TripError } from '../review/service.js'
import { localDate } from '../planner/time.js'
import { createTrip, joinTrip } from './lifecycle.js'

// Job kinds for the commands that run in the background. A module that serves one registers a handler under the same name.
export type JobKind = 'plan.draft' | 'plan.revise' | 'summarize' | 'retry_import' | 'answer'
export type BackgroundCommand = Exclude<AsyncCommand, { kind: 'plan'; request: { kind: 'manual' } }>
export type PlanCommand = Extract<AsyncCommand, { kind: 'plan' }>

export function jobKind(command: BackgroundCommand): JobKind {
  return command.kind === 'plan' ? (command.request.kind === 'draft' ? 'plan.draft' : 'plan.revise') : command.kind
}

// Trips that are still ahead or under way come first, soonest start first; finished trips follow, the most recently finished first.
// "Today" is the date in each trip's own time zone, and a trip is over once its last date is before it.
export function orderTrips(trips: TripInfo[], nowMs: number): TripInfo[] {
  const instant = new Date(nowMs).toISOString()
  const over = (trip: TripInfo) => trip.lastDate < localDate(instant, trip.timezone)
  const by = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
  const tie = (a: TripInfo, b: TripInfo) => by(a.name, b.name) || by(a.id, b.id)
  return [...trips.filter(trip => !over(trip))].sort((a, b) => by(a.firstDate, b.firstDate) || by(a.lastDate, b.lastDate) || tie(a, b))
    .concat([...trips.filter(over)].sort((a, b) => by(b.lastDate, a.lastDate) || by(b.firstDate, a.firstDate) || tie(a, b)))
}

export type RequestMeta = { requestSourceId: string | null }

export type LocalTripPort = Pick<TripPort, 'list' | 'forChannel' | 'create' | 'join' | 'view' | 'proposal' | 'job' | 'calendar' | 'run'> & {
  acceptedVersion(actor: Actor, tripId: string, version: number): Promise<AcceptedPlan>
  // Every stored accepted version, newest first (GET /trips/{t}/versions).
  versions(actor: Actor, tripId: string): Promise<VersionSummary[]>
}

export type TripServiceDeps = {
  db: DatabaseSync; queue: JobQueue; channelAccess: ChannelAccess; now?: () => number
  // Looks up opening hours for the places a manual change adds or moves, so they can come back as proposal warnings. Without it manual changes
  // get no hours check. Takes the trip so the call is recorded against it.
  facts?: (tripId: string) => FactsLookup | undefined
}

function person(db: DatabaseSync, memberId: string) {
  const member = findMember(db, memberId)
  if (!member) throw new TripError(403, 'FORBIDDEN', 'Sign in with Discord to use trips.')
  return member
}

// The in-process implementation of the parts of TripPort that exist today. Every method checks membership itself.
export function createTripService({ db, queue, channelAccess, now = Date.now, facts }: TripServiceDeps): LocalTripPort {
  function requestSource(view: TripView, memberId: string, command: BackgroundCommand, discordSource?: Source): string | null {
    if (command.kind !== 'plan' && command.kind !== 'answer') return null
    if (discordSource) {
      view.memory.sources.push(discordSource)
      return discordSource.id
    }
    const source: Source = {
      id: randomUUID(), origin: 'app', authorId: memberId, at: new Date().toISOString(), url: null,
      text: command.kind === 'plan' ? JSON.stringify(command.request) : command.text ?? JSON.stringify({ optionId: command.optionId }),
    }
    view.memory.sources.push(source)
    return source.id
  }

  function background(memberId: string, tripId: string, command: BackgroundCommand, key: string, discordSource?: Source): JobRef {
    // Fail before anything is stored when no module serves this command.
    if (!queue.has(jobKind(command))) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This command is not available on this server yet.')
    return transaction(db, () => {
      memberTrip(db, tripId, memberId)
      return queue.enqueue<BackgroundCommand, RequestMeta>({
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
          const requestSourceId = requestSource(view, memberId, command, discordSource)
          if (requestSourceId) saveTrip(db, view)
          return { requestSourceId }
        },
      })
    })
  }

  const service: LocalTripPort = {
    async list(actor) {
      const rows = db.prepare(`SELECT json_extract(snapshot, '$.trip') AS info, json_array_length(snapshot, '$.members') AS members FROM trips
        WHERE EXISTS (SELECT 1 FROM json_each(snapshot, '$.members') AS member WHERE json_extract(member.value, '$.id') = ?)`)
        .all(actor.memberId).map(row => ({ ...JSON.parse(String(row.info)) as TripInfo, memberCount: Number(row.members) }))
      return orderTrips(rows, now())
    },
    async forChannel(_actor, channelId) {
      const row = db.prepare('SELECT id FROM trips WHERE channel_id = ?').get(channelId)
      return row ? readTrip(db, String(row.id))!.trip : null
    },
    async create(actor, input: NewTrip, key) {
      return createTrip(db, channelAccess, person(db, actor.memberId), input, key)
    },
    async join(actor, tripId, key) {
      return joinTrip(db, channelAccess, person(db, actor.memberId), tripId, key)
    },
    async view(actor, tripId) {
      return memberTrip(db, tripId, actor.memberId)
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
        return runManualJob(db, tripId, actor.memberId, key, command as ManualPlanCommand, hours)
      }
      if (['plan', 'summarize', 'retry_import', 'answer'].includes(command.kind)) {
        return background(actor.memberId, tripId, command as BackgroundCommand, key, discordSource)
      }
      return runCommand(db, tripId, actor.memberId, key, command as SyncCommand, queue)
    }) as LocalTripPort['run'],
    // Not implemented here: searchPlaces, routeOptions and onMessage belong to later work packages.
  } as LocalTripPort
  return service
}
