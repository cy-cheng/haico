import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Day, TripView } from '@waymark/contracts'
import data from '../../../../../fixtures/trip-view.json'
import { applyDraft, buildItems, buildRail, dayTitle, draftChanges, draftOf, fareText, railStopAt, shiftTime } from './model'

const view = data as TripView
const days = view.accepted!.itinerary.days
const day3 = days[2]
const colors = { ink: '#000', draft: '#999' }

test('Day 3 rows: stay anchor, stops, split lanes and the meetup as an anchor', () => {
  const items = buildItems(view, day3)
  assert.deepEqual(items.map((item) => item.kind), ['anchor', 'stop', 'move', 'stop', 'branch', 'anchor'])
  assert.equal(items[0].kind === 'anchor' && items[0].label, 'Ximending hotel')
  const branch = items.find((item) => item.kind === 'branch')
  assert.ok(branch && branch.kind === 'branch')
  assert.deepEqual(branch.lanes.map((lane) => lane.who), ['Mia · Yuki', 'Alex · Ben'])
  const last = items.at(-1)
  assert.equal(last?.kind === 'anchor' && last.label, 'Taipei Main Station')
})

test('a free afternoon becomes a gap row', () => {
  const items = buildItems(view, days[1])
  const gap = items.find((item) => item.kind === 'gap')
  assert.ok(gap && gap.kind === 'gap')
  assert.equal(gap.start.slice(11, 16), '13:15')
  assert.equal(gap.end.slice(11, 16), '17:30')
  assert.equal(gap.end.slice(19), '+08:00')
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
