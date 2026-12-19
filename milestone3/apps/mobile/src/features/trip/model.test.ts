import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Day, TripView } from '@waymark/contracts'
import data from '../../../../../fixtures/trip-view.json'
import {
  applyDraft, branchSlot, buildItems, changeSplitAfter, changeSplitMeeting, buildRail, dayTitle, defaultSplit, draftChanges, draftOf, emptyDay, fareText, freeUntil, freeWindows, localMinutes, mapIssues, meetSlot,
  minimumGap, moveSlot, nextSlot, railStopAt, reorderDraft, reorderTimes, runningLate, shiftTime, splitIssues, windowText, type DayDraft, type SplitDraft,
} from './model'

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

// ---------------------------------------------------------------------------------------------------------------
// Reorder, move, split, issues and running late

const at = (time: string, date = '2026-11-21') => `${date}T${time}:00+08:00`
/** A day of three stops with different lengths and gaps: A 09:00-10:00, B 10:30-11:00, C 12:00-13:30. */
function threeStops(): Day {
  const day = dayWith('08:30', ['09:00', '10:00'], ['10:30', '11:00'], ['12:00', '13:30'])
  day.stops[0].id = 'A'; day.stops[1].id = 'B'; day.stops[2].id = 'C'
  day.stops[0].candidateId = 'memorial'; day.stops[1].candidateId = 'lunch'; day.stops[2].candidateId = 'longshan'
  return day
}
const times = (day: Day) => day.stops.map((stop) => `${stop.id} ${stop.start.slice(11, 16)}-${stop.end.slice(11, 16)}`)

test('reordering keeps each stop\'s length and the gaps between positions, starting at the first start', () => {
  const day = threeStops()
  const moved = reorderTimes(day.stops, ['B', 'A', 'C'])
  // Positions: 09:00 (60 min), gap 30, 10:30 (30 min), gap 60, 12:00 (90 min). B takes the first position: 09:00-09:30, then 30 min gap,
  // A (60 min) 10:00-11:00, then 60 min gap, C unchanged.
  assert.deepEqual([...moved].map(([id, time]) => `${id} ${time.start.slice(11, 16)}-${time.end.slice(11, 16)}`), ['B 09:00-09:30', 'A 10:00-11:00', 'C 12:00-13:30'])
  assert.equal(moved.get('B')!.start.slice(19), '+08:00', 'offset kept')
})

test('moving a stop down in the draft shows the new times and sends reorder, then only the retimes the reorder did not already make', () => {
  const day = threeStops()
  const draft = reorderDraft(day, draftOf(day), 'A', 1)
  assert.ok(draft)
  assert.deepEqual(times(applyDraft(day, draft)).map((text) => text.replace(/ .*/, '')), ['B', 'A', 'C'])
  assert.deepEqual(times(applyDraft(day, draft)), ['B 09:00-09:30', 'A 10:00-11:00', 'C 12:00-13:30'])
  const changes = draftChanges(day, draft)
  assert.deepEqual(changes, [{ kind: 'reorder', date: '2026-11-21', stopIds: ['B', 'A', 'C'] }])
  assert.equal(reorderDraft(day, draftOf(day), 'A', -1), null, 'the first stop cannot go up')
  assert.equal(reorderDraft(day, draftOf(day), 'C', 1), null, 'the last stop cannot go down')
  const back = reorderDraft(day, draft, 'A', -1)
  assert.deepEqual(back && draftChanges(day, back), [], 'moving it back is no change')
})

