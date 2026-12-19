import type { NightStay, TripInfo, TripPatch, TripPoint, TripView } from '@waymark/contracts'
import { RequestError } from '../../platform/api'
import { addDays, daysBetween, tripLength } from './dates'
import { parseTripForm, type TripForm } from './create-trip'

// Editing a trip's settings (the `update_trip` command), kept free of React so tests can run it. The server decides what is allowed
// (apps/server/src/trip/update.ts); this builds the smallest patch, says what will happen and puts refusals in plain words.

const joined = (items: readonly string[]) => items.join(', ')

/** The edit form's starting values: what the trip has now. */
export function formFromTrip(trip: TripInfo): TripForm {
  return {
    name: trip.name, firstDate: trip.firstDate, lastDate: trip.lastDate, timezone: trip.timezone,
    cities: joined(trip.details?.cities ?? []), stay: trip.details?.stay ?? '', flights: trip.details?.flights ?? '', pace: joined(trip.details?.pace ?? []),
    startLabel: trip.details?.start?.label ?? '', startTime: trip.details?.start?.time ?? '',
    endLabel: trip.details?.end?.label ?? '', endTime: trip.details?.end?.time ?? '',
    nights: Object.fromEntries((trip.details?.nights ?? []).map((night) => [night.date, night.stay])),
    transport: trip.details?.transport ?? 'transit',
  }
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index])
const samePoint = (a: TripPoint | null, b: TripPoint | null | undefined) => (a?.label ?? null) === (b?.label ?? null) && (a?.time ?? null) === (b?.time ?? null)
const nightsText = (nights: readonly NightStay[]) => JSON.stringify([...nights].sort((a, b) => a.date.localeCompare(b.date)).map((night) => [night.date, night.stay]))

export type PatchResult = { ok: true; patch: TripPatch | null } | { ok: false; message: string }

/** Only what changed; `patch` is null when nothing did. Details are sent key by key, so an untouched detail is never overwritten. */
export function buildTripPatch(trip: TripInfo, form: TripForm): PatchResult {
  const parsed = parseTripForm(form)
  if (!parsed.ok) return parsed
  const next = parsed.value
  const patch: TripPatch = {}
  if (next.name !== trip.name) patch.name = next.name
  if (next.firstDate !== trip.firstDate) patch.firstDate = next.firstDate
  if (next.lastDate !== trip.lastDate) patch.lastDate = next.lastDate
  if (next.timezone !== trip.timezone) patch.timezone = next.timezone
  const details: NonNullable<TripPatch['details']> = {}
  if (!same(next.cities, trip.details?.cities ?? [])) details.cities = next.cities
  if (!same(next.pace, trip.details?.pace ?? [])) details.pace = next.pace
  if ((next.stay || null) !== (trip.details?.stay ?? null)) details.stay = next.stay || null
  if ((next.flights || null) !== (trip.details?.flights ?? null)) details.flights = next.flights || null
  if (next.transport !== (trip.details?.transport ?? 'transit')) details.transport = next.transport
  if (!samePoint(next.start, trip.details?.start)) details.start = next.start
  if (!samePoint(next.end, trip.details?.end)) details.end = next.end
  // When the whole trip moves, its saved nights move with it, so they are compared and sent on the new dates.
  const shift = dateChange(trip, next.firstDate, next.lastDate)
  const moved = (trip.details?.nights ?? []).map((night) => shift.kind === 'move' ? { ...night, date: addDays(night.date, shift.days) } : night)
  if (nightsText(next.nights) !== nightsText(moved.filter((night) => night.date >= next.firstDate && night.date < next.lastDate))) details.nights = next.nights
  if (Object.keys(details).length) patch.details = details
  return { ok: true, patch: Object.keys(patch).length ? patch : null }
}

export type DateChange =
  | { kind: 'none' }
  | { kind: 'extend'; added: number }
  | { kind: 'shrink'; removed: number }
  | { kind: 'move'; days: number }

