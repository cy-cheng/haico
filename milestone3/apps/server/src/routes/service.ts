import type { DatabaseSync } from 'node:sqlite'
import type { Day, Mode, RouteOption, RoutesPort, Stop, TripView } from '@waymark/contracts'
import { ProviderError } from '../model/provider.js'
import { getAccepted, TripError } from '../review/service.js'
import { boundOptionId, saveRouteOptions } from './store.js'

export const allModes: readonly Mode[] = ['walk', 'rail', 'bus', 'taxi', 'bike', 'drive', 'scooter']
export const defaultModes: readonly Mode[] = ['rail', 'bus']

export type RouteService = {
  options(view: TripView, version: number, fromStopId: string, toStopId: string, modes: readonly Mode[]): Promise<RouteOption[]>
}

export function readModes(value: unknown): Mode[] {
  if (value === undefined || value === '') return [...defaultModes]
  if (typeof value !== 'string') throw new TripError(422, 'INVALID_INPUT', 'Send modes as a comma separated list.')
  const modes = [...new Set(value.split(',').map(item => item.trim()).filter(Boolean))]
  if (!modes.length || modes.some(mode => !allModes.includes(mode as Mode))) {
    throw new TripError(422, 'INVALID_INPUT', 'Choose modes from ' + allModes.join(', ') + '.')
  }
  return modes as Mode[]
}

function stopsOf(day: Day): Stop[] {
  return [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])]
}

// `routes` may be a function of the trip, so the adapter's usage is recorded against that trip.
export function createRouteService({ db, routes }: { db: DatabaseSync; routes: RoutesPort | ((tripId: string) => RoutesPort) }): RouteService {
  return {
    async options(view, version, fromStopId, toStopId, modes) {
      const plan = getAccepted(db, view, version)
      const stops = new Map(plan.itinerary.days.flatMap(day => stopsOf(day).map(stop => [stop.id, { stop, day }] as const)))
      const from = stops.get(fromStopId)
      const to = stops.get(toStopId)
      if (!from || !to || fromStopId === toStopId) throw new TripError(422, 'INVALID_INPUT', 'Choose two different stops from this version.')
      if (from.day.date !== to.day.date) throw new TripError(422, 'INVALID_INPUT', 'Both stops must be on the same day.')
      const place = (stop: Stop) => view.memory.candidates.find(candidate => candidate.id === stop.candidateId)?.place?.id
      const fromPlace = place(from.stop)
      const toPlace = place(to.stop)
      // Without a located place on both ends there is nothing to ask Google: that is no options, not an error.
      if (!fromPlace || !toPlace) return []
      const departAt = from.stop.end
      let found: RouteOption[]
      try {
        found = await (typeof routes === 'function' ? routes(view.trip.id) : routes).options(fromPlace, toPlace, departAt, modes as Mode[])
      } catch (error) {
        if (error instanceof ProviderError) throw new TripError(502, 'UPSTREAM_UNAVAILABLE', 'Routes are unavailable right now. Try again.')
        throw error
      }
      const bound = found.map(option => ({ ...option, id: boundOptionId(version, fromStopId, toStopId, departAt, option.id) }))
      saveRouteOptions(db, view.trip.id, { version, fromStopId, toStopId, departAt, options: bound })
      return bound
    },
  }
}
