import type { DatabaseSync } from 'node:sqlite'
import type { Place, ReadScope, Source, TripView } from '@waymark/contracts'

export type CollectionWindow = { scope: ReadScope; startedAt: number }

export function sameScope(a: ReadScope | null, b: ReadScope): boolean {
  if (!a || a.mode !== b.mode) return false
  return a.mode !== 'from_message' || (b.mode === 'from_message' && a.messageId === b.messageId)
}

export function recordEpoch(db: DatabaseSync, tripId: string, epoch: number, scope: ReadScope, startedAt: number): void {
  db.prepare('INSERT OR REPLACE INTO memory_collections (trip_id, epoch, started_at, scope) VALUES (?, ?, ?, ?)')
    .run(tripId, epoch, startedAt, JSON.stringify(scope))
}

// The window the current epoch reads, or null while collection is off.
export function currentWindow(db: DatabaseSync, view: TripView): CollectionWindow | null {
  if (view.collection !== 'active' || !view.scope) return null
  const row = db.prepare('SELECT started_at FROM memory_collections WHERE trip_id = ? AND epoch = ?').get(view.trip.id, view.epoch)
  return row ? { scope: view.scope, startedAt: Number(row.started_at) } : null
}

const digits = /^\d+$/

// Discord message IDs are snowflakes that grow with time. Anything else can only be compared for equality.
export function compareMessageIds(a: string, b: string): number | null {
  if (digits.test(a) && digits.test(b)) {
    const x = BigInt(a), y = BigInt(b)
    return x < y ? -1 : x > y ? 1 : 0
  }
  return a === b ? 0 : null
}

/** Whether a message falls inside what the members authorised for this epoch. */
export function inScope(view: TripView, window: CollectionWindow, source: Source): boolean {
  const at = Date.parse(source.at)
  switch (window.scope.mode) {
    case 'history': return true
    case 'from_now': return Number.isFinite(at) && at >= window.startedAt
    case 'from_message': {
      const order = compareMessageIds(source.id, window.scope.messageId)
      if (order !== null) return order >= 0
      const anchor = window.scope.messageId
      const known = view.memory.sources.find(item => item.id === anchor)
      return Boolean(known) && Number.isFinite(at) && at >= Date.parse(known!.at)
    }
  }
}

export function rememberPlaces(db: DatabaseSync, tripId: string, places: readonly Place[]): void {
  const save = db.prepare(`INSERT INTO memory_places (trip_id, place_id, payload) VALUES (?, ?, ?)
    ON CONFLICT(trip_id, place_id) DO UPDATE SET payload = excluded.payload`)
  for (const place of places) save.run(tripId, place.id, JSON.stringify(place))
}

// A place the server has itself returned for this trip (search result, grounding choice) or that a candidate already holds.
export function knownPlace(db: DatabaseSync, view: TripView, placeId: string): Place | null {
  const row = db.prepare('SELECT payload FROM memory_places WHERE trip_id = ? AND place_id = ?').get(view.trip.id, placeId)
  const searched = row ? JSON.parse(String(row.payload)) as Place : null
  for (const candidate of view.memory.candidates) {
    const found = [...candidate.choices, ...(candidate.place ? [candidate.place] : [])].find(place => place.id === placeId)
    // A place stored before Google's types were kept has none. The latest search for it may, and that is all that is borrowed from it.
    if (found) return found.types || !searched?.types ? found : { ...found, ...(searched.primaryType && { primaryType: searched.primaryType }), types: searched.types }
  }
  return searched
}