/** How the new dates relate to the old ones, with the server's meaning: same length on other dates moves the whole trip. */
export function dateChange(trip: Pick<TripInfo, 'firstDate' | 'lastDate'>, first: string, last: string): DateChange {
  if (first === trip.firstDate && last === trip.lastDate) return { kind: 'none' }
  const before = tripLength(trip.firstDate, trip.lastDate)
  const after = tripLength(first, last)
  if (before === after) return { kind: 'move', days: daysBetween(trip.firstDate, first) }
  // Days that fall out of the old range, at either end.
  const removed = Math.max(0, daysBetween(trip.firstDate, first)) + Math.max(0, daysBetween(last, trip.lastDate))
  return removed > 0 ? { kind: 'shrink', removed } : { kind: 'extend', added: after - before }
}

/** A short line under the date field about what the chosen dates will do. */
export function dateChangeHint(change: DateChange): string | null {
  switch (change.kind) {
    case 'none': return null
    case 'extend': return `Adds ${change.added} empty ${change.added === 1 ? 'day' : 'days'} to the itinerary.`
    case 'move': return `Moves the whole trip ${Math.abs(change.days)} ${Math.abs(change.days) === 1 ? 'day' : 'days'} ${change.days < 0 ? 'earlier' : 'later'}, itinerary included.`
    case 'shrink': return 'Removes days. This is refused if a removed day still has stops, in the itinerary or in a pending change.'
  }
}

export type PlanImpact = {
  /** The accepted itinerary becomes a new version (everyone's confirmations clear). */ newVersion: boolean
  confirmations: number; pending: number
  /** Why: the dates move, the time zone changes, or both. */ reason: string
}

/**
 * What the patch does to the plan. A whole-trip date move or a time-zone change makes a new accepted version (confirmations clear) and
 * closes pending proposals; other edits leave the plan alone, and then this is null.
 */
export function planImpact(view: Pick<TripView, 'trip' | 'accepted' | 'pending'>, patch: TripPatch): PlanImpact | null {
  const first = patch.firstDate ?? view.trip.firstDate
  const last = patch.lastDate ?? view.trip.lastDate
  const moves = dateChange(view.trip, first, last).kind === 'move'
  const zone = patch.timezone !== undefined && patch.timezone !== view.trip.timezone
  if (!moves && !zone) return null
  const reason = moves && zone ? 'Moving the dates and changing the time zone' : moves ? 'Moving the trip to other dates' : 'Changing the time zone'
  if (view.accepted) return { newVersion: true, confirmations: view.accepted.confirmedBy.length, pending: view.pending.length, reason }
  if (view.pending.length) return { newVersion: false, confirmations: 0, pending: view.pending.length, reason }
  return null
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** Text for the confirmation before such a change is sent. */
export function impactMessage(impact: PlanImpact): string {
  const parts: string[] = []
  if (impact.newVersion) {
    parts.push(`${impact.reason} moves every day of the itinerary, as a new version. The one before stays in the version history.`)
  } else {
    parts.push(`${impact.reason} makes the pending proposals out of date.`)
  }
  if (impact.pending > 0) parts.push(`${plural(impact.pending, 'pending proposal')} will need a fresh review.`)
  return parts.join(' ')
}

/** What the server's refusal of `update_trip` means for the person. The server's own text already names the dates. */
export function updateErrorMessage(err: unknown): string {
  if (!(err instanceof RequestError)) return err instanceof Error ? err.message : 'Something went wrong. Try again.'
  switch (err.detail.code) {
    case 'TRIP_DAYS_IN_USE': return err.detail.message
    case 'UNSUPPORTED_COMMAND': return `${err.detail.message} Nothing was saved.`
    case 'FORBIDDEN': return 'Only members of this trip can edit it.'
    case 'UNAUTHENTICATED': return 'Your session ended. Sign in again, then save the change.'
    case 'RATE_LIMITED': return 'Too many attempts in a row. Wait a moment and try again.'
    default: return err.status >= 500 ? 'The trip server had a problem. Try again in a moment.' : err.detail.message
  }
}
