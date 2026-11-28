import type { PlaceFacts, TripView } from '@waymark/contracts'
import { factsKey, type FactsMap } from './check.js'

export type FactsLookup = (placeId: string, date: string, timezone: string) => Promise<PlaceFacts>

const maxLookups = 60
const batch = 6

// Opening hours for every resolved candidate on the dates the plan may touch. A failed lookup is "unknown", never an
// error: one slow place must not stop a plan. Without a lookup nothing is checked and nothing is warned about.
export async function collectFacts(view: TripView, dates: string[], lookup: FactsLookup | undefined, signal?: AbortSignal): Promise<FactsMap> {
  const facts: FactsMap = new Map()
  if (!lookup) return facts
  const wanted: [string, string][] = []
  for (const candidate of view.memory.candidates) {
    if (candidate.state !== 'resolved' || !candidate.place?.id) continue
    for (const date of dates) wanted.push([candidate.place.id, date])
  }
  for (let index = 0; index < Math.min(wanted.length, maxLookups); index += batch) {
    signal?.throwIfAborted()
    await Promise.all(wanted.slice(index, index + batch).map(async ([placeId, date]) => {
      try {
        facts.set(factsKey(placeId, date), (await lookup(placeId, date, view.trip.timezone)).openingIntervals)
      } catch {
        facts.set(factsKey(placeId, date), null)
      }
    }))
  }
  return facts
}
