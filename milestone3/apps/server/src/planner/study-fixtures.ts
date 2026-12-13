import { appendFileSync, closeSync, existsSync, fsyncSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Itinerary, ModelPort, Stop, TripView } from '@waymark/contracts'
import { JobFailure } from '../jobs/index.js'
import { isoWithOffset, offsetFor, tripDates } from './time.js'

// STUDY USE ONLY. A controlled user study needs the "AI proposal" to be the same for every participant, so the PLANNING model's answer can
// be canned. With WAYMARK_STUDY_FIXTURES=<directory> and a file <directory>/<tripId>.json, a plan job for that trip gets the next unused
// canned answer instead of a call to the model. Nothing else changes: validation, repair, the proposal, its cards and travel estimates are
// the real ones. Off when the variable is unset. See README.md in this folder.
//
// The file holds answers in a NAMED form (places by name, stops by the place they hold on a date, times as trip-local "HH:MM"), because the
// operator writes it before the trip's candidate and stop IDs exist. They are resolved against the planner input at call time.
//
//   { "answers": [
//     { "kind": "drafted", "days": [ { "day": 2, "departAt": "09:00", "stops": [ { "place": "Fushimi Inari Taisha", "start": "09:30", "end": "11:00" } ] } ] },
//     { "kind": "patch", "warnings": [], "changes": [
//       { "kind": "add_stop", "date": "2027-03-12", "place": "Nishiki Market", "start": "13:00", "end": "14:00" },
//       { "kind": "remove_stop", "date": "2027-03-12", "place": "Kinkaku-ji" },
//       { "kind": "retime", "date": "2027-03-12", "place": "Fushimi Inari Taisha", "start": "09:00", "end": "10:30" },
//       { "kind": "retime_day", "date": "2027-03-12", "departAt": "08:30" },
//       { "kind": "reorder", "date": "2027-03-12", "places": ["Nishiki Market", "Fushimi Inari Taisha"] } ] } ] }
//
// A date is "YYYY-MM-DD" or `"day": N` (Day 1 is the trip's first date). A time is "HH:MM" or a full ISO instant.
// Consumption is recorded in <directory>/<tripId>.used (one line per answer used) so a restart does not replay an answer. Delete that file to reset.

export type Log = (message: string) => void

export type StudyFixtures = { dir: string; log: Log }

// Trip IDs that can be a file name; anything else has no fixture.
const exhausted = new Set<string>()
const tripFile = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

/** The fixtures setting from the environment, or null when WAYMARK_STUDY_FIXTURES is unset or empty. Logs one line when it is on. */
export function studyFixturesFromEnv(env: Record<string, string | undefined>, log: Log = message => console.log(message)): StudyFixtures | null {
  const dir = env.WAYMARK_STUDY_FIXTURES?.trim()
  if (!dir) return null
  log(`WAYMARK_STUDY_FIXTURES is on (${dir}): planning-model answers for trips with a fixture file there are canned. Study use only.`)
  return { dir, log }
}

type Named = Record<string, unknown>
type Wire = Record<string, unknown>

const blank = { changes: [], days: [], question: null, options: [], reason: null, sourceIds: [], warnings: [] }
const blankChange = { date: null, candidateId: null, stopId: null, start: null, end: null, departAt: null, stopIds: null }

class FixtureError extends Error {}

const record = (value: unknown): Named | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Named : undefined

function readAnswers(file: string): Named[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new FixtureError(`${file} cannot be read as JSON (${error instanceof Error ? error.message : String(error)}).`)
  }
  const list = Array.isArray(parsed) ? parsed : record(parsed)?.answers
  if (!Array.isArray(list) || !list.every(item => record(item))) throw new FixtureError(`${file} must be {"answers": [ ... ]} with one object per answer.`)
  return list as Named[]
}

function usedCount(file: string): number {
  if (!existsSync(file)) return 0
  return readFileSync(file, 'utf8').split('\n').filter(line => line.trim()).length
}

// Durable before the answer is returned: a crash right after cannot replay it.
function markUsed(file: string, index: number): void {
  const fd = openSync(file, 'a', 0o644)
  try {
    appendFileSync(fd, `${index}\t${new Date().toISOString()}\n`)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

const norm = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

// "Kiyomizu-dera (清水寺)" also answers to "kiyomizu-dera" and to "清水寺": the part outside the brackets, and each comma-separated part inside them.
function variants(text: string): string[] {
  const full = norm(text)
  const out = new Set([full, norm(full.replace(/[(（][^)）]*[)）]/g, ' '))])
  for (const match of full.matchAll(/[(（]([^)）]*)[)）]/g)) for (const part of match[1]!.split(/[,，、]/)) out.add(norm(part))
  return [...out].filter(Boolean)
}

type Context = { view: TripView; start: Itinerary | null; dates: string[] }

