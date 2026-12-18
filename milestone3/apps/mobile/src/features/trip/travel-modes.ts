import type { Mode, TravelMode } from '@waymark/contracts'

// The modes the filter starts with: the trip's own way of getting around (Manage → Trip details), so a road trip opens on driving.
export const startModes = (travel: TravelMode | undefined): Mode[] =>
  travel === 'drive' ? ['drive'] : travel === 'walk' ? ['walk'] : travel === 'bike' ? ['bike'] : ['rail', 'bus']
/** The trip-wide travel mode a filter stands for, or null when it mixes modes (e.g. rail and bike) and so names none. */
export function travelOfModes(modes: readonly Mode[]): TravelMode | null {
  const set = new Set(modes)
  if (set.size === 1 && (set.has('drive') || set.has('walk') || set.has('bike'))) return [...set][0] as TravelMode
  if ((set.has('rail') || set.has('bus')) && [...set].every((mode) => mode === 'rail' || mode === 'bus' || mode === 'walk')) return 'transit'
  return null
}

