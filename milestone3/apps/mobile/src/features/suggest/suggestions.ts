// Places Waymark suggested (the `suggest` command), kept apart from the places the group shared. No React Native imports, so tests can load them.
import type { AsyncCommand, Candidate, ChatEntry } from '@waymark/contracts'

/** A suggestion becomes the group's once any member votes Must go or Want on it. Until then it stays in the AI group. */
export function isAiSuggestion(candidate: Pick<Candidate, 'suggested' | 'votes' | 'state'>): boolean {
  return !!candidate.suggested && candidate.state !== 'excluded' && !candidate.votes.some((vote) => vote.value === 'heart' || vote.value === 'check')
}

export type Shortlist<T> = { saved: T[]; ai: T[] }

/** The shortlist in two groups, each in its original order: "Saved by the group" and "Suggested by AI". Skipped places are in neither. */
export function splitShortlist<T extends Pick<Candidate, 'suggested' | 'votes' | 'state'>>(candidates: readonly T[]): Shortlist<T> {
  const found: Shortlist<T> = { saved: [], ai: [] }
  for (const candidate of candidates) {
    if (candidate.state === 'excluded') continue
    ;(isAiSuggestion(candidate) ? found.ai : found.saved).push(candidate)
  }
  return found
}

export const savedHeading = 'Saved by the group'
export const aiHeading = 'Suggested by AI'

/** The command for the Suggest places input: empty words are left out, and so is a day that is not a day of the trip. */
export function suggestCommand(text: string, date?: string | null, dates?: readonly string[]): Extract<AsyncCommand, { kind: 'suggest' }> {
  const words = text.trim().slice(0, 500)
  return { kind: 'suggest', ...(words && { text: words }), ...(date && (!dates || dates.includes(date)) && { date }) }
}

/** What the input asks and which day it covers, for its caption: "Day 2" or the whole trip. */
export function suggestScope(dates: readonly string[], date: string | null | undefined): string {
  const index = date ? dates.indexOf(date) : -1
  return index < 0 ? 'the whole trip' : dates.length > 1 ? `Day ${index + 1}` : 'your day'
}

export const suggestSteps = ['Searching the web for places', 'Finding them on Google Maps', 'Adding them as suggestions']

/** The AI Chat line for a finished suggest job: how many places, their names (looked up in the trip) and the AI's note. */
export function suggestionsSummary(entry: Extract<ChatEntry, { kind: 'suggestions' }>, view: { memory: { candidates: readonly Pick<Candidate, 'id' | 'label' | 'place'>[] } }): { title: string; names: string[]; note: string } {
  const names = entry.candidateIds.flatMap((id) => {
    const found = view.memory.candidates.find((candidate) => candidate.id === id)
    return found ? [found.place?.name ?? found.label] : []
  })
  const count = entry.candidateIds.length
  return { title: count ? `Waymark suggested ${count} ${count === 1 ? 'place' : 'places'}` : 'No new places', names, note: entry.note.trim() }
}

/** The reason line of a suggested place, or null. */
export const reasonOf = (candidate: Pick<Candidate, 'suggested' | 'description'>): string | null => candidate.suggested?.reason.trim() || null
