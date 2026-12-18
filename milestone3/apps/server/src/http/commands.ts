import type { Branch, Command, Day, ManualChange, MemoryEdit, PlanContext, PlanRequest, Reaction, ReadScope, SplitBranchDraft, SummaryRange } from '@waymark/contracts'
import type { ManualPlanCommand } from '../review/manual-jobs.js'
import { TripError } from '../review/service.js'
import { readTripPatch } from '../trip/lifecycle.js'

function invalid(message: string): never {
  throw new TripError(422, 'INVALID_INPUT', message)
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Expected a JSON object.')
  return value as Record<string, unknown>
}

function string(value: unknown, field: string, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) invalid('Invalid ' + field + '.')
  return value
}

function number(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid('Invalid ' + field + '.')
  return value
}

function only(obj: Record<string, unknown>, names: string[]) {
  if (Object.keys(obj).some(key => !names.includes(key))) invalid('Unexpected command field.')
}

function memoryEdit(value: unknown): MemoryEdit {
  const edit = record(value)
  switch (edit.kind) {
    case 'vote': {
      only(edit, ['kind', 'candidateId', 'value'])
      if (edit.value !== null && !['heart', 'check', 'minus', 'cross'].includes(String(edit.value))) invalid('Unknown reaction.')
      if (edit.value !== null && typeof edit.value !== 'string') invalid('Invalid reaction.')
      return { kind: edit.kind, candidateId: string(edit.candidateId, 'candidateId'), value: edit.value as Reaction | null }
    }
    case 'set_candidate_note':
      only(edit, ['kind', 'candidateId', 'text'])
      return { kind: edit.kind, candidateId: string(edit.candidateId, 'candidateId'), text: edit.text === null ? null : string(edit.text, 'text', 2000) }
    case 'vote_option':
      only(edit, ['kind', 'summaryId', 'pollId', 'optionId'])
      return { kind: edit.kind, summaryId: string(edit.summaryId, 'summaryId'), pollId: string(edit.pollId, 'pollId'), optionId: edit.optionId === null ? null : string(edit.optionId, 'optionId') }
    case 'resolve':
    case 'switch_branch':
      only(edit, ['kind', 'candidateId', 'placeId'])
      return { kind: edit.kind, candidateId: string(edit.candidateId, 'candidateId'), placeId: string(edit.placeId, 'placeId') }
    case 'exclude':
    case 'restore':
      only(edit, ['kind', 'candidateId'])
      return { kind: edit.kind, candidateId: string(edit.candidateId, 'candidateId') }
    case 'add_place':
      only(edit, ['kind', 'label', 'url', 'placeId'])
      return { kind: edit.kind, label: string(edit.label, 'label', 120),
        ...('url' in edit && { url: string(edit.url, 'url', 2000) }), ...('placeId' in edit && { placeId: string(edit.placeId, 'placeId') }) }
    case 'preference':
      only(edit, ['kind', 'preferenceId', 'text', 'confirmed'])
      if (typeof edit.confirmed !== 'boolean') invalid('Invalid confirmed.')
      return { kind: edit.kind, preferenceId: string(edit.preferenceId, 'preferenceId'), text: string(edit.text, 'text', 500), confirmed: edit.confirmed }
    case 'edit_note':
      only(edit, ['kind', 'summaryId', 'noteId', 'text'])
      return { kind: edit.kind, summaryId: string(edit.summaryId, 'summaryId'), noteId: string(edit.noteId, 'noteId'), text: string(edit.text, 'text', 400) }
    default: throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This memory edit is not available.')
  }
}

function tripDate(value: unknown): string {
  const date = string(value, 'date', 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) invalid('Use a date in YYYY-MM-DD format.')
  return date
}

function instant(value: unknown, field: string): string {
  const time = string(value, field, 64)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(time)
    || !Number.isFinite(Date.parse(time))) invalid('Use an ISO timestamp with a timezone offset for ' + field + '.')
  return time
}

function list(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid('Invalid ' + field + '.')
  return value
}

function memberIds(value: unknown): string[] {
  return list(value, 'memberIds', 32).map(id => string(id, 'memberId'))
}

