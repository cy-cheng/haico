// Pure helpers for the chat proposal cards (#1 Day diff, #17 Draft ready). No React Native imports, so tests can load them.
import type { Candidate, Day, Itinerary, Proposal, Stop } from '@waymark/contracts'

export const clock = (iso: string) => iso.slice(11, 16)
export const span = (stop: Pick<Stop, 'start' | 'end'>) => `${clock(stop.start)}–${clock(stop.end)}`
/** "2026-11-20" → "11/20". */
export const monthDay = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`

const allStops = (day: Day | undefined) => day ? [...day.stops, ...(day.split?.branches.flatMap((branch) => branch.stops) ?? [])] : []

export type DiffRow = { kind: 'add' | 'move' | 'remove'; stopId: string; candidateId: string; time: string; oldTime?: string; start: string }
export type DayDiff = { date: string; rows: DiffRow[]; departure?: { from: string; to: string } }

/** Stop-level changes per day between the accepted itinerary and a proposal preview. Stops match by id, then by place. */
export function diffDays(preview: Itinerary, before: Itinerary | null): DayDiff[] {
  const dates = [...new Set([...preview.days.map((day) => day.date), ...(before?.days.map((day) => day.date) ?? [])])].sort()
  const result: DayDiff[] = []
  for (const date of dates) {
    const next = preview.days.find((day) => day.date === date)
    const old = before?.days.find((day) => day.date === date)
    const previous = allStops(old)
    const matched = new Set<string>()
    const rows: DiffRow[] = []
    for (const stop of allStops(next)) {
      const same = previous.find((entry) => !matched.has(entry.id) && entry.id === stop.id)
        ?? previous.find((entry) => !matched.has(entry.id) && entry.candidateId === stop.candidateId)
      if (!same) { rows.push({ kind: 'add', stopId: stop.id, candidateId: stop.candidateId, time: span(stop), start: stop.start }); continue }
      matched.add(same.id)
      if (same.start !== stop.start || same.end !== stop.end) {
        rows.push({ kind: 'move', stopId: stop.id, candidateId: stop.candidateId, time: span(stop), oldTime: span(same), start: stop.start })
      }
    }
    for (const stop of previous) {
      if (!matched.has(stop.id)) rows.push({ kind: 'remove', stopId: stop.id, candidateId: stop.candidateId, time: span(stop), start: stop.start })
    }
    rows.sort((a, b) => a.start.localeCompare(b.start))
    const departure = old && next && old.departAt !== next.departAt ? { from: clock(old.departAt), to: clock(next.departAt) } : undefined
    if (rows.length || departure) result.push({ date, rows, ...(departure ? { departure } : {}) })
  }
  return result
}

/** First day whose preview differs from the accepted itinerary (where Apply should land). */
/**
 * The first day whose stops a proposal changes: where the app lands after Apply. Only stops count (place, time, group), so a moved start time or
 * a re-timed leg on an empty day does not send the member to that empty day. Falls back to any difference.
 */
export function firstChangedDate(preview: Itinerary, before: Itinerary | null) {
  const stops = (day: Itinerary['days'][number] | undefined) => JSON.stringify(day ? [day.stops, day.split?.branches.map((branch) => branch.stops) ?? null]
    .flat(2).filter(Boolean).map((stop) => stop && [stop.candidateId, stop.start, stop.end]) : [])
  const old = (date: string) => before?.days.find((item) => item.date === date)
  return preview.days.find((day) => stops(day) !== stops(old(day.date)))?.date
    ?? preview.days.find((day) => JSON.stringify(day) !== JSON.stringify(old(day.date)))?.date
}

export type DraftLine = { date: string; city: string | null; names: string[]; stops: number }

/** One summary line per draft day: city, up to three stop names (with "split" where the group splits), stop count. */
export function draftLines(preview: Itinerary, candidates: readonly Candidate[]): DraftLine[] {
  const find = (id: string) => candidates.find((candidate) => candidate.id === id)
  return preview.days.map((day) => {
    const names = day.stops.map((stop) => find(stop.candidateId)?.label ?? 'Saved place')
    if (day.split) {
      const at = day.stops.findIndex((stop) => stop.id === day.split!.afterStopId)
      names.splice(at < 0 ? names.length : at + 1, 0, 'split')
    }
    const short = names.length <= 3 ? names : day.split ? [names[0], 'split', names.at(-1)!] : names.slice(0, 3)
    return { date: day.date, city: find(day.stops[0]?.candidateId ?? '')?.place?.city ?? null, names: short, stops: allStops(day).length }
  })
}

/** "1 to clarify · Riverside café": unresolved saved places plus the proposal's own warnings. */
export function clarifyItems(proposal: Proposal, candidates: readonly Candidate[]) {
  return [...candidates.filter((candidate) => candidate.state === 'unresolved').map((candidate) => candidate.label),
    ...proposal.warnings.map((warning) => warning.message)]
}

/** Typed requests that ask for the whole trip ("Plan our 3 days", "draft the full itinerary") start a fresh draft. */
export const wantsFullDraft = (text: string) =>
  /\b(whole|entire|full)\s+(trip|itinerary|plan)\b|\b(all|our|the|\d+|two|three|four|five|six|seven)\s+days\b|\bdraft\b/i.test(text)

/** "Dadaocheng · Old-town stroll" → "Dadaocheng" (the short label in the user's pick bubble). */
export const shortLabel = (label: string) => label.split(' · ')[0].trim() || label
