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

const changePhrase: Record<string, string> = {
  add_stop: 'add a stop', remove_stop: 'remove a stop', retime: 'change a time', retime_day: 'change a departure time', reorder: 'reorder stops',
  split: 'change a split', split_day: 'split a day', choose_route: 'choose a route', move_stop: 'move a stop',
}

/**
 * The text of a source as people read it. Older servers stored an app request as its command JSON ({"kind":"draft","instruction":"…"} or
 * {"kind":"manual","changes":[…]}); such a text is shown as a sentence instead. Any other text is returned as it is.
 */
export function readableSourceText(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) return text
  let value: unknown
  try { value = JSON.parse(trimmed) } catch { return text }
  if (!value || typeof value !== 'object') return text
  const command = value as { kind?: unknown; instruction?: unknown; changes?: unknown; optionId?: unknown }
  if (command.kind === 'draft' || command.kind === 'revise') {
    return typeof command.instruction === 'string' && command.instruction.trim() ? command.instruction.trim() : command.kind === 'draft' ? 'Plan the trip' : 'Revise the plan'
  }
  if (command.kind === 'manual' && Array.isArray(command.changes)) {
    const phrases = command.changes.map((change: { kind?: unknown; version?: unknown }) => change?.kind === 'restore_version'
      ? `restore version ${change.version}` : changePhrase[String(change?.kind)] ?? 'edit the plan')
    const unique = [...new Set(phrases)]
    return unique.length ? `Manual edit: ${unique.join(', ')}` : 'Manual edit'
  }
  if (typeof command.optionId === 'string' && Object.keys(command).length === 1) return 'Picked an option'
  return text
}
