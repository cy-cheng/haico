// Pure helpers that turn the trip's real data into chat prompts: the selected day, its free windows, the day a typed message names.
// No React Native imports, so tests can load them.
import type { PlanContext, TripView } from '@waymark/contracts'
import { buildItems, dayTitle, hhmm } from '../trip/model'

export type Window = { start: string; end: string }

const dayDates = (view: TripView) => {
  const dates: string[] = []
  for (let at = new Date(`${view.trip.firstDate}T00:00:00Z`); at <= new Date(`${view.trip.lastDate}T00:00:00Z`) && dates.length < 366; at = new Date(at.getTime() + 86_400_000)) {
    dates.push(at.toISOString().slice(0, 10))
  }
  return dates
}

/** "Day 2" for a trip date, or the date itself when it is outside the trip. */
export function dayLabel(view: TripView, date: string): string {
  const index = dayDates(view).indexOf(date)
  return index < 0 ? date : `Day ${index + 1}`
}

export const windowLabel = (window: Window) => `${hhmm(window.start)}–${hhmm(window.end)}`

/** The free windows of a day in the accepted itinerary: the same gap rows the Trip list shows (long enough to fill, travel time left out). */
export function freeWindows(view: TripView, date: string): Window[] {
  const day = view.accepted?.itinerary.days.find((entry) => entry.date === date)
  if (!day) return []
  return buildItems(view, day).flatMap((item) => item.kind === 'gap' ? [{ start: item.start, end: item.end }] : [])
}

/** A plan context for a day: the day, plus its first free window when it has one. */
export function dayContext(view: TripView, date: string, withWindow = false): PlanContext {
  const window = withWindow ? freeWindows(view, date)[0] : undefined
  return { date, ...(window && { window }) }
}

/** `suggest`: the button starts a Suggest places request (the `suggest` command) instead of sending `text` to the planner. */
export type QuickPrompt = { label: string; text: string; context?: PlanContext; suggest?: true }

/**
 * The buttons under the first AI message. Without an itinerary: draft the whole trip. With one: fill a real free window (on the selected
 * day, else the first day that has one) and ask for ideas for the selected day. Nothing here assumes which day or hour.
 */
export function quickPrompts(view: TripView, selectedDate: string, withSuggest = false): QuickPrompt[] {
  const dates = dayDates(view)
  if (!dates.length) return []
  // Find places: Waymark searches the web and adds what it finds as suggestions. For the selected day when a multi-day trip has one.
  const find = (): QuickPrompt[] => {
    if (!withSuggest) return []
    const day = dates.length > 1 && dates.includes(selectedDate) ? selectedDate : undefined
    const label = day ? `Find places for ${dayLabel(view, day)}` : 'Find places to visit'
    return [{ label, text: label, suggest: true, ...(day && { context: { date: day } }) }]
  }
  if (!view.accepted) {
    const text = dates.length === 1 ? 'Plan our day' : `Plan our ${dates.length} days`
    return [{ label: text, text }, ...find()]
  }
  const date = dates.includes(selectedDate) ? selectedDate : dates[0]
  const prompts: QuickPrompt[] = []
  const gapDate = [date, ...dates.filter((entry) => entry !== date)].find((entry) => freeWindows(view, entry).length)
  if (gapDate) {
    const window = freeWindows(view, gapDate)[0]
    const label = `Fill ${dayLabel(view, gapDate)} ${windowLabel(window)}`
    prompts.push({ label, text: `${label}: suggest something from our saved places.`, context: { date: gapDate, window } })
  }
  const suggest = `Suggest for ${dayLabel(view, date)}`
  prompts.push({ label: suggest, text: `${suggest}: what else could we add?`, context: { date } })
  return [...prompts, ...find()]
}

const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']

/** The one trip date a typed message names ("Day 2 afternoon", "the second day", "last day"), or undefined when it names none or several. */
export function dateFromText(text: string, dates: readonly string[]): string | undefined {
  const found = new Set<string>()
  for (const match of text.matchAll(/\bday\s*(\d{1,2})\b/gi)) {
    const date = dates[Number(match[1]) - 1]
    if (date) found.add(date)
  }
  for (const match of text.matchAll(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|final)\s+day\b/gi)) {
    const word = match[1].toLowerCase()
    const date = word === 'last' || word === 'final' ? dates.at(-1) : dates[ordinals.indexOf(word)]
    if (date) found.add(date)
  }
  return found.size === 1 ? [...found][0] : undefined
}

export type PollTarget = { kind: 'day'; date: string } | { kind: 'ask' }

/**
 * Which day a saved-poll pick plans. The day the person is looking at: the one the chat already has as context, else the one chosen on
 * Trip. When the trip has several days and none of that is known, the app asks.
 */
export function pollTarget(view: TripView, state: { contextDate?: string; selectedDate: string; dateChosen: boolean }): PollTarget {
  const dates = dayDates(view)
  if (state.contextDate && dates.includes(state.contextDate)) return { kind: 'day', date: state.contextDate }
  if (dates.length === 1) return { kind: 'day', date: dates[0] }
  if (state.dateChosen && dates.includes(state.selectedDate)) return { kind: 'day', date: state.selectedDate }
  return { kind: 'ask' }
}

/** The instruction for planning a poll option on a day, naming the day and the free window it will go into. */
export function pollInstruction(view: TripView, optionLabel: string, context: PlanContext): string {
  const when = [dayLabel(view, context.date), context.window ? windowLabel(context.window) : ''].filter(Boolean).join(' ')
  return `Plan ${when}: ${optionLabel}.`
}

/** The trip's days as choices for "which day?": a title and, when the plan has one, its free window. */
export function dayOptions(view: TripView): { id: string; label: string; detail?: string }[] {
  const dates = dayDates(view)
  return dates.map((date) => {
    const window = freeWindows(view, date)[0]
    return { id: date, label: dayTitle(dates, date), ...(view.accepted && { detail: window ? `Free ${windowLabel(window)}` : 'No free time' }) }
  })
}
