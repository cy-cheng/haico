import type { Candidate, TripView } from '@waymark/contracts'
import { personLabel } from '../trip/people'

// A member's switch of a place to another branch, as the place page words it, free of React so it is tested.
export type CorrectionLine = { text: string; at: string }

/** The switches of this place, newest first: "Ben changed this from Taipei Station Branch to Lungshan Temple Branch". */
export function correctionLines(view: Pick<TripView, 'members' | 'formerMembers'>, candidate: Pick<Candidate, 'corrections'>): CorrectionLine[] {
  return [...(candidate.corrections ?? [])].reverse().map((entry) => ({
    text: `${personLabel(view, entry.by)} changed this from ${entry.from.name} to ${entry.to.name}`, at: entry.at,
  }))
}