function resolver({ view, start }: Context) {
  const zone = view.trip.timezone
  const tripDays = tripDates(view.trip.firstDate, view.trip.lastDate)
  const candidates = view.memory.candidates.filter(candidate => candidate.state === 'resolved')

  function candidate(name: unknown, where: string): string {
    if (typeof name !== 'string' || !name.trim()) throw new FixtureError(`${where}: "place" must be a place name.`)
    const wanted = variants(name)
    const names = (item: (typeof candidates)[number]) => [item.label, item.place?.name, item.id].filter((value): value is string => Boolean(value)).flatMap(variants)
    let found = candidates.filter(item => names(item).some(own => wanted.includes(own)))
    // A name that is part of exactly one candidate's name is taken ("Fushimi Inari" for "Fushimi Inari Taisha"); two are ambiguous.
    if (!found.length) found = candidates.filter(item => names(item).some(own => wanted.some(part => own.includes(part))))
    if (found.length === 1) return found[0]!.id
    const known = candidates.map(item => item.place?.name ?? item.label).join('; ') || '(none)'
    throw new FixtureError(found.length
      ? `${where}: the place "${name}" matches ${found.length} candidates (${found.map(item => item.label).join('; ')}). Use the full name.`
      : `${where}: no resolved candidate is named "${name}". Resolved candidates: ${known}.`)
  }

  function date(item: Named, where: string): string {
    if (typeof item.date === 'string') {
      if (!tripDays.includes(item.date)) throw new FixtureError(`${where}: ${item.date} is not a day of this trip (${tripDays[0]} to ${tripDays.at(-1)}).`)
      return item.date
    }
    if (typeof item.day === 'number') {
      const found = tripDays[item.day - 1]
      if (!found) throw new FixtureError(`${where}: the trip has no Day ${item.day}.`)
      return found
    }
    throw new FixtureError(`${where}: give "date" (YYYY-MM-DD) or "day" (1 is the first day).`)
  }

  function instant(time: unknown, day: string, where: string): string {
    if (typeof time === 'string' && isoWithOffset.test(time)) return time
    if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new FixtureError(`${where}: "${String(time)}" is not a time. Use "HH:MM" (trip-local).`)
    return `${day}T${time}:00${offsetFor(day, zone)}`
  }

  // The stop that holds `place` on `day` in the itinerary the plan starts from.
  function stop(item: Named, where: string): { id: string; day: string } {
    const day = date(item, where)
    const id = candidate(item.place, where)
    const held = start?.days.find(entry => entry.date === day)
    const stops: Stop[] = held ? [...held.stops, ...(held.split?.branches.flatMap(branch => branch.stops) ?? [])] : []
    const hits = stops.filter(entry => entry.candidateId === id)
    if (hits.length !== 1) {
      throw new FixtureError(`${where}: ${hits.length ? `"${String(item.place)}" is on ${day} ${hits.length} times` : `no stop holds "${String(item.place)}" on ${day}`}.`)
    }
    return { id: hits[0]!.id, day }
  }

  return { candidate, date, instant, stop, tripDays }
}

function warnings(item: Named, where: string): unknown[] {
  const list = item.warnings ?? []
  if (!Array.isArray(list)) throw new FixtureError(`${where}: "warnings" must be a list of {code, message}.`)
  return list.map((entry, index) => {
    const warning = record(entry)
    if (typeof warning?.code !== 'string' || typeof warning.message !== 'string') throw new FixtureError(`${where}.warnings[${index}] needs "code" and "message".`)
    return { code: warning.code, message: warning.message, stopId: null }
  })
}

function sourceIds(item: Named, where: string): string[] {
  const list = item.sourceIds ?? []
  if (!Array.isArray(list) || !list.every(entry => typeof entry === 'string')) throw new FixtureError(`${where}: "sourceIds" must be a list of strings.`)
  return list as string[]
}

