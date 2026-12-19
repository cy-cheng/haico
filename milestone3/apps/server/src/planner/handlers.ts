import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  AsyncCommand, GenerationInput, Itinerary, MemorySnapshot, ModelPort, Outcome, Place, PlaceFacts, PlanningOption, PlanRequest, Proposal, RoutesPort,
} from '@waymark/contracts'
import { appendChat } from '../chat/index.js'
import { readTrip, saveTrip } from '../db/index.js'
import { canonical } from '../jobs/canonical.js'
import { JobFailure, type JobContext, type JobHandler, type JobQueue } from '../jobs/index.js'
import { generateValidated, ProviderError } from '../model/index.js'
import { manualDifferences } from '../review/manual-differences.js'
import { memberTrip, pendingProposal, requireBase, storeProposal, TripError } from '../review/service.js'
import { collectFacts } from './facts.js'
import { membersLanguage } from './language.js'
import { planMessages } from './messages.js'
import { instruction, renderInput } from './prompt.js'
import { outputSchema } from './schema.js'
import { localDate, tripDates, validInstant } from './time.js'
import { estimateTravel, tripTravel } from './travel.js'
import { requestScope } from './day-scope.js'
import { withStudyFixture, type StudyFixtures } from './study-fixtures.js'
import { createPlanValidator, type Planned } from './validate.js'
import { editShortlist, findAdditions } from './shortlist.js'

type PlanCommand = Omit<Extract<AsyncCommand, { kind: 'plan' }>, 'request'> & {
  request: Extract<PlanRequest, { kind: 'draft' | 'revise' }>
}
type AnswerCommand = Extract<AsyncCommand, { kind: 'answer' }>
type Meta = { requestSourceId: string | null }
type Clarify = Extract<Outcome, { kind: 'clarify' }>

// What one planning job calls out to. Built per job so usage lands on that trip and job (W2's recordProviderAttempts
// supplies the `observe` passed to each adapter).
export type PlannerServices = {
  model: ModelPort
  // Opening hours, `MemoryPort.facts`. Without it hours are neither shown to the model nor checked.
  facts?: (placeId: string, date: string, timezone: string) => Promise<PlaceFacts>
  // Estimates the travel time of the legs a plan creates. Optional.
  routes?: RoutesPort
  // Finds a place by name, for a place a member asks to put on the shortlist. Without it the place is added by name and waits for a match.
  search?: (query: string) => Promise<Place[]>
}

export type PlannerDeps = {
  db: DatabaseSync
  services: PlannerServices | ((job: { tripId: string; jobId: string; kind: string }) => PlannerServices)
  // `MemoryPort.snapshot`. Defaults to the memory stored with the trip.
  snapshot?: (tripId: string) => Promise<MemorySnapshot>
  // The queue's own retry stays off: generateValidated already retries once and repairs once.
  timeoutMs?: number
  // Study use only (WAYMARK_STUDY_FIXTURES): canned planning-model answers per trip. Off when absent. See study-fixtures.ts.
  studyFixtures?: StudyFixtures
}

function invalid(message: string): never {
  throw new TripError(422, 'INVALID_INPUT', message)
}

// Runs inside the enqueue transaction, so a bad context never becomes a job.
function validatePlan(db: DatabaseSync, tripId: string, command: PlanCommand): void {
  const context = command.request.context
  if (!context) return
  const view = readTrip(db, tripId)
  if (!view) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
  if (!tripDates(view.trip.firstDate, view.trip.lastDate).includes(context.date)) invalid('The date is not a day of this trip.')
  const window = context.window
  if (window) {
    if (!validInstant(window.start) || !validInstant(window.end) || Date.parse(window.start) >= Date.parse(window.end)
      || localDate(window.start, view.trip.timezone) !== context.date || localDate(window.end, view.trip.timezone) !== context.date) {
      invalid('The window must start before it ends, and both times must fall on the chosen date in the trip time zone.')
    }
  }
  const selected = context.selectedOption
  if (selected) {
    const summary = view.memory.summaries.find(item => item.id === selected.summaryId)
    const poll = summary?.poll?.id === selected.pollId ? summary.poll : undefined
    const option = poll?.options.find(item => item.id === selected.optionId)
    if (!option) invalid('The selected option does not belong to that summary and poll.')
  }
}