function draftStop(value: unknown) {
  const stop = record(value)
  only(stop, ['candidateId', 'start', 'end'])
  return { candidateId: string(stop.candidateId, 'candidateId'), start: instant(stop.start, 'start'), end: instant(stop.end, 'end') }
}

function fullStop(value: unknown) {
  const stop = record(value)
  only(stop, ['id', 'candidateId', 'start', 'end', 'sourceIds'])
  return { id: string(stop.id, 'stop id'), candidateId: string(stop.candidateId, 'candidateId'), start: instant(stop.start, 'start'), end: instant(stop.end, 'end'), sourceIds: [] as string[] }
}

function branchDraft(value: unknown): SplitBranchDraft {
  const branch = record(value)
  only(branch, ['memberIds', 'stops'])
  return { memberIds: memberIds(branch.memberIds), stops: list(branch.stops, 'stops', 24).map(stop => draftStop(stop)) }
}

// A whole Day['split'], as the planner stores it. The server rebuilds the legs and the sources from the candidates, so only ids, members,
// candidates and times are read from it.
function fullSplit(value: unknown): NonNullable<Day['split']> {
  const split = record(value)
  only(split, ['afterStopId', 'meetingStopId', 'branches'])
  const branches = list(split.branches, 'branches', 2)
  if (branches.length !== 2) invalid('A split has exactly two groups.')
  const read = branches.map((item): Branch => {
    const branch = record(item)
    only(branch, ['memberIds', 'stops', 'legs'])
    if ('legs' in branch) list(branch.legs, 'legs', 64)
    const stops = list(branch.stops, 'stops', 24).map(fullStop)
    return { memberIds: memberIds(branch.memberIds), stops, legs: [] }
  }) as [Branch, Branch]
  return { afterStopId: string(split.afterStopId, 'afterStopId'), meetingStopId: string(split.meetingStopId, 'meetingStopId'), branches: read }
}

// What this server can do beyond the local itinerary edits. `routes` is on when a Routes provider is configured.
export type CommandFeatures = { routes?: boolean }

function manualChange(value: unknown, features: CommandFeatures): ManualChange {
  const change = record(value)
  switch (change.kind) {
    case 'reorder': {
      only(change, ['kind', 'date', 'stopIds'])
      if (!Array.isArray(change.stopIds) || !change.stopIds.length || change.stopIds.length > 64) invalid('List the stops in their new order.')
      return { kind: change.kind, date: tripDate(change.date), stopIds: change.stopIds.map(id => string(id, 'stopId')) }
    }
    case 'choose_route':
      if (!features.routes) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'Route choices are not available on this server.')
      only(change, ['kind', 'fromStopId', 'toStopId', 'optionId'])
      return { kind: change.kind, fromStopId: string(change.fromStopId, 'fromStopId'), toStopId: string(change.toStopId, 'toStopId'),
        optionId: string(change.optionId, 'optionId') }
    case 'retime_day':
      only(change, ['kind', 'date', 'departAt'])
      return { kind: change.kind, date: tripDate(change.date), departAt: instant(change.departAt, 'departAt') }
    case 'add_stop':
      only(change, ['kind', 'date', 'candidateId', 'start', 'end'])
      return { kind: change.kind, date: tripDate(change.date), candidateId: string(change.candidateId, 'candidateId'),
        start: instant(change.start, 'start'), end: instant(change.end, 'end') }
    case 'remove_stop':
      only(change, ['kind', 'stopId'])
      return { kind: change.kind, stopId: string(change.stopId, 'stopId') }
    case 'retime':
      only(change, ['kind', 'stopId', 'start', 'end'])
      return { kind: change.kind, stopId: string(change.stopId, 'stopId'), start: instant(change.start, 'start'), end: instant(change.end, 'end') }
    case 'move_stop':
      only(change, ['kind', 'stopId', 'toDate', 'start', 'end'])
      return { kind: change.kind, stopId: string(change.stopId, 'stopId'), toDate: tripDate(change.toDate), start: instant(change.start, 'start'), end: instant(change.end, 'end') }
    case 'split_day': {
      only(change, ['kind', 'date', 'afterStopId', 'branches', 'meeting'])
      const meeting = record(change.meeting)
      const named = 'stopId' in meeting
      only(meeting, named ? ['stopId'] : ['candidateId', 'start', 'end'])
      return { kind: change.kind, date: tripDate(change.date), afterStopId: string(change.afterStopId, 'afterStopId'),
        branches: list(change.branches, 'branches', 4).map(branchDraft),
        meeting: named ? { stopId: string(meeting.stopId, 'stopId') } : draftStop(meeting) }
    }
    case 'split':
      only(change, ['kind', 'date', 'split'])
      return { kind: change.kind, date: tripDate(change.date), split: change.split === null ? null : fullSplit(change.split) }
    case 'restore_version':
      only(change, ['kind', 'version'])
      if (!Number.isSafeInteger(change.version) || (change.version as number) < 1) invalid('Choose an accepted version.')
      return { kind: change.kind, version: change.version as number }
    default:
      throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This manual change is not available in the local preview.')
  }
}

