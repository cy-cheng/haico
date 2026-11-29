import type { TripInfo } from '@waymark/contracts'
import type { TripView } from '@waymark/contracts'
import type { KeyValue } from './auth'
import { utcOffsetMinutes } from '../ui/timezones'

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
 * Upcoming and current trips first (earliest start first), then finished ones (latest end first), then archived ones. The server sends this order already;
 * the app applies it again because trips it adds itself (a new one, a link to one not yet listed) are appended.
 */
export function orderTrips(trips: readonly TripInfo[], now: number): TripInfo[] {
  const order = (a: TripInfo, b: TripInfo) => {
    // Archived trips go last, however their dates fall.
    if (!!a.archived !== !!b.archived) return a.archived ? 1 : -1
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

/**
 * The day a trip opens on: today (in the trip's time zone) when it falls within the trip, else the first day, which is also right before
 * the trip starts and after it ends. Pass the trip's own dates, so a trip that moved opens on its new first day.
 */
export function initialDay(trip: Pick<TripInfo, 'firstDate' | 'lastDate' | 'timezone'>, now: number): string {
  const today = todayIn(trip.timezone, now)
  return today >= trip.firstDate && today <= trip.lastDate ? today : trip.firstDate
}

/** The device's time zone, or null when the runtime will not say. */
export function deviceTimeZone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null } catch { return null }
}

/**
 * "Times in Asia/Taipei": shown when the device's clock runs differently from the trip's, so a stop at 14:00 is not read as 14:00 at home.
 * Two zones count as the same when their offsets agree now and on the trip's first day (Asia/Calcutta and Asia/Kolkata, or Taipei and
 * Singapore, show nothing). An unknown device zone shows nothing.
 */
export function timeZoneNote(trip: Pick<TripInfo, 'firstDate' | 'timezone'>, device: string | null, now: number): string | null {
  if (!device || device === trip.timezone) return null
  const start = Date.parse(`${trip.firstDate}T12:00:00Z`)
  const offsets = [now, start].map((at) => [utcOffsetMinutes(trip.timezone, at), utcOffsetMinutes(device, at)] as const)
  if (offsets.some((pair) => pair[0] === null || pair[1] === null)) return null
  return offsets.every(([there, here]) => there === here) ? null : `Times in ${trip.timezone}`
}

/** What the Trip tab asks for attention to: proposals waiting for a decision, and an accepted plan the person has not confirmed yet. */
export function reviewCues(view: Pick<TripView, 'pending' | 'accepted' | 'members' | 'trip'>, actor: string, now: number): { pending: number; confirm: boolean } {
  const pending = view.pending.filter((proposal) => proposal.status === 'pending').length
  const accepted = view.accepted
  const confirm = !!accepted && view.members.some((member) => member.id === actor) && !accepted.confirmedBy.includes(actor)
    && !isPastTrip(view.trip, now) && accepted.itinerary.days.some((day) => day.stops.length > 0 || !!day.split)
  return { pending, confirm }
}