test('a reorder plus another edit retimes to the draft\'s times after the reorder', () => {
  const day = threeStops()
  const draft = reorderDraft(day, draftOf(day), 'A', 1)!
  draft.stops.find((stop) => stop.id === 'C')!.start = at('14:00')
  draft.stops.find((stop) => stop.id === 'C')!.end = at('15:00')
  assert.deepEqual(draftChanges(day, draft), [
    { kind: 'reorder', date: '2026-11-21', stopIds: ['B', 'A', 'C'] },
    { kind: 'retime', stopId: 'C', start: at('14:00'), end: at('15:00') },
  ])
  // A stop removed first leaves the reorder to the others, in the order the server will have them; its times then already match the draft.
  const removed = reorderDraft(day, draftOf(day), 'B', 1)!
  removed.stops = removed.stops.filter((stop) => stop.id !== 'A')
  assert.deepEqual(draftChanges(day, removed), [
    { kind: 'remove_stop', stopId: 'A' },
    { kind: 'reorder', date: '2026-11-21', stopIds: ['C', 'B'] },
  ])
})

test('on a split day the split and meetup stops stay in place and only the stops around them can swap', () => {
  const day = structuredClone(day3)
  const draft = draftOf(day)
  // sMemorial, sLunch (splits), sMeet (meetup)
  assert.equal(reorderDraft(day, draft, 'sMemorial', 1), null)
  assert.equal(reorderDraft(day, draft, 'sLunch', -1), null)
  assert.equal(reorderDraft(day, draft, 'sLunch', 1), null)
  const more = structuredClone(day)
  more.stops.push({ id: 'late', candidateId: 'tamsui', start: '2026-11-22T17:00:00+08:00', end: '2026-11-22T18:00:00+08:00', sourceIds: [] })
  const two = reorderDraft(more, draftOf(more), 'sMeet', 1)
  assert.equal(two, null, 'the meetup is fixed')
  assert.equal(reorderDraft(more, draftOf(more), 'late', -1), null, 'and so is the stop before it')
})

test('moving a stop to another day is a move_stop; a new or replaced stop is added there instead', () => {
  const day = threeStops()
  const draft: DayDraft = { ...draftOf(day), stops: day.stops.filter((stop) => stop.id !== 'B').map(({ id, candidateId, start, end }) => ({ id, candidateId, start, end })) }
  draft.moves = [{ stop: { id: 'B', candidateId: 'lunch', start: day.stops[1].start, end: day.stops[1].end }, toDate: '2026-11-22', start: at('10:00', '2026-11-22'), end: at('10:30', '2026-11-22') }]
  assert.deepEqual(draftChanges(day, draft), [{ kind: 'move_stop', stopId: 'B', toDate: '2026-11-22', start: at('10:00', '2026-11-22'), end: at('10:30', '2026-11-22') }])
  assert.deepEqual(applyDraft(day, draft).stops.map((stop) => stop.id), ['A', 'C'])
  const added: DayDraft = { ...draft, moves: [{ stop: { id: 'new-1', candidateId: 'dihua', start: at('15:00'), end: at('16:00'), added: true }, toDate: '2026-11-22', start: at('09:00', '2026-11-22'), end: at('10:00', '2026-11-22') }] }
  assert.deepEqual(draftChanges(day, added).map((change) => change.kind), ['remove_stop', 'add_stop'])
  assert.equal(draftChanges(day, added).at(-1)?.kind === 'add_stop' && (draftChanges(day, added).at(-1) as { date: string }).date, '2026-11-22')
  const replaced: DayDraft = { ...draft, moves: [{ stop: { id: 'B', candidateId: 'dihua', start: at('10:30'), end: at('11:00') }, toDate: '2026-11-22', start: at('10:00', '2026-11-22'), end: at('10:30', '2026-11-22') }] }
  assert.deepEqual(draftChanges(day, replaced).map((change) => change.kind), ['remove_stop', 'add_stop'])
})

test('the target day offers its free windows and the next slot counts stops already sent there', () => {
  const target = structuredClone(days[1])
  assert.equal(windowText(freeWindows(view, target)), '13:15–21:00')
  assert.equal(windowText(freeWindows(view, emptyDay('2026-11-23', 480))), '09:00–21:00', 'an empty day is free all day')
  assert.equal(windowText([]), 'No free hour')
  const first = moveSlot(target, [], 60)
  assert.equal(first.start.slice(11, 16), '13:30')
  const second = moveSlot(target, [first], 60)
  assert.equal(second.start.slice(11, 16), '14:45', 'after the stop already moved there, with the margin')
})

