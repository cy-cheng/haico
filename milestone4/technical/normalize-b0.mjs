// Maps the B0 answer (place names, HH:MM times, member names) onto candidate IDs and a contracts-shaped itinerary.
// Name rule, fixed before any run: a place name matches a candidate when, after normalisation (lower case, accents and punctuation removed,
// leading "the" dropped), it equals the candidate's label, one of the aliases in the trip fixture (eval.aliases), or the candidate ID.
// A trailing "(...)" is dropped and the match tried once more. Anything else is an invented place: the stop is kept with the
// candidate ID "unmatched:<name>", which the scorer counts as V5. No fuzzy or semantic matching.
import { buildItinerary } from '../../milestone3/apps/server/src/planner/build.ts'
import { isoAt, offsetFor } from './lib/common.mjs'
import { normalizeName } from './lib/names.mjs'

export { normalizeName }

export function nameIndex(view, aliases) {
  const index = new Map()
  const add = (text, id) => {
    const key = normalizeName(text)
    if (key && !index.has(key)) index.set(key, id)
  }
  for (const candidate of view.memory.candidates) {
    add(candidate.label, candidate.id)
    add(candidate.id, candidate.id)
  }
  for (const [id, names] of Object.entries(aliases ?? {})) for (const text of names) add(text, id)
  return index
}

export function matchPlace(index, text) {
  const direct = index.get(normalizeName(text))
  if (direct) return direct
  const stripped = String(text ?? '').replace(/\s*\([^)]*\)\s*$/, '')
  return index.get(normalizeName(stripped)) ?? null
}

function clockTime(value) {
  const text = String(value ?? '').trim()
  const iso = text.match(/T(\d{1,2}):(\d{2})/)
  const plain = text.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/)
  const match = iso ?? plain
  if (!match) return null
  const [h, m] = [Number(match[1]), Number(match[2])]
  if (h > 24 || m > 59) return null
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

// output: the parsed B0 JSON. Returns { itinerary, errors, unmatched, note }. `itinerary` is null when the answer cannot be turned into one.
export function normalizeB0(output, { view, aliases, base }) {
  const errors = []
  const unmatched = []
  const zone = view.trip.timezone
  const index = nameIndex(view, aliases)
  const people = new Map([...view.members, ...(view.formerMembers ?? [])].map(m => [normalizeName(m.name), m.id]))
  const note = typeof output?.note === 'string' && output.note.trim() ? output.note.trim() : null
  if (!output || typeof output !== 'object' || !Array.isArray(output.days)) return { itinerary: null, errors: ['days is not an array'], unmatched, note }
  if (output.days.length === 0) return { itinerary: base ? structuredClone(base) : null, errors: base ? [] : ['no days'], unmatched, note, empty: true }

  const place = name => {
    const id = matchPlace(index, name)
    if (!id) unmatched.push(String(name))
    return id ?? 'unmatched:' + String(name)
  }
  const stopOf = (date, raw, where) => {
    const start = clockTime(raw?.start), end = clockTime(raw?.end)
    if (!start || !end) {
      errors.push(`${where}: unreadable time "${raw?.start}"-"${raw?.end}"`)
      return null
    }
    const offset = offsetFor(date, zone)
    return { candidateId: place(raw?.place), start: isoAt(date, start, offset), end: isoAt(date, end, offset), sourceIds: [] }
  }
  const days = []
  for (const [d, day] of output.days.entries()) {
    const date = String(day?.date ?? '')
    const depart = clockTime(day?.departAt)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !depart) {
      errors.push(`days[${d}]: unreadable date or departAt`)
      continue
    }
    const stops = (Array.isArray(day.stops) ? day.stops : []).map((s, i) => stopOf(date, s, `days[${d}].stops[${i}]`))
    if (stops.some(s => s === null)) continue
    let split = null
    if (day.split && typeof day.split === 'object') {
      const afterId = matchPlace(index, day.split.after)
      const meetId = matchPlace(index, day.split.meetup)
      let afterIndex = stops.findIndex(s => s.candidateId === afterId)
      let meetingIndex = stops.findIndex((s, i) => s.candidateId === meetId && i > afterIndex)
      if (afterIndex < 0) afterIndex = -1
      const branches = (Array.isArray(day.split.groups) ? day.split.groups : []).map((group, g) => ({
        memberIds: (Array.isArray(group?.members) ? group.members : []).map(n => people.get(normalizeName(n)) ?? normalizeName(n)),
        stops: (Array.isArray(group?.stops) ? group.stops : []).map((s, i) => stopOf(date, s, `days[${d}].split.groups[${g}].stops[${i}]`)).filter(Boolean),
      }))
      split = { afterIndex, meetingIndex, branches }
    }
    days.push({ date, departAt: isoAt(date, depart, offsetFor(date, zone)), stops, split })
  }
  // An unreadable time or date makes the answer unscoreable: dropping the stop or day would silently fall back to the old itinerary.
  if (errors.length) return { itinerary: null, errors, unmatched, note }
  const built = buildItinerary(view.trip, base, days)
  // A split that buildItinerary cannot build (groups other than two, meetup not next to the split stop) is dropped by it and reported here.
  errors.push(...built.errors)
  return { itinerary: built.itinerary, errors, unmatched, note }
}
