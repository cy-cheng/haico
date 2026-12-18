import type { Day, Leg, Mode, RouteOption, TravelMode } from '@waymark/contracts'

// The ways a leg can be travelled, as the Transport screen lists them: each is one trip-wide travel mode, so "use for the whole trip" is one tap.
export type Way = TravelMode
export const ways: readonly { way: Way; label: string; icon: Mode | 'transit' }[] = [
  { way: 'walk', label: 'Walk', icon: 'walk' },
  { way: 'transit', label: 'Public transport', icon: 'rail' },
  { way: 'scooter', label: 'Scooter', icon: 'scooter' },
  { way: 'drive', label: 'Car', icon: 'drive' },
  { way: 'bike', label: 'Bike', icon: 'bike' },
]
/** Every Routes mode the screen asks for at once (taxi has no Google route). */
export const allWayModes: Mode[] = ['walk', 'rail', 'bus', 'scooter', 'drive', 'bike']

/** Which way a route is: walking only, public transport when a train or bus is in it, else what moves the group. */
export function wayOf(option: Pick<RouteOption, 'steps'>): Way {
  const modes = option.steps.map((step) => step.mode)
  if (modes.includes('rail') || modes.includes('bus')) return 'transit'
  const moving = modes.find((mode) => mode !== 'walk')
  return moving === 'scooter' ? 'scooter' : moving === 'bike' ? 'bike' : moving === 'drive' || moving === 'taxi' ? 'drive' : 'walk'
}

/** The way a leg is travelled now: its route's, or the mode it is shown with before it has one. */
export function legWay(leg: Pick<Leg, 'mode' | 'route'> | null | undefined): Way | null {
  if (!leg) return null
  if (leg.route?.steps.length) return wayOf(leg.route)
  return leg.mode === 'rail' || leg.mode === 'bus' || leg.mode === 'transit' ? 'transit' : leg.mode === 'taxi' ? 'drive' : leg.mode
}

/** The options grouped by way, fastest first in each, in the order of `ways`. Ways with no option are left out. */
export function groupByWay(options: readonly RouteOption[]): { way: Way; options: RouteOption[] }[] {
  const fastest = (a: RouteOption, b: RouteOption) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity)
  return ways.map(({ way }) => ({ way, options: options.filter((option) => wayOf(option) === way).sort(fastest) }))
    .filter((group) => group.options.length > 0)
}

export const wayLabel = (way: Way) => ways.find((item) => item.way === way)?.label ?? way
export const wayIcon = (way: Way) => ways.find((item) => item.way === way)?.icon ?? 'rail'
/** Google Maps' travelmode for a way (it has no scooter mode: two-wheelers are shown as driving). */
export const mapsMode = (way: Way | null) => way === 'drive' || way === 'scooter' ? 'driving' : way === 'walk' ? 'walking' : way === 'bike' ? 'bicycling' : 'transit'

/** The leg between two stops of an itinerary, on any day and in either group of a split day. */
export function legOf(itinerary: { days: readonly Day[] } | null | undefined, fromStopId: string, toStopId: string): Leg | null {
  for (const day of itinerary?.days ?? []) {
    for (const leg of [...day.legs, ...(day.split?.branches.flatMap((branch) => branch.legs) ?? [])]) {
      if (leg.fromStopId === fromStopId && leg.toStopId === toStopId) return leg
    }
  }
  return null
}