type JobRow = { kind: string; payload: unknown; meta: Meta; result: unknown }

function readJob(db: DatabaseSync, tripId: string, jobId: string): JobRow | null {
  const row = db.prepare('SELECT kind, payload, meta, status, result FROM job_queue WHERE trip_id = ? AND id = ?').get(tripId, jobId)
  if (!row) return null
  return {
    kind: String(row.kind), payload: JSON.parse(String(row.payload)), meta: JSON.parse(String(row.meta)),
    result: row.status === 'succeeded' && row.result ? JSON.parse(String(row.result)) : null,
  }
}

// The question a plan job asked, the plan it belongs to, and what the member chose. Refuses anything that is not a
// pending clarification of this trip, an option that is not one of its options, and a plan that is no longer current.
function resolveAnswer(db: DatabaseSync, tripId: string, answer: AnswerCommand) {
  const original = readJob(db, tripId, answer.jobId)
  if (!original) throw new TripError(404, 'NOT_FOUND', 'Job not found.')
  const clarify = original.result as Outcome | null
  if ((original.kind !== 'plan.draft' && original.kind !== 'plan.revise') || clarify?.kind !== 'clarify') {
    invalid('That job did not ask a question.')
  }
  let option: PlanningOption | undefined
  if (answer.optionId !== undefined) {
    option = clarify.options?.find(item => item.id === answer.optionId)
    if (!option) invalid('That option does not belong to the question.')
  }
  const root = original.payload as PlanCommand
  const view = readTrip(db, tripId)
  if (!view) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
  requireBase(view, root.base)
  return { root, clarify, option, rootSourceId: original.meta.requestSourceId }
}

