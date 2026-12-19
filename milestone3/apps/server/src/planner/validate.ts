import { unmetWishes } from './wishes.js'
import type { Alternative, ShortlistEdit } from './schema.js'
import type { Itinerary, PlanningOption, PlanRequest, Stop, TravelMode, TripView, Warning } from '@waymark/contracts'
import type { Validator } from '../model/index.js'
import { manualPreview, relinkLegs } from '../review/manual.js'
import { TripError } from '../review/service.js'
import { buildItinerary } from './build.js'
import { checkPreview, type CheckContext, type Issue } from './check.js'
import { membersLanguage, offLanguage, type TextKind } from './language.js'
import { joinDates, planMessages } from './messages.js'
import { readOutput } from './schema.js'

export type Planned =
  // `travel` is set only when the answer changes the trip's travel mode.
  | { kind: 'proposal'; preview: Itinerary; sourceIds: string[]; warnings: Warning[]; travel?: TravelMode; alternative?: Alternative; shortlist?: ShortlistEdit }
  | { kind: 'clarify'; question: string; options: PlanningOption[] }
  | { kind: 'infeasible'; reason: string }

export type ValidatorOptions = CheckContext & {
  // A model that is already answering a clarifying question may not ask another one.
  allowClarify: boolean
}

function stopsOf(itinerary: Itinerary): Stop[] {
  return itinerary.days.flatMap(day => [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])])
}

// How often each candidate is scheduled, by date. A place both groups of a split visit on one day counts once for that day,
// and a split's meetup stop is a rendezvous (often the station the trip started at), not a visit, so it is left out.
function placements(itinerary: Itinerary): Map<string, string[]> {
  const found = new Map<string, string[]>()
  const add = (candidateId: string, date: string) => found.set(candidateId, [...(found.get(candidateId) ?? []), date])
  for (const day of itinerary.days) {
    for (const stop of day.stops) if (stop.id !== day.split?.meetingStopId) add(stop.candidateId, day.date)
    const inBranches = new Set(day.split?.branches.flatMap(branch => branch.stops.map(stop => stop.candidateId)) ?? [])
    for (const candidateId of inBranches) add(candidateId, day.date)
  }
  return found
}