const members = view.members
const label = (id: string) => view.memory.candidates.find((entry) => entry.id === id)?.label ?? id
/** Day 2 (one stop) with a second stop, so there is something to split after. */
function dayForSplit(): { day: Day; draft: DayDraft } {
  const day = structuredClone(days[1])
  day.stops.push({ id: 'S3', candidateId: 'lunch', start: '2026-11-21T18:00:00+08:00', end: '2026-11-21T19:00:00+08:00', sourceIds: [] })
  return { day, draft: draftOf(day) }
}
const goodSplit = (): SplitDraft => ({
  afterStopId: 's2', groups: [['mia', 'yuki'], ['alex', 'ben']],
  stops: [[{ key: 'a1', candidateId: 'bopiliao', start: at('14:00'), end: at('15:00') }], [{ key: 'b1', candidateId: 'dihua', start: at('14:30'), end: at('16:00') }]],
  meeting: { stopId: 'S3' },
})
const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code)

test('a complete split passes the checks the server makes and becomes one split_day change', () => {
  const { day, draft } = dayForSplit()
  const plan = goodSplit()
  assert.deepEqual(splitIssues(day, draft, plan, members, label), [])
  const changes = draftChanges(day, { ...draft, split: plan })
  assert.deepEqual(changes, [{
    kind: 'split_day', date: '2026-11-21', afterStopId: 's2',
    branches: [
      { memberIds: ['mia', 'yuki'], stops: [{ candidateId: 'bopiliao', start: at('14:00'), end: at('15:00') }] },
      { memberIds: ['alex', 'ben'], stops: [{ candidateId: 'dihua', start: at('14:30'), end: at('16:00') }] },
    ],
    meeting: { stopId: 'S3' },
  }])
  // The preview renders like the planner's split: two lanes and the meetup as an anchor.
  const shown = applyDraft(day, { ...draft, split: plan })
  assert.deepEqual(buildItems(view, shown).filter((item) => item.kind === 'branch' || item.kind === 'anchor').map((item) => item.kind), ['anchor', 'branch', 'anchor'])
  assert.equal(shown.split?.branches[1].stops[0].candidateId, 'dihua')
})