/** Turns a named answer into the planning model's wire output (see schema.ts), or throws FixtureError saying what could not be resolved. */
export function resolveAnswer(answer: Named, context: Context, at = 'answer'): Wire {
  const r = resolver(context)
  const { start } = context
  if (answer.kind === 'drafted') {
    const given = Array.isArray(answer.days) ? answer.days : []
    if (!given.length) throw new FixtureError(`${at}: a drafted answer needs "days".`)
    const days: Wire[] = given.map((raw, index) => {
      const entry = record(raw)
      const where = `${at}.days[${index}]`
      if (!entry) throw new FixtureError(`${where} must be an object.`)
      const day = r.date(entry, where)
      const stops = Array.isArray(entry.stops) ? entry.stops : []
      return {
        date: day, departAt: r.instant(entry.departAt, day, where + '.departAt'), split: null,
        stops: stops.map((item, number) => {
          const stop = record(item)
          const here = `${where}.stops[${number}]`
          if (!stop) throw new FixtureError(`${here} must be an object.`)
          return { candidateId: r.candidate(stop.place, here), start: r.instant(stop.start, day, here + '.start'), end: r.instant(stop.end, day, here + '.end'), sourceIds: sourceIds(stop, here) }
        }),
      }
    })
    // With nothing to start from the planner insists on every day of the trip; the days the answer does not name are left empty.
    const fillDepartAt = typeof answer.fillDepartAt === 'string' ? answer.fillDepartAt : '09:00'
    for (const day of r.tripDays) {
      if (days.some(item => item.date === day) || start?.days.some(item => item.date === day)) continue
      days.push({ date: day, departAt: r.instant(fillDepartAt, day, at + '.fillDepartAt'), stops: [], split: null })
    }
    days.sort((a, b) => String(a.date).localeCompare(String(b.date)))
    return { kind: 'drafted', ...blank, days, sourceIds: sourceIds(answer, at), warnings: warnings(answer, at) }
  }
  if (answer.kind === 'patch') {
    const given = Array.isArray(answer.changes) ? answer.changes : []
    const changes = given.map((raw, index) => {
      const entry = record(raw)
      const where = `${at}.changes[${index}]`
      if (!entry) throw new FixtureError(`${where} must be an object.`)
      switch (entry.kind) {
        case 'add_stop': {
          const day = r.date(entry, where)
          return { ...blankChange, kind: 'add_stop', date: day, candidateId: r.candidate(entry.place, where), start: r.instant(entry.start, day, where + '.start'), end: r.instant(entry.end, day, where + '.end') }
        }
        case 'remove_stop': return { ...blankChange, kind: 'remove_stop', stopId: r.stop(entry, where).id }
        case 'retime': {
          const { id, day } = r.stop(entry, where)
          return { ...blankChange, kind: 'retime', stopId: id, start: r.instant(entry.start, day, where + '.start'), end: r.instant(entry.end, day, where + '.end') }
        }
        case 'retime_day': {
          const day = r.date(entry, where)
          return { ...blankChange, kind: 'retime_day', date: day, departAt: r.instant(entry.departAt, day, where + '.departAt') }
        }
        case 'reorder': {
          const day = r.date(entry, where)
          const places = Array.isArray(entry.places) ? entry.places : []
          if (!places.length) throw new FixtureError(`${where}: a reorder needs "places" in the new order.`)
          return { ...blankChange, kind: 'reorder', date: day, stopIds: places.map((place, number) => r.stop({ date: day, place }, `${where}.places[${number}]`).id) }
        }
        default: throw new FixtureError(`${where}.kind must be add_stop, remove_stop, retime, retime_day or reorder.`)
      }
    })
    return { kind: 'patch', ...blank, changes, sourceIds: sourceIds(answer, at), warnings: warnings(answer, at) }
  }
  throw new FixtureError(`${at}.kind must be "drafted" or "patch".`)
}

/**
 * The planning model for one plan job: the next canned answer when the trip has a fixture file with an unused one, otherwise `model`.
 * The first planning call of the job takes the answer (and records it as used); a repair call in the same job gets the same answer again.
 * A name that cannot be resolved fails the job (JobFailure) and consumes nothing; it never falls back to the real model.
 */
export function withStudyFixture(fixtures: StudyFixtures, model: ModelPort, tripId: string, context: Context): ModelPort {
  let taken: Wire | undefined
  return {
    async generate(input) {
      if (input.task !== 'draft' && input.task !== 'revise') return model.generate(input)
      if (taken) return structuredClone(taken)
      if (!tripFile.test(tripId)) return model.generate(input)
      const file = join(fixtures.dir, tripId + '.json')
      if (!existsSync(file)) return model.generate(input)
      const usedFile = join(fixtures.dir, tripId + '.used')
      try {
        const answers = readAnswers(file)
        const index = usedCount(usedFile)
        if (index >= answers.length) {
          if (!exhausted.has(tripId + '|' + fixtures.dir)) {
            exhausted.add(tripId + '|' + fixtures.dir)
            fixtures.log(`Study fixture: trip ${tripId} has used all ${answers.length} canned answers; the real planning model answers from now on.`)
          }
          return model.generate(input)
        }
        const wire = resolveAnswer(answers[index]!, context, `answer ${index + 1}`)
        markUsed(usedFile, index)
        fixtures.log(`Study fixture: trip ${tripId} used canned answer ${index + 1} of ${answers.length}.`)
        taken = wire
        return structuredClone(wire)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        fixtures.log(`Study fixture FAILED for trip ${tripId}: ${message} The job fails; the real model is NOT used.`)
        throw new JobFailure('INTERNAL', `The study fixture could not be applied: ${message}`)
      }
    },
  }
}
