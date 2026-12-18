import type { DatabaseSync } from 'node:sqlite'
import type { Itinerary, Outcome, RoutesPort, TravelMode } from '@waymark/contracts'
import { appendChat } from '../chat/index.js'
import { readTrip, saveTrip } from '../db/index.js'
import { canonical } from '../jobs/canonical.js'
import { JobFailure, type JobContext, type JobHandler } from '../jobs/queue.js'
import { travelModes } from '../trip/lifecycle.js'
import { archiveAccepted, TripError } from '../review/service.js'
import { refuseWhenArchived } from '../trip/admin.js'
import { membersLanguage } from './language.js'
import { estimateTravel, tripTravel } from './travel.js'

// `set_travel`: the group changes how it gets around once, and every leg follows (user study: a road trip had to be switched to the car
// leg by leg, and each leg's transport filter forgot the choice made on the last one). Only leg modes and times change, never a stop, so
// the accepted version and its confirmations stay as they are.

export type TravelPayload = { kind: 'set_travel'; travel: TravelMode }

const names: Record<TravelMode, { en: string; zh: string }> = {
  transit: { en: 'public transport', zh: '大眾運輸' }, drive: { en: 'car', zh: '開車' }, scooter: { en: 'scooter', zh: '騎機車' }, walk: { en: 'walking', zh: '走路' }, bike: { en: 'bike', zh: '腳踏車' },
}

export function travelHandler(deps: { db: DatabaseSync; routes?: (tripId: string, jobId: string) => RoutesPort | undefined }): JobHandler<TravelPayload> {
  const { db } = deps
  return {
    maxAttempts: 1, timeoutMs: 180_000,
    validate({ db: tx, tripId, payload }) {
      const view = readTrip(tx, tripId)
      if (!view) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
      if (!travelModes.includes(payload.travel)) throw new TripError(422, 'INVALID_INPUT', 'Choose transit, drive, scooter, walk or bike.')
    },
    async run(ctx: JobContext<TravelPayload>): Promise<Outcome> {
      const { job, signal } = ctx
      const view = readTrip(db, job.tripId)
      if (!view) throw new JobFailure('NOT_FOUND', 'Trip not found.')
      const travel = job.payload.travel
      const routes = deps.routes?.(job.tripId, job.id)
      const language = membersLanguage({ instruction: null }, view.memory.sources, view.trip.timezone)
      // Each itinerary is timed on a copy, from the trip as it was read; the write below only takes copies whose original is unchanged.
      const retime = async (itinerary: Itinerary) => {
        const copy = structuredClone(itinerary)
        const warnings = await estimateTravel(view, null, copy, routes, signal, language, travel, true)
        return { original: canonical(itinerary), copy, warnings }
      }
      const accepted = view.accepted ? await retime(view.accepted.itinerary) : null
      const pending = new Map<string, Awaited<ReturnType<typeof retime>>>()
      for (const proposal of view.pending) pending.set(proposal.id, await retime(proposal.preview))
      signal.throwIfAborted()

      return ctx.commit((): Outcome => {
        const current = readTrip(db, job.tripId)
        if (!current) throw new JobFailure('NOT_FOUND', 'Trip not found.')
        refuseWhenArchived(current, 'set_travel')
        const was = tripTravel(current)
        current.trip = { ...current.trip, details: { cities: [], stay: null, flights: null, pace: [], ...current.trip.details, transport: travel } }
        let timed = 0
        let legs = 0
        const count = (itinerary: Itinerary) => {
          for (const day of itinerary.days) for (const leg of [...day.legs, ...(day.split?.branches.flatMap(branch => branch.legs) ?? [])]) {
            legs++
            if (leg.minutes !== null || leg.route) timed++
          }
        }
        if (current.accepted && accepted && canonical(current.accepted.itinerary) === accepted.original) {
          current.accepted = { ...current.accepted, itinerary: accepted.copy }
          archiveAccepted(db, current)
          count(accepted.copy)
        }
        for (const proposal of current.pending) {
          const done = pending.get(proposal.id)
          if (done && canonical(proposal.preview) === done.original) proposal.preview = done.copy
        }
        saveTrip(db, current)
        const zh = language.name.includes('Chinese')
        const mode = zh ? names[travel].zh : names[travel].en
        const lead = zh
          ? `整趟行程改用${mode}移動${was === travel ? '（原本就是）' : ''}。` + (legs ? `${legs} 段交通裡有 ${timed} 段已重新估好時間。` : '')
          : `The whole trip now travels by ${mode}.` + (legs ? ` ${timed} of ${legs} travel times were worked out again.` : '')
        const notes = [lead, ...(accepted?.warnings ?? []).map(warning => warning.message)].slice(0, 6)
        const title = zh ? `整趟改用${mode}` : `Travel by ${mode} for the whole trip`
        appendChat(db, job.tripId, { kind: 'answer', jobId: job.id, notes, title })
        return { kind: 'answer', notes, title }
      })
    },
  }
}
