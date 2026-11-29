import type { TripInfo } from '@waymark/contracts'
import type { KeyValue } from './auth'

// The trip list: which trips are over, how the picker describes each, and which trip opens on launch.

/** Today's date (YYYY-MM-DD) in a time zone. An unknown zone falls back to UTC. */
export function todayIn(timeZone: string, now: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
  } catch {
    return new Date(now).toISOString().slice(0, 10)
  }
}

/** A trip is past once its last day is over in its own time zone. */
export const isPastTrip = (trip: Pick<TripInfo, 'lastDate' | 'timezone'>, now: number) => trip.lastDate < todayIn(trip.timezone, now)

/**
 * Upcoming and current trips first (earliest start first), then finished ones (latest end first). The server sends this order already;
 * the app applies it again because trips it adds itself (a new one, a link to one not yet listed) are appended.
 */
export function orderTrips(trips: readonly TripInfo[], now: number): TripInfo[] {
  const order = (a: TripInfo, b: TripInfo) => {
    const pastA = isPastTrip(a, now)
    const pastB = isPastTrip(b, now)
    if (pastA !== pastB) return pastA ? 1 : -1
    if (pastA) return b.lastDate.localeCompare(a.lastDate) || b.firstDate.localeCompare(a.firstDate) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
    return a.firstDate.localeCompare(b.firstDate) || a.lastDate.localeCompare(b.lastDate) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  }
  return [...trips].sort(order)
}

/** "3 members · #taipei-trip": what the picker and the sidebar show under a trip's name. Parts that are unknown are left out. */
export function tripMeta(trip: Pick<TripInfo, 'memberCount' | 'channelName'>): string {
  return [
    trip.memberCount ? `${trip.memberCount} ${trip.memberCount === 1 ? 'member' : 'members'}` : '',
    trip.channelName ? `#${trip.channelName}` : '',
  ].filter(Boolean).join(' · ')
}

/** Where to open: a requested trip, else the last one opened (if it is still in the list), else the first in the list. */
export function pickInitialTrip(trips: readonly Pick<TripInfo, 'id'>[], lastOpened: string | null | undefined): string | undefined {
  return lastOpened && trips.some((trip) => trip.id === lastOpened) ? lastOpened : trips[0]?.id
}

const lastTripKey = 'waymark.lastTrip'
export async function loadLastTrip(store: KeyValue): Promise<string | null> {
  try {
    const value = await store.get(lastTripKey)
    return value && /^[A-Za-z0-9_.:-]{1,128}$/.test(value) ? value : null
  } catch {
    return null
  }
}
export const saveLastTrip = (store: KeyValue, id: string) => store.set(lastTripKey, id).catch(() => undefined)
export const clearLastTrip = (store: KeyValue) => store.remove(lastTripKey).catch(() => undefined)