export function createPlannerHandlers(deps: PlannerDeps): {
  'plan.draft': JobHandler<PlanCommand, Meta>
  'plan.revise': JobHandler<PlanCommand, Meta>
  answer: JobHandler<AnswerCommand, Meta>
} {
  const { db } = deps
  const common = { maxAttempts: 1, timeoutMs: deps.timeoutMs ?? 200_000 }
  const plan: JobHandler<PlanCommand, Meta> = {
    ...common,
    validate: ({ db: handle, tripId, payload }) => validatePlan(handle, tripId, payload),
    run: ctx => execute(ctx, ctx.job.payload, null),
  }
  return {
    'plan.draft': plan,
    'plan.revise': plan,
    answer: {
      ...common,
      validate: ({ db: handle, tripId, payload }) => void resolveAnswer(handle, tripId, payload),
      run: ctx => {
        const { root, clarify, option, rootSourceId } = resolveAnswer(db, ctx.job.tripId, ctx.job.payload)
        return execute(ctx, root, { clarify, option, rootSourceId })
      },
    },
  }

  async function execute(
    ctx: JobContext<PlanCommand | AnswerCommand, Meta>, command: PlanCommand,
    answer: { clarify: Clarify; option: PlanningOption | undefined; rootSourceId: string | null } | null,
  ): Promise<Outcome> {
    const { job, signal } = ctx
    const view = memberTrip(db, job.tripId, job.memberId)
    requireBase(view, command.base)
    const editing = command.replacesProposalId ? pendingProposal(db, view, command.replacesProposalId) : undefined
    if (editing) requireBase(view, editing.base)
    const start: Itinerary | null = editing?.preview ?? view.accepted?.itinerary ?? null
    if (command.request.kind === 'revise' && !start) {
      throw new TripError(422, 'INFEASIBLE', 'There is no itinerary to revise yet. Ask for a first plan instead.')
    }
    const memory = deps.snapshot ? await deps.snapshot(job.tripId) : view.memory
    if (memory.revision !== command.base.memoryRevision) {
      throw new JobFailure('STALE_BASE', 'Refresh this trip and review the new version.',
        { current: { planVersion: view.accepted?.version ?? 0, memoryRevision: memory.revision } })
    }
    const planned = { ...view, memory }

    // A request that names one day ("plan Day 1", "排第二天") changes only that day, also when it came from Discord or typed words.
    // A draft that came without words (Generate plan in Discord) takes the scope the group last asked for in the chat ("Alex 幫我們排第一天吧").
    if (!command.request.context) {
      const inferred = requestScope({ ...view, memory }, command.request, job.meta.requestSourceId)
      if (inferred) command = { ...command, request: { ...command.request, context: inferred } as PlanCommand['request'] }
    }
    const context = command.request.context
    const dates = context ? [context.date] : tripDates(view.trip.firstDate, view.trip.lastDate)
    const services = typeof deps.services === 'function' ? deps.services({ tripId: job.tripId, jobId: job.id, kind: job.kind }) : deps.services
    const facts = await collectFacts(planned, dates, services.facts, signal)
    signal.throwIfAborted()

    const input = generationInput(planned, command, job.meta.requestSourceId, answer, editing)
    const validator = createPlanValidator({
      view: planned, base: start, request: command.request, facts, sourceIds: new Set(memory.sources.map(source => source.id)),
      allowClarify: answer === null && !context?.selectedOption,
    })
    let result: Planned
    try {
      result = (await generateValidated({
        model: deps.studyFixtures ? withStudyFixture(deps.studyFixtures, services.model, job.tripId, { view: planned, start, dates }) : services.model,
        validate: validator,
        input: {
          task: command.request.kind, instruction, jsonSchema: outputSchema,
          text: renderInput(input, start, planned, facts, dates),
        },
      })).value
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      const issues = validator.lastIssues()
      if (error.reason === 'invalid_response' && issues.length > 0 && issues.every(issue => issue.conflict)) {
        throw new JobFailure('INFEASIBLE', 'That cannot be scheduled: ' + issues.map(issue => issue.message).join(' '))
      }
      throw new JobFailure('UPSTREAM_UNAVAILABLE', error.reason === 'invalid_response'
        ? 'The planning model did not return a valid plan, even after one correction. Try again.'
        : 'The planning model is unavailable right now. Try again.')
    }
    signal.throwIfAborted()

    if (result.kind === 'infeasible') throw new JobFailure('INFEASIBLE', result.reason)
    if (result.kind === 'clarify') {
      const clarify: Clarify = { kind: 'clarify', question: result.question, ...(result.options.length > 0 && { options: result.options }) }
      return ctx.commit(() => {
        appendChat(db, job.tripId, { kind: 'clarify', jobId: job.id, question: clarify.question, ...(clarify.options && { options: clarify.options }) })
        return clarify
      })
    }

    const travelWarnings = await estimateTravel(planned, start, result.preview, services.routes, signal,
      membersLanguage(command.request, planned.memory.sources, planned.trip.timezone), result.travel ?? tripTravel(planned), result.travel !== undefined)
    const warnings = [...result.warnings, ...travelWarnings]
    const language = membersLanguage(command.request, planned.memory.sources, planned.trip.timezone)
    // Places to put on the shortlist are looked up before the write, like every network call.
    const additions = await findAdditions(result.shortlist?.add ?? [], services.search, signal)
    return ctx.commit((): Outcome => {
      // The trip may have moved on while the model was thinking. Check again with the write.
      const current = memberTrip(db, job.tripId, job.memberId)
      requireBase(current, command.base)
      const replaced = command.replacesProposalId ? pendingProposal(db, current, command.replacesProposalId) : undefined
      if (replaced) requireBase(current, replaced.base)
      // Shortlist changes the members asked for are made now: they are not part of a version. The new proposal is based on the memory
      // as it is after them, so it can still be applied.
      const listed = result.shortlist ? editShortlist(current, job.memberId, result.shortlist.remove, additions, language) : null
      const base = listed ? { ...command.base, memoryRevision: current.memory.revision } : command.base
      if (listed) warnings.unshift({ code: 'LIST_CHANGED', message: listed })
      const accepted = current.accepted?.itinerary ?? withoutStops(result.preview)
      const { differences, sourceIds } = manualDifferences(current, accepted, result.preview)
      if (result.travel) differences.unshift(travelDifference(tripTravel(current), result.travel))
      // The model answered with a note and nothing differs from the accepted itinerary: there is nothing to apply or keep, so no proposal is
      // stored. The member gets the note as the answer. (A first plan has no accepted itinerary and always differs from it.)
      if (current.accepted && differences.length === 0 && sameItinerary(result.preview, accepted)) {
        if (replaced) {
          // The member was changing a pending proposal and the answer is "as it is": that proposal is superseded, not left waiting.
          storeProposal(db, job.tripId, { ...replaced, status: 'stale' })
          current.pending = current.pending.filter(other => other.id !== replaced.id)
          saveTrip(db, current)
        }
        if (listed) saveTrip(db, current)
        const notes = warnings.map(warning => warning.message).filter(Boolean)
        const answered = notes.length > 0 ? notes : [planMessages(language).nothingToChange]
        // Only the shortlist changed: say so in the title, not "nothing to change".
        const chinese = language.code === 'zh-Hant' || language.code === 'zh-Hans'
        const title = listed ? (chinese ? '清單已更新' : language.code === 'ja' ? 'リストを更新しました' : 'Shortlist updated') : undefined
        appendChat(db, job.tripId, { kind: 'answer', jobId: job.id, notes: answered, ...(title && { title }) })
        return { kind: 'answer', notes: answered, ...(title && { title }) }
      }
      const proposal: Proposal = {
        id: randomUUID(), status: 'pending', base, preview: result.preview, differences, warnings,
        ...(result.travel && { travel: result.travel }), ...(result.alternative && { alternative: result.alternative }),
        sourceIds: [...new Set([...result.sourceIds, ...sourceIds, ...(answer?.rootSourceId ? [answer.rootSourceId] : []),
          ...(job.meta.requestSourceId ? [job.meta.requestSourceId] : [])])],
      }
      storeProposal(db, job.tripId, proposal)
      if (replaced) {
        storeProposal(db, job.tripId, { ...replaced, status: 'stale' })
        current.pending = current.pending.filter(other => other.id !== replaced.id)
      }
      current.pending.push(proposal)
      saveTrip(db, current)
      appendChat(db, job.tripId, { kind: 'proposal', jobId: job.id, proposalId: proposal.id })
      return { kind: 'proposal', proposalId: proposal.id }
    })
  }
}

