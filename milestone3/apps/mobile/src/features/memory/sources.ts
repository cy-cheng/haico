import type { TripView } from '@waymark/contracts'
import { personLabel, peopleOf } from '../trip/people'

/** Where a summary note came from, for its meta line: the authors of its source messages ("Ben, Mia"), at most three, then "+N". Falls back to a count when no source message is left. */
export function noteSourcesLabel(view: Pick<TripView, 'members' | 'formerMembers' | 'memory'>, sourceIds: readonly string[]): string {
  const found = sourceIds.flatMap((id) => view.memory.sources.find((source) => source.id === id && !source.deleted) ?? [])
  if (!found.length) return `${sourceIds.length} ${sourceIds.length === 1 ? 'source' : 'sources'}`
  const names = [...new Set(found.map((source) => personLabel(peopleOf(view), source.authorId)))]
  const shown = names.slice(0, 3).join(', ')
  return `${found.length === 1 ? 'Source' : 'Sources'}: ${shown}${names.length > 3 ? ` +${names.length - 3}` : ''}`
}
