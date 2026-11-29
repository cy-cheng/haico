import type { Member, Proposal, TripView } from '@waymark/contracts'
import { RequestError } from '../../platform/api'

// The questions asked before a proposal is applied or set aside, and before edits are thrown away. Pure so the wording is tested.

export type Prompt = { title: string; message: string; confirmLabel: string }

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/**
 * Applying a proposal makes a new accepted version, which starts without confirmations. Asks only when someone has confirmed the
 * current version, since then something is lost; null otherwise.
 */
export function applyPrompt(view: Pick<TripView, 'accepted' | 'pending'>, proposal: Pick<Proposal, 'id' | 'base'>): Prompt | null {
  const accepted = view.accepted
  if (!accepted || accepted.confirmedBy.length === 0) return null
  const others = view.pending.filter((entry) => entry.id !== proposal.id).length
  const parts = [
    `Applying makes version ${accepted.version + 1}. ${plural(accepted.confirmedBy.length, 'confirmation')} will be cleared, so everyone has to confirm again.`,
  ]
  if (others > 0) parts.push(`${plural(others, 'other pending proposal')} will go out of date.`)
  return { title: 'Apply this change?', message: parts.join(' '), confirmLabel: 'Apply' }
}

/** Setting a proposal aside is final: it cannot be reopened. */
export function keepOriginalPrompt(view: Pick<TripView, 'accepted'>, proposal: Pick<Proposal, 'base'>): Prompt {
  const version = view.accepted?.version ?? proposal.base.planVersion
  return {
    title: 'Keep the original itinerary?',
    message: `This proposal is set aside and cannot be reopened. The itinerary stays as version ${version}. Ask the AI again for a different change.`,
    confirmLabel: 'Keep original',
  }
}

/** Throwing away the edits to a day. */
export function discardPrompt(changes: number): Prompt {
  return {
    title: 'Discard your edits?',
    message: `${plural(changes, 'change')} to this day will be lost.`,
    confirmLabel: 'Discard',
  }
}

/** Who has confirmed the accepted version and who has not, by name, in the order of the member list. */
export function confirmationSummary(members: readonly Member[], confirmedBy: readonly string[]) {
  const confirmed = members.filter((member) => confirmedBy.includes(member.id))
  const waiting = members.filter((member) => !confirmedBy.includes(member.id))
  const names = (list: readonly Member[], shown: number) => list.length <= shown ? list.map((member) => member.name).join(', ')
    : `${list.slice(0, shown).map((member) => member.name).join(', ')} +${list.length - shown} more`
  const line = members.length === 0 ? '' : waiting.length === 0 ? 'Everyone has confirmed'
    : confirmed.length === 0 ? `Waiting for ${names(waiting, 3)}` : `${names(confirmed, 2)} confirmed · waiting for ${names(waiting, 2)}`
  return { confirmed, waiting, line }
}

/** What to tell someone whose "Restore this version" was refused, and what to do next. */
export function restoreFailure(err: unknown, version: number): { message: string; hint?: string } {
  if (!(err instanceof RequestError)) return { message: err instanceof Error && err.message ? err.message : `Version ${version} could not be restored. Try again.` }
  const code = err.detail.code
  const issue = err.detail.details?.issues[0]?.code
  if (err.status === 409 && code === 'TRIP_DATES_CHANGED') {
    return { message: err.message, hint: 'The trip’s dates or time zone changed after this version was made, so its days no longer fit. Ask Waymark for a new plan, or edit the current days by hand.' }
  }
  if (err.status === 409) return { message: 'The trip changed while you were looking at this version.', hint: 'The latest version has been loaded. Open the history again, then restore the version you want.' }
  if (err.status === 404) return { message: `Version ${version} is no longer available.`, hint: 'Go back to the history to see the versions that are there.' }
  if (issue === 'NO_CHANGE') return { message: err.message, hint: 'There is nothing to restore: the trip already has this plan.' }
  if (issue === 'UNRESOLVED_PLACE') {
    return { message: err.message, hint: 'Bring the place back first (Map tab, or Trip memory), then restore this version.' }
  }
  return { message: err.message, hint: err.status === 422 ? 'This version cannot be restored as it is.' : undefined }
}