test('split rules: two groups, every member in exactly one, a stop for a group, the meetup after the split and the stops in the window', () => {
  const { day, draft } = dayForSplit()
  const check = (change: (plan: SplitDraft) => void) => { const plan = goodSplit(); change(plan); return codes(splitIssues(day, draft, plan, members, label)) }
  assert.deepEqual(check((plan) => { plan.groups = [['mia', 'yuki', 'alex'], ['alex', 'ben']] }), ['MEMBER_IN_BOTH_GROUPS'])
  assert.deepEqual(check((plan) => { plan.groups = [['mia', 'yuki'], ['alex']] }), ['MEMBER_UNASSIGNED'])
  assert.deepEqual(check((plan) => { plan.groups = [['mia', 'yuki', 'alex', 'ben'], []] }), ['TOO_FEW_GROUPS'])
  assert.deepEqual(check((plan) => { plan.groups = [['mia', 'yuki'], ['alex', 'ben', 'zed']] }), ['NOT_A_MEMBER'])
  assert.deepEqual(check((plan) => { plan.stops = [[], []] }), ['BAD_SPLIT'])
  assert.deepEqual(check((plan) => { plan.afterStopId = 'S3' }).slice(0, 1), ['BAD_SPLIT'], 'the meetup must be the stop right after the split stop')
  assert.deepEqual(check((plan) => { plan.afterStopId = 'nope' }), ['UNKNOWN_STOP'])
  // Group stops: overlap within a group, running past the meetup, before the split stop ends.
  assert.deepEqual(check((plan) => { plan.stops[0].push({ key: 'a2', candidateId: 'dihua', start: at('14:30'), end: at('15:30') }) }), ['OVERLAP'])
  assert.deepEqual(check((plan) => { plan.stops[0][0].end = at('18:30') }), ['PAST_MEETUP'])
  assert.deepEqual(check((plan) => { plan.stops[0][0].start = at('13:00') }), ['OVERLAP'])
  assert.deepEqual(check((plan) => { plan.stops[0][0].end = at('13:50'); plan.stops[0][0].start = at('14:00') }), ['ENDS_BEFORE_START'])
  // A new meetup needs a place and a time after the split stop and before the next stop.
  assert.deepEqual(check((plan) => { plan.meeting = { candidateId: '', start: at('17:00'), end: at('18:00') } }), ['UNRESOLVED_PLACE'])
  assert.deepEqual(check((plan) => { plan.meeting = { candidateId: 'station', start: at('13:00'), end: at('13:30') } }), ['BAD_SPLIT'], 'the meetup starts before the split stop ends')
  assert.deepEqual(check((plan) => { plan.meeting = { candidateId: 'station', start: at('17:30'), end: at('18:30') } }), ['OVERLAP'])
  assert.deepEqual(check((plan) => { plan.meeting = { candidateId: 'station', start: at('17:00'), end: at('17:45') } }), [])
  // Already split: merge first.
  const split = structuredClone(day3)
  assert.deepEqual(codes(splitIssues(split, draftOf(split), goodSplit(), members, label)).slice(0, 1), ['ALREADY_SPLIT'])
  assert.deepEqual(codes(splitIssues(split, { ...draftOf(split), merge: true }, { ...goodSplit(), afterStopId: 'sMemorial', meeting: { stopId: 'sLunch' } }, members, label)).filter((code) => code === 'ALREADY_SPLIT'), [])
})

test('a stop that is new in the draft cannot be the split or meetup stop, because the server does not have it yet', () => {
  const { day, draft } = dayForSplit()
  draft.stops.push({ id: 'new-9', candidateId: 'tamsui', start: at('16:00'), end: at('17:00'), added: true })
  assert.deepEqual(codes(splitIssues(day, draft, { ...goodSplit(), afterStopId: 'new-9', meeting: { stopId: 'S3' } }, members, label)).slice(0, 1), ['UNKNOWN_STOP'])
  // The new stop sits between the split stop and the old meetup, so that stop is no longer right after it.
  assert.deepEqual(codes(splitIssues(day, draft, goodSplit(), members, label)), ['BAD_SPLIT'])
  const early = goodSplit()
  early.stops = [[{ key: 'a1', candidateId: 'bopiliao', start: at('14:00'), end: at('15:00') }], [{ key: 'b1', candidateId: 'dihua', start: at('14:30'), end: at('15:15') }]]
  assert.deepEqual(codes(splitIssues(day, draft, { ...early, meeting: { candidateId: 'station', start: at('15:30'), end: at('16:00') } }, members, label)), [])
  assert.deepEqual(codes(splitIssues(day, draft, { ...goodSplit(), meeting: { candidateId: 'station', start: at('15:30'), end: at('16:00') } }, members, label)), ['PAST_MEETUP'])
})

test('the default split starts after the first stop with two groups of members and the next stop as the meetup', () => {
  const { day, draft } = dayForSplit()
  const plan = defaultSplit(day, draft, members)!
  assert.equal(plan.afterStopId, 's2')
  assert.deepEqual(plan.groups, [['mia', 'alex'], ['ben', 'yuki']])
  assert.deepEqual(plan.meeting, { stopId: 'S3' })
  const single = structuredClone(days[1])
  const lone = defaultSplit(single, draftOf(single), members)!
  assert.ok('candidateId' in lone.meeting && lone.meeting.start > single.stops[0].end, 'no next stop: a new meetup later in the day')
  assert.equal(defaultSplit(emptyDay('2026-11-23', 480), draftOf(emptyDay('2026-11-23', 480)), members), null, 'nothing to split after')
  assert.equal(branchSlot({ start: at('13:15'), end: at('18:00') }, []).start.slice(11, 16), '13:30')
  assert.equal(branchSlot({ start: at('13:15'), end: at('18:00') }, [{ start: at('13:30'), end: at('14:30') }]).start.slice(11, 16), '14:45')
  assert.equal(meetSlot({ end: at('13:15') }, { start: at('16:00') }).start.slice(11, 16), '14:45', 'kept clear of the next stop')
})

