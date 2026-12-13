// Pure helpers for how a proposal is described in AI Chat and on the proposal screen. No React Native imports, so tests can load them.
import type { Itinerary, Proposal } from '@waymark/contracts'
import { diffDays } from './diff'
import type { ChatEntry } from './ChatScreen'

/**
 * The AI came back with a plan that changes nothing: no differences listed and a preview that matches the accepted itinerary. There is
 * nothing to apply, so the only thing left to do with it is to close it.
 */
export function isEmptyProposal(proposal: Pick<Proposal, 'differences' | 'preview'>, accepted: Itinerary | null | undefined): boolean {
  return !!accepted && proposal.differences.length === 0 && diffDays(proposal.preview, accepted).length === 0
}

/** The model's own note on a plan that changes nothing: what it says in its warnings. */
export const proposalNote = (proposal: Pick<Proposal, 'warnings'>): string[] => proposal.warnings.map((warning) => warning.message).filter(Boolean)

/** The composer's hint while a proposal is being changed with AI. It names the proposal in words, never by id. */
export const editHint = 'What should change in this proposal?'

/**
 * The thread's local entries, without the hint of a proposal nobody is changing any more: the hint is about `hintFor`, and goes once that
 * proposal is not pending or another request has taken over (`editing` is no longer it).
 */
export function withCurrentHints(entries: readonly ChatEntry[], pendingIds: readonly string[], editing: string): ChatEntry[] {
  return entries.filter((entry) => entry.kind !== undefined || !entry.hintFor || (entry.hintFor === editing && pendingIds.includes(entry.hintFor)))
}

/** The line at the foot of a proposal card that is no longer waiting: what became of it, against the version the trip is on now. */
export function decidedLine(
  status: Proposal['status'] | 'applied' | 'kept', base: number, appliedVersion: number | undefined, current: number | undefined,
): { text: string; current: boolean } {
  if (status === 'applied' || status === 'accepted') {
    const version = appliedVersion ?? base + 1
    return current === undefined || version >= current
      ? { text: `Applied · Itinerary v${version}`, current: true }
      : { text: `Applied as v${version} · the trip is now on v${current}`, current: false }
  }
  if (status === 'kept' || status === 'rejected') {
    return current === undefined || current <= base
      ? { text: `Kept original · still v${base}`, current: true }
      : { text: `Kept original · the trip has moved on to v${current}`, current: false }
  }
  return { text: 'Replaced · the trip changed or a newer preview took its place', current: false }
}