function planContext(value: unknown): PlanContext {
  const context = record(value)
  only(context, ['date', 'window', 'selectedOption'])
  const result: PlanContext = { date: tripDate(context.date) }
  if ('window' in context) {
    const window = record(context.window)
    only(window, ['start', 'end'])
    result.window = { start: instant(window.start, 'window.start'), end: instant(window.end, 'window.end') }
  }
  if ('selectedOption' in context) {
    const option = record(context.selectedOption)
    only(option, ['summaryId', 'pollId', 'optionId'])
    result.selectedOption = {
      summaryId: string(option.summaryId, 'summaryId'), pollId: string(option.pollId, 'pollId'), optionId: string(option.optionId, 'optionId'),
    }
  }
  return result
}

type PlanCommand = Extract<Command, { kind: 'plan' }>

function plan(cmd: Record<string, unknown>, features: CommandFeatures): PlanCommand | ManualPlanCommand {
  only(cmd, ['kind', 'base', 'request', 'replacesProposalId'])
  const base = record(cmd.base)
  only(base, ['planVersion', 'memoryRevision'])
  const request = record(cmd.request)
  if (request.kind === 'manual') return manualPlan(cmd, features)
  if (request.kind !== 'draft' && request.kind !== 'revise') invalid('Unknown plan request.')
  only(request, ['kind', 'instruction', 'context'])
  if (request.kind === 'revise' && !('instruction' in request)) invalid('Describe the change to make.')
  const parsed: PlanRequest = request.kind === 'draft'
    ? { kind: 'draft', ...('instruction' in request && { instruction: string(request.instruction, 'instruction', 2000) }),
      ...('context' in request && { context: planContext(request.context) }) }
    : { kind: 'revise', instruction: string(request.instruction, 'instruction', 2000),
      ...('context' in request && { context: planContext(request.context) }) }
  return {
    kind: 'plan', base: { planVersion: number(base.planVersion, 'planVersion'), memoryRevision: number(base.memoryRevision, 'memoryRevision') },
    request: parsed, ...('replacesProposalId' in cmd && { replacesProposalId: string(cmd.replacesProposalId, 'replacesProposalId') }),
  }
}

function manualPlan(cmd: Record<string, unknown>, features: CommandFeatures): ManualPlanCommand {
  const base = record(cmd.base)
  const request = record(cmd.request)
  only(request, ['kind', 'changes'])
  if (!Array.isArray(request.changes) || !request.changes.length || request.changes.length > 64) {
    invalid('Supply between 1 and 64 manual changes per request.')
  }
  const changes = request.changes.map(change => manualChange(change, features))
  if (changes.some(change => change.kind === 'restore_version') && changes.length !== 1) invalid('Restore a version on its own, not together with other changes.')
  return {
    kind: 'plan', base: { planVersion: number(base.planVersion, 'planVersion'), memoryRevision: number(base.memoryRevision, 'memoryRevision') },
    request: { kind: 'manual', changes },
    ...('replacesProposalId' in cmd && { replacesProposalId: string(cmd.replacesProposalId, 'replacesProposalId') }),
  }
}

function scope(value: unknown): ReadScope {
  const input = record(value)
  if (input.mode === 'from_now' || input.mode === 'history') {
    only(input, ['mode'])
    return { mode: input.mode }
  }
  if (input.mode === 'from_message') {
    only(input, ['mode', 'messageId'])
    return { mode: 'from_message', messageId: string(input.messageId, 'messageId') }
  }
  return invalid('Choose how far back to read.')
}

