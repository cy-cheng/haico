// Shared helpers for the evaluation harness. Plain JavaScript, no server imports, so score.mjs can use it without tsx.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planRequestText } from '../../../milestone3/apps/server/src/trip/request-text.ts'

export const here = dirname(fileURLToPath(import.meta.url))
export const technicalDir = resolve(here, '..')
export const casesDir = resolve(technicalDir, 'cases')
export const resultsDir = resolve(technicalDir, 'results')

const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
export const loadTrip = name => readJson(resolve(casesDir, name + '.trip.json'))
export const loadCase = id => readJson(resolve(casesDir, id + '.json'))
export const caseIds = () => readdirSync(casesDir).filter(name => /^T\d\d\.json$/.test(name)).map(name => name.slice(0, 3)).sort()

// ---- trip-local clock (same formulas as the server's planner/time.ts)
export function localDate(iso, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso))
  return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value).join('-')
}
export function localClock(iso, timezone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
  return ['hour', 'minute'].map(key => parts.find(part => part.type === key)?.value).join(':')
}
export function offsetFor(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' }).formatToParts(new Date(date + 'T12:00:00Z'))
  const name = parts.find(part => part.type === 'timeZoneName')?.value ?? 'GMT'
  return name === 'GMT' ? '+00:00' : name.replace('GMT', '')
}
export const toMinutes = hhmm => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}
// "2026-11-21", "13:00", "+09:00" -> "2026-11-21T13:00:00+09:00". "24:00" is midnight at the end of that date.
export function isoAt(date, hhmm, offset) {
  const minutes = toMinutes(hhmm)
  if (minutes >= 1440) {
    const next = new Date(Date.parse(date + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
    return `${next}T00:00:00${offset}`
  }
  return `${date}T${hhmm.padStart(5, '0')}:00${offset}`
}

// ---- frozen opening hours: "placeId|date" -> ["10:00-17:00"] | [] (closed) | null (unknown)
export function hoursLookup(frozenHours, timezone) {
  return (placeId, date) => {
    const raw = frozenHours[placeId + '|' + date]
    if (raw === undefined || raw === null) return null
    const offset = offsetFor(date, timezone)
    return raw.map(range => {
      const [a, b] = range.split('-')
      return { start: isoAt(date, a, offset), end: isoAt(date, b, offset) }
    })
  }
}

// ---- frozen travel times: the trip fixture's eval.travelMinutes, keyed by the sorted candidate pair
export const travelKey = (a, b) => [a, b].sort().join('|')
export const travelBetween = (trip, a, b) => trip.eval.travelMinutes[travelKey(a, b)] ?? null

// A case's trip as the planner would see it at request time: overrides applied and the member's request stored as an app source,
// exactly like trip/service.ts requestSource does (JSON text of the request, authored by the member).
export function prepareCase(caseJson) {
  const trip = structuredClone(loadTrip(caseJson.trip))
  const evalInfo = trip.eval
  delete trip.eval
  const overrides = caseJson.tripOverrides ?? {}
  if ('accepted' in overrides) trip.accepted = overrides.accepted
  for (const id of overrides.excludeCandidates ?? []) {
    const candidate = trip.memory.candidates.find(item => item.id === id)
    if (candidate) candidate.state = 'excluded'
  }
  const zone = trip.trip.timezone
  const requestSourceId = 'req-' + caseJson.id
  trip.memory.sources.push({
    id: requestSourceId, origin: 'app', authorId: caseJson.asker, url: null,
    // Stored as the server stores a plan request since 2026-12-13: the member's words, not the command as JSON.
    at: `2026-11-19T23:00:00${offsetFor(trip.trip.firstDate, zone)}`, text: planRequestText(trip, caseJson.request),
  })
  return { view: trip, evalInfo, requestSourceId, zone }
}

// ---- normalized itinerary: candidate IDs and trip-local times, independent of stop IDs and offsets
export function normalizeItinerary(itinerary, timezone) {
  if (!itinerary) return null
  const when = iso => {
    const date = localDate(iso, timezone)
    return `${date}T${localClock(iso, timezone)}`
  }
  return {
    days: itinerary.days.map(day => {
      const byId = new Map(day.stops.map(stop => [stop.id, stop]))
      const stop = item => ({ candidateId: item.candidateId, start: when(item.start), end: when(item.end) })
      let split = null
      if (day.split) {
        const after = byId.get(day.split.afterStopId)
        const meet = byId.get(day.split.meetingStopId)
        split = {
          after: after?.candidateId ?? null, meet: meet ? stop(meet) : null,
          groups: day.split.branches.map(branch => ({ members: [...branch.memberIds].sort(), stops: branch.stops.map(stop) })),
        }
      }
      return { date: day.date, departAt: when(day.departAt), stops: day.stops.map(stop), split }
    }),
  }
}

export const sameItinerary = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ---- results
export const round = (value, digits = 4) => (value === null || value === undefined ? null : Number(value.toFixed(digits)))
