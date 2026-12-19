import type { DatabaseSync } from 'node:sqlite'
import type { Day, TripDetails, TripPatch, TripView } from '@waymark/contracts'
import { archiveAccepted, recordVersionMeta, storeProposal, TripError } from '../review/service.js'
import { checkDates, checkNights } from './lifecycle.js'
import { addDays, datesBetween, daysBetween, emptyDay, shiftItinerary } from './shift.js'

const hasStops = (day: Day) => day.stops.length > 0 || Boolean(day.split?.branches.some(branch => branch.stops.length > 0))

// Applies `update_trip` to the snapshot. The caller runs it inside the command transaction and saves the view afterwards.
//
// Name and details change freely. Dates and the time zone are tied to the itinerary:
//   - A longer trip (either end) always works. A shorter one is refused with 409 TRIP_DAYS_IN_USE while a removed day still has a stop in the
//     accepted itinerary or in a pending proposal. Neither changes the plan version, so pending proposals stay open.
//   - The same length on other dates is a move: the accepted itinerary moves with it as a new accepted version.
//   - A new time zone keeps every wall-clock time and re-offsets it, also as a new accepted version.
// A new version has no confirmations and closes the pending proposals (stale), like any change to the plan.
export function applyUpdateTrip(db: DatabaseSync, view: TripView, patch: TripPatch, memberId?: string): void {
  const before = view.trip
  const firstDate = patch.firstDate ?? before.firstDate
  const lastDate = patch.lastDate ?? before.lastDate
  const timezone = patch.timezone ?? before.timezone
  checkDates(firstDate, lastDate)

  const move = daysBetween(firstDate, lastDate) === daysBetween(before.firstDate, before.lastDate) && firstDate !== before.firstDate
  const offset = move ? daysBetween(before.firstDate, firstDate) : 0
  const zoneChanged = timezone !== before.timezone

  if (!move && (firstDate !== before.firstDate || lastDate !== before.lastDate)) {
    const kept = new Set(datesBetween(firstDate, lastDate))
    const removed = datesBetween(before.firstDate, before.lastDate).filter(date => !kept.has(date))
    const busy = removed.filter(date => view.accepted?.itinerary.days.some(day => day.date === date && hasStops(day))
      || view.pending.some(proposal => proposal.preview.days.some(day => day.date === date && hasStops(day))))
    if (busy.length) {
      throw new TripError(409, 'TRIP_DAYS_IN_USE', `${busy.join(', ')} ${busy.length === 1 ? 'still has' : 'still have'} stops in the itinerary or in a `
        + 'pending change. Remove those stops first, or choose a trip that still includes the day.')
    }
  }

  // Nights sent with this patch are in the new dates and must fit them. Nights already saved move with a moved trip, and one that falls
  // outside shorter dates is dropped, because the stay of a night that is gone means nothing.
  let details: TripDetails | undefined = patch.details
    ? { cities: [], stay: null, flights: null, pace: [], ...before.details, ...patch.details } as TripDetails : before.details
  if (details?.nights?.length) {
    const sent = Boolean(patch.details && 'nights' in patch.details)
    if (sent) checkNights(details.nights, firstDate, lastDate)
    const nights = (sent ? details.nights : details.nights.map(night => ({ ...night, date: addDays(night.date, offset) })))
      .filter(night => night.date >= firstDate && night.date < lastDate)
    details = { ...details, nights }
  }

  view.trip = {
    ...before,
    ...(patch.name !== undefined && { name: patch.name }),
    ...(patch.applyPolicy !== undefined && { applyPolicy: patch.applyPolicy }),
    firstDate, lastDate, timezone,
    ...(details && { details }),
  }

  if (offset !== 0 || zoneChanged) {
    if (view.accepted) {
      archiveAccepted(db, view)
      view.accepted = {
        version: view.accepted.version + 1, confirmedBy: [],
        itinerary: shiftItinerary(view.accepted.itinerary, { fromZone: before.timezone, toZone: timezone, days: offset }),
      }
      archiveAccepted(db, view)
      recordVersionMeta(db, view.trip.id, view.accepted.version, { by: memberId, differences: [
        ...(offset !== 0 ? [`The trip moved by ${offset > 0 ? '+' : ''}${offset} days to ${firstDate} – ${lastDate}; every stop moved with it`] : []),
        ...(zoneChanged ? [`The time zone changed from ${before.timezone} to ${timezone}; the clock times stayed the same`] : []),
      ] })
    }
    // Proposals hold times in the old dates or zone. With a new version they are out of date anyway; without one they still are.
    for (const proposal of view.pending) storeProposal(db, view.trip.id, { ...proposal, status: 'stale' })
    view.pending = []
  } else if (view.accepted) {
    // The accepted plan keeps one entry per trip day (empty days included), so manual edits can address any day of the trip.
    const days = view.accepted.itinerary.days.filter(day => !hasStops(day) ? day.date >= firstDate && day.date <= lastDate : true)
    for (const date of datesBetween(firstDate, lastDate)) if (!days.some(day => day.date === date)) days.push(emptyDay(date, timezone))
    days.sort((a, b) => a.date.localeCompare(b.date))
    view.accepted.itinerary = { days }
    archiveAccepted(db, view)
  }
}
