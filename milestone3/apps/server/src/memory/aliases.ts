import type { DatabaseSync } from 'node:sqlite'
import type { Candidate } from '@waymark/contracts'
import { normalizeName } from './same.js'

/** Normalized wording members used for a place, by the place's Google ID. */
export type Aliases = ReadonlyMap<string, ReadonlySet<string>>

const maxAlias = 60

export function readAliases(db: DatabaseSync, tripId: string): Aliases {
  const found = new Map<string, Set<string>>()
  for (const row of db.prepare('SELECT place_id, alias FROM memory_aliases WHERE trip_id = ?').all(tripId)) {
    const set = found.get(String(row.place_id)) ?? new Set<string>()
    set.add(String(row.alias))
    found.set(String(row.place_id), set)
  }
  return found
}

/** Remembers that `label` is a name members use for this place. A label that is the place's own name, or too long to be a name, is not kept. */
export function rememberAlias(db: DatabaseSync, tripId: string, place: { id: string; name: string }, label: string | undefined | null): void {
  const alias = normalizeName(label)
  if (!alias || alias === normalizeName(place.name) || (label ?? '').length > maxAlias) return
  db.prepare('INSERT OR IGNORE INTO memory_aliases (trip_id, place_id, alias) VALUES (?, ?, ?)').run(tripId, place.id, alias)
}

/** Whether the candidate is what `label` names: its own label, its place's name, or wording members used for that place. */
export function named(candidate: Candidate, label: string, aliases?: Aliases): boolean {
  const wanted = normalizeName(label)
  if (!wanted) return false
  return normalizeName(candidate.label) === wanted || normalizeName(candidate.place?.name) === wanted
    || Boolean(candidate.place && aliases?.get(candidate.place.id)?.has(wanted))
}
