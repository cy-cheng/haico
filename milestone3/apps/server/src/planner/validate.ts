import type { Itinerary, PlanningOption, Stop, TripView, Warning } from '@waymark/contracts'
import type { Validator } from '../model/index.js'
import { manualPreview, relinkLegs } from '../review/manual.js'
import { TripError } from '../review/service.js'
import { buildItinerary } from './build.js'
import { checkPreview, type CheckContext, type Issue } from './check.js'
import { readOutput } from './schema.js'

export type Planned =
  | { kind: 'proposal'; preview: Itinerary; sourceIds: string[]; warnings: Warning[] }
  | { kind: 'clarify'; question: string; options: PlanningOption[] }
  | { kind: 'infeasible'; reason: string }

export type ValidatorOptions = CheckContext & {
  // A model that is already answering a clarifying question may not ask another one.
  allowClarify: boolean
}

function stopsOf(itinerary: Itinerary): Stop[] {
  return itinerary.days.flatMap(day => [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])])
}

// The deterministic check of a model answer. Pass the result to `generateValidated`. After the call, `lastIssues()`
// says whether what still failed was impossible (INFEASIBLE) or the model not following the rules (UPSTREAM_UNAVAILABLE).
export function createPlanValidator(options: ValidatorOptions): Validator<Planned> & { lastIssues(): Issue[] } {
  let last: Issue[] = []
  const { view, base, sourceIds } = options
  const validate = ((raw: unknown) => {
    const fail = (issues: Issue[]) => {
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

    if (output.kind === 'infeasible') return { ok: true as const, value: { kind: 'infeasible' as const, reason: output.reason } }

    if (output.kind === 'clarify') {
      if (!options.allowClarify) return fail([{ message: 'Do not ask another question. Answer with a patch or a drafted plan.', conflict: false }])
      for (const option of output.options) unknown(option.sourceIds, `Option "${option.id}"`)
      if (issues.length) return fail(issues)
      return { ok: true as const, value: { kind: 'clarify' as const, question: output.question, options: output.options } }
    }

    unknown(output.sourceIds, 'The plan')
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
    const checked = checkPreview({ ...options, allowNoChange: output.warnings.length > 0 }, preview)
    issues.push(...checked.issues)
    if (issues.length) return fail(issues)
    last = []
    return { ok: true as const, value: { kind: 'proposal' as const, preview, sourceIds: [...new Set(output.sourceIds)], warnings: [...output.warnings, ...checked.warnings] } }
  }) as Validator<Planned> & { lastIssues(): Issue[] }
  validate.lastIssues = () => last
  return validate
}
