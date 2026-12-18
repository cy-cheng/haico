import type { Proposal, TripView, VersionSummary } from '@waymark/contracts'
import { RequestError } from '../../platform/api'
import { resolvePerson } from './people'

// The questions asked before a proposal is applied or set aside, and before edits are thrown away. Pure so the wording is tested.

export type Prompt = { title: string; message: string; confirmLabel: string }

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/** The name of who applied `version`, from the version history; null when it is not recorded or the history has not loaded. */
export function appliedByName(view: Pick<TripView, 'members' | 'formerMembers'>, history: readonly VersionSummary[] | null | undefined, version: number): string | null {
  const by = history?.find((entry) => entry.version === version)?.acceptedBy
  if (!by) return null
  const person = resolvePerson(view, by)
  return person.known ? person.label : null
}

/** Shown beside Apply on the proposal screen: applying is one tap for the group, and an earlier version can come back from the history. */
export function applyHint(_view: Pick<TripView, 'accepted'>, proposal: Pick<Proposal, 'base'>): string {
  return `Applying makes version ${proposal.base.planVersion + 1} for the whole group. Changed your mind? Restore an earlier version from the history.`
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
