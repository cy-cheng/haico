import type { ManualChange, PlanningOption, TravelMode, Warning } from '@waymark/contracts'
import { validInstant } from './time.js'

// What the planning model answers. It is flatter than DraftResult because strict structured output wants every
// property present: unused ones are null or empty. `readOutput` turns it into the typed value, or lists what is wrong.

const nullable = (type: string) => ({ type: [type, 'null'] })
const text = { type: 'string' }
const strings = { type: 'array', items: text }

const stop = {
  type: 'object', additionalProperties: false, required: ['candidateId', 'start', 'end', 'sourceIds'],
  properties: { candidateId: text, start: text, end: text, sourceIds: strings },
}
const stops = { type: 'array', items: stop }

export const outputSchema: Record<string, unknown> = {
  type: 'object', additionalProperties: false,
  required: ['kind', 'changes', 'days', 'question', 'options', 'reason', 'sourceIds', 'warnings', 'travel'],
  properties: {
    kind: { type: 'string', enum: ['patch', 'drafted', 'clarify', 'infeasible'] },
    // How the group gets between stops, set only when the request or a member changes it. null keeps trip.transport.
    // A nullable enum is written as anyOf: providers reject `enum` beside a type list ("Enum value 'transit' does not match declared type").
    travel: { anyOf: [{ type: 'string', enum: ['transit', 'drive', 'scooter', 'walk', 'bike'] }, { type: 'null' }] },
    changes: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['kind', 'date', 'candidateId', 'stopId', 'start', 'end', 'departAt', 'stopIds'],
        properties: {
          kind: { type: 'string', enum: ['add_stop', 'remove_stop', 'retime', 'retime_day', 'reorder'] },
          date: nullable('string'), candidateId: nullable('string'), stopId: nullable('string'),
          start: nullable('string'), end: nullable('string'), departAt: nullable('string'),
          stopIds: { type: ['array', 'null'], items: text },
        },
      },
    },
    days: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['date', 'departAt', 'stops', 'split'],
        properties: {
          date: text, departAt: text, stops,
          split: {
            anyOf: [{ type: 'null' }, {
              type: 'object', additionalProperties: false, required: ['afterIndex', 'meetingIndex', 'branches'],
              properties: {
                afterIndex: { type: 'integer' }, meetingIndex: { type: 'integer' },
                branches: {
                  type: 'array',
                  items: {
                    type: 'object', additionalProperties: false, required: ['memberIds', 'stops'],
                    properties: { memberIds: strings, stops },
                  },
                },
              },
            }],
          },
        },
      },
    },
    question: nullable('string'),
    options: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'label', 'sourceIds'],
        properties: { id: text, label: text, sourceIds: strings },
      },
    },
    reason: nullable('string'),
    sourceIds: strings,
    // Also carries plan B and shortlist edits under their own codes (PLAN_B, LIST_REMOVE, LIST_ADD, read out by readOutput). Not new fields:
    // this schema is at the provider's limit, and four more fields made it refuse the grammar as too large (12/19).
    warnings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['code', 'message', 'stopId'],
        properties: { code: text, message: text, stopId: nullable('string') },
      },
    },
  },
}

export type DraftStop = { candidateId: string; start: string; end: string; sourceIds: string[] }
export type DraftSplit = { afterIndex: number; meetingIndex: number; branches: { memberIds: string[]; stops: DraftStop[] }[] }
export type DraftDay = { date: string; departAt: string; stops: DraftStop[]; split: DraftSplit | null }

export type Alternative = { label: string; instruction: string }
export type ShortlistEdit = { remove: string[]; add: string[] }
type Extras = { travel: TravelMode | null; alternative: Alternative | null; shortlist: ShortlistEdit }
export type ModelOutput =
  | ({ kind: 'patch'; changes: ManualChange[]; sourceIds: string[]; warnings: Warning[] } & Extras)
  | ({ kind: 'drafted'; days: DraftDay[]; sourceIds: string[]; warnings: Warning[] } & Extras)
  | { kind: 'clarify'; question: string; options: PlanningOption[] }
  | { kind: 'infeasible'; reason: string }

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export type Reader<T> = { ok: true; value: T } | { ok: false; errors: string[] }

