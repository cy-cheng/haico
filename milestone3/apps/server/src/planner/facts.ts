import type { PlaceFacts, TripView } from '@waymark/contracts'
import { factsKey, type FactsMap } from './check.js'

export type FactsLookup = (placeId: string, date: string, timezone: string) => Promise<PlaceFacts>

const maxLookups = 60
const batch = 6

// Looks up each (place, date) pair, at most `maxLookups` of them, a few at a time. A failed lookup is "unknown", never an error.
export async function lookupFacts(pairs: [string, string][], lookup: FactsLookup, timezone: string, signal?: AbortSignal): Promise<FactsMap> {
  const facts: FactsMap = new Map()
  facts.regular = new Set()
  for (let index = 0; index < Math.min(pairs.length, maxLookups); index += batch) {
    signal?.throwIfAborted()
    await Promise.all(pairs.slice(index, index + batch).map(async ([placeId, date]) => {
      try {
        const found = await lookup(placeId, date, timezone)
        facts.set(factsKey(placeId, date), found.openingIntervals)
        if (found.regularHours && found.openingIntervals !== null) facts.regular!.add(factsKey(placeId, date))
      } catch {
        facts.set(factsKey(placeId, date), null)
      }
    }))
  }
  return facts
}

// Opening hours for every resolved candidate on the dates the plan may touch. A failed lookup is "unknown", never an
// error: one slow place must not stop a plan. Without a lookup nothing is checked and nothing is warned about.
export async function collectFacts(view: TripView, dates: string[], lookup: FactsLookup | undefined, signal?: AbortSignal): Promise<FactsMap> {
  if (!lookup) return new Map()
  // Day by day, so that when a long trip hits the lookup limit it is the later days that go unchecked: Google reports hours for the coming week only.
  const wanted: [string, string][] = []
  for (const date of dates) {
    for (const candidate of view.memory.candidates) {
      if (candidate.state === 'resolved' && candidate.place?.id) wanted.push([candidate.place.id, date])
    }
  }
  return lookupFacts(wanted, lookup, view.trip.timezone, signal)
}
