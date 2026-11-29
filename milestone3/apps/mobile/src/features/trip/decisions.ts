import type { Proposal, TripView } from '@waymark/contracts'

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
