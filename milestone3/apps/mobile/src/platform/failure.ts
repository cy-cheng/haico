import { NetworkError, RequestError } from './api'
import { leaveFailure, unarchiveFailure } from '../features/manage/exit'
import { archivedReason } from '../features/trip/people'

/** What the person sees when a request fails: the message, what to do next, and whether trying again can help. */
export type FailureText = { message: string; hint?: string; retryable: boolean }

/** The words for a manual change refused because the trip has no accepted itinerary yet. */
export const noPlanMessage = "There's no plan yet. Ask Waymark for a first plan, then add this place to a day."

const sentence = (text: string) => /[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`

/**
 * The server's own message is always shown. For a refused request (409, 422) it comes with a next step, because Retry would send the
 * same thing again and get the same answer; a network problem or a 5xx is worth retrying.
 */
export function describeFailure(err: unknown): FailureText {
  if (!(err instanceof RequestError)) {
    return { message: err instanceof Error && err.message ? sentence(err.message) : 'Something went wrong. Try again.', retryable: true }
  }
  const message = sentence(err.message)
  // Wave 3: the roles, invites and archive have their own words and next steps.
  switch (err.detail.code) {
    case 'ORGANIZER_ONLY': return { message: 'Only the organizer can do this.', hint: 'Ask the organizer, or ask them to make you the organizer.', retryable: false }
    case 'TRIP_ARCHIVED': return { message: archivedReason, retryable: false }
    case 'INVITE_INVALID': return { message: 'This invite link is no longer valid. Ask the organizer for a new one.', retryable: false }
    case 'ORGANIZER_MUST_TRANSFER': case 'LAST_MEMBER': {
      const next = leaveFailure(err)
      if (next) return { ...next, retryable: false }
      break
    }
    // The planner gave no usable plan (or timed out): worth another try, perhaps in other words. It is not "your request is wrong".
    case 'UPSTREAM_UNAVAILABLE': return { message, hint: 'Try again, or say it in other words.', retryable: true }
    case 'CHANNEL_ALREADY_BOUND': return { message: unarchiveFailure(err) ?? message, hint: 'Archive or delete the other trip that uses this Discord channel, then unarchive this one.', retryable: false }
  }
  if (err.status === 409) return { message, hint: 'The trip was reloaded with the latest version. Review it, then make the change again.', retryable: false }
  // A manual change with no accepted plan to change: the person has nothing to "change and retry", so say what is missing instead.
  if (err.status === 422 && /^An accepted itinerary is needed/i.test(err.message)) return { message: noPlanMessage, retryable: false }
  if (err.status === 422) return { message, hint: 'Change what you asked for and try again. Sending it again as it is will get the same answer.', retryable: false }
  if (err.status === 429) return { message, hint: 'Too many requests. Wait a moment, then try again.', retryable: true }
  if (err.status === 401) return { message, hint: 'Sign in again to continue.', retryable: false }
  if (err.status === 403) return { message, retryable: false }
  return { message, retryable: err.status >= 500 }
}

/**
 * Why a trip cannot be opened (403 or 404 while loading it), in words that say what happened and what to do. `trip` is what the list knew
 * about it. Waymark shows a trip only to people who can read its Discord channel, so a 403 usually means that access was lost.
 */
export function accessProblem(err: RequestError, trip?: { name: string; channelName?: string } | null): string {
  const name = trip?.name ? `“${trip.name}”` : 'this trip'
  if (err.status === 403) {
    return `You can’t open ${name} right now. Waymark only shows a trip to people who can see its Discord channel${trip?.channelName ? ` (#${trip.channelName})` : ''}, and your account no longer has access. Switch to another trip, or ask a channel admin to add you back.`
  }
  if (err.status === 404) return `${trip?.name ? `“${trip.name}”` : 'This trip'} is no longer available. It may have been removed. Switch to another trip.`
  return sentence(err.message)
}

/**
 * The trip server could not be reached: no connection, a timeout, or a gateway that has nothing behind it (502-504). The app answers this
 * by showing its saved copy of the trip, read-only, instead of an error. Every other failure is the server's own answer and is shown as is.
 */
export function isConnectionFailure(err: unknown): boolean {
  if (err instanceof NetworkError) return true
  return err instanceof RequestError && (err.status === 502 || err.status === 503 || err.status === 504)
}
