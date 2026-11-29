import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Day, TripView } from '@waymark/contracts'
import data from '../../../../../fixtures/trip-view.json'
import { applyDraft, buildItems, buildRail, dayTitle, draftChanges, draftOf, emptyDay, fareText, freeUntil, minimumGap, nextSlot, railStopAt, shiftTime } from './model'

const view = data as TripView
const days = view.accepted!.itinerary.days
const day3 = days[2]
const colors = { ink: '#000', draft: '#999' }

test('Day 3 rows: stay anchor, stops, split lanes and the meetup as an anchor', () => {
  const items = buildItems(view, day3)
  // Day 3 leaves at 08:30 and the first stop is at 09:30: exactly an hour, so that is free time too.
  assert.deepEqual(items.map((item) => item.kind), ['anchor', 'gap', 'stop', 'move', 'stop', 'branch', 'anchor', 'gap'])
  assert.equal(items[0].kind === 'anchor' && items[0].label, 'Ximending hotel')
  const branch = items.find((item) => item.kind === 'branch')
  assert.ok(branch && branch.kind === 'branch')
  assert.deepEqual(branch.lanes.map((lane) => lane.who), ['Mia · Yuki', 'Alex · Ben'])
  const meetup = items.findLast((item) => item.kind === 'anchor')
  assert.equal(meetup?.kind === 'anchor' && meetup.label, 'Taipei Main Station')
})

test('free time after the last stop runs until 21:00', () => {
  const items = buildItems(view, days[1])
  const gap = items.find((item) => item.kind === 'gap')
  assert.ok(gap && gap.kind === 'gap')
  assert.equal(gap.start.slice(11, 16), '13:15')
  assert.equal(gap.end.slice(11, 16), '21:00')
  assert.equal(gap.end.slice(19), '+08:00')
  assert.equal(minimumGap, 60)
  assert.equal(freeUntil, 21 * 60)
})

/** A day with stops at the given [start, end] times, all on 2026-11-21 in +08:00. */
function dayWith(depart: string, ...stops: [string, string][]): Day {
  const at = (time: string) => `2026-11-21T${time}:00+08:00`
  return {
    date: '2026-11-21', departAt: at(depart), legs: [], split: null,
    stops: stops.map(([start, end], index) => ({ id: `s${index}`, candidateId: 'tamsui', start: at(start), end: at(end), sourceIds: [] })),
  }
}
const gaps = (day: Day) => buildItems(view, day).flatMap((item) => item.kind === 'gap' ? [`${item.start.slice(11, 16)}-${item.end.slice(11, 16)}`] : [])

test('a gap of an hour or more between stops is free time, a shorter one is not', () => {
  assert.deepEqual(gaps(dayWith('09:00', ['09:00', '10:00'], ['11:00', '12:00'])), ['10:00-11:00', '12:00-21:00'])
  assert.deepEqual(gaps(dayWith('09:00', ['09:00', '10:00'], ['10:59', '12:00'])), ['12:00-21:00'])
  assert.deepEqual(gaps(dayWith('09:00', ['09:00', '10:00'], ['10:30', '12:00'])), ['12:00-21:00'])
})

test('free time before the first stop and after the last, up to 21:00', () => {
  assert.deepEqual(gaps(dayWith('08:00', ['10:00', '11:00'])), ['08:00-10:00', '11:00-21:00'])
  assert.deepEqual(gaps(dayWith('09:30', ['10:00', '11:00'])), ['11:00-21:00'], 'under an hour before the first stop')
  assert.deepEqual(gaps(dayWith('09:00', ['09:00', '20:00'])), ['20:00-21:00'], 'an hour left in the evening')
  assert.deepEqual(gaps(dayWith('09:00', ['09:00', '20:01'])), [], 'under an hour left in the evening')
  assert.deepEqual(gaps(dayWith('09:00', ['09:00', '22:00'])), [], 'a late last stop leaves no evening gap')
})

test('travel time between stops is not free time', () => {
  const day = dayWith('09:00', ['09:00', '10:00'], ['11:30', '12:30'])
  day.legs = [{ fromStopId: 's0', toStopId: 's1', mode: 'walk', minutes: 45 }]
  assert.deepEqual(gaps(day), ['12:30-21:00'], '90 minutes minus 45 of travel is under an hour')
  day.legs[0].minutes = 20
  const items = buildItems(view, day)
  assert.deepEqual(items.map((item) => item.kind), ['anchor', 'stop', 'gap', 'move', 'stop', 'gap'])
  const gap = items.find((item) => item.kind === 'gap')
  assert.ok(gap && gap.kind === 'gap')
  assert.equal(gap.end.slice(11, 16), '11:10', 'the free window ends when the trip to the next stop starts')
})

test('an empty day has a departure and no free-time row of its own', () => {
  const day = emptyDay('2026-11-21', 480)
  assert.equal(day.departAt, '2026-11-21T09:00:00+08:00')
  assert.deepEqual(buildItems(view, day).map((item) => item.kind), ['anchor'])
  assert.equal(emptyDay('2026-11-21', -300).departAt, '2026-11-21T09:00:00-05:00')
  assert.equal(emptyDay('2026-11-21', 330).departAt, '2026-11-21T09:00:00+05:30')
})

const slot = (day: Day, minutes?: number) => { const next = nextSlot(day, draftOf(day), minutes); return `${next.start.slice(11, 16)}-${next.end.slice(11, 16)}` }

