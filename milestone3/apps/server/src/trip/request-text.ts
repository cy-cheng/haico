import type { PlanRequest, TripView } from '@waymark/contracts'

// The text stored as the source of a request made in the app. The planner reads trip sources and the app lists them ("Sources for this
// proposal"), so it is what the member asked in words, never the command's JSON.
export function planRequestText(view: Pick<TripView, 'memory'>, request: Exclude<PlanRequest, { kind: 'manual' }>): string {
  const typed = request.instruction?.trim()
  if (typed) return typed
  const option = request.context?.selectedOption
  const label = option && view.memory.summaries.find(item => item.id === option.summaryId)?.poll?.options.find(item => item.id === option.optionId)?.label
  if (label) return `Picked “${label}”`
  return request.kind === 'draft' ? 'Plan the trip' : 'Revise the plan'
}