const travelNames = { transit: 'public transport', drive: 'car', scooter: 'scooter', walk: 'walking', bike: 'bike' } as const
// The proposal line for a new travel mode. Like every difference it is English; the apps show it as it is.
export const travelDifference = (from: keyof typeof travelNames, to: keyof typeof travelNames) =>
  `Travel between stops by ${travelNames[to]} (was ${travelNames[from]}); travel times follow it`

const sameItinerary = (a: Itinerary, b: Itinerary) =>
  a.days.length === b.days.length && a.days.every((day, index) => canonical(day) === canonical(b.days[index]))

function withoutStops(itinerary: Itinerary): Itinerary {
  return { days: itinerary.days.map(day => ({ date: day.date, departAt: day.departAt, stops: [], legs: [], split: null })) }
}

// B-2: the input is fixed from the trip as it is now. A chosen poll option or a clarification answer travels in `answers`.
function generationInput(
  view: ReturnType<typeof memberTrip>, command: PlanCommand, requestSourceId: string | null,
  answer: { clarify: Clarify; option: PlanningOption | undefined; rootSourceId: string | null } | null, editing: Proposal | undefined,
): GenerationInput {
  const sources = view.memory.sources
  const own = sources.find(source => source.id === requestSourceId)
  const answers: GenerationInput['answers'] = []
  const selected = command.request.context?.selectedOption
  if (answer) {
    if (own) answers.push({ ...own, ...(answer.option && { selectedOption: answer.option }) })
  } else if (selected && own) {
    const summary = view.memory.summaries.find(item => item.id === selected.summaryId)
    const option = summary?.poll?.options.find(item => item.id === selected.optionId)
    if (option) {
      answers.push({ ...own, selectedOption: { id: option.id, label: option.label, sourceIds: [...new Set(summary!.notes.flatMap(note => note.sourceIds))] } })
    }
  }
  return {
    trip: view.trip, members: view.members, memory: view.memory, accepted: view.accepted, request: command.request,
    requestSourceId: (answer ? answer.rootSourceId : requestSourceId) ?? '', editing: editing ?? null, answers,
  }
}

export function registerPlanner(queue: JobQueue, deps: PlannerDeps): void {
  const handlers = createPlannerHandlers(deps)
  queue.register('plan.draft', handlers['plan.draft'])
  queue.register('plan.revise', handlers['plan.revise'])
  queue.register('answer', handlers.answer)
}