// The deterministic check of a model answer. Pass the result to `generateValidated`. After the call, `lastIssues()`
// says whether what still failed was impossible (INFEASIBLE) or the model not following the rules (UPSTREAM_UNAVAILABLE).
export function createPlanValidator(options: ValidatorOptions): Validator<Planned> & { lastIssues(): Issue[] } {
  let last: Issue[] = []
  const { view, base, sourceIds } = options
  const language = membersLanguage(options.request, view.memory.sources, view.trip.timezone)
  // A duplicate is asked about once; if the repair still has it, the members get a warning instead.
  let duplicateAsked = false
  let removalAsked = false
  // The language is asked about once too: text in the wrong language is worse than right, but a plan is better than a failed job.
  let languageAsked = false
  let languageAsking = false
  const wrongLanguage = (texts: { text: string; kind?: TextKind }[], what: string): Issue[] => {
    if (languageAsked || !texts.some(item => offLanguage(item.text, language, item.kind))) return []
    languageAsking = true
    return [{ message: `Write the ${what} in ${language.name}, the members' language.`, conflict: false }]
  }
  const validate = ((raw: unknown) => {
    const fail = (issues: Issue[]) => {
      if (languageAsking) languageAsked = true
      last = issues
      return { ok: false as const, errors: issues.map(issue => issue.message) }
    }
    const read = readOutput(raw)
    if (!read.ok) return fail(read.errors.map(message => ({ message, conflict: false })))
    const output = read.value
    const issues: Issue[] = []
    const unknown = (ids: string[], where: string) => {
      for (const id of ids) if (!sourceIds.has(id)) issues.push({ message: `${where} cites unknown source "${id}". Use only source IDs from the input.`, conflict: false })
    }

    if (output.kind === 'infeasible') {
      const wrong = wrongLanguage([{ text: output.reason }], 'reason')
      if (wrong.length) return fail(wrong)
      return { ok: true as const, value: { kind: 'infeasible' as const, reason: output.reason } }
    }

    if (output.kind === 'clarify') {
      if (!options.allowClarify) return fail([{ message: 'Do not ask another question. Answer with a patch or a drafted plan.', conflict: false }])
      for (const option of output.options) unknown(option.sourceIds, `Option "${option.id}"`)
      issues.push(...wrongLanguage([{ text: output.question }], 'question'),
        ...wrongLanguage(output.options.map(option => ({ text: option.label, kind: 'label' as const })), 'option labels'))
      if (issues.length) return fail(issues)
      return { ok: true as const, value: { kind: 'clarify' as const, question: output.question, options: output.options } }
    }

    unknown(output.sourceIds, 'The plan')
    const travel = output.travel && output.travel !== (view.trip.details?.transport ?? 'transit') ? output.travel : undefined
    issues.push(...wrongLanguage(output.warnings.map(warning => ({ text: warning.message })), 'warnings'))
    if (output.alternative) issues.push(...wrongLanguage([{ text: output.alternative.label, kind: 'label' as const }], 'plan B label'))
    // Shortlist removals name candidates of this trip that are still on the list.
    const listed = new Map(view.memory.candidates.filter(candidate => candidate.state !== 'excluded').map(candidate => [candidate.id, candidate]))
    for (const id of output.shortlist.remove) {
      if (!listed.has(id)) issues.push({ message: `LIST_REMOVE names "${id}", which is not on the shortlist. Use candidate IDs from the input.`, conflict: false })
    }
    const listChanged = output.shortlist.remove.length + output.shortlist.add.length > 0
    let preview: Itinerary
    if (output.kind === 'patch') {
      if (!base) return fail([{ message: 'There is no itinerary to patch. Answer with a drafted plan.', conflict: false }])
      const candidates = new Map(view.memory.candidates.map(candidate => [candidate.id, candidate]))
      const stopIds = new Set(stopsOf(base).map(stop => stop.id))
      for (const [index, change] of output.changes.entries()) {
        if ('candidateId' in change) {
          const candidate = candidates.get(change.candidateId)
          if (!candidate || candidate.state !== 'resolved') issues.push({ message: `changes[${index}] uses candidate "${change.candidateId}", which is not a resolved candidate. Use one of: ${[...candidates.values()].filter(item => item.state === 'resolved').map(item => item.id).join(', ')}.`, conflict: false })
        }
        if ('stopId' in change && !stopIds.has(change.stopId)) {
          issues.push({ message: `changes[${index}] uses stop "${change.stopId}", which is not in the current itinerary. Use one of: ${[...stopIds].join(', ')}.`, conflict: false })
        }
        if (change.kind === 'reorder') for (const id of change.stopIds) if (!stopIds.has(id)) issues.push({ message: `changes[${index}] lists unknown stop "${id}".`, conflict: false })
      }
      if (issues.length) return fail(issues)
      try {
        preview = output.changes.length ? manualPreview(view, base, output.changes, { skipValidation: true }).preview : structuredClone(base)
      } catch (error) {
        if (!(error instanceof TripError)) throw error
        return fail([{ message: error.message, conflict: error.code === 'INFEASIBLE' }])
      }
      for (const day of preview.days) {
        const earlier = base.days.find(item => item.date === day.date)
        if (earlier && JSON.stringify(earlier) !== JSON.stringify(day)) relinkLegs(day)
      }
    } else {
      const built = buildItinerary(view.trip, base, output.days)
      if (built.errors.length) return fail(built.errors.map(message => ({ message, conflict: false })))
      preview = built.itinerary
    }
    const duplicates: Warning[] = []
    let asking = false
    let askingRemoval = false
    // A place the request asks to remove that is still in the plan: asked about once, then the members are warned.
    for (const name of stillThere(options.request, view, base, preview, output.warnings)) {
      if (!removalAsked) {
        askingRemoval = true
        issues.push({ message: `The request asks to remove ${name}, but it is still in the plan. Remove its stop, or say in a warning why it stays.`, conflict: false })
      } else {
        duplicates.push({ code: 'REMOVAL_MISSING', message: planMessages(language).stillThere({ name }) })
      }
    }
    const checked = checkPreview({ ...options, language, allowNoChange: output.warnings.length > 0 || travel !== undefined || listChanged }, preview)
    issues.push(...checked.issues)
    // A place taken off the shortlist cannot stay in the plan.
    const scheduled = new Set(stopsOf(preview).map(stop => stop.candidateId))
    for (const id of output.shortlist.remove) {
      if (scheduled.has(id)) issues.push({ message: `LIST_REMOVE takes ${listed.get(id)?.label ?? id} off the shortlist, but it still has a stop. Remove its stop too.`, conflict: false })
    }
    const before = base ? placements(base) : new Map<string, string[]>()
    for (const [candidateId, dates] of placements(preview)) {
      if (dates.length < 2 || dates.length <= (before.get(candidateId)?.length ?? 0)) continue
      const name = view.memory.candidates.find(item => item.id === candidateId)?.label ?? candidateId
      if (!duplicateAsked) {
        asking = true
        issues.push({ message: `${name} would be on ${joinDates(dates)}. Move it instead of adding it again, unless the request asks for a second visit.`, conflict: false })
      } else {
        duplicates.push({ code: 'DUPLICATE_PLACE', message: planMessages(language).duplicate({ name, dates }), date: dates.at(-1) })
      }
    }
    if (issues.length) {
      if (asking) duplicateAsked = true
      if (askingRemoval) removalAsked = true
      return fail(issues)
    }
    last = []
    // Settings and wishes the members stated that the plan breaks (a day ending after "back by 8 pm", more stops than "at most 6 a day"):
    // worked out here, so the members are told even when the model did not say so.
    const found = unmetWishes(view, preview, language, base)
    // A safety net: when the model already said which wish the plan breaks, its words stand and these are not added a second time.
    const unmet = output.warnings.some(warning => warning.code === 'WISH_UNMET') ? { ...found, warnings: [] } : found
    const alternative = output.alternative ?? unmet.alternative
    return { ok: true as const, value: { kind: 'proposal' as const, preview, sourceIds: [...new Set(output.sourceIds)],
      warnings: [...output.warnings, ...checked.warnings, ...duplicates, ...unmet.warnings], ...(travel && { travel }),
      ...(alternative && { alternative }), ...(listChanged && { shortlist: output.shortlist }) } }
  }) as Validator<Planned> & { lastIssues(): Issue[] }
  validate.lastIssues = () => last
  return validate
}