test('the next free slot is the first gap that fits, on the quarter hour', () => {
  assert.equal(slot(dayWith('09:00')), '09:15-10:15', 'an empty day starts shortly after departure')
  assert.equal(slot(dayWith('09:00', ['09:15', '10:00'])), '10:15-11:15', 'after the last stop')
  assert.equal(slot(dayWith('09:00', ['09:15', '10:00'], ['13:00', '14:00'])), '10:15-11:15', 'the first gap that is long enough')
  assert.equal(slot(dayWith('09:00', ['09:15', '10:00'], ['11:00', '12:00'])), '12:15-13:15', 'a gap that is too short is skipped')
  assert.equal(slot(dayWith('09:00', ['09:15', '10:08'])), '10:30-11:30', 'rounds up to the quarter hour')
  assert.equal(slot(dayWith('09:00'), 45), '09:15-10:00')
  assert.equal(slot(dayWith('09:00', ['09:15', '10:00'], ['10:30', '12:00']), 15), '12:15-12:30', 'a 15-minute slot needs the margin on both sides')
})

test('a day that is full still gets a slot that ends before midnight', () => {
  const next = nextSlot(dayWith('09:00', ['09:15', '23:30']), draftOf(dayWith('09:00', ['09:15', '23:30'])))
  assert.equal(next.start.slice(11, 16), '22:45')
  assert.equal(next.end.slice(11, 16), '23:45')
})

test('the slot keeps the day and the offset', () => {
  const next = nextSlot(day3, draftOf(day3))
  assert.equal(next.start.slice(0, 10), '2026-11-22')
  assert.equal(next.start.slice(19), '+08:00')
})

test('proposal diff marks the new departure and the removed stop', () => {
  const preview: Day = { ...structuredClone(day3), departAt: '2026-11-22T11:00:00+08:00' }
  preview.stops = preview.stops.filter((stop) => stop.id !== 'sMemorial')
  preview.legs = []
  const items = buildItems(view, preview, day3)
  const start = items[0]
  assert.ok(start.kind === 'anchor')
  assert.equal(start.oldTime, day3.departAt)
  const memorial = items.find((item) => item.kind === 'stop' && item.stop.id === 'sMemorial')
  assert.ok(memorial && memorial.kind === 'stop')
  assert.equal(memorial.status, 'removed')
})

test('rail is proportional and drag lands on the nearest stop', () => {
  const rail = buildRail(buildItems(view, day3), colors)
  assert.ok(rail.length > 0)
  assert.equal(railStopAt(rail, 0), 'sMemorial')
  assert.equal(railStopAt(rail, 1), 'sMeet')
  const split = rail.find((entry) => entry.bar.colors.length === 2)
  assert.ok(split, 'split segment draws one capsule striped in both group colours')
  assert.equal(split.bar.width, 14)
})

test('rail joins touching blocks flat and rounds them next to travel', () => {
  const rail = buildRail(buildItems(view, day3), colors)
  rail.forEach((entry, index) => {
    const before = rail[index - 1]
    const after = rail[index + 1]
    assert.equal(entry.capTop, !(before?.solid && entry.solid), `${entry.key} top`)
    assert.equal(entry.capBottom, !(entry.solid && after?.solid), `${entry.key} bottom`)
  })
  const stops = (keys: string[]) => keys.map((key, index) => ({ kind: 'stop', key, status: 'same', label: key, fixed: false,
    stop: { id: key, candidateId: key, start: `2026-11-22T${10 + index}:00:00+08:00`, end: `2026-11-22T${11 + index}:00:00+08:00`, sourceIds: [] } }))
  const back = buildRail([{ kind: 'anchor', key: 'start', time: '2026-11-22T10:00:00+08:00', label: 'Departure' }, ...stops(['a', 'b'])] as never, colors)
  assert.deepEqual(back.map(({ capTop, capBottom, seam }) => [capTop, capBottom, seam]), [[true, false, false], [false, true, true]])
})

test('edit draft turns into supported manual changes', () => {
  const draft = draftOf(day3)
  draft.departAt = '2026-11-22T09:00:00+08:00'
  draft.stops = draft.stops.filter((stop) => stop.id !== 'sMemorial')
  const lunch = draft.stops.find((stop) => stop.id === 'sLunch')!
  lunch.start = shiftTime(lunch.start, -15)
  draft.stops.push({ id: 'new-1', candidateId: 'tamsui', start: '2026-11-22T17:00:00+08:00', end: '2026-11-22T18:00:00+08:00', added: true })
  const changes = draftChanges(day3, draft)
  assert.deepEqual(changes.map((change) => change.kind), ['retime_day', 'remove_stop', 'retime', 'add_stop'])
  assert.equal(applyDraft(day3, draft).stops.length, 3)
  const replaced = draftOf(day3)
  replaced.stops[0] = { ...replaced.stops[0], candidateId: 'taipei101' }
  assert.deepEqual(draftChanges(day3, replaced).map((change) => change.kind), ['remove_stop', 'add_stop'])
})

test('labels', () => {
  assert.equal(dayTitle(['2026-11-20', '2026-11-21'], '2026-11-21'), 'Day 2 · Sat 11/21')
  assert.equal(fareText({ amount: 2800, currency: 'JPY' }), '¥2,800')
  assert.equal(fareText({ amount: 25, currency: 'TWD' }), 'NT$25')
})
