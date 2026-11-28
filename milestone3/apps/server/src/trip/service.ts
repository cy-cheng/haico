import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  AcceptedPlan, Actor, AsyncCommand, Command, Job, JobRef, NewTrip, Proposal, Source, SyncCommand, TripInfo, TripPort, TripView,
} from '@waymark/contracts'
import { findMember } from '../auth/store.js'
import type { ChannelAccess } from '../auth/discord.js'
import { readTrip, saveTrip, transaction } from '../db/index.js'
import type { JobQueue } from '../jobs/queue.js'
import { toCalendar } from '../review/calendar.js'
import { getJob, runManualJob, type ManualPlanCommand } from '../review/manual-jobs.js'
import { getAccepted, getProposal, memberTrip, pendingProposal, requireBase, runCommand, TripError } from '../review/service.js'
import { createTrip, joinTrip } from './lifecycle.js'

// Job kinds for the commands that run in the background. A module that serves one registers a handler under the same name.
export type JobKind = 'plan.draft' | 'plan.revise' | 'summarize' | 'retry_import' | 'answer'
export type BackgroundCommand = Exclude<AsyncCommand, { kind: 'plan'; request: { kind: 'manual' } }>
export type PlanCommand = Extract<AsyncCommand, { kind: 'plan' }>

export function jobKind(command: BackgroundCommand): JobKind {
  return command.kind === 'plan' ? (command.request.kind === 'draft' ? 'plan.draft' : 'plan.revise') : command.kind
}

export type RequestMeta = { requestSourceId: string | null }

export type LocalTripPort = Pick<TripPort, 'list' | 'forChannel' | 'create' | 'join' | 'view' | 'proposal' | 'job' | 'calendar' | 'run'> & {
  acceptedVersion(actor: Actor, tripId: string, version: number): Promise<AcceptedPlan>
}

export type TripServiceDeps = { db: DatabaseSync; queue: JobQueue; channelAccess: ChannelAccess }

function person(db: DatabaseSync, memberId: string) {
  const member = findMember(db, memberId)
  if (!member) throw new TripError(403, 'FORBIDDEN', 'Sign in with Discord to use trips.')
  return member
}

// The in-process implementation of the parts of TripPort that exist today. Every method checks membership itself.
export function createTripService({ db, queue, channelAccess }: TripServiceDeps): LocalTripPort {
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
      return db.prepare(`SELECT json_extract(snapshot, '$.trip') AS info FROM trips WHERE EXISTS (
        SELECT 1 FROM json_each(snapshot, '$.members') AS member WHERE json_extract(member.value, '$.id') = ?) ORDER BY id`)
        .all(actor.memberId).map(row => JSON.parse(String(row.info)) as TripInfo)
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
    run: (async (actor: Actor, tripId: string, command: Command | ManualPlanCommand, key: string, discordSource?: Source) => {
      if (command.kind === 'plan' && command.request.kind === 'manual') {
        return runManualJob(db, tripId, actor.memberId, key, command as ManualPlanCommand)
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