function range(value: unknown): SummaryRange {
  const input = record(value)
  if (input.mode === 'all_earlier') {
    only(input, ['mode'])
    return { mode: 'all_earlier' }
  }
  if (input.mode === 'from_reply' || input.mode === 'from_here') {
    only(input, ['mode', 'messageId'])
    return { mode: input.mode, messageId: string(input.messageId, 'messageId') }
  }
  return invalid('Choose a summary range.')
}

export function readCommand(value: unknown, features: CommandFeatures = {}): Command | ManualPlanCommand {
  const cmd = record(value)
  switch (cmd.kind) {
    case 'plan':
      return plan(cmd, features)
    case 'collect':
      only(cmd, ['kind', 'scope'])
      return { kind: cmd.kind, scope: scope(cmd.scope) }
    case 'summarize':
      only(cmd, ['kind', 'range'])
      return { kind: cmd.kind, range: range(cmd.range) }
    case 'set_travel':
      only(cmd, ['kind', 'travel'])
      if (!['transit', 'drive', 'walk', 'bike'].includes(cmd.travel as string)) invalid('travel must be transit, drive, walk or bike.')
      return { kind: 'set_travel', travel: cmd.travel as 'transit' | 'drive' | 'walk' | 'bike' }
    case 'suggest': {
      only(cmd, ['kind', 'text', 'date'])
      const text = cmd.text === undefined ? undefined : string(cmd.text, 'text', 500)
      const date = cmd.date === undefined ? undefined : string(cmd.date, 'date', 10)
      if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) invalid('date must be YYYY-MM-DD.')
      return { kind: 'suggest', ...(text !== undefined && { text }), ...(date !== undefined && { date }) }
    }
    case 'retry_import':
      only(cmd, ['kind', 'sourceId'])
      return { kind: cmd.kind, sourceId: string(cmd.sourceId, 'sourceId') }
    case 'answer': {
      only(cmd, ['kind', 'jobId', 'text', 'optionId'])
      const hasText = 'text' in cmd
      if (hasText === ('optionId' in cmd)) invalid('Answer with text or an option, not both.')
      const jobId = string(cmd.jobId, 'jobId')
      return hasText ? { kind: 'answer', jobId, text: string(cmd.text, 'text', 2000) } : { kind: 'answer', jobId, optionId: string(cmd.optionId, 'optionId') }
    }
    case 'decide':
      only(cmd, ['kind', 'proposalId', 'action'])
      if (cmd.action !== 'apply' && cmd.action !== 'reject') invalid('Choose apply or reject.')
      return { kind: cmd.kind, proposalId: string(cmd.proposalId, 'proposalId'), action: cmd.action }
    case 'confirm':
    case 'unconfirm':
      only(cmd, ['kind', 'planVersion'])
      return { kind: cmd.kind, planVersion: number(cmd.planVersion, 'planVersion') }
    case 'update_trip': {
      const { kind: _kind, ...fields } = cmd
      return { kind: 'update_trip', ...readTripPatch(fields) }
    }
    case 'pause':
    case 'rotate_invite':
    case 'archive_trip':
    case 'unarchive_trip':
    case 'leave_trip':
      only(cmd, ['kind'])
      return { kind: cmd.kind }
    case 'transfer_organizer':
    case 'remove_member':
      only(cmd, ['kind', 'memberId'])
      return { kind: cmd.kind, memberId: string(cmd.memberId, 'memberId', 64) }
    case 'delete_trip':
      only(cmd, ['kind', 'confirmName'])
      return { kind: cmd.kind, confirmName: string(cmd.confirmName, 'confirmName', 100) }
    case 'edit_memory':
      only(cmd, ['kind', 'memoryRevision', 'edit'])
      return { kind: cmd.kind, memoryRevision: number(cmd.memoryRevision, 'memoryRevision'), edit: memoryEdit(cmd.edit) }
    default: throw new TripError(422, 'UNSUPPORTED_COMMAND', 'This command is not available in the local preview.')
  }
}
