import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripView } from '@waymark/contracts'
import data from '../../../../../fixtures/trip-view.json'
import { atClock, buildItems, freeUntil, shiftTime } from '../trip/model'
import { dateFromText, dayContext, dayLabel, dayOptions, freeWindows, pollInstruction, pollTarget, quickPrompts, windowLabel } from './prompts'

const view = data as TripView
const dates = ['2026-11-20', '2026-11-21', '2026-11-22']
const empty = (): TripView => ({ ...view, accepted: null })

// The windows are the Trip list's own gap rows (trip/model.ts decides how short a gap may be and where free time ends), so the expectations
// are read from buildItems; only the stops' own times in the fixture are written out.
const gaps = (date: string) => buildItems(view, view.accepted!.itinerary.days.find((day) => day.date === date)!).flatMap((item) => item.kind === 'gap' ? [windowLabel(item)] : [])

test('free windows come from the accepted day, not from a fixed afternoon', () => {
  for (const date of dates) assert.deepEqual(freeWindows(view, date).map(windowLabel), gaps(date))
  // Day 2's last stop ends at 13:15, so its free time starts there; Day 1's ends at 10:15.
  assert.equal(freeWindows(view, '2026-11-21')[0].start.slice(11, 16), '13:15')
  assert.equal(freeWindows(view, '2026-11-20')[0].start.slice(11, 16), '10:15')
  assert.deepEqual(freeWindows(empty(), '2026-11-21'), [])
  assert.deepEqual(freeWindows(view, '2030-01-01'), [])
})

test('moving a stop moves the offered window with it', () => {
  const moved = structuredClone(view)
  const day = moved.accepted!.itinerary.days[1]
  const last = day.stops.at(-1)!
  last.end = last.end.replace(/T\d\d:\d\d/, 'T12:00')
  const [window] = freeWindows(moved, '2026-11-21')
  assert.equal(window.start.slice(11, 16), '12:00')
})

test('without an itinerary the quick button drafts the whole trip', () => {
  assert.deepEqual(quickPrompts(empty(), '2026-11-21').map((entry) => entry.label), ['Plan our 3 days'])
  const oneDay = { ...empty(), trip: { ...view.trip, lastDate: view.trip.firstDate } }
  assert.deepEqual(quickPrompts(oneDay, '2026-11-20').map((entry) => entry.label), ['Plan our day'])
})

test('with an itinerary the buttons name a real gap and the selected day', () => {
  const fill = (date: string) => `Fill ${dayLabel(view, date)} ${gaps(date)[0]}`
  const onDay2 = quickPrompts(view, '2026-11-21')
  assert.deepEqual(onDay2.map((entry) => entry.label), [fill('2026-11-21'), 'Suggest for Day 2'])
  assert.equal(onDay2[0].context?.window?.start.slice(11, 16), '13:15')
  assert.deepEqual(onDay2[1].context, { date: '2026-11-21' })
  assert.deepEqual(quickPrompts(view, '2026-11-20').map((entry) => entry.label), [fill('2026-11-20'), 'Suggest for Day 1'])
  // A date outside the trip falls back to the first day.
  assert.equal(quickPrompts(view, '1999-01-01')[1].label, 'Suggest for Day 1')
  // A selected day with no gap still gets its own button, and the Fill button points at the first day that has a gap.
  const full = structuredClone(view)
  const day3 = full.accepted!.itinerary.days[2]
  day3.split = null
  day3.stops = [{ ...day3.stops[0], start: shiftTime(day3.departAt, 30), end: atClock(day3.departAt, freeUntil) }]
  day3.legs = []
  const labels = quickPrompts(full, '2026-11-22').map((entry) => entry.label)
  assert.equal(labels.at(-1), 'Suggest for Day 3')
  assert.ok(!labels.some((label) => label.startsWith('Fill Day 3')))
})

test('a trip with no free window only offers to suggest for the day', () => {
  const full = structuredClone(view)
  for (const day of full.accepted!.itinerary.days) {
    day.split = null
    day.legs = []
    day.stops = [{ ...day.stops[0], start: shiftTime(day.departAt, 30), end: atClock(day.departAt, freeUntil) }]
  }
  for (const date of dates) assert.deepEqual(freeWindows(full, date), [])
  assert.deepEqual(quickPrompts(full, '2026-11-21').map((entry) => entry.label), ['Suggest for Day 2'])
})