// Words that ask for a place to leave the plan, in the languages members write in.
const removalWords = /remove|drop|skip|delete|cancel|take (?:out|off)|no longer|拿掉|移除|刪掉|刪除|不去|不要去|取消|去掉|砍掉|削除|やめ/i

// Places the request names next to a removal word that the preview still schedules, unless a warning explains it. Matching is by the
// place's label or Google name inside the same sentence, so it catches the common case ("拿掉八坂神社") and misses a nickname.
function stillThere(request: PlanRequest, view: TripView, base: Itinerary | null, preview: Itinerary, warnings: Warning[]): string[] {
  const text = request.kind === 'draft' || request.kind === 'revise' ? request.instruction ?? '' : ''
  if (!base || !text) return []
  const sentences = text.split(/[.!?。！？\n；;，,]/).filter(part => removalWords.test(part))
  if (!sentences.length) return []
  const scheduled = (itinerary: Itinerary) => new Set(stopsOf(itinerary).map(stop => stop.candidateId))
  const before = scheduled(base)
  const after = scheduled(preview)
  const found: string[] = []
  for (const candidate of view.memory.candidates) {
    if (!before.has(candidate.id) || !after.has(candidate.id)) continue
    const names = [candidate.label, candidate.place?.name].filter((name): name is string => !!name && name.trim().length >= 2)
    const lower = (value: string) => value.toLowerCase()
    if (!names.some(name => sentences.some(part => lower(part).includes(lower(name))))) continue
    if (warnings.some(warning => names.some(name => lower(warning.message).includes(lower(name))))) continue
    found.push(candidate.place?.name ?? candidate.label)
  }
  return found
}
