// What the place sheet offers for putting the place on a day. Pure, so tests can load it.
import type { TripView } from '@waymark/contracts'

/** Said where the day buttons would be, while the trip has no accepted itinerary to add the place to. */
export const noPlanYet = "There's no plan yet. Ask Waymark for a first plan, then add this place to a day."
export const firstPlanLabel = 'Ask Waymark for a first plan'

/**
 * `days`: the Day buttons, with Start/End and "Preview addition". `no-plan`: the line and a button that starts the first-plan request
 * (`canAsk` is false when this server has no planner: the line stays, the button does not). `none`: nothing (a place with no location
 * that is not scheduled anywhere).
 */
export type ScheduleControls = { kind: 'days' } | { kind: 'no-plan'; canAsk: boolean } | { kind: 'none' }

export function scheduleControls(
  view: Pick<TripView, 'accepted'>, candidate: { state: string }, scheduled: boolean, canAsk: boolean,
): ScheduleControls {
  // A manual change needs an accepted itinerary; without one, days cannot be chosen.
  if (!view.accepted) return candidate.state === 'resolved' ? { kind: 'no-plan', canAsk } : { kind: 'none' }
  return candidate.state === 'resolved' || scheduled ? { kind: 'days' } : { kind: 'none' }
}