test('merging a split day is a split: null change first, and its stops are gone from the preview', () => {
  const day = structuredClone(day3)
  const draft: DayDraft = { ...draftOf(day), merge: true }
  assert.deepEqual(draftChanges(day, draft), [{ kind: 'split', date: '2026-11-22', split: null }])
  const merged = applyDraft(day, draft)
  assert.equal(merged.split, null)
  assert.equal(buildItems(view, merged).some((item) => item.kind === 'branch'), false)
  // After the merge the former split stops can move again.
  assert.ok(reorderDraft(day, { ...draft, stops: draft.stops.map((stop) => stop.id === 'sLunch' ? { ...stop, start: '2026-11-22T09:00:00+08:00', end: '2026-11-22T09:30:00+08:00' } : stop) }, 'sLunch', 1))
})

test('issues from a refused change are matched to the rows of the draft', () => {
  const rows = [
    { id: 'A', label: 'Chiang Kai-shek Memorial Hall', start: at('09:00'), end: at('10:00') },
    { id: 'B', label: 'Ximending · Lunch', start: at('09:30'), end: at('10:30') },
    { id: 'new-1', label: 'Dihua Street', start: at('14:50'), end: at('15:30'), added: true },
  ]
  const mapped = mapIssues([
    { code: 'OVERLAP', message: 'Ximending · Lunch 09:30–10:30 starts before Chiang Kai-shek Memorial Hall 09:00–10:00 ends.', stopId: 'B', otherStopId: 'A', date: '2026-11-21' },
    { code: 'TRAVEL_TIME', message: 'Dihua Street 14:50–15:30 starts too soon after the last stop.', stopId: 'server-id', date: '2026-11-21' },
    { code: 'OVERLAP', message: 'Longshan Temple 10:00–11:00 starts before Tamsui ends.', stopId: 'x', date: '2026-11-22' },
    { code: 'UNRESOLVED_PLACE', message: 'Select a resolved candidate from this trip.' },
  ], '2026-11-21', rows)
  assert.deepEqual([...mapped.rows.keys()], ['B', 'new-1'])
  assert.deepEqual(mapped.related.get('A'), ['Clashes with Ximending · Lunch.'])
  assert.deepEqual(mapped.other.map((issue) => issue.date), ['2026-11-22'])
  assert.deepEqual(codes(mapped.general), ['UNRESOLVED_PLACE'])
  assert.equal(mapIssues([], '2026-11-21', rows).rows.size, 0)
})

test('running late shifts every stop from now on, in the whole group and the split groups, and leaves the ones that have begun', () => {
  const day = structuredClone(day3)
  const now = 11 * 60 + 45 // 11:45: Memorial (09:30) has begun; lunch (12:15), the groups' stops and the meetup are ahead
  const late = runningLate(day, now, 30)
  assert.equal(late.blocked, null)
  assert.deepEqual(late.stops.map((stop) => `${stop.from.slice(11, 16)}>${stop.to.slice(11, 16)}`), ['12:15>12:45', '13:00>13:30', '13:25>13:55', '16:00>16:30'])
  assert.equal(late.changes.length, late.stops.length)
  assert.ok(late.changes.every((change) => change.kind === 'retime'))
  assert.ok(!late.changes.some((change) => change.kind === 'retime' && change.stopId === 'sMemorial'))
  const meet = late.changes.find((change) => change.kind === 'retime' && change.stopId === 'sMeet')
  assert.deepEqual(meet, { kind: 'retime', stopId: 'sMeet', start: '2026-11-22T16:30:00+08:00', end: '2026-11-22T16:45:00+08:00' })
  // Nothing left: no changes. A shift past midnight is refused with the reason.
  assert.deepEqual(runningLate(day, 20 * 60, 15).changes, [])
  const night = dayWith('09:00', ['22:00', '23:00'])
  assert.match(runningLate(night, 21 * 60, 60).blocked ?? '', /after midnight/)
  assert.equal(runningLate(night, 21 * 60, 60).changes.length, 0)
})