test('a typed message names at most one trip day', () => {
  assert.equal(dateFromText('Day 2 afternoon is still open', dates), '2026-11-21')
  assert.equal(dateFromText('let us leave later on day3', dates), '2026-11-22')
  assert.equal(dateFromText('the second day should be lighter', dates), '2026-11-21')
  assert.equal(dateFromText('Make the last day shorter', dates), '2026-11-22')
  assert.equal(dateFromText('move lunch on day 1 to day 2', dates), undefined)
  assert.equal(dateFromText('Day 9 please', dates), undefined)
  assert.equal(dateFromText('Make the afternoon lighter', dates), undefined)
})

test('a poll pick plans the day in view, and asks when that is ambiguous', () => {
  assert.deepEqual(pollTarget(view, { contextDate: '2026-11-22', selectedDate: '2026-11-20', dateChosen: false }), { kind: 'day', date: '2026-11-22' })
  assert.deepEqual(pollTarget(view, { selectedDate: '2026-11-21', dateChosen: true }), { kind: 'day', date: '2026-11-21' })
  assert.deepEqual(pollTarget(view, { selectedDate: '2026-11-20', dateChosen: false }), { kind: 'ask' })
  const single = { ...view, trip: { ...view.trip, lastDate: view.trip.firstDate } }
  assert.deepEqual(pollTarget(single, { selectedDate: '2026-11-20', dateChosen: false }), { kind: 'day', date: '2026-11-20' })
  // A selected date outside the trip is not "the day in view".
  assert.deepEqual(pollTarget(view, { selectedDate: '2031-01-01', dateChosen: true }), { kind: 'ask' })
})

test('the poll instruction names the day and window it plans', () => {
  assert.equal(dayLabel(view, '2026-11-22'), 'Day 3')
  assert.equal(pollInstruction(view, 'Night market', dayContext(view, '2026-11-21', true)), `Plan Day 2 ${gaps('2026-11-21')[0]}: Night market.`)
  // Without a window (a day with no free time, or none asked for) only the day is named.
  assert.equal(pollInstruction(view, 'Night market', dayContext(view, '2026-11-21')), 'Plan Day 2: Night market.')
  assert.deepEqual(dayContext(view, '2026-11-21'), { date: '2026-11-21' })
})

test('the day choices show each day with its free window', () => {
  assert.deepEqual(dayOptions(view).map((option) => [option.id, option.label]), [
    ['2026-11-20', 'Day 1 · Fri 11/20'], ['2026-11-21', 'Day 2 · Sat 11/21'], ['2026-11-22', 'Day 3 · Sun 11/22'],
  ])
  assert.deepEqual(dayOptions(view).map((option) => option.detail), dates.map((date) => gaps(date).length ? `Free ${gaps(date)[0]}` : 'No free time'))
  assert.deepEqual(dayOptions(empty()).map((option) => option.detail), [undefined, undefined, undefined])
})

test('with suggestions on, the quick buttons end with Find places for the selected day, and by default they are unchanged', () => {
  const view = { trip: { firstDate: '2026-11-20', lastDate: '2026-11-22' }, accepted: null } as never
  assert.deepEqual(quickPrompts(view, '2026-11-21').map((prompt) => prompt.label), ['Plan our 3 days'])
  assert.deepEqual(quickPrompts(view, '2026-11-21', true).at(-1), { label: 'Find places for Day 2', text: 'Find places for Day 2', suggest: true, context: { date: '2026-11-21' } })
  assert.deepEqual(quickPrompts(view, 'nope', true).at(-1), { label: 'Find places to visit', text: 'Find places to visit', suggest: true })
  const oneDay = { trip: { firstDate: '2026-11-20', lastDate: '2026-11-20' }, accepted: null } as never
  assert.deepEqual(quickPrompts(oneDay, '2026-11-20', true).at(-1), { label: 'Find places to visit', text: 'Find places to visit', suggest: true })
})