export function readOutput(raw: unknown): Reader<ModelOutput> {
  const errors: string[] = []
  const root = object(raw)
  if (!root) return { ok: false, errors: ['The answer must be one JSON object.'] }
  const str = (value: unknown, where: string, required = true): string | undefined => {
    if (typeof value === 'string' && value.trim()) return value
    if (required) errors.push(`${where} must be a non-empty string.`)
    return undefined
  }
  const instant = (value: unknown, where: string): string | undefined => {
    if (validInstant(value)) return value
    errors.push(`${where} must be an ISO 8601 time with a UTC offset, such as 2026-11-21T14:00:00+08:00.`)
    return undefined
  }
  const list = (value: unknown, where: string): string[] => {
    if (Array.isArray(value) && value.every(item => typeof item === 'string')) return value as string[]
    errors.push(`${where} must be an array of strings.`)
    return []
  }
  const sourceIds = list(root.sourceIds, 'sourceIds')
  // Absent in older answers (and canned ones): the trip keeps its travel mode.
  let travel: TravelMode | null = null
  if (root.travel === 'transit' || root.travel === 'drive' || root.travel === 'scooter' || root.travel === 'walk' || root.travel === 'bike') travel = root.travel
  else if (root.travel !== null && root.travel !== undefined) errors.push('travel must be transit, drive, scooter, walk, bike or null.')
  const warnings: Warning[] = []
  // Plan B and shortlist edits ride in warnings under their own codes (see the schema). A test answer may also give them as objects.
  let alternative: Alternative | null = null
  const remove: unknown[] = Array.isArray(object(root.shortlist)?.remove) ? object(root.shortlist)!.remove as unknown[] : []
  const add: unknown[] = Array.isArray(object(root.shortlist)?.add) ? object(root.shortlist)!.add as unknown[] : []
  const nested = object(root.alternative)
  if (nested && typeof nested.label === 'string' && typeof nested.instruction === 'string') alternative = { label: nested.label, instruction: nested.instruction }
  for (const [index, item] of (Array.isArray(root.warnings) ? root.warnings : []).entries()) {
    const warning = object(item)
    const code = str(warning?.code, `warnings[${index}].code`)
    const message = str(warning?.message, `warnings[${index}].message`)
    const stopId = typeof warning?.stopId === 'string' && warning.stopId.trim() ? warning.stopId.trim() : null
    if (!code || !message) continue
    if (code === 'PLAN_B') alternative ??= { label: stopId ?? message, instruction: message }
    else if (code === 'LIST_REMOVE') remove.push(stopId ?? message)
    else if (code === 'LIST_ADD') add.push(message)
    else warnings.push({ code, message, ...(stopId && { stopId }) })
  }
  if (alternative) {
    alternative = { label: alternative.label.trim().slice(0, 60), instruction: alternative.instruction.trim().slice(0, 600) }
    if (!alternative.label || !alternative.instruction) alternative = null
  }
  const names = (value: unknown[]) => [...new Set(value.filter((item): item is string => typeof item === 'string' && !!item.trim())
    .map(item => item.trim().slice(0, 100)))].slice(0, 10)
  const shortlist: ShortlistEdit = { remove: names(remove), add: names(add) }
  const listed = shortlist.remove.length + shortlist.add.length > 0

  switch (root.kind) {
    case 'patch': {
      const changes: ManualChange[] = []
      // No change is a valid answer when the members want the time left free or the plan already matches, but the model must say why.
      if (!Array.isArray(root.changes) || (root.changes.length === 0 && warnings.length === 0 && travel === null && !listed)) {
        errors.push('A patch needs at least one change. If nothing has to change (the members want the time left free, or the plan already is what they asked for), send no changes and one warning that says what stays as it is and why.')
      }
      for (const [index, item] of (Array.isArray(root.changes) ? root.changes : []).entries()) {
        const change = object(item)
        const at = `changes[${index}]`
        switch (change?.kind) {
          case 'add_stop': {
            const date = str(change.date, at + '.date'), candidateId = str(change.candidateId, at + '.candidateId')
            const start = instant(change.start, at + '.start'), end = instant(change.end, at + '.end')
            if (date && candidateId && start && end) changes.push({ kind: 'add_stop', date, candidateId, start, end })
            break
          }
          case 'remove_stop': {
            const stopId = str(change.stopId, at + '.stopId')
            if (stopId) changes.push({ kind: 'remove_stop', stopId })
            break
          }
          case 'retime': {
            const stopId = str(change.stopId, at + '.stopId')
            const start = instant(change.start, at + '.start'), end = instant(change.end, at + '.end')
            if (stopId && start && end) changes.push({ kind: 'retime', stopId, start, end })
            break
          }
          case 'retime_day': {
            const date = str(change.date, at + '.date'), departAt = instant(change.departAt, at + '.departAt')
            if (date && departAt) changes.push({ kind: 'retime_day', date, departAt })
            break
          }
          case 'reorder': {
            const date = str(change.date, at + '.date')
            const stopIds = list(change.stopIds, at + '.stopIds')
            if (date && stopIds.length) changes.push({ kind: 'reorder', date, stopIds })
            break
          }
          default: errors.push(`${at}.kind must be add_stop, remove_stop, retime, retime_day or reorder.`)
        }
      }
      return errors.length ? { ok: false, errors } : { ok: true, value: { kind: 'patch', changes, sourceIds, warnings, travel, alternative, shortlist } }
    }
    case 'drafted': {
      const days: DraftDay[] = []
      if (!Array.isArray(root.days) || root.days.length === 0) errors.push('A drafted plan needs days.')
      const readStops = (value: unknown, where: string): DraftStop[] => {
        const result: DraftStop[] = []
        for (const [index, item] of (Array.isArray(value) ? value : []).entries()) {
          const entry = object(item)
          const candidateId = str(entry?.candidateId, `${where}[${index}].candidateId`)
          const start = instant(entry?.start, `${where}[${index}].start`), end = instant(entry?.end, `${where}[${index}].end`)
          const ids = list(entry?.sourceIds, `${where}[${index}].sourceIds`)
          if (candidateId && start && end) result.push({ candidateId, start, end, sourceIds: ids })
        }
        return result
      }
      for (const [index, item] of (Array.isArray(root.days) ? root.days : []).entries()) {
        const day = object(item)
        const at = `days[${index}]`
        const date = str(day?.date, at + '.date')
        const departAt = instant(day?.departAt, at + '.departAt')
        const dayStops = readStops(day?.stops, at + '.stops')
        let split: DraftSplit | null = null
        const rawSplit = object(day?.split)
        if (rawSplit) {
          const branches = (Array.isArray(rawSplit.branches) ? rawSplit.branches : []).map((branch, number) => {
            const entry = object(branch)
            return { memberIds: list(entry?.memberIds, `${at}.split.branches[${number}].memberIds`),
              stops: readStops(entry?.stops, `${at}.split.branches[${number}].stops`) }
          })
          if (branches.length !== 2) errors.push(`${at}.split.branches must have exactly two groups.`)
          if (!Number.isInteger(rawSplit.afterIndex) || !Number.isInteger(rawSplit.meetingIndex)) {
            errors.push(`${at}.split.afterIndex and meetingIndex must be integers.`)
          } else split = { afterIndex: rawSplit.afterIndex as number, meetingIndex: rawSplit.meetingIndex as number, branches }
        } else if (day?.split !== null && day?.split !== undefined) errors.push(`${at}.split must be an object or null.`)
        if (date && departAt) days.push({ date, departAt, stops: dayStops, split })
      }
      return errors.length ? { ok: false, errors } : { ok: true, value: { kind: 'drafted', days, sourceIds, warnings, travel, alternative, shortlist } }
    }
    case 'clarify': {
      const question = str(root.question, 'question')
      const options: PlanningOption[] = []
      for (const [index, item] of (Array.isArray(root.options) ? root.options : []).entries()) {
        const option = object(item)
        const id = str(option?.id, `options[${index}].id`), label = str(option?.label, `options[${index}].label`)
        const ids = list(option?.sourceIds, `options[${index}].sourceIds`)
        if (id && label) options.push({ id, label, sourceIds: ids })
      }
      if (new Set(options.map(option => option.id)).size !== options.length) errors.push('Option IDs must be unique.')
      return errors.length || !question ? { ok: false, errors } : { ok: true, value: { kind: 'clarify', question, options } }
    }
    case 'infeasible': {
      const reason = str(root.reason, 'reason')
      return errors.length || !reason ? { ok: false, errors } : { ok: true, value: { kind: 'infeasible', reason } }
    }
    default:
      return { ok: false, errors: ['kind must be patch, drafted, clarify or infeasible.'] }
  }
}