test('local minutes follow the trip\'s own clock', () => {
  assert.equal(localMinutes('Asia/Taipei', Date.parse('2026-11-21T06:05:00Z')), 14 * 60 + 5)
  assert.equal(localMinutes('America/New_York', Date.parse('2026-11-21T06:05:00Z')), 1 * 60 + 5)
  assert.equal(localMinutes('Not/AZone', Date.parse('2026-11-21T06:05:00Z')), 6 * 60 + 5)
})

test('changing the split stop moves the meetup with it, and the meetup can be a new place or the next stop', () => {
  const { day, draft } = dayForSplit()
  const plan = goodSplit()
  const first = changeSplitAfter(day, draft, plan, 'S3')
  assert.equal(first.afterStopId, 'S3')
  assert.ok('candidateId' in first.meeting && first.meeting.start > day.stops[1].end, 'S3 is last: the meetup is a new place after it')
  assert.deepEqual(first.groups, plan.groups)
  const back = changeSplitAfter(day, draft, first, 's2')
  assert.deepEqual(back.meeting, { stopId: 'S3' })
  const fresh = changeSplitMeeting(day, draft, plan, 'new')
  assert.ok('candidateId' in fresh.meeting && fresh.meeting.candidateId === '')
  assert.deepEqual(changeSplitMeeting(day, draft, fresh, 'existing').meeting, { stopId: 'S3' })
  assert.equal(changeSplitAfter(day, draft, plan, 'nope'), plan)
})

test('each day starts where the night before was spent, Day 1 at the trip start, and the last day ends at the trip end', () => {
  const trip = { ...view.trip, details: { ...view.trip.details!, stay: 'Ximending hotel', nights: [{ date: '2026-11-21', stay: 'Jiaoxi hotel' }],
    start: { label: 'Taipei Main Station', time: '10:00' }, end: { label: 'Taoyuan Airport', time: '18:00' } } }
  const trips = { ...view, trip }
  const label = (day: Day, key: string) => { const item = buildItems(trips, day).find((entry) => entry.kind === 'anchor' && entry.key === key); return item?.kind === 'anchor' ? item : undefined }
  assert.equal(label(days[0], 'start')?.label, 'Taipei Main Station')
  assert.equal(label(days[1], 'start')?.label, 'Ximending hotel')
  assert.equal(label(days[2], 'start')?.label, 'Jiaoxi hotel')
  // Only the last day shows an end place, with its be-there-by time.
  assert.equal(label(days[0], 'end'), undefined)
  assert.equal(label(days[1], 'end'), undefined)
  assert.deepEqual([label(days[2], 'end')?.label, label(days[2], 'end')?.time?.slice(11, 19)], ['Taoyuan Airport', '18:00:00'])
  // A trip without a start or end looks as before: the default stay, and no end row.
  assert.equal(label(days[0], 'start')?.label, 'Taipei Main Station')
  const plain = buildItems(view, days[0])[0]
  assert.equal(plain?.kind === 'anchor' && plain.label, 'Ximending hotel')
  assert.equal(buildItems(view, days[2]).some((item) => item.kind === 'anchor' && item.key === 'end'), false)
  assert.equal(label({ ...days[2], date: '2026-11-22' }, 'end')?.label, 'Taoyuan Airport')
  assert.equal(buildItems({ ...view, trip: { ...trip, details: { ...trip.details, end: { label: 'Home', time: null } } } }, days[2]).findLast((item) => item.kind === 'anchor')?.time, null)
})
